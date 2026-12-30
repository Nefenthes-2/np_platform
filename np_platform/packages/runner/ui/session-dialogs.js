import { t } from '../locale.js'
import { box, button, el, head, icon, input, label, matchesTerms, note, optionFinder, searchTerms, select, span } from './widgets.js'

const groups = [
  ['parameter', 'Параметры правил', 'edit'],
  ['library', 'Генераторы', 'map'],
  ['entity', 'Шаблоны объектов', 'chest'],
]

const line = (...nodes) => box('rn-line rn-wrap', ...nodes)
const marked = (node, id) => {
  node.dataset.changes = id
  return node
}
const pair = (caption, value) => box('rn-sc-pair', span('rn-muted', caption), span('', value))
const title = item => item.kind === 'library' ? t('Библиотека генераторов') : item.label
function sourceLabel(item) {
  if (item.kind === 'library') return t('Библиотека проекта')
  if (item.sourceKind === 'rules') return t('Исходные правила')
  if (item.sourceKind === 'campaign') return t('Поправка кампании')
  if (item.sourceKind === 'pack') return t('Пакет · {id}', { id: item.source })
  return item.source
}

const stale = () => t('Список изменился. Обновите его и проверьте выбор заново.')

function identity(s) {
  if (s?.view?.role !== 'gm' || !s.view.sessionId || !s.extras?.changes) return
  if (!['client', 'host', 'local'].includes(s.connection)) return
  return JSON.stringify([s.view.sessionId, s.connection, s.me, s.gmId, s.hostId, s.connectionId,
    s.endpoint?.host, s.endpoint?.port])
}

function valueText(value) {
  if (value === null) return t('Нет значения')
  if (typeof value === 'boolean') return value ? t('Да') : t('Нет')
  if (typeof value === 'string') return t('«{value}»', { value })
  if (Array.isArray(value)) return t('Шаблонов · {count}', { count: value.length })
  if (typeof value === 'object') return value.type
  return String(value)
}

// Keep author text, IDs and parameter values out of the translation dictionary.
function advice(text) {
  const formats = [
    'Параметр «{name}» закрыт от части игроков. Проверьте значение перед выдачей.',
    'Образец «{name}» не размещён. Обязательные координаты заполнены нулями.',
    'Проверьте обязательные связи образца «{name}» в целевой кампании.',
    'Для обязательной связи «{name}» выберите безопасную привязку в Maker.',
    'Обязательное поле «{name}» нужно настроить в Maker.',
    'Правила меняют поле образца «{name}». Проверьте границы в Maker.',
  ]
  for (const format of formats) {
    const [start, end] = format.split('{name}')
    if (text.startsWith(start) && text.endsWith(end))
      return t(format, { name: text.slice(start.length, -end.length) })
  }
  return t(text)
}

function warnings(messages) {
  if (!messages?.length) return null
  const list = el('ul', 'rn-sc-warnings')
  for (const message of new Set(messages)) list.append(el('li', '', advice(message)))
  return list
}

function dependencies(assets, entities, generators = []) {
  const rows = box('rn-sc-deps')
  for (const [id, entity] of Object.entries(entities)) {
    if (entity.type) rows.append(pair(t('Тип объекта'), id + ' · ' + entity.type))
    else for (const [field, value] of Object.entries(entity.fields ?? {}))
      rows.append(pair(id + ' · ' + field, valueText(value)))
    for (const [field, target] of Object.entries(entity.relations ?? {})) {
      if (target !== id) rows.append(pair(t('Связь · {field}', { field }), target))
    }
  }
  for (const generator of generators) rows.append(pair(generator.name, generator.id))
  rows.append(pair(t('Ресурсы'), assets?.length ? assets.join(' · ') : t('Нет')))
  return rows
}

function contents(caption, data) {
  const panel = el('details', 'rn-sc-data', el('summary', '', caption))
  panel.addEventListener('toggle', () => {
    if (panel.open && panel.isConnected && panel.childElementCount === 1)
      panel.append(el('pre', '', JSON.stringify(data, null, 2)))
  })
  return panel
}

function comparison(item) {
  const column = (caption, value) => box('', span('rn-muted', caption),
    el('strong', '', valueText(value)),
    Array.isArray(value) && value.length > 0 && span('', value.map(g => g.name).join(' · ')),
    value && typeof value === 'object' ? contents(t('Все поля'), value) : null)
  return box('rn-sc-comparison', column(t('До правки'), item.before), icon('next'),
    column(t('В этой партии'), item.after))
}

