import { t } from '../packages/runner/locale.js'

// The installation owns snapshots. This dialog only presents what the
// owner bridge supplies. Replacement and room setup belong to recover().
const defaults = { turns: true, travelSeconds: 30, keep: 10 }
const periods = [[0, 'Без таймера'], [10, '10 секунд'], [30, '30 секунд'],
  [60, '1 минута'], [120, '2 минуты'], [300, '5 минут']]
const reasons = new Map([
  ['turn', 'После хода'], ['travel', 'Свободный режим'], ['exit', 'Перед закрытием'],
  ['disconnect', 'Потеря связи'], ['replace', 'Перед заменой партии'], ['manual', 'Вручную'],
])

function tag(name, cls, ...content) {
  const node = document.createElement(name)
  if (cls) node.className = cls
  node.append(...content)
  return node
}

function identify(node, key) {
  node.id = 'recovery-' + key
  return node
}

function command(key, text) {
  const button = identify(tag('button', '', text), key)
  button.type = 'button'
  return button
}

function sign(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const line = document.createElementNS(svg.namespaceURI, 'path')
  line.setAttribute('d', path)
  svg.append(line)
  return svg
}

function snapshotRow(item, selected, onSelect, clock) {
  const choice = tag('input')
  choice.type = 'radio'
  choice.name = 'recovery-snapshot'
  choice.value = item.id
  choice.checked = selected
  choice.onchange = () => { if (choice.checked) onSelect(item) }
  const time = tag('time')
  const at = new Date(item.time)
  if (Number.isFinite(at.getTime())) {
    time.dateTime = at.toISOString()
    time.textContent = clock.format(at)
  } else time.textContent = t('Время неизвестно')
  const title = tag('b', 'rec-name', String(item.name))
  title.dataset.npHint = title.textContent
  const reason = t(reasons.get(item.reason) ?? 'Снимок')
  const info = tag('span', 'rec-reason', item.room ? t('Комната') : t('За одним экраном'), ' · ', reason)
  const details = tag('span', 'rec-details', title, time, info,
    tag('span', 'rec-revision', t('Состояние № {revision}', { revision: item.revision })))
  const row = tag('label', 'rec-item', choice, details)
  row.dataset.recoveryItem = item.id
  return row
}

