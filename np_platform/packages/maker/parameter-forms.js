import {
  copy, entityLabel, fieldUI, get, list, move, record, set, valuesOf,
} from './model.js'
import {
  parameterFields, parameterLimit, parameterText, removeParameter, unusedParameters, writeParameter,
} from './parameters.js'
import { fieldAccess, writeVisibility } from './access.js'
import {
  area, badge, box, button, confirmEdit, dialog, display, el, heading, hint, input, labeled, mini,
  pair, recordRow, row, select, spacer, stack,
} from './ui.js'

const kinds = { Number: 'число', Boolean: 'да / нет', String: 'строка' }
const named = (label, key) => label && label !== key ? label + ' · ' + key : key
const caption = (source, entity, field) => fieldUI(source, entity?.type, field).label || field

function preview(ctx, item, entry) {
  const { source, inspection } = ctx
  const def = entry?.fields.get(item?.field)
  if (!def) return box('mk-alert', 'Проверьте сущность и поле.')
  const { id, field, label } = item
  const values = valuesOf(source, inspection, id, entry.entity)
  return box('mk-sample', row(el('strong', '', label || caption(source, entry.entity, field)), spacer(),
    badge(display(get(values, field)))), hint(entityLabel(source, id)),
    item.hint && el('p', 'mk-hint mk-parameter-hint', item.hint))
}

function focusRow(ctx, index, selector = '.mk-item') {
  const target = ctx.root.querySelector('[data-parameter="' + index + '"]')
  const control = target?.querySelector(selector + ':enabled') || target?.querySelector('.mk-item') ||
    ctx.root.querySelector('[data-maker="add-parameter"]')
  control?.focus({ preventScroll: true })
  control?.scrollIntoView({ block: 'nearest' })
}

// Build searchable labels once. Intersect the words with each entity/field
// pair so a query such as "ира силы" narrows both lists at the same time.
function parameterOptions(source, available) {
  return [...available].map(([id, { entity, fields }]) => {
    const name = named(entityLabel(source, id), id) + ' · ' + entity.type
    const options = [...fields].map(([key, def]) => {
      const label = named(caption(source, entity, key), key) + ' · ' + kinds[def.type]
      return [key, label, (name + ' ' + label).toLowerCase()]
    })
    return { id, name, options }
  })
}

export function parameterDialog(ctx, index, error) {
  const { source, inspection } = ctx
  const rows = list(source.campaign.ui?.parameters)
  const current = rows[index], editing = index !== undefined
  const available = unusedParameters(parameterFields(source, inspection), rows, index)
  const choices = parameterOptions(source, available)
  const searchable = choices.length > 12 || choices.some(item => item.options.length > 12)
  const search = input('', 'Поиск по названию, типу, ID или полю', 'search')
  search.setAttribute('aria-label', 'Поиск параметра')
  const label = input(current?.label ?? '')
  const count = rows.length + (editing ? 0 : 1)
  const position = input((index ?? rows.length) + 1, '', 'number')
  position.min = 1
  position.max = count
  position.step = 1
  position.required = true
  const note = area(current?.hint ?? '', 2)
  note.className = ''
  note.placeholder = 'Когда ведущему стоит менять это значение'
  // Preserve whitespace and original line endings in untouched imported strings.
  const initialLabel = label.value, initialHint = note.value
  const selectors = pair(), fieldBox = box(''), sample = box('mk-section')
  const permissions = new Map(), policy = box('mk-stack')
  let id, field, visibility
  const update = () => {
    if (id.disabled) {
      policy.hidden = true
      sample.replaceChildren(hint('Совпадений нет. Измените запрос или очистите поиск.'))
      label.placeholder = 'Подпись поля'
      return
    }
    const entry = available.get(id.value)
    const type = entry.entity.type
    const token = JSON.stringify([type, field.value])
    if (!permissions.has(token)) permissions.set(token, fieldAccess(source, type, field.value))
    if (visibility !== permissions.get(token)) {
      visibility = permissions.get(token)
      policy.replaceChildren(visibility.node,
        hint('Меняется доступ к полю у всех сущностей этого типа. Панель параметров остаётся у ведущего.'))
    }
    policy.hidden = false
    label.placeholder = caption(source, entry?.entity, field.value) || 'Подпись поля'
    sample.replaceChildren(hint('В начале партии'), preview(ctx,
      { id: id.value, field: field.value, label: label.value.trim(), hint: note.value.trim() }, entry))
  }
  const filter = () => {
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean)
    const matches = new Map(), entities = []
    for (const item of choices) {
      const fields = words.length ? item.options.filter(([, , text]) => words.every(w => text.includes(w))) : item.options
      if (!fields.length) continue
      matches.set(item.id, fields)
      entities.push([item.id, item.name])
    }
    const previous = matches.has(id?.value) ? id.value : !words.length ? current?.id : undefined
    id = select(entities, previous)
    id.disabled = id.options.length === 0
    const chooseEntity = () => {
      const options = matches.get(id.value) ?? []
      const preferred = options.some(([key]) => key === field?.value) ? field.value :
        !words.length && id.value === current?.id ? current.field : undefined
      field = select(options, preferred)
      field.disabled = field.options.length === 0
      field.onchange = update
      fieldBox.replaceChildren(labeled('Поле', field))
      update()
    }
    id.onchange = chooseEntity
    selectors.replaceChildren(labeled('Сущность', id), fieldBox)
    chooseEntity()
  }
  search.oninput = filter
  search.onkeydown = event => {
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      id.focus()
    }
  }
  label.oninput = note.oninput = update
  filter()
  const name = labeled('Подпись', label, 'По умолчанию используется подпись поля.')
  const body = stack(error && box('mk-alert', error.message),
    searchable && search, selectors,
    hint('В списке только свободные поля. Координаты фигур меняются на карте.'),
    count > 1 ? box('mk-parameter-name', name, labeled('Позиция', position, 'От 1 до ' + count)) : name,
    labeled('Подсказка', note, 'Необязательно, до ' + parameterText.hint + ' символов.'), policy, sample)
  const modal = dialog(ctx, editing ? 'Параметр № ' + (index + 1) : 'Новый параметр', body, () => {
    if (id.disabled && search.value) { search.focus(); return false }
    const next = record(current) ? copy(current) : {}
    next.id = id.value
    next.field = field.value
    if (initialLabel !== label.value || !initialLabel.trim()) set(next, 'label', label.value.trim() || undefined)
    if (initialHint !== note.value || !initialHint.trim()) set(next, 'hint', note.value.trim() || undefined)
    const target = position.valueAsNumber - 1
    const setting = visibility?.read()
    ctx.edit('Параметр · ' + next.id + ' · ' + next.field, s => {
      writeParameter(s, ctx.inspection, index, next, target)
      writeVisibility(s, next.field, setting, available.get(next.id).entity.type)
    })
    modal.addEventListener('close', () => focusRow(ctx, target), { once: true })
  }, { focus: searchable && !editing ? search : id, ok: editing ? 'Применить' : 'Добавить' })
}