// One connected root owns the dialog, its selection and its pending calls.
// The shell may remove it at any point, including while a file picker is open.
export function sessionDialogs({ api, status, show, close, room, report, setLive }) {
  function start(captureId) {
    const s = status(), binding = identity(s)
    if (!binding || typeof api?.exchange !== 'function') return
    const { sessionId } = s.view
    const client = s.connection === 'client'
    const away = !!s.extras.changes.away
    if (away && captureId !== undefined) return report(t('Для сохранения шаблона вернитесь к кампании.'), true)
    const feedback = marked(box('rn-sc-feedback'), 'feedback')
    feedback.setAttribute('role', 'status')
    const body = el('fieldset', 'rn-sc-body')
    const root = box('rn-session-changes', feedback, body)
    let revision, items = [], templates = [], events = [], selected, query = '', catalogTop = 0
    let busy, checkpoint, waiting, observer, retired = false

    function current() {
      if (retired) return false
      const now = status()
      if (root.isConnected && identity(now) === binding && !!now.extras.changes.away === away) return true
      retired = true
      observer?.disconnect()
      checkpoint = null
      items = templates = events = []
      selected?.clear()
      query = ''
      body.replaceChildren()
      feedback.replaceChildren()
      root.replaceChildren()
      if (root.isConnected) close()
      return false
    }

    function notify(text = '', error = false) {
      feedback.textContent = text
      feedback.classList.toggle('rn-negative', error)
      if (text) feedback.scrollIntoView({ block: 'nearest' })
    }

    function page(name, ...parts) {
      if (root.dataset.changesPage === 'list') catalogTop = body.querySelector('.rn-sc-many')?.scrollTop ?? 0
      if (name !== 'list') checkpoint = null
      root.dataset.changesPage = name
      notify()
      body.replaceChildren(...parts.filter(Boolean))
      const scroller = root.closest('.rn-dialog-body')
      if (scroller) scroller.scrollTop = 0
      body.querySelector('button:enabled')?.focus({ preventScroll: true })
    }

    function control(key, text, glyph, click, cls = '', hint = text) {
      const b = marked(button(text, glyph, () => {
        if (!busy && body.contains(b) && !b.matches(':disabled') && refresh()) click()
      }, cls, hint), key)
      return b
    }

    function outdated() {
      items = templates = events = []
      page('stale', note(stale()), reload())
    }

    function refresh() {
      if (!current()) return false
      const info = status().extras.changes
      if (!busy && revision !== undefined && info.revision > revision && root.dataset.changesPage !== 'stale') {
        outdated()
        return false
      }
      if (waiting && (waiting.time !== info.checkpoint?.time || waiting.ok !== info.checkpoint?.ok)) {
        waiting = null
        if (checkpoint && !busy) notify()
      }
      checkpoint?.(info.checkpoint)
      return true
    }

    async function run(op, data, done) {
      if (busy || !current()) return
      const focus = document.activeElement
      busy = op
      body.disabled = true
      root.setAttribute('aria-busy', 'true')
      notify(t('Ожидаем ответа…'))
      let answer, failure
      try {
        answer = await api.exchange(op, data, sessionId)
        if (!answer || (answer.ok === false && (answer.message || !['changes.export', 'changes.open'].includes(op))))
          throw Error(answer?.message || t('Операция отклонена.'))
      } catch (error) {
        failure = error?.message || t('Операция отклонена.')
      }
      if (!current()) return
      busy = null
      body.disabled = false
      root.removeAttribute('aria-busy')
      notify()
      // Own writes can publish a new revision before the exchange resolves.
      // Never reuse a preview or a confirmation against a changed selection.
      const writing = ['changes.undo', 'changes.exclude', 'changes.capture'].includes(op)
      if (op !== 'changes.list' && !(writing && answer?.ok) && !refresh()) return
      if (!failure && ((writing && answer.ok !== true) || (op === 'copy.request' && !answer.id)))
        failure = t('Нет подтверждения. Обновите список.')
      if (failure) {
        if (op === 'changes.list') page('error', reload())
        const hint = op === 'changes.undo' ? ' ' + t('Если отмена сейчас невозможна, измените правило перед новой партией.') : ''
        notify(advice(failure) + hint, true)
      } else done(answer)
      if (!busy && current()) {
        refresh()
        if (body.contains(focus)) focus.focus({ preventScroll: true })
      }
    }

    const reload = compact => control('refresh', compact ? '' : t('Обновить'), 'load', () => load(), '', t('Обновить'))
    const back = (click = () => list()) => control('back', t('К списку'), 'back', click, 'rn-flat')

    function load(message, id, captured = false) {
      page('loading')
      return run('changes.list', {}, data => {
        if (!Number.isSafeInteger(data?.revision) || data.revision < status().extras.changes.revision ||
            data.revision < revision || !Array.isArray(data.items)) return outdated()
        const existing = captured && new Set(items.map(item => item.key))
        revision = data.revision
        items = data.items
        events = Array.isArray(data.history) ? data.history.slice(-256) : []
        templates = away ? [] : data.templates ?? []
        if (id !== undefined && !data.templates) {
          const entities = status().view.entities ?? {}
          if (Object.hasOwn(entities, id) && !entities[id].hidden) templates = [{ id, label: entities[id].label ?? id }]
        }
        // Opening selects the eligible set. A refresh never silently adds
        // changes made since the GM chose which items to share.
        selected = new Set(items.filter(item => !item.excluded && (!selected || selected.has(item.key) ||
          (captured && item.kind === 'entity' && !existing.has(item.key)))).map(item => item.key))
        if (id !== undefined) return capture(id)
        list()
        notify(message)
      })
    }

    const mutate = (op, payload, text) => run(op, { ...payload, revision }, () => {
      if (op === 'changes.exclude' && !payload.excluded) selected.add(payload.key)
      if (op === 'changes.capture') {
        query = ''
        catalogTop = 0
      }
      load(text, undefined, op === 'changes.capture')
    })

    function checkpointRow() {
      const when = marked(span('rn-muted'), 'last-checkpoint')
      const save = control('checkpoint', client ? t('Запросить сохранение') : t('Сохранить на хосте'), 'save', () => {
        const { time, ok } = status().extras.changes.checkpoint ?? {}
        run('changes.checkpoint', {}, result => {
          if (result.pending) waiting = { time, ok }
          notify(result.pending ? t('Запрос на сохранение отправлен владельцу.') : t('Запрос на сохранение обработан.'))
        })
      })
      checkpoint = record => {
        save.disabled = !!waiting
        when.classList.toggle('rn-negative', record?.ok === false)
        const last = !record ? t('Контрольных сохранений пока нет.')
          : (record.ok ? t('Сохранено') : t('Ошибка сохранения')) + ' · ' + new Date(record.time).toLocaleString(t('ru-RU'))
        when.textContent = waiting ? last + ' · ' + t('Ожидаем решения владельца.') : last
      }
      checkpoint(status().extras.changes.checkpoint)
      return box('rn-sc-checkpoint', box('', el('strong', '', t('Контрольное сохранение')), when,
        note(t('Файл остаётся на устройстве владельца.'))), !away && save)
    }

    function historyPage() {
      const ops = new Map([
        ['write', t('Правка')], ['remove', t('Отмена правки')],
        ['exclude', t('Исключение из экспорта')], ['include', t('Возврат в экспорт')],
      ])
      const history = marked(el('ol', 'rn-sc-history'), 'events')
      for (const event of events.slice().reverse()) {
        const row = el('li')
        row.append(span('rn-sc-number', '№', event.revision),
          box('', el('strong', '', event.author), span('rn-muted', ops.get(event.op) ?? t('Правка'))),
          span('', title(event)))
        history.append(row)
      }
      page('history', line(back(), head(t('История правок'))),
        note(t('Последние 256 операций. История доступна ведущему и остаётся в сохранении партии.')), history)
    }

    function list(focusKey) {
      const searchable = items.length > 8 || !!query
      const catalog = box(searchable ? 'rn-sc-list rn-sc-many' : 'rn-sc-list'), rowsByKey = new Map()
      const available = items.filter(item => !item.excluded)
      let found = available
      const search = marked(input(query, 'search', t('Название, автор или источник')), 'search')
      search.setAttribute('aria-label', t('Поиск по правкам'))
      const matches = note('')
      matches.setAttribute('role', 'status')
      const count = marked(span('rn-good'), 'count')
      count.setAttribute('role', 'status')
      function include(rows) {
        for (const { key } of rows) selected.add(key)
        sync()
      }
      const clear = control('none', t('Снять выбор'), '', () => {
        selected.clear()
        sync()
      }, 'rn-flat')
      const all = control('all', t('Выбрать все'), '', () => {
        if (searchable) return include(found)
        if (selected.size === available.length) selected.clear()
        else return include(available)
        sync()
      }, 'rn-flat')
      const displayed = control('visible', t('Выбрать видимые'), '', () => {
        // Count a row when the centre of its checkbox is on screen.
        const area = catalog.getBoundingClientRect()
        const frame = root.closest('.rn-dialog-body')?.getBoundingClientRect() ?? area
        const top = Math.max(0, area.top, frame.top)
        const bottom = Math.min(innerHeight, area.bottom, frame.bottom)
        include(found.filter(({ key }) => {
          const box = checks.get(key).getBoundingClientRect()
          const y = box.top + box.height / 2
          return box.height && y >= top && y < bottom
        }))
      }, 'rn-flat', t('Добавить строки, флажки которых видны сейчас.'))
      const preview = control('preview', t('Предпросмотр'), 'eye', () => {
        const keys = available.filter(item => selected.has(item.key)).map(item => item.key)
        if (keys.length) run('changes.preview', { keys, revision }, data => review(keys, data))
      }, 'rn-primary')
      const checks = new Map()
      function filter() {
        query = search.value
        const terms = searchTerms(query)
        let visible = 0
        for (const { row, text } of rowsByKey.values()) {
          row.hidden = !matchesTerms(terms, text)
          if (!row.hidden) visible++
        }
        for (const section of catalog.children)
          section.hidden = !section.querySelector('.rn-sc-row:not([hidden])')
        found = available.filter(item => !rowsByKey.get(item.key).row.hidden)
        matches.hidden = !terms.length
        matches.textContent = t('Найдено · {count}. Поиск не меняет выбор для копии.', { count: visible })
      }
      function updateFilter() {
        catalog.scrollTop = 0
        filter()
        sync()
      }
      search.addEventListener('input', updateFilter)
      search.addEventListener('keydown', event => {
        if (event.isComposing || event.key !== 'Escape' || !search.value) return
        event.stopPropagation()
        event.preventDefault()
        search.value = ''
        updateFilter()
      })
      function choose(key, on) {
        if (on) selected.add(key)
        else selected.delete(key)
      }
      function sync() {
        count.textContent = t('Выбрано · {count} из {total}', { count: selected.size, total: available.length })
        preview.disabled = !selected.size
        all.disabled = displayed.disabled = !found.length
        clear.disabled = !selected.size
        const outside = selected.size - found.reduce((n, item) => n + Number(selected.has(item.key)), 0)
        if (outside) count.textContent += ' · ' + t('Вне фильтра · {n}', { n: outside })
        all.dataset.npHint = all.lastChild.textContent = searchable
          ? t('Все найденные · {n}', { n: found.length })
          : selected.size && selected.size === available.length ? t('Снять выбор') : t('Выбрать все')
        for (const [key, check] of checks) check.checked = selected.has(key)
      }
      let focus
      for (const [kind, caption, glyph] of groups) {
        const rows = items.filter(item => item.kind === kind)
        if (!rows.length) continue
        const section = el('section', '', line(icon(glyph), head(t(caption)), span('rn-muted', rows.length)))
        section.dataset.changesKind = kind
        for (const item of rows) {
          const { key, excluded } = item
          const check = marked(input('', 'checkbox'), 'select')
          check.disabled = excluded
          check.setAttribute('aria-label', t('Выбрать для копии · {name}', { name: title(item) }))
          check.addEventListener('change', () => {
            if (busy || excluded || !body.contains(check) || !refresh()) return
            choose(key, check.checked)
            sync()
          })
          checks.set(key, check)
          const details = control('details', '', '', () => detail(item))
          details.append(box('', el('strong', '', title(item)), span('rn-muted', item.author, ' · ', sourceLabel(item)),
            excluded && span('rn-sc-tag', t('Исключено из экспорта'))),
            span('rn-sc-delta', item.kind !== 'entity' && span('', valueText(item.before), ' → '),
              span('rn-good', valueText(item.after))), icon('next', 16))
          if (focusKey === key) focus = details
          const row = box('rn-sc-row', !away && check, details)
          row.dataset.changeKey = key
          const text = [title(item), item.author, sourceLabel(item), item.source, item.id, item.field].join(' ').toLocaleLowerCase()
          rowsByKey.set(key, { row, text })
          section.append(row)
        }
        catalog.append(section)
      }
      if (searchable) filter()
      sync()
      if (!items.length) catalog.append(note(away ? t('Пока нет правок.')
        : t('Пока нет правок. Измените параметр правил или сохраните объект как шаблон.')))
      const save = templates.length > 0 && control('capture', t('Сохранить как шаблон'), 'plus', () => capture())
      const checkpointBox = checkpointRow()
      const history = events.length > 0 && control('history', t('История правок'), 'book', historyPage, 'rn-flat')
      page('list', away ? note(t('В вылазке можно менять библиотеку генераторов. Для остальных действий вернитесь к кампании.'))
        : line(save, reload(items.length > 0), items.length > 0 && box('rn-sc-choice', count, !searchable && all, preview)),
      !away && items.length > 0 && note(t('Галочки действуют для одной копии. Откройте правку, чтобы отменить её или исключить из экспорта.')),
      searchable && search, searchable && !away && box('rn-sc-choice rn-sc-bulk', displayed, all, clear),
      searchable && matches, catalog, history && line(history), checkpointBox)
      if (searchable) catalog.scrollTop = catalogTop
      if (focus && !focus.closest('[hidden]')) {
        focus.focus({ preventScroll: true })
        focus.scrollIntoView({ block: 'nearest' })
      }
    }

    function detail(item) {
      const { id, field, key, kind, after, excluded } = item
      const exclude = control('exclude', excluded ? t('Вернуть в экспорт') : t('Исключить из экспорта'),
        excluded ? 'plus' : 'minus', () => mutate('changes.exclude', { key, excluded: !excluded },
          excluded ? t('Правка снова доступна для экспорта.') : t('Правка остаётся в игре и исключена из экспорта.')))
      const undo = control('undo', t('Отменить правку'), 'back', () => confirmUndo(item))
      const editable = !away || kind === 'library'
      page('detail', line(back(() => list(key)), head(title(item))),
        box('rn-sc-meta', pair(t('Источник'), sourceLabel(item)), pair(t('Автор правки'), item.author),
          id && pair(t('ID объекта'), id), field && pair(t('Поле'), field)),
        comparison(item), dependencies(item.assetIds, kind === 'entity' ? { [id]: after } : {}),
        warnings(item.warnings),
        kind === 'library' && note(t('Библиотека учитывается целиком. В пакет попадут только новые и изменённые шаблоны.')),
        editable && note(t('Исключение сохраняется в партии. Правка продолжит действовать в игре.')),
        editable && line(exclude, undo))
    }

    function confirmUndo(item) {
      const goBack = control('back', t('Отмена'), 'back', () => detail(item))
      const confirm = control('confirm-undo', t('Подтвердить отмену'), 'check', () =>
        mutate('changes.undo', { key: item.key }, t('Правка отменена.')), 'rn-primary')
      const help = item.kind === 'entity' ? t('Шаблон исчезнет из пакета. Объект в игре останется на месте.')
        : item.kind === 'library' ? t('Восстановится вся исходная библиотека. Созданные за столом шаблоны будут убраны.')
          : t('Вернётся значение до правки. Уже нанесённый урон и прошедшие события сохранятся.')
      page('undo', head(t('Отменить правку «{name}»?', { name: title(item) })),
        box('rn-sc-caution', help), comparison(item), line(goBack, confirm))
    }

    function capture(id) {
      const target = templates.find(item => item.id === id)
      if (id !== undefined && !target) {
        list()
        return notify(t('Объект недоступен. Выберите другой объект.'), true)
      }
      const choice = marked(select([['', t('Выберите объект')], ...templates.map(row =>
        [row.id, row.label + ' · ' + row.id])], id), 'template')
      choice.disabled = !!target
      const name = marked(input(), 'label')
      name.maxLength = 256
      const confirm = control('confirm-capture', t('Сохранить как шаблон'), 'check', () => {
        const label = name.value.trim()
        mutate('changes.capture', { id: choice.value, ...(label && { label }) }, t('Шаблон добавлен в изменения ГМа.'))
      }, 'rn-primary')
      function change() {
        name.value = ''
        name.placeholder = templates.find(item => item.id === choice.value)?.label ?? ''
        confirm.disabled = !choice.value
      }
      change()
      choice.addEventListener('change', change)
      page('capture', line(back(), head(t('Сохранить как шаблон'))),
        note(t('В шаблон войдут исходные открытые данные и явные правки ведущего. Позиция, урон и временные состояния останутся в партии.')),
        target ? label(t('Объект кампании'), choice) : optionFinder(choice, 'object', t('Объект кампании'),
          label(t('Объект кампании'), choice)), label(t('Название шаблона, если нужно'), name),
        note(t('Новая фигура на карте не появится. Перед экспортом проверьте связи и поля шаблона.')), line(confirm))
      ;(target ? name : choice).focus()
    }

    function exportPanel(selection) {
      const name = marked(input('', 'text', t('Автоматически')), 'name')
      name.maxLength = 256
      const priority = marked(input(0, 'number'), 'priority')
      priority.min = -2147483648
      priority.max = 2147483647
      priority.step = 1
      const policy = marked(select([['fluid', t('Сохранить независимые правки · fluid')],
        ['atomic', t('Применять только целиком · atomic')]]), 'policy')
      const fields = el('details', 'rn-sc-data', el('summary', '', t('Настройки экспорта .nppack')),
        box('rn-sc-header', label(t('Название пакета'), name), label(t('Приоритет'), priority)),
        label(t('Если другая правка победит'), policy),
        note(t('У копии будет новый ID. Эти настройки действуют при подключении пакета в другом проекте.')))
      const save = control('export', t('Экспортировать .nppack'), 'save', () => {
        if (!priority.checkValidity()) {
          fields.open = true
          priority.focus()
          return notify(t('Введите целое число от −2147483648 до 2147483647.'), true)
        }
        const payload = { ...selection }
        if (name.value.trim()) payload.name = name.value.trim()
        if (priority.valueAsNumber) payload.priority = priority.valueAsNumber
        if (policy.value !== 'fluid') payload.conflict_policy = policy.value
        run('changes.export', payload, result => {
          if (!result.ok) return notify(t('Экспорт отменён.'))
          page('exported', line(icon('check'), head(api.web ? t('Пакет передан для скачивания.') : t('Пакет сохранён.'))),
            note(t('В отдельном NP Maker откройте нужный проект, выберите «Пакеты» → «Импортировать» и укажите сохранённый .nppack.')),
            line(back()))
        })
      }, 'rn-primary')
      // The Web bridge can expose an options object with joinPort.
      const maker = !api.web && control('maker', t('Открыть в Maker'), 'edit', () =>
        run('changes.open', selection, result => notify(result.ok
          ? t('Проверьте предложенные правки в Maker.') : t('Открытие отменено.'))))
      return box('rn-sc-export', fields, line(save, maker))
    }

    function review(keys, data) {
      const { items: names, warnings: messages, entities, generators, ui, assetIds } = data
      if (!Array.isArray(names) || names.length !== keys.length || !entities || !Array.isArray(generators) ||
          !Array.isArray(messages) || !Array.isArray(assetIds)) return notify(t('Не удалось проверить состав копии. Обновите список.'), true)
      const chosen = el('ul', 'rn-sc-items')
      const picked = new Map(items.map(item => [item.key, item]))
      for (const [index, name] of names.entries()) {
        const item = picked.get(keys[index])
        chosen.append(el('li', '', item?.kind === 'library' && name === item.label ? title(item) : name))
      }
      const request = client && control('request', t('Запросить копию'), 'send', () =>
        run('copy.request', { kind: 'pack', keys }, () => {
          page('requested', line(icon('send'), head(t('Запрос отправлен владельцу.'))),
            note(t('После одобрения заберите пакет в «В сети» → «Материалы комнаты».')),
            note(t('Чтобы использовать .nppack, откройте проект в отдельном NP Maker и выберите «Пакеты» → «Импортировать».')),
            line(back(), control('room', t('В сети'), 'group', () => room(), 'rn-primary')))
        }), 'rn-primary')
      const empty = !Object.keys(entities).length && !generators.length
      page('preview', line(back(), head(t('Состав копии · .nppack'))),
        box('rn-sc-caution', el('strong', '', t('Проверьте секреты перед передачей.')),
          span('', t('Просмотрите значения, тексты и изображения. Журнал и текущее состояние мира останутся в партии.'))),
        warnings(messages), chosen, dependencies(assetIds, entities, generators),
        contents(t('Данные для переноса'), { entities, ui, generators }),
        empty ? note(t('В выбранных правках нет данных для переноса.')) :
          client ? line(request, note(t('Копию выдаёт владелец комнаты.'))) : exportPanel({ keys, revision }))
    }

    show('changes', t('Изменения ГМа'), root)
    setLive(refresh)
    // On replacement Runner can remove the overlay contents before live().
    // Scrub the detached subtree even if an exchange is still awaiting the host.
    const layer = root.closest('.rn-overlay')
    if (layer) {
      observer = new MutationObserver(current)
      observer.observe(layer, { childList: true })
    }
    return load(undefined, captureId)
  }

  return { open: () => start(), capture: id => start(id) }
}
