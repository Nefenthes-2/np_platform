import { bindWorkshopName } from './workshop-rename.js'
import { accessForm } from './workshop-access.js'
import { suggestedName, workshopNames } from './workshop-names.js'
import { numberPreview, numberText } from './workshop-number.js'
import { t } from '../locale.js'
import { cellBox, gridSize } from '../../engine/grid.js'
import { box, button, el, fieldFinder, head, icon, input, label, note, optionFinder, select, span } from './widgets.js'
import { baseType, cellInside, formulaEdit, isMany, mapEdit, nameEdit, objectEdit, structured } from './workshop-model.js'

export function marked(node, name) {
  node.dataset.workshop = name
  return node
}

export const action = (name, text, glyph, click, cls, title) =>
  marked(button(text, glyph, click, cls, title), name)
export const line = (...nodes) => box('rn-ws-line', ...nodes)
export const caption = item => item.label && item.label !== item.id ? item.label + ' · ' + item.id : item.id

const yesNo = () => [['false', t('Нет')], ['true', t('Да')]]
const section = (glyph, title, ...extra) => box('rn-ws-section', icon(glyph, 16), span('', title), ...extra)
const warning = text => box('rn-ws-warning', icon('info'), span('', text))

function check(name, title, checked, glyph) {
  const node = marked(input('', 'checkbox'), name)
  node.checked = !!checked
  return { node: el('label', 'rn-ws-check', node, glyph && icon(glyph, 16), title), field: node }
}

function number(name, value, min, max) {
  const control = marked(input(value, 'number'), name)
  control.min = min
  control.max = max
  control.step = 1
  return control
}

function choices(field, value, optional) {
  const entries = (field.options ?? []).map(item => [item.id, caption(item)])
  const current = entries.some(([id]) => id === value) ? value : ''
  entries.unshift(['', optional ? t('Нет значения') : t('Выберите…')])
  return select(entries, current)
}

// List relations preserve order and repeated targets. A Set uses the same
// picker but reports a duplicate before sending an invalid preview.
function related(field) {
  const rows = box('rn-ws-stack')
  const add = action('add-target', t('Добавить связь'), 'plus', () => append('').focus())
  const none = field.type.endsWith('?') ? check('null', t('Нет значения'), field.value == null) : null
  const update = () => {
    rows.hidden = !!none?.field.checked
    add.disabled = rows.hidden || !field.options?.length
  }
  function append(value) {
    const target = marked(choices(field, value, false), 'target')
    target.setAttribute('aria-label', field.label || field.name)
    const remove = action('remove-target', '', 'minus', () => {
      row.remove()
      add.focus()
    }, 'rn-flat', t('Убрать связь'))
    const row = line(optionFinder(target, 'target', field.label || field.name), remove)
    rows.append(row)
    return target
  }
  for (const id of Array.isArray(field.value) ? field.value : []) append(id)
  if (none) none.field.onchange = update
  update()
  return {
    node: box('rn-ws-stack', rows, line(add, none?.node)),
    read: () => none?.field.checked ? null : Array.from(rows.children, row => row.querySelector('select').value),
  }
}

function fieldTitle(field) {
  const title = field.label || field.name
  return span('rn-ws-field-title', field.relation && icon('link', 15), span('', title),
    field.required && span('rn-ws-required', '*'),
    span('rn-muted', [title !== field.name && field.name, field.type].filter(Boolean).join(' · ')))
}

