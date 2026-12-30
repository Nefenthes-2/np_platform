import { entries, move, record } from './model.js'
import { typeChoices, typeLabel } from './type-choices.js'
import {
  badge, button, confirmEdit, dialog, el, heading, hint, input, labeled, mini, recordRow, row, select, stack,
} from './ui.js'
import { commitDataType, dataTypeRows } from './data-type-model.js'

const labels = {
  enums: { id: 'enum', add: 'Список выбора', create: 'Новый список выбора', item: 'вариант', rows: 'Варианты' },
  structs: { id: 'struct', add: 'Структура', create: 'Новая структура', item: 'поле', rows: 'Поля' },
}

function shortName(text) {
  if (text.length <= 38) return text
  const chars = Array.from(text)
  return chars.slice(0, 25).join('') + '…' + chars.slice(-9).join('')
}

function nameInput(value, placeholder) {
  const control = input(value, placeholder)
  const update = () => { control.dataset.npHint = control.value }
  control.addEventListener('input', update)
  update()
  return control
}

function tag(node, key) {
  node.dataset.maker = key
  return node
}

// Выбор известного типа не должен переписывать исходные пробелы или сложную запись коллекции.
function fieldType(choices, original = 'Number') {
  const key = original.replace(/\s/g, '')
  const control = select(choices, key, false)
  if (control.selectedIndex < 0)
    control.add(new Option('Из проекта · ' + (key || 'тип не задан'), key, false, true))
  const update = () => { control.dataset.npHint = control.selectedOptions[0]?.textContent || '' }
  control.onchange = update
  update()
  return { control, read: () => control.value === key ? original : control.value }
}

function memberList(source, kind, initial) {
  const spec = labels[kind]
  const structure = kind === 'structs'
  const choices = structure && typeChoices(source)
  if (structure && !choices.some(([key]) => key === 'Null')) choices.push(['Null', typeLabel('Null')])
  const list = stack()
  const items = []
  const add = tag(button('Добавить ' + spec.item, 'plus', () => {
    const item = make({})
    items.push(item)
    render(item.name)
  }), 'data-type-add-row')

  function render(focus) {
    items.forEach((item, index) => {
      const n = index + 1
      item.node.dataset.typeRow = index
      item.index.textContent = n
      item.name.setAttribute('aria-label', (structure ? 'Имя поля ' : 'Вариант ') + n)
      if (structure) item.type.control.setAttribute('aria-label', 'Тип поля ' + n)
      item.up.disabled = index === 0
      item.down.disabled = n === items.length
    })
    list.replaceChildren(...items.map(item => item.node))
    if (focus) {
      list.dispatchEvent(new Event('input', { bubbles: true }))
      focus.focus()
    }
  }

  function make(value) {
    const name = nameInput(value.name, structure ? 'Например, высота' : 'Например, Утро')
    const type = structure && fieldType(choices, value.type)
    const index = badge('')
    function shift(delta) {
      move(items, items.indexOf(item), delta)
      render(item.name)
    }
    const up = tag(mini('Переместить выше', 'up', () => shift(-1)), 'data-type-up')
    const down = tag(mini('Переместить ниже', 'down', () => shift(1)), 'data-type-down')
    const remove = tag(mini('Удалить ' + spec.item, 'trash', () => {
      const at = items.indexOf(item)
      items.splice(at, 1)
      render((items[at] ?? items.at(-1))?.name ?? add)
    }), 'data-type-remove-row')
    const node = row(index, name, type && type.control, up, down, remove)
    const item = { node, name, type, index, up, down }
    return item
  }

  for (const value of initial) items.push(make(value))
  render()
  return {
    node: stack(heading(spec.rows, add), list),
    read: () => items.map(({ name, type }) => structure
      ? { name: name.value, type: type.read() } : { name: name.value }),
  }
}

async function apply(ctx, modal, body, change) {
  body.inert = true
  try {
    const result = await commitDataType(ctx, change, () => modal.open)
    if (result === false) return false
    modal.addEventListener('close', () => {
      const id = labels[change.kind].id
      const entry = [...ctx.root.querySelectorAll('[data-type-kind]')].find(node =>
        node.dataset.typeKind === id && node.dataset.typeName === change.name?.trim())
      const target = entry?.querySelector('.mk-item') ?? ctx.root.querySelector('[data-maker="add-' + id + '"]')
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'nearest' })
    }, { once: true })
  } finally { body.inert = false }
}

function edit(ctx, kind, before, initial = [{}]) {
  const spec = labels[kind]
  const fresh = before === undefined
  const name = nameInput(before, kind === 'enums' ? 'Например, ВремяСуток' : 'Например, Координаты')
  const members = memberList(ctx.source, kind, initial)
  const body = stack(labeled('Имя типа', name, 'Начните с буквы или подчёркивания. Дальше можно использовать и цифры.'),
    hint(kind === 'enums' ? 'Каждое поле хранит один вариант. Например, в формуле можно написать ВремяСуток.Утро.' :
      'Вложенные поля читаются через точку. Структуру записывают целиком. Ссылки на сущности задавайте в связях.'),
    members.node,
    !fresh && hint('Переименование не обновит формулы и значения в других разделах.' +
      (kind === 'structs' ? ' Если структура уже используется, новое поле можно сделать необязательным.' : '')))
  const modal = dialog(ctx, fresh ? spec.create : spec.add, body,
    () => apply(ctx, modal, body, { kind, before, name: name.value, rows: members.read() }),
    { cls: 'mk-wide', ok: fresh ? 'Добавить' : 'Применить', focus: name })
  modal.dataset.typeEditor = spec.id
}

function removeType(ctx, kind, before) {
  const body = stack(el('strong', '', before),
    hint('Удалится всё определение. Проверим, можно ли собрать проект без него.'))
  const modal = confirmEdit(ctx, kind === 'enums' ? 'Удалить список выбора?' : 'Удалить структуру?',
    body, 'Удалить', () => apply(ctx, modal, body, { kind, before, remove: true }))
}

export function dataTypeSection(ctx) {
  const items = [], actions = []
  for (const [kind, spec] of entries(labels)) {
    const table = ctx.source.rules[kind]
    const add = tag(button(spec.add, 'plus', () => edit(ctx, kind), 'mk-subtle'), 'add-' + spec.id)
    actions.push(add)
    if (table != null && !record(table)) {
      add.disabled = true
      items.push(hint('Проверьте раздел «' + kind + '» в NP Script.'))
      continue
    }
    for (const [name, value] of entries(table)) {
      const fields = dataTypeRows(kind, value)
      const preview = fields?.slice(0, 3).map(f => shortName(f.name)).join(', ')
      const detail = fields ? spec.add + ' · ' + (preview || 'Пока пусто') +
        (fields.length > 3 ? ' и ещё ' + (fields.length - 3) : '') : 'Проверьте описание в NP Script.'
      const remove = tag(mini('Удалить · ' + name, 'trash', () => removeType(ctx, kind, name)), 'data-type-remove')
      const item = recordRow(shortName(name), detail, kind === 'enums' ? 'select' : 'cube', () => edit(ctx, kind, name, fields), remove)
      item.dataset.typeKind = spec.id
      item.dataset.typeName = name
      const open = item.querySelector('.mk-item')
      open.dataset.npHint = fields ? [name, ...fields.slice(0, 3).map(f => f.name)].join(' · ') : name
      open.disabled = !fields
      items.push(item)
    }
  }
  return el('section', 'mk-section', heading('Типы данных', ...actions), items.length ? items :
    hint('Список ограничит выбор, например «День» или «Ночь». Структура объединит несколько полей в одно значение.'))
}
