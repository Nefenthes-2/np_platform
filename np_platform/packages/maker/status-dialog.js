import {
  copy, entries, fieldUI, fieldsOf, list, move, names, numeric, own, record, same, set,
} from './model.js'
import {
  box, button, confirmEdit, dialog, display, el, heading, hint, icon, input, labeled, mini,
  recordRow, row, select, span, stack,
} from './ui.js'
import {
  countValue, dependentMasks, editModifier, modifierFields, modifierOp, operations, priorityValue,
  removeStatus, statusRows, writeStatus,
} from './status-model.js'

const hooks = {
  on_apply: 'При наложении',
  on_tick: 'Каждый тик',
  on_expire: 'При снятии',
}
const repeats = {
  refresh: 'Обновить срок',
  add: 'Добавить уровни и обновить срок',
  ignore: 'Игнорировать повтор',
}
const knownKeys = ['duration', 'priority', 'maxStacks', 'reapply', 'modifiers', ...names(hooks)]
const tag = (node, id) => {
  node.dataset.maker = id
  return node
}

function summary(value) {
  if (!record(value)) return 'Проверьте описание в исходнике типа.'
  const first = list(value.modifiers)[0]
  const op = modifierOp(first)
  const amount = op && first[op]
  const effect = op && (typeof amount === 'number'
    ? ({ add: display(amount, true), mul: '×' + amount, override: '= ' + amount })[op]
    : 'по формуле')
  const detail = [
    own(value, 'duration') ? 'Тиков · ' + display(value.duration) : 'До снятия',
    op && display(first.field) + ' ' + effect,
    value.modifiers?.length > 1 && 'ещё ' + (value.modifiers.length - 1),
    typeof value.maxStacks === 'number' && value.maxStacks > 1 && 'до ' + value.maxStacks + ' ур.',
    ...names(hooks).filter(key => value[key] !== undefined).map(key => hooks[key].toLowerCase()),
    names(value.grants).length > 0 && 'выдаёт действия',
    names(value.triggers).length > 0 && 'триггеры',
  ]
  return detail.filter(Boolean).join(' · ')
}

function focusStatus(ctx, name) {
  const item = [...ctx.root.querySelectorAll('[data-status]')].find(n => n.dataset.status === name)
  const target = item?.querySelector('.mk-item') ?? ctx.root.querySelector('[data-maker="add-status"]')
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'nearest' })
}

function confirmRemoval(ctx, type, status) {
  const { name, owner, parent, value } = status
  const inherited = owner !== type
  const title = inherited ? 'Отключить статус у типа?' : parent ? 'Вернуть статус родителя?' : 'Удалить статус?'
  const note = inherited ? 'Определение у «' + owner + '» сохранится. Потомки «' + type + '» унаследуют отключение.' :
    parent ? 'Снова будет действовать описание от «' + parent + '».' :
      'Статус исчезнет и у потомков без собственного определения. Проверьте команды и начальные состояния.'
  const children = dependentMasks(ctx.source, type, status)
  const body = stack(el('strong', '', name + ' · ' + type), hint(note),
    children.length > 0 && hint('Лишние отметки отключения также будут удалены у типов «' + children.join('», «') + '».'))
  const run = () => ctx.edit('Статус · ' + type + ' · ' + name, s => removeStatus(s, type, name))
  const modal = value === null && parent
    ? dialog(ctx, title, body, run, { ok: 'Вернуть' })
    : confirmEdit(ctx, title, body, inherited ? 'Отключить' : parent ? 'Вернуть' : 'Удалить', run)
  modal.addEventListener('close', () => focusStatus(ctx, name), { once: true })
}