export function parametersPage(ctx) {
  const { source, inspection } = ctx
  const parameters = source.campaign.ui?.parameters
  if (parameters !== undefined && !Array.isArray(parameters))
    return stack(heading('Параметры партии'), box('mk-alert', 'Проверьте список параметров в исходнике проекта.'),
      row(button('Открыть исходник', 'book', ctx.sourceJSON)))
  const rows = list(parameters)
  const available = parameterFields(source, inspection)
  const full = rows.length >= parameterLimit
  const more = !full && unusedParameters(available, rows).size > 0
  const add = button('Добавить параметр', 'plus', () => parameterDialog(ctx), 'mk-primary')
  add.dataset.maker = 'add-parameter'
  const controls = rows.map((item, index) => {
    const entry = available.get(item?.id)
    const name = item?.label || caption(source, entry?.entity, item?.field) || 'Нет поля'
    const title = (index + 1) + '. ' + name
    const detail = named(entityLabel(source, item?.id), item?.id || 'Нет сущности') + ' · ' + (item?.field || '—')
    const shift = delta => {
      const control = mini(delta < 0 ? 'Параметр выше' : 'Параметр ниже', delta < 0 ? 'up' : 'down', () => {
        ctx.edit('Порядок параметров', s => move(s.campaign.ui.parameters, index, delta))
        focusRow(ctx, index + delta, '[data-shift="' + delta + '"]')
      })
      control.dataset.shift = delta
      control.dataset.maker = 'parameter-shift-' + index + '-' + delta
      control.disabled = index + delta < 0 || index + delta >= rows.length
      return control
    }
    const remove = () => {
      const body = stack(el('strong', '', title), hint(detail), hint('Само поле и его значение сохранятся.'))
      const modal = confirmEdit(ctx, 'Удалить параметр?', body, 'Удалить', () => {
        ctx.edit('Удалён параметр · ' + name, s => removeParameter(s, index))
        modal.addEventListener('close', () => focusRow(ctx, Math.min(index, rows.length - 2)), { once: true })
      })
    }
    const node = recordRow(title, detail, 'settings', () => parameterDialog(ctx, index),
      shift(-1), shift(1), mini('Удалить параметр', 'trash', remove))
    node.dataset.parameter = index
    return node
  })
  return stack(heading('Параметры партии', badge(rows.length + ' / ' + parameterLimit), more && add),
    hint('Быстрый доступ к этим полям появится только у ведущего. В форме можно отдельно изменить видимость поля на листах.'),
    !available.size ? stack(hint('Добавьте сущность с изменяемым числом, строкой или логическим полем.'),
      row(button('К сущностям', 'people', () => ctx.go({ page: 'entities' })),
        button('К правилам', 'book', () => ctx.go({ page: 'rules' })))) :
      full ? hint('Список заполнен. Чтобы добавить поле, удалите один из параметров.') :
        !more && hint('Все доступные поля уже выбраны.'),
    controls)
}

export function parameterInspector(ctx) {
  const rows = list(ctx.source.campaign.ui?.parameters)
  const available = parameterFields(ctx.source, ctx.inspection)
  return stack(heading('У ведущего'), rows.length ? hint('Значения в начале партии') :
    hint('Выберите поле, чтобы увидеть его начальное значение и подсказку.'),
  rows.map(item => preview(ctx, item, available.get(item?.id))))
}