function editField(field) {
  const type = baseType(field), value = field.value
  const wrapper = box('rn-ws-field')
  wrapper.dataset.field = field.name
  let control, none, read
  if (isMany(field)) {
    const many = related(field)
    wrapper.append(fieldTitle(field), many.node)
    read = many.read
  } else {
    if (field.relation || field.options?.length) {
      control = choices(field, value, !field.required)
    } else if (type === 'Boolean') {
      const pairs = yesNo()
      if (!field.required || value == null) pairs.unshift(['', field.required ? t('Выберите…') : t('Нет значения')])
      control = select(pairs, String(value ?? ''))
    } else if (type === 'Number') {
      control = input(numberText(value))
    } else if (structured(field)) {
      control = el('textarea', 'rn-ws-code')
      control.rows = 3
      control.placeholder = 'JSON'
      control.spellcheck = false
      control.value = value == null ? '' : JSON.stringify(value)
    } else {
      if (typeof value === 'string' && /[\r\n]/.test(value)) {
        control = el('textarea')
        control.rows = 3
        control.value = value
      } else control = input(value ?? '')
      // An empty string and an absent optional string have different meanings.
      if (type === 'String' && field.type.endsWith('?')) {
        none = check('null', t('Нет значения'), value == null)
        none.field.onchange = () => { control.disabled = none.field.checked }
        none.field.onchange()
      }
    }
    marked(control, 'field')
    control.dataset.field = field.name
    control.setAttribute('aria-label', field.label || field.name)
    if (field.required) control.setAttribute('aria-required', 'true')
    wrapper.append(optionFinder(control, field.name, field.label || field.name, label(fieldTitle(field), control)))
    if (type === 'Number' && control.tagName === 'INPUT') {
      wrapper.append(numberPreview(control, () => [field], { optional: !field.required && value == null || field.type === 'Number?' }).node)
    }
    if (none) wrapper.append(none.node)
    read = () => none?.field.checked ? null : control.value
  }
  if (field.relation && !field.options?.length) wrapper.append(note(t('Нет подходящих объектов.')))
  return { node: wrapper, read }
}

function customFields(saved = []) {
  const rows = box('rn-ws-stack')
  const add = action('add-field', t('Добавить поле'), 'plus', () => append().focus())
  const entries = new Map()
  let filter
  function append(field) {
    const name = marked(input(field?.name ?? '', 'text', t('Имя поля')), 'custom-name')
    const type = marked(select([['Number', t('Число')], ['String', t('Текст')], ['Boolean', t('Да / нет')]],
      field?.type ?? 'Number'), 'custom-type')
    const slot = box('rn-ws-value')
    // Keep a draft per type so switching back does not erase the old value.
    const values = new Map([['Number', '0'], ['String', ''], ['Boolean', 'false']])
    const before = field?.type === 'Number' ? field.value : 0
    if (field) values.set(field.type, field.type === 'Number' ? numberText(before) : String(field.value))
    let active, read
    const render = () => {
      if (read) values.set(active, read())
      active = type.value
      const raw = values.get(active)
      let value
      if (active === 'Boolean') value = select(yesNo(), raw)
      else if (active === 'Number') value = input(raw)
      else {
        value = el('textarea')
        value.rows = /[\r\n]/.test(raw) ? 3 : 1
        value.value = raw
      }
      marked(value, 'custom-value')
      // A textarea normalises line endings, even before the user edits it.
      const initial = value.value
      read = () => value.value === initial ? raw : value.value
      slot.replaceChildren(label(t('Значение'), value))
      if (active === 'Number') {
        const preview = numberPreview(value, () => [{ value: before }])
        if (raw !== numberText(before)) preview.show()
        slot.append(preview.node)
      }
    }
    render()
    type.onchange = render
    const remove = action('remove-field', '', 'minus', () => {
      entries.delete(row)
      row.remove()
      filter.refresh()
      add.focus()
    }, 'rn-flat', t('Убрать поле'))
    name.oninput = () => {
      remove.dataset.npHint = name.value.trim() ? t('Убрать поле «{name}»', { name: name.value.trim() }) : t('Убрать поле')
      remove.setAttribute('aria-label', remove.dataset.npHint)
    }
    name.oninput()
    const row = box('rn-ws-custom', label(t('Имя поля'), name), label(t('Тип'), type), slot, remove)
    entries.set(row, () => ({ name: name.value, type: type.value, raw: read(), before }))
    rows.append(row)
    filter?.refresh(true)
    return name
  }
  for (const field of saved) append(field)
  filter = fieldFinder('custom', () => Array.from(entries, ([node, get]) => ({
    node, text: () => Object.values(get()).join(' '),
  })))
  return {
    node: box('rn-ws-stack', section('list', t('Свои поля'), add), filter.node, rows),
    read: () => Array.from(entries.values(), get => get()),
  }
}