export function statusSection(ctx, type) {
  const statuses = statusRows(ctx.source, type)
  const add = tag(button('Статус', 'plus', () => statusDialog(ctx, type), 'mk-subtle'), 'add-status')
  const rows = [...statuses.values()].map(status => {
    const { name, value, owner, parent } = status
    const inherited = owner !== type
    const origin = inherited ? owner : parent
    const detail = value === null ? (parent ? 'Отключён · вернуть от ' + parent : 'Нет исходного статуса · убрать отметку') :
      [inherited && 'От ' + owner, parent && 'Вместо ' + parent, summary(value)].filter(Boolean).join(' · ')
    const remove = () => confirmRemoval(ctx, type, status)
    const open = () => statusDialog(ctx, type, status)
    const label = inherited ? 'Отключить у типа' : parent ? 'Вернуть от родителя' : 'Удалить статус'
    const node = recordRow(name, detail, value === null ? 'undo' : 'shield',
      value === null ? remove : record(value) ? open : ctx.rulesJSON,
      origin && mini('К типу ' + origin, 'right', () => ctx.go({ type: origin, field: null })),
      value !== null && tag(mini(label + ' · ' + name, inherited ? 'minus' : parent ? 'undo' : 'trash', remove),
        'status-remove'))
    node.dataset.status = name
    node.dataset.statusOwner = owner
    node.dataset.statusState = value === null ? 'disabled' : inherited ? 'inherited' : parent ? 'override' : 'own'
    return node
  })
  return el('section', 'mk-section mk-status-section', heading('Статусы', add),
    rows.length ? rows : hint('Временные изменения полей и команды при наложении, каждом тике и снятии.'))
}

// Keep optional properties absent and retain nonstandard draft values when
// another control is edited. In particular a missing duration is unlimited.
function scalar(label, control, old, read) {
  const initial = control.value
  return { node: labeled(label, control), control, read: () => control.value === initial ? old : read(control.value) }
}

function count(label, value, placeholder) {
  const control = input(typeof value === 'number' ? value : '', placeholder, 'number')
  control.min = 1
  control.step = 1
  return scalar(label, control, value, text => countValue(text, label))
}

let priorityList = 0
function priorityChoices(priorities) {
  const options = el('datalist')
  options.id = 'mk-status-priorities-' + ++priorityList
  for (const [key, value] of entries(priorities)) options.append(new Option(display(value), key))
  const control = (old, placeholder) => {
    const field = input(['string', 'number'].includes(typeof old) ? old : '', placeholder)
    if (options.childElementCount) field.setAttribute('list', options.id)
    return scalar('Приоритет', field, old, text => priorityValue(text, priorities))
  }
  return { options, control }
}

async function nested(ctx, trigger, scope, category, value, title, onApply) {
  trigger.disabled = true
  try {
    const open = category === 'effect' ? (await import('./effect-dialog.js')).openEffects :
      (await import('./formula-dialog.js')).openFormula
    // Inside a typed lambda strings are literals. Format the entire tree once
    // rather than parsing a nested literal as a line of source.
    const editable = category === 'effect' && value?.category === 'effect'
      ? await ctx.api.format(value) : value
    if (!trigger.closest('dialog')?.open) return
    trigger.disabled = false
    trigger.focus({ preventScroll: true })
    await open(ctx, {
      ...scope, value: copy(editable), category, title, params: { stacks: 'Number' }, grantedBy: null,
      ...(category === 'expression' && { expected: 'Number', allowRoll: false }),
      onApply(next) {
        if (same(next, editable) || !trigger.closest('dialog')?.open) return
        onApply(copy(next))
        trigger.dispatchEvent(new Event('input', { bubbles: true }))
      },
    })
  } catch (error) {
    const alert = trigger.closest('form')?.querySelector(':scope > .mk-alert')
    if (alert) alert.textContent = error.message
  } finally { trigger.disabled = false }
}

