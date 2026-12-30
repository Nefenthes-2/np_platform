import { check, list } from './model.js'
import { sections } from './pack-model.js'
import { active, box, button, heading, hint, input, span, toggle } from './ui.js'

const english = {
  entities: 'Entities', types: 'Types', maps: 'Maps',
  modes: 'Modes', generators: 'Excursions', assets: 'Images',
}

// The row-major grid centres each checkbox in its row, including wrapped IDs.
// Only inspect the two boundaries on scroll, independent of the list length.
function visibleChoices(rows, fields) {
  const box = rows.getBoundingClientRect()
  const body = rows.closest('.mk-modal-body').getBoundingClientRect()
  const top = Math.max(box.top, body.top, 0)
  const bottom = Math.min(box.bottom, body.bottom, innerHeight)
  function boundary(y) {
    let lo = 0, hi = fields.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const rect = fields[mid].getBoundingClientRect()
      if (rect.top + rect.height / 2 < y) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  return bottom <= top ? [] : fields.slice(boundary(top), boundary(bottom))
}

export function selectionForm(available, owners) {
  const en = document.documentElement.lang.startsWith('en')
  const t = (ru, eng) => en ? eng : ru
  const groups = sections.map(([key, title]) => ({
    key, title: en ? english[key] : title, ids: list(available[key]), selected: new Set(), query: '', top: 0,
  }))
  const entities = groups.find(group => group.key === 'entities').selected
  let group = groups.find(group => group.ids.length) || groups[0]
  let fields = [], current
  const help = hint(t('Подписи и изображения добавятся сами. Выберите связанные типы и объекты, если их нет в другой игре.',
    'Labels and images are included automatically. Select linked types and entities if the other game lacks them.'))
  const notice = box('mk-pack-warning')
  notice.dataset.pack = 'owner-notice'
  notice.setAttribute('role', 'status')
  const summary = box('mk-pack-counts')
  summary.dataset.pack = 'selection-summary'
  summary.setAttribute('role', 'status')
  summary.setAttribute('aria-atomic', 'true')
  const rows = box('mk-pack-choices')
  rows.setAttribute('role', 'group')
  const search = input('', t('Найти по ID', 'Search by ID'), 'search')
  search.dataset.pack = 'selection-query'
  const tabs = box('mk-pack-tabs')
  function action(tag, text, click, tip = '') {
    const node = button(text, '', click, '', tip)
    node.dataset.pack = tag
    return node
  }
  for (const next of groups) {
    next.tab = action('choose-' + next.key, '', () => {
      if (group === next) return
      group.top = rows.scrollTop
      group = next
      search.value = group.query
      draw()
    })
    tabs.append(next.tab)
  }

  function tools(scope, label, inverse, tip, invertTip) {
    const visible = scope === 'visible'
    const change = invert => edit(visible ? visibleChoices(rows, fields) : fields, invert)
    const amount = span('mk-pack-amount')
    const select = action('choose-' + scope, label, () => change(false), tip)
    select.append(amount)
    const flip = action('invert-' + scope, t('Инверсия', 'Invert'), () => change(true), invertTip)
    flip.setAttribute('aria-label', inverse)
    const node = box('mk-pack-pair', select, flip)
    return {
      node,
      show(count) {
        if (amount.textContent === String(count)) return
        amount.textContent = String(count)
        select.disabled = flip.disabled = !count
      },
    }
  }
  const visible = tools('visible', t('Выбрать видимые', 'Select visible'), t('Инверсия видимых', 'Invert visible'),
    t('Отметить строки, флажки которых видны на экране', 'Select rows with checkboxes in view'),
    t('Сменить отметки у видимых строк', 'Toggle only the visible rows'))
  const found = tools('all', t('Все найденные', 'All matches'), t('Инверсия найденных', 'Invert all matches'),
    t('Отметить все результаты поиска в этой группе', 'Select all search results in this group'),
    t('Сменить отметки у всех результатов поиска в группе', 'Toggle every match in this group'))
  const clear = action('choose-none', t('Снять выбор в группе', 'Clear group selection'), () => {
    group.selected.clear()
    for (const field of fields) field.checked = false
    changed()
  }, t('Снять все отметки в этой группе, включая скрытые фильтром', 'Clear this group, including filtered-out items'))

  const total = () => groups.reduce((sum, item) => sum + item.selected.size, 0)
  function refresh() {
    const count = total()
    const hidden = group.selected.size - fields.reduce((n, field) => n + Number(field.checked), 0)
    summary.replaceChildren(span('mk-pack-total', t('Всего выбрано · ', 'Total selected · ') + count),
      span('mk-muted', t('Скрыто фильтром · ', 'Filtered out · ') + hidden),
      span('mk-muted', t('В других группах · ', 'Other groups · ') + (count - group.selected.size)))
    const missing = new Set()
    for (const [item, { owner }] of owners) {
      if (entities.has(item) && !entities.has(owner)) missing.add(owner)
    }
    notice.hidden = !missing.size
    help.hidden = !!missing.size
    notice.textContent = missing.size ? t('Проверьте доступ к инвентарю. Не выбраны владельцы · ',
      'Check inventory access. Owners outside the selection · ') + [...missing].join(', ') : ''
    for (const item of groups) {
      item.tab.textContent = item.title + ' · ' + item.selected.size + '/' + item.ids.length
      active(item.tab, item === group)
    }
  }
  function changed() {
    refresh()
    viewport()
    // Bulk buttons do not produce native input events to dismiss form errors.
    rows.dispatchEvent(new Event('input', { bubbles: true }))
  }
  function mark(field, on) {
    if (on) group.selected.add(field.dataset.packChoice)
    else group.selected.delete(field.dataset.packChoice)
  }
  function edit(targets, invert) {
    for (const field of targets) {
      field.checked = !invert || !field.checked
      mark(field, field.checked)
    }
    changed()
  }
  function tabStop(next) {
    if (current === next) return
    if (current) current.tabIndex = -1
    current = next
    if (current) current.tabIndex = 0
  }
  function viewport() {
    if (!rows.isConnected) return
    const inView = visibleChoices(rows, fields)
    visible.show(inView.length)
    if (!rows.contains(document.activeElement) && !inView.includes(current)) tabStop(inView[0] || fields[0])
  }
  function draw() {
    const term = group.query.trim().toLowerCase()
    const fragment = document.createDocumentFragment()
    fields = []
    for (const id of group.ids) {
      if (!id.toLowerCase().includes(term)) continue
      const { control, node } = toggle(id, group.selected.has(id))
      control.dataset.packChoice = id
      control.tabIndex = -1
      fields.push(control)
      fragment.append(node)
    }
    if (!fields.length) fragment.append(hint(term ? t('Нет совпадений.', 'No matches.')
      : t('В этой сборке группа пуста.', 'This group is empty in this build.')))
    rows.replaceChildren(fragment)
    rows.setAttribute('aria-label', group.title)
    search.setAttribute('aria-label', t('Поиск по ID · ', 'Search by ID · ') + group.title)
    rows.scrollTop = group.top
    found.show(fields.length)
    refresh()
    viewport()
  }
  search.oninput = () => {
    group.query = search.value
    group.top = 0
    draw()
  }
  search.onkeydown = event => {
    if (event.isComposing) return
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) event.preventDefault()
    if (event.key === 'Escape' && search.value) {
      event.preventDefault()
      event.stopPropagation()
      search.value = ''
      search.oninput()
    }
  }
  rows.onchange = event => { mark(event.target, event.target.checked); refresh(); viewport() }
  rows.addEventListener('focusin', event => tabStop(event.target))
  rows.onkeydown = event => {
    const index = fields.indexOf(event.target)
    if (index < 0 || event.ctrlKey || event.metaKey || event.altKey) return
    const columns = getComputedStyle(rows).gridTemplateColumns.split(' ').length
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, ArrowDown: index + columns,
      ArrowUp: index - columns, Home: 0, End: fields.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    fields[Math.max(0, Math.min(next, fields.length - 1))].focus()
  }
  draw()
  return {
    node: box('mk-section mk-pack-picker',
      heading(t('Из итогового проекта', 'From resolved project'),
        hint(t('Стрелки для перехода · Пробел для выбора', 'Arrows to navigate · Space to select'))),
      help, notice, tabs, box('mk-pack-tools', search, visible.node, found.node, clear), rows),
    summary,
    mount(modal) {
      const body = modal.querySelector('.mk-modal-body')
      rows.onscroll = body.onscroll = viewport
      const resize = new ResizeObserver(viewport)
      resize.observe(rows)
      resize.observe(body)
      modal.addEventListener('close', () => resize.disconnect(), { once: true })
      viewport()
    },
    read() {
      check(total(), t('Сначала выберите данные в одной из групп.', 'Select data in at least one group first.'))
      return Object.fromEntries(groups.filter(item => item.selected.size)
        .map(item => [item.key, item.ids.filter(id => item.selected.has(id))]))
    },
  }
}