function fieldSet(source, map, fillMissing) {
  const rows = source.fields.map(field => ({ field, ...editField(field) }))
  const missing = row => row.field.required && row.field.value == null
  if (fillMissing) rows.sort((a, b) => Number(missing(b)) - Number(missing(a)))
  const entries = rows.map(({ node, field, read }) => ({
    node, key: [field.label, field.name, field.type].join(' '),
    text: () => [read(), ...Array.from(node.querySelectorAll('option:checked'), item => item.text)].join(' '),
  }))
  const filter = fieldFinder('template', () => entries)
  const heading = section('list', t('Поля образца'))
  const node = box('rn-ws-stack', heading, filter.node, box('rn-ws-pair', ...rows.map(row => row.node)))
  let short = !!fillMissing
  const more = action('all-fields', '', null, () => {
    short = !short
    if (short) filter.refresh(true)
    refresh()
  }, 'rn-flat')
  if (fillMissing) {
    heading.append(more)
    for (const row of rows) {
      // Collapsing the optional rows must never discard an explicit edit.
      row.node.addEventListener('input', e => { if (e.target.type !== 'search') row.edited = true })
      row.node.addEventListener('change', e => { if (e.target.type !== 'search') row.edited = true })
      row.node.addEventListener('click', e => { if (e.target.closest('button')) row.edited = true })
    }
    filter.field.addEventListener('input', () => {
      if (filter.field.value && short) { short = false; refresh() }
    })
  }
  function refresh() {
    if (!fillMissing) return
    const visible = rows.filter(row => !row.node.hidden)
    const needed = visible.filter(missing)
    more.hidden = !needed.length || needed.length === visible.length
    more.textContent = short ? t('Все поля') : t('Только обязательные')
    more.setAttribute('aria-expanded', String(!short))
    for (const row of rows) {
      row.node.toggleAttribute('data-missing', missing(row))
      row.node.classList.toggle('rn-ws-optional', !!needed.length && short && !missing(row))
    }
  }
  return {
    node,
    place(on) {
      for (const row of rows) row.node.hidden = on && [map.x, map.y].includes(row.field.name)
      node.hidden = rows.every(row => row.node.hidden)
      refresh()
      filter.refresh()
    },
    read: () => new Map(rows.filter(row => !row.node.hidden && (row.edited || !row.node.classList.contains('rn-ws-optional')))
      .map(row => [row.field.name, row.read()])),
  }
}