export function mountRecovery({ list, configure, recover }) {
  const clock = new Intl.DateTimeFormat(t('ru-RU'), {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  const panel = identify(tag('dialog'), 'panel')
  const title = identify(tag('h2', '', t('Снимки партий')), 'title')
  panel.setAttribute('aria-labelledby', title.id)
  const dismiss = command('close', '×')
  dismiss.setAttribute('aria-label', t('Закрыть'))
  const emblem = sign('M3 4v6h6M3.3 10a9 9 0 1 1 1.6 7.5M12 7v5l3 2')
  const heading = tag('header', 'rec-head', emblem, tag('div', '',
    tag('div', 'edition', 'NP Runner Web'), title), dismiss)

  const views = { list: identify(tag('section'), 'list'), settings: identify(tag('form'), 'settings') }
  const nav = tag('div', 'rec-tabs')
  nav.setAttribute('role', 'tablist')
  nav.setAttribute('aria-label', t('Разделы снимков'))
  const tabs = {}
  for (const [key, view] of Object.entries(views)) {
    const tab = tabs[key] = command('tab-' + key, key === 'list' ? t('Автосохранения') : t('Настройки'))
    tab.dataset.recoveryTab = key
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', view.id)
    view.setAttribute('role', 'tabpanel')
    view.setAttribute('aria-labelledby', tab.id)
    tab.onclick = () => switchTo(key)
    nav.append(tab)
  }
  const refresh = command('refresh', t('Обновить'))
  refresh.prepend(sign('M3 4v6h6M21 20v-6h-6M3.5 10A9 9 0 0 1 20 7M20.5 14A9 9 0 0 1 4 17'))
  const summary = tag('span', 'rec-summary')
  const rows = identify(tag('div'), 'items')
  rows.setAttribute('role', 'radiogroup')
  rows.setAttribute('aria-label', t('Выберите снимок партии'))
  const empty = identify(tag('div', '', tag('h3', '', t('Снимков пока нет')),
    tag('p', '', t('Начните партию за ведущего. Здесь появятся её автосохранения.'))), 'empty')
  views.list.append(tag('div', 'rec-bar', summary, refresh), rows, empty)

  const turns = identify(tag('input'), 'turns')
  turns.type = 'checkbox'
  const travel = identify(tag('select'), 'travel')
  for (const [value, label] of periods) travel.add(new Option(t(label), value))
  const keep = identify(tag('input'), 'keep')
  Object.assign(keep, { type: 'number', min: '1', max: '50', step: '1', required: true, inputMode: 'numeric' })
  const intervalTitle = identify(tag('span', '', t('В свободном режиме')), 'interval-title')
  const limitTitle = identify(tag('span', '', t('Сколько снимков хранить')), 'limit-title')
  const intervalHint = identify(tag('small', '', t('Только если в партии что-то изменилось.')), 'interval-hint')
  const limitHint = identify(tag('small', '',
    t('От 1 до 50 для всех партий этой установки. Лишние снимки удалятся при следующей записи.')), 'limit-hint')
  travel.setAttribute('aria-labelledby', intervalTitle.id)
  travel.setAttribute('aria-describedby', intervalHint.id)
  keep.setAttribute('aria-labelledby', limitTitle.id)
  keep.setAttribute('aria-describedby', limitHint.id)
  views.settings.noValidate = true
  views.settings.append(
    tag('p', 'rec-note', t('Эти настройки действуют на этом компьютере. Перед закрытием партии ведущего сервер всегда делает снимок.')),
    tag('label', 'rec-turn', turns, t('После каждого завершённого хода')),
    tag('label', 'rec-option', tag('span', '', intervalTitle, intervalHint), travel),
    tag('label', 'rec-option', tag('span', '', limitTitle, limitHint), keep))

  const restore = command('restore', t('Восстановить'))
  const advice = identify(tag('p'), 'advice')
  restore.setAttribute('aria-describedby', advice.id)
  const setDefaults = command('defaults', t('По умолчанию'))
  const apply = command('apply', t('Сохранить настройки'))
  apply.type = 'submit'
  apply.setAttribute('form', views.settings.id)
  const listActions = tag('footer', 'rec-actions', advice, restore)
  const settingsActions = tag('footer', 'rec-actions', setDefaults, apply)
  const notice = identify(tag('p'), 'notice')
  notice.setAttribute('role', 'status')
  const error = identify(tag('p'), 'error')
  error.setAttribute('role', 'alert')
  const retry = command('retry', t('Повторить'))
  const feedback = tag('div', 'rec-feedback', notice, error, retry)

  panel.append(heading, nav, views.list, views.settings, feedback, listActions, settingsActions)
  document.body.append(panel)

  let page = 'list', selected, saved, pending, sequence = 0

  function message(text = '', failed = false) {
    notice.textContent = failed ? '' : text
    error.textContent = failed ? text : ''
    retry.hidden = !failed || !!saved
    feedback.hidden = !text
  }

  function options() {
    return { turns: turns.checked, travelSeconds: Number(travel.value), keep: keep.valueAsNumber }
  }
  function fill(settings) {
    turns.checked = settings.turns
    travel.value = settings.travelSeconds
    keep.value = settings.keep
    keep.removeAttribute('aria-invalid')
  }
  function dirty() {
    const next = options()
    return saved && Object.keys(defaults).some(key => saved[key] !== next[key])
  }

  function paint() {
    const ready = !!saved
    for (const [key, view] of Object.entries(views)) {
      const current = page === key
      tabs[key].setAttribute('aria-selected', String(current))
      tabs[key].tabIndex = current ? 0 : -1
      view.hidden = !current || !ready
    }
    settingsActions.hidden = page !== 'settings' || !ready
    listActions.hidden = page !== 'list' || !selected
    for (const control of [turns, travel, keep, refresh, setDefaults, restore]) control.disabled = !!pending
    for (const input of rows.querySelectorAll('input')) input.disabled = !!pending
    const changed = !!dirty()
    tabs.settings.toggleAttribute('data-edited', changed)
    apply.disabled = !!pending || !changed
    panel.setAttribute('aria-busy', String(!!pending))
  }

  function revealSelection() {
    if (page !== 'list' || !selected) return
    const row = rows.querySelector('input:checked')?.closest('label')
    if (row === rows.firstElementChild) rows.scrollTop = 0
    else row?.scrollIntoView({ block: 'nearest' })
  }

  function switchTo(key) {
    page = key === 'settings' ? 'settings' : 'list'
    if (saved && !pending) message()
    paint()
    tabs[page].focus({ preventScroll: true })
    revealSelection()
  }

  function select(item) {
    selected = item
    advice.textContent = item?.room
      ? t('Отправьте игрокам новые приглашения и заново подтвердите их героев.')
      : t('Партия откроется на этом компьютере.')
    if (!pending) {
      message()
      revealSelection()
    }
  }

  function showResult(result, preserveDraft) {
    const { items, options } = result
    const previous = selected?.id
    const current = items.find(item => item.id === previous) ?? items[0]
    const cards = items.map(item => snapshotRow(item, item === current, select, clock))
    if (!preserveDraft) fill(options)
    saved = options
    select(current)
    rows.replaceChildren(...cards)
    rows.hidden = !items.length
    empty.hidden = !!items.length
    summary.textContent = items.length ? t('Сначала новые · время местное') : t('Автосохранения на этом компьютере')
  }

  // Never apply a late response to the next opening of this dialog.
  async function run(kind, work) {
    if (pending || !panel.open) return
    const ticket = ++sequence
    const active = () => panel.open && ticket === sequence
    const before = document.activeElement
    // Disabling a focused control can send keystrokes to the page. Keep
    // focus here while waiting, including under a nested confirmation.
    const anchor = tabs[page]
    if (before !== dismiss) anchor.focus({ preventScroll: true })
    const preserveDraft = kind === 'list' && dirty()
    pending = kind
    message({ list: t('Загружаем снимки…'), configure: t('Сохраняем настройки…'), recover: t('Восстанавливаем партию…') }[kind])
    paint()
    try {
      const result = await work()
      if (!active()) return
      if (kind === 'recover') {
        if (result === true) close()
        else message()
        return
      }
      showResult(result, preserveDraft)
      message(kind === 'configure' ? t('Настройки сохранены для этой установки.') : '')
    } catch (reason) {
      if (active()) message(reason?.message || t('Не удалось выполнить операцию. Попробуйте ещё раз.'), true)
    } finally {
      if (active()) {
        pending = null
        paint()
        revealSelection()
        if ([document.body, panel, anchor].includes(document.activeElement)) {
          const target = panel.contains(before) && !before.disabled && before.getClientRects().length ? before : tabs[page]
          target.focus({ preventScroll: true })
        }
      }
    }
  }

  function edited() {
    keep.removeAttribute('aria-invalid')
    message()
    paint()
  }
  views.settings.oninput = edited
  setDefaults.onclick = () => { fill(defaults); edited() }
  views.settings.onsubmit = event => {
    event.preventDefault()
    if (pending || !dirty()) return
    if (!keep.validity.valid) {
      keep.setAttribute('aria-invalid', 'true')
      message(t('Укажите целое число снимков от 1 до 50.'), true)
      keep.focus()
      keep.scrollIntoView({ block: 'nearest' })
      return
    }
    const next = options()
    void run('configure', () => configure(next))
  }
  refresh.onclick = retry.onclick = () => run('list', list)
  restore.onclick = () => {
    const item = selected
    if (item) void run('recover', () => recover(item))
  }

  nav.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Home') switchTo('list')
    else if (event.key === 'End') switchTo('settings')
    else switchTo(page === 'list' ? 'settings' : 'list')
  }
  panel.onkeydown = event => {
    event.stopPropagation()
    // At a native dialog boundary Edge can focus the page for one Tab.
    // Keep the cycle inside the current tab, even while a request is pending.
    if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const controls = [...panel.querySelectorAll('button, input, select')].filter(control =>
        !control.disabled && control.tabIndex >= 0 && control.getClientRects().length &&
        (control.type !== 'radio' || control.checked))
      const first = controls[0], last = controls.at(-1)
      if (event.target === panel || event.target === (event.shiftKey ? first : last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    if ((event.repeat && ['Enter', ' ', 'Escape'].includes(event.key)) ||
        (event.ctrlKey || event.metaKey) && event.code === 'KeyS') event.preventDefault()
  }
  panel.onkeyup = event => event.stopPropagation()
  dismiss.onclick = close
  panel.oncancel = event => { event.preventDefault(); close() }

  function clear() {
    sequence++
    saved = selected = pending = null
    rows.replaceChildren()
    views.settings.scrollTop = 0
    message()
  }
  function close() {
    if (!panel.open) return
    panel.close()
    clear()
  }
  // The host can also close all dialogs when stopping the server.
  panel.onclose = () => { if (!panel.open) clear() }
  function open(key = 'list') {
    if (panel.open) return switchTo(key)
    clear()
    page = key === 'settings' ? 'settings' : 'list'
    paint()
    panel.showModal()
    tabs[page].focus({ preventScroll: true })
    return run('list', list)
  }
  return { open, close }
}
