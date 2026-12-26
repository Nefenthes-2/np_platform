import { get, own, record } from './model.js'
import {
  badge, box, button, confirmEdit, dialog, display, el, heading, hint, input, labeled, mini, pair, recordRow, stack,
} from './ui.js'
import { priorityEntries, priorityUses, readPriority, removePriority, writePriority } from './priority-model.js'

let listId = 0

export function priorityControl(ctx, caption, value) {
  const values = ctx.source.rules.priorities
  const choices = priorityEntries(ctx.source)
  const text = value == null ? '' : typeof value === 'string' ? value : display(value)
  const control = input(text, choices.length ? 'Число или имя' : 'По умолчанию')
  control.dataset.priorityControl = ''
  const initial = control.value
  const node = labeled(caption, control)
  const help = el('small')
  if (choices.length) {
    const list = el('datalist')
    list.id = 'mk-priority-options-' + ++listId
    for (const [name, number] of choices) list.append(new Option(display(number), name))
    control.setAttribute('list', list.id)
    node.append(list)
  }
  function describe() {
    const key = control.value.trim()
    help.textContent = own(values, key) ? 'Значение из общих правил · ' + display(get(values, key)) :
      'Меньшее число раньше. Пустое поле оставляет порядок по умолчанию.'
  }
  control.addEventListener('input', describe)
  node.append(help)
  describe()
  return {
    node, control,
    read: () => control.value === initial ? value : readPriority(control.value, values),
  }
}

function references(ctx, name, uses, blocked) {
  const items = uses.map(({ label, path }) => {
    const item = box('mk-sample', el('strong', '', label), hint(path))
    item.dataset.priorityPath = path
    return item
  })
  const note = blocked ? 'Сначала замените имя другим приоритетом или числом во всех перечисленных местах.' :
    'Здесь указаны прямые ссылки. Унаследованное значение меняется у родительского типа.'
  const body = stack(heading(name, badge(uses.length)), hint(note), items)
  dialog(ctx, blocked ? 'Приоритет пока нельзя удалить' : 'Где используется приоритет', body, null, { cls: 'mk-wide' })
}

function refocus(ctx, modal, key) {
  modal.addEventListener('close', () => {
    const section = ctx.root.querySelector('dialog[open] .mk-priority-section')
    if (!section) return
    const target = [...section.querySelectorAll('[data-priority]')].find(item => item.dataset.priority === key)
    const control = target?.querySelector('.mk-item') || section.querySelector('[data-maker="add-priority"]')
    control?.focus({ preventScroll: true })
    control?.scrollIntoView({ block: 'nearest' })
  }, { once: true })
}

function editPriority(ctx, before, uses = []) {
  const name = input(before, 'Например, усиление')
  name.readOnly = before !== undefined
  name.required = true
  const value = get(ctx.source.rules.priorities, before)
  const number = input(before === undefined ? '' : display(value), 'Например, -1,5')
  number.required = true
  const body = stack(pair(labeled('Имя приоритета', name), labeled('Значение приоритета', number)),
    hint('Меньшее число раньше. Допустимы отрицательные числа и дроби.'),
    uses.length > 0 && button('Где используется · ' + uses.length, 'eye', () => references(ctx, before, uses)))
  const modal = dialog(ctx, before === undefined ? 'Новый приоритет' : 'Изменить приоритет', body, () => {
    const key = name.value.trim()
    ctx.edit('Приоритет · ' + key, s => writePriority(s, before, key, number.value))
    refocus(ctx, modal, key)
  }, { ok: before === undefined ? 'Добавить' : 'Применить', focus: before === undefined ? name : number })
}

function confirmRemoval(ctx, name, uses) {
  if (uses.length) return references(ctx, name, uses, true)
  const modal = confirmEdit(ctx, 'Удалить приоритет?', stack(el('strong', '', name),
    hint('В правилах нет ссылок на это имя.')), 'Удалить', () => {
    ctx.edit('Удалён приоритет · ' + name, s => removePriority(s, name))
    refocus(ctx, modal)
  })
}

export function prioritySection(ctx) {
  const { source } = ctx
  const add = button('Приоритет', 'plus', () => editPriority(ctx), 'mk-subtle')
  add.dataset.maker = 'add-priority'
  add.disabled = source.rules.priorities !== undefined && !record(source.rules.priorities)
  const usages = priorityUses(source)
  const rows = priorityEntries(source).map(([name, value]) => {
    const uses = usages.get(name) || []
    const where = mini('Где используется · ' + name, 'eye', () => references(ctx, name, uses))
    where.dataset.maker = 'priority-uses'
    const remove = mini('Удалить приоритет · ' + name, uses.length ? 'lock' : 'trash',
      () => confirmRemoval(ctx, name, uses))
    remove.dataset.maker = 'priority-remove'
    const detail = uses.length ? 'Ссылок · ' + uses.length : 'Нет ссылок'
    const item = recordRow(name, detail, 'time', () => editPriority(ctx, name, uses),
      badge(display(value)), uses.length > 0 && where, remove)
    item.dataset.priority = name
    const text = [name, display(value), ...uses.map(u => u.label + ' ' + u.path)].join(' ').toLowerCase()
    return { item, text }
  })
  const search = input('', 'Приоритет, тип, триггер или статус', 'search')
  search.setAttribute('aria-label', 'Поиск по приоритетам и ссылкам')
  search.dataset.maker = 'priority-search'
  const empty = hint('Нет совпадений.')
  empty.hidden = true
  search.oninput = () => {
    const words = search.value.toLowerCase().trim().split(/\s+/)
    for (const { item, text } of rows) item.hidden = !words.every(word => text.includes(word))
    empty.hidden = rows.some(({ item }) => !item.hidden)
  }
  return el('section', 'mk-section mk-priority-section', heading('Приоритеты', add),
    hint(add.disabled ? 'Проверьте раздел priorities в исходнике правил.' :
      'Меньшее число раньше. Одно имя можно использовать в порядке хода, триггерах и статусах.'),
    rows.length > 1 && search, rows.map(({ item }) => item), empty)
}