export function objectForm({ data, options, target, source, draft, change, preview }) {
  const { nextId, map } = data
  const custom = !source && (draft.custom ??= customFields(target?.custom))
  const fields = source && fieldSet(source, map, !target && options.problem && options.source === source.id)
  const id = target?.id ?? nextId
  const suggested = target ? undefined : suggestedName(data.entities, source?.label)
  const name = marked(input(draft.label ?? target?.label ?? '', 'text', suggested || source?.label || id), 'label')
  const conceal = draft.conceal ??= new Map()
  const origin = source?.id ?? null
  const hidden = check('hidden', t('Скрыть от игроков'),
    conceal.get(origin) ?? !!(target?.hidden || source?.hidden), 'blind')
  if (target?.hidden) {
    hidden.field.disabled = true
    hidden.node.dataset.npHint = t('Сначала покажите заготовку на столе.')
    hidden.field.setAttribute('aria-description', hidden.node.dataset.npHint)
  }
  const participant = check('participant', t('Добавить в состав'), draft.participant ?? target?.participant, 'group')
  if (target?.participant) {
    participant.field.disabled = true
    participant.node.dataset.npHint = t('При замене участник остаётся в составе.')
    participant.field.setAttribute('aria-description', participant.node.dataset.npHint)
  }
  const assign = note(t('Управление выдаётся отдельно в меню «Ведущий» → «Назначить персонажей».'))
  participant.field.onchange = () => { assign.hidden = !participant.field.checked }
  participant.field.onchange()
  const cell = cellInside(map, options) ? options : target?.position
  const canPlace = !!(map && (!source || source.canPlace))
  const place = canPlace && check('place', t('На карте'), draft.place ?? cellInside(map, cell), 'map')
  const count = !target && number('count', draft.count ?? options.count ?? 1, 1, 64)
  const quantity = count && label(t('Экземпляров · 1–64'), count)
  const body = box('rn-ws-stack rn-ws-object',
    target && line(action('back-object', t('К объекту'), 'back', () => change('objects'), 'rn-flat'),
      span('rn-muted', t('ID сохранится'))),
    line(head(target ? t('Преобразовать объект') : t('Новый объект')), span('rn-ws-id', id)),
    label(t('Название объекта'), name))
  if (!source) {
    body.append(note(target?.custom?.length ? t('Измените значения, добавьте поля или уберите лишние кнопкой «−».')
      : target ? t('Добавьте свои поля или выберите образец для этого объекта.')
      : t('Можно оставить только имя. Без названия объект получит имя «{id}».', { id })))
    if (!target && !data.sources.length) body.append(note(t('Пока нет типов. Создайте пустой объект и сохраните его как шаблон во вкладке «Объекты».')))
  } else {
    const typeLabel = source.blank ? t('Пустой объект') : source.type
    body.append(line(icon('book', 16), span('rn-muted', source.label),
      typeLabel !== source.label && span('rn-good', typeLabel),
      source.kind === 'personal' && !target &&
        action('forget', t('Удалить шаблон'), 'minus', () => preview({ kind: 'forget', source: source.id }), 'rn-flat rn-push')))
    if (source.linked === true && !target?.position) {
      // This operation takes the author's whole group, bypassing this form.
      const together = () => preview({ kind: 'group', source: source.id, ...(target && { id: target.id }) })
      body.append(box('rn-ws-callout',
        action('linked-group', t('Вместе со связанными образцами'), 'link', together, 'rn-network'),
        note(t('Группа появится вне карты с исходными значениями, без настроек формы.')),
        target && note(t('Имя и поля заменятся. ID, участие в составе и скрытие заготовки сохранятся.'))))
    }
  }
  body.append(box('rn-ws-flags', hidden.node, participant.node, place && place.node), assign)
  if (quantity) {
    count.required = true
    body.append(quantity)
  }
  const bySource = draft.suggestions ??= new Map()
  const labels = bySource.has(origin) ? bySource.get(origin) : origin === options.source ? options.labels : undefined
  const picker = workshopNames(data.entities, name, source?.label, count, labels)
  body.append(picker.node)
  let x, y
  if (canPlace) {
    x = number('x', draft.x ?? cell?.x ?? 0, 0, map.width - 1)
    y = number('y', draft.y ?? cell?.y ?? 0, 0, map.height - 1)
    const axis = key => source?.fields.find(field => field.name === key)?.label || key
    const axes = box('rn-ws-pair', label(axis(map.x) + ' · 0–' + x.max, x), label(axis(map.y) + ' · 0–' + y.max, y))
    body.append(axes)
    place.field.onchange = () => {
      axes.hidden = !place.field.checked
      if (quantity) {
        quantity.hidden = place.field.checked
        count.disabled = quantity.hidden
        picker.refresh()
      }
      fields?.place(place.field.checked)
    }
    place.field.onchange()
  } else {
    if (map) body.append(note(t('Этот образец доступен только вне карты.')))
    if (fields) fields.place(false)
  }
  body.append((custom || fields).node)
  return {
    node: body,
    reason() {
      const field = source?.fields.find(f => f.required && f.relation && !isMany(f) && !f.options?.length)
      return field ? t('Для связи «{name}» нет подходящих объектов. Сначала создайте объект нужного типа.',
        { name: field.label || field.name }) : ''
    },
    keep() {
      conceal.set(origin, hidden.field.checked)
      bySource.set(origin, picker.snapshot())
      Object.assign(draft, { label: name.value, participant: participant.field.checked })
      if (count) draft.count = count.value
      if (place) Object.assign(draft, { x: x.value, y: y.value, place: place.field.checked })
    },
    read: () => objectEdit({ source, target, map }, {
      label: name.value.trim() || (suggested && suggested !== source?.label ? suggested : ''),
      labels: picker.read(), hidden: hidden.field.checked, participant: participant.field.checked,
      position: place && place.field.checked && { x: x.valueAsNumber, y: y.valueAsNumber },
      count: count && !count.disabled ? count.valueAsNumber : 1,
      fields: fields && fields.read(), custom: custom && custom.read(),
    }),
  }
}