function modifierAmount(ctx, scope, initial) {
  let value = initial
  const amount = input('', 'Число', 'number')
  amount.setAttribute('aria-label', 'Значение')
  const sample = span('mk-status-preview')
  const edit = event => nested(ctx, event.currentTarget, scope, 'expression',
    amount.hidden ? value : amount.value === '' ? undefined : amount.valueAsNumber, 'Значение модификатора', next => {
      value = next
      render()
    })
  const build = tag(mini('Собрать формулу', 'formula', edit), 'status-formula')
  const change = button('', 'formula', edit, 'mk-status-formula')
  change.setAttribute('aria-label', 'Изменить формулу')
  change.append(sample)
  const number = mini('Задать число', 'numbers', () => {
    value = undefined
    render()
    amount.focus()
  })
  const node = box('mk-field', span('', 'Значение'), box('mk-status-amount', amount, build, change, number))
  function render() {
    const formula = value !== undefined && typeof value !== 'number'
    amount.hidden = build.hidden = formula
    amount.disabled = formula
    change.hidden = number.hidden = !formula
    if (!formula) {
      amount.value = value ?? ''
      return
    }
    const original = value
    sample.textContent = change.dataset.npHint = typeof value === 'string' ? value : 'Формула'
    // Formatting is a preview only. Never write it into the author's tree.
    if (record(value)) Promise.resolve().then(() => ctx.api.parse('expression', original))
      .then(({ tree }) => ctx.api.format({ category: 'expression', tree }))
      .then(text => { if (value === original) sample.textContent = change.dataset.npHint = text })
      .catch(() => { /* An unknown tree can still be kept verbatim. */ })
  }
  render()
  return { node, read: () => amount.hidden ? value : numeric(amount.value) }
}

function modifiers(ctx, scope, previous, priority) {
  const fields = modifierFields(scope.fields)
  const options = fields.map(key => {
    const label = fieldUI(ctx.source, scope.selfType, key).label
    return [key, typeof label === 'string' && label ?
      label.toLowerCase() === key.toLowerCase() ? label : label + ' · ' + key : key]
  })
  const rows = [], container = box('mk-status-modifiers')
  function render() {
    rows.forEach(({ node, up, down }, index) => {
      node.dataset.modifier = index
      up.disabled = index === 0
      down.disabled = index === rows.length - 1
    })
    container.replaceChildren(...rows.map(item => item.node))
  }
  function make(spec) {
    const node = box('mk-status-modifier')
    const shift = delta => {
      move(rows, rows.indexOf(item), delta)
      render()
      focus(item)
    }
    const up = mini('Модификатор выше', 'up', () => shift(-1))
    const down = mini('Модификатор ниже', 'down', () => shift(1))
    const remove = mini('Удалить модификатор', 'trash', () => {
      const index = rows.indexOf(item)
      rows.splice(index, 1)
      render()
      focus(rows[index] || rows.at(-1))
    })
    const item = { node, up, down, read: () => spec }
    const op = modifierOp(spec)
    if (op && typeof spec.field === 'string') {
      const field = select(options, spec.field)
      const operation = select(entries(operations), op)
      const amount = modifierAmount(ctx, scope, spec[op])
      const order = priority.control(spec.priority, 'Статуса')
      node.append(labeled('Поле', field), labeled('Операция', operation), amount.node, order.node)
      item.read = () => editModifier(spec, field.value, operation.value, amount.read(), order.read())
    } else {
      node.append(box('mk-status-unknown', 'Особый модификатор сохранится без изменений. Проверьте исходник типа.'))
    }
    node.append(row(up, down, remove))
    return item
  }
  function focus(item) {
    const control = item?.node.querySelector('select, button:enabled') || add
    control.focus({ preventScroll: true })
    control.scrollIntoView({ block: 'nearest' })
  }
  const add = tag(button('Модификатор', 'plus', () => {
    const next = make({ field: fields[0], add: 1 })
    rows.push(next)
    render()
    focus(next)
  }, 'mk-subtle'), 'add-status-modifier')
  const malformed = previous !== undefined && !Array.isArray(previous)
  add.disabled = malformed || !fields.length
  for (const spec of list(previous)) rows.push(make(spec))
  render()
  const note = malformed ? 'Список сохранится без изменений. Проверьте исходник типа.' :
    !fields.length ? 'Добавьте числовое поле или формулу. Константы для модификаторов недоступны.' :
      'Сначала действует меньший приоритет. При равенстве важен порядок строк. В формуле stacks — число уровней.'
  const node = el('section', 'mk-section', heading('Изменения полей', add), container, hint(note))
  return { node, read() {
    if (malformed || !rows.length && !list(previous).length) return previous
    return rows.length ? rows.map(item => item.read()) : undefined
  } }
}