export function entityForm({ entity, convert, inspect, access, refresh, rename }) {
  const panel = box('rn-ws-stack')
  const modes = new Map()
  const draft = { rename: entity.label, capture: entity.label }
  let kind, name, permissions, fetching = false, failure
  function showAccess() {
    panel.replaceChildren(permissions?.node ?? note(failure ?? t('Загружаем доступ…')))
    if (panel.isConnected) refresh()
  }
  async function loadAccess() {
    if (permissions || fetching) return
    fetching = true
    failure = null
    try {
      const row = await access(entity.id)
      if (!row || row.id !== entity.id || row.type !== entity.type)
        throw Error(t('Партия изменилась. Проверьте выбор заново.'))
      permissions = accessForm(row, refresh)
    } catch (reason) { failure = reason.message }
    finally {
      fetching = false
      if (kind === 'access') showAccess()
    }
  }
  function switchTo(next) {
    if (name) draft[kind] = name.value
    kind = next
    for (const [mode, button] of modes) button.setAttribute('aria-pressed', String(mode === kind))
    if (kind === 'access') {
      name = null
      loadAccess()
      showAccess()
      return
    }
    name = marked(input(draft[kind]), 'label')
    panel.replaceChildren(label(kind === 'rename' ? t('Новое название') : t('Название шаблона'), name),
      note(kind === 'rename' ? t('ID объекта и его связи сохранятся.')
        : t('Шаблон появится в разделе «Создать» среди ваших образцов.')))
    if (panel.isConnected) refresh?.()
  }
  if (entity.authored !== false && access)
    modes.set('access', action('access', t('Карточка и доступ'), 'eye', () => switchTo('access')))
  if (entity.authored !== false)
    modes.set('rename', action('rename', t('Переименовать'), 'edit', () => switchTo('rename')))
  if (entity.capturable)
    modes.set('capture', action('capture', t('Сохранить как шаблон'), 'save', () => switchTo('capture')))
  if (modes.size) switchTo(modes.has('rename') ? 'rename' : modes.keys().next().value)
  const position = entity.position ? entity.position.x + ', ' + entity.position.y : t('Вне карты')
  const title = bindWorkshopName(entity, rename, head(entity.label))
  const node = box('rn-ws-stack', line(title, span('rn-ws-id', entity.id)),
    line(span('rn-good', entity.blank ? t('Пустой объект') : entity.type),
      span('rn-muted', position), entity.hidden && span('rn-muted', t('Скрыт')),
      entity.participant && span('rn-muted', t('В составе'))),
    entity.blank && box('rn-ws-callout',
      action('convert', entity.custom?.length ? t('Изменить поля или тип') : t('Задать тип или добавить поля'), 'hammer', convert),
      note(t('Можно взять образец или добавить свои поля. ID останется прежним.'))),
    entity.authored === false && entity.capturable &&
      note(t('Копия кисти наследует доступ образца. Чтобы дать ей новое имя, сохраните её как шаблон.')),
    line(...modes.values()), panel, inspect && box('rn-ws-leaf',
      action('inspect', t('Открыть лист объекта'), 'list', inspect, 'rn-flat'),
      note(t('Значения полей меняются в листе объекта.'))))
  return { node,
    reason: () => kind === 'access' ? permissions?.reason() ?? failure ?? t('Загружаем доступ…') : '',
    read: kind && (() => kind === 'access' ? permissions?.read() : nameEdit(entity, kind, name.value)),
  }
}

const expressionBox = (title, text) => box('rn-ws-stack', span('rn-muted', title), el('pre', 'rn-ws-code', text))
export const formulaComparison = (formula, next) => box('rn-ws-stack',
  line(head(formula.label), span('rn-muted', formula.group)),
  expressionBox(t('Сейчас'), formula.expression), expressionBox(t('После применения'), next))

export function formulaForm(formula, drafts) {
  const editor = marked(el('textarea', 'rn-ws-code'), 'expression')
  editor.spellcheck = false
  editor.rows = 4
  editor.value = drafts.get(formula.id) ?? formula.expression
  const restore = action('restore', t('Вернуть исходное'), 'load', () => {
    editor.value = formula.original
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    editor.focus()
  })
  const sync = () => {
    restore.disabled = editor.value === formula.original
    if (editor.value === formula.expression) drafts.delete(formula.id)
    else drafts.set(formula.id, editor.value)
  }
  editor.oninput = sync
  sync()
  const node = box('rn-ws-stack',
    line(head(formula.label), span('rn-muted', formula.group)),
    warning(t('Формула изменит правила для всех участников. Проверьте расчёт до применения.')),
    expressionBox(t('Сейчас'), formula.expression),
    label(t('Новое выражение NP Script'), editor), line(restore,
      formula.original !== formula.expression && el('details', 'rn-ws-original',
        el('summary', '', t('Исходное выражение')), el('pre', 'rn-ws-code', formula.original))))
  return { node, read: () => formulaEdit(formula, editor.value) }
}

// Use the same cell geometry as the board, including the offset of odd rows.
function drawMap(canvas, map) {
  const ctx = canvas.getContext('2d')
  const bounds = gridSize(map, map.width, map.height)
  const scale = Math.min((canvas.width - 18) / bounds.width, (canvas.height - 18) / bounds.height)
  const colors = getComputedStyle(canvas)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.save()
  ctx.translate((canvas.width - bounds.width * scale) / 2, (canvas.height - bounds.height * scale) / 2)
  ctx.strokeStyle = colors.color
  ctx.fillStyle = colors.getPropertyValue('--surface')
  ctx.lineWidth = Math.min(1.7, scale / 6)
  ctx.beginPath()
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const cell = cellBox(map, { x, y }, scale)
      const { x: left, y: top, width: w, height: h } = cell
      if (map.grid === 'square') ctx.rect(left, top, w, h)
      else {
        ctx.moveTo(left + w / 2, top)
        ctx.lineTo(left + w, top + h / 4)
        ctx.lineTo(left + w, top + 3 * h / 4)
        ctx.lineTo(left + w / 2, top + h)
        ctx.lineTo(left, top + 3 * h / 4)
        ctx.lineTo(left, top + h / 4)
        ctx.closePath()
      }
    }
  }
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

export function mapForm(grids) {
  const width = number('width', 24, 2, 128), height = number('height', 16, 2, 96)
  const grid = marked(select(grids.map(id => [id, id === 'square' ? t('Квадраты') : t('Шестиугольники')]),
    grids.includes('square') ? 'square' : grids[0]), 'grid')
  const read = () => mapEdit(grids, width.valueAsNumber, height.valueAsNumber, grid.value)
  const canvas = marked(el('canvas'), 'map-picture')
  canvas.width = 800
  canvas.height = 480
  canvas.setAttribute('aria-hidden', 'true')
  const size = span('rn-good')
  size.setAttribute('role', 'status')
  const redraw = () => {
    let map
    try { map = read() } catch (error) {
      size.textContent = error.message
      canvas.hidden = true
      return
    }
    canvas.hidden = false
    size.textContent = map.width + ' × ' + map.height + ' · ' + t('Клеток · {n}', { n: map.width * map.height })
    drawMap(canvas, map)
  }
  const presets = [[12, 8], [24, 16], [48, 32]].map(([w, h]) =>
    action('size', w + ' × ' + h, '', () => {
      width.value = w
      height.value = h
      redraw()
    }))
  const form = box('rn-ws-stack', head(t('Первая карта')),
    note(t('На новой карте пока нет фигур. Для размещения выберите образец с координатами.')),
    label(t('Сетка'), grid), box('rn-ws-pair', label(t('Ширина · 2–128'), width), label(t('Высота · 2–96'), height)),
    line(...presets))
  form.addEventListener('input', redraw)
  const node = box('rn-ws-map', form, box('rn-ws-chart', canvas, size))
  return { node, read, mounted: redraw }
}