function handler(ctx, scope, draft, key, label) {
  const node = box('mk-status-hook')
  node.dataset.hook = key
  const control = button('', '', event =>
    nested(ctx, event.currentTarget, scope, 'effect', draft[key], label, next => {
      if (Array.isArray(next) && !next.length && draft[key] === undefined) return
      set(draft, key, Array.isArray(next) && !next.length ? undefined : next)
      render()
    }), 'mk-status-hook-button')
  node.append(control)
  function render() {
    const value = draft[key]
    const commands = value?.category === 'effect' ? value.tree : value
    const known = value === undefined || Array.isArray(commands)
    const details = !known ? 'Сохранится в исходнике' : !commands?.length ? 'Добавить команды' :
      commands.length === 1 && typeof commands[0] === 'string' ? display(commands[0]) : 'Команд · ' + commands.length
    control.disabled = !known
    control.dataset.npHint = details
    control.replaceChildren(icon(commands?.length ? 'edit' : 'plus'),
      box('mk-status-hook-text', el('strong', '', label), el('small', '', details)))
  }
  render()
  return node
}

function statusDialog(ctx, type, status) {
  const { source } = ctx
  const scope = { fields: fieldsOf(source, ctx.inspection, type), selfType: type }
  const draft = copy(status?.value ?? {})
  const name = input(status?.name, 'Например, Стойка')
  name.readOnly = !!status
  name.required = !status
  const priorities = priorityChoices(source.rules.priorities)
  const duration = count('Длительность в тиках', draft.duration, 'До снятия')
  const limit = count('Максимум уровней', draft.maxStacks, '1')
  const order = priorities.control(draft.priority, '0')
  const repeat = scalar('Повторное наложение', select(entries(repeats), draft.reapply ?? 'refresh'),
    draft.reapply, value => value)
  const mods = modifiers(ctx, scope, draft.modifiers, priorities)
  const other = names(draft).filter(key => !knownKeys.includes(key))
  const inherited = status && status.owner !== type
  const body = stack(
    inherited && hint('Статус от «' + status.owner + '». Изменения создадут отдельное определение у «' + type + '».'),
    box('mk-status-settings', labeled('Имя статуса', name), duration.node, order.node, repeat.node, limit.node),
    priorities.options,
    mods.node,
    el('section', 'mk-section', heading('Команды статуса'),
      box('mk-status-hooks', entries(hooks).map(([key, title]) => handler(ctx, scope, draft, key, title)))),
    other.length > 0 && hint('В исходнике типа сохранятся дополнительные свойства — ' + other.join(', ') + '.'))
  const modal = dialog(ctx, status ? 'Статус · ' + type : 'Новый статус · ' + type, body, async () => {
    const key = name.value.trim()
    const next = copy(draft)
    set(next, 'duration', duration.read())
    set(next, 'priority', order.read())
    set(next, 'maxStacks', limit.read())
    set(next, 'reapply', repeat.read())
    set(next, 'modifiers', mods.read())
    // Repack only edited typed handlers. An untouched lambda, including its
    // key order, stays byte-for-byte identical in the draft.
    body.inert = true
    try {
      for (const hook of names(hooks)) {
        const old = status?.value[hook]
        if (old?.category !== 'effect' || !Array.isArray(next[hook])) continue
        const { tree } = await ctx.api.parse('effect', next[hook])
        if (!modal.open) return false
        next[hook] = { ...old, tree }
      }
    } finally { body.inert = false }
    ctx.edit('Статус · ' + key, s => writeStatus(s, type, key, next, !status))
    modal.addEventListener('close', () => focusStatus(ctx, key), { once: true })
  }, { cls: 'mk-wide mk-status-dialog', ok: status ? 'Применить' : 'Добавить', focus: status ? duration.control : name })
}
