import { entries, get, move, own, record } from './model.js'
import { categoryOf, defaultResult, functionBody, kindOf, parametersOf, removeFunction, writeFunction } from './function-model.js'
import { expression } from './script-controls.js'
import { typeChoices, typeLabel } from './type-choices.js'
import {
  box, button, confirmEdit, dialog, el, heading, hint, input, labeled, mini, recordRow, row, select, span, stack,
} from './ui.js'

function typedSelect(choices, current) {
  // Nested and explicitly spelled types such as EntityRef<T> remain selectable
  // even when a short list of common types would not include them.
  const known = choices.some(([type]) => type === current)
  const control = select(known ? choices : [...choices, [current, current + ' · из исходника']], current)
  const title = () => { control.dataset.npHint = control.selectedOptions[0]?.textContent || '' }
  control.addEventListener('change', title)
  title()
  return control
}

function parameterRows(source, previous, choices, editing) {
  const rows = []
  const list = box('mk-function-params')
  const note = hint('')
  const initial = entries(previous)
  function explain() {
    const changed = editing && (initial.length !== rows.length ||
      rows.some(({ name, choice }, i) => name.value.trim() !== initial[i][0] || choice.value !== initial[i][1]))
    note.textContent = changed ?
      'Состав или порядок изменился. Проверьте прежние вызовы — аргументы передаются по позиции.' :
      'Аргументы передаются по порядку. В формуле доступны параметры функции и их поля.'
    note.classList.toggle('mk-function-warning', !!changed)
  }
  function render(focus) {
    rows.forEach(({ node, number, up, down }, index) => {
      node.dataset.paramIndex = index
      number.textContent = index + 1
      up.disabled = index === 0
      down.disabled = index === rows.length - 1
    })
    list.replaceChildren(...rows.map(item => item.node))
    explain()
    focus?.focus()
  }
  function make(key = '', type = 'Number') {
    const name = input(key, 'Имя параметра')
    name.setAttribute('aria-label', 'Имя параметра')
    name.oninput = explain
    const choice = typedSelect(choices, type)
    choice.setAttribute('aria-label', 'Тип параметра')
    choice.onchange = explain
    const number = span('mk-muted')
    function shift(delta) {
      move(rows, rows.indexOf(item), delta)
      render(name)
    }
    const up = mini('Параметр выше', 'up', () => shift(-1))
    const down = mini('Параметр ниже', 'down', () => shift(1))
    const remove = mini('Удалить параметр', 'trash', () => {
      const index = rows.indexOf(item)
      rows.splice(index, 1)
      render((rows[index] || rows.at(-1))?.name || add)
    })
    const node = box('mk-function-param', number, name, choice, row(up, down, remove))
    const item = { node, number, name, choice, up, down }
    rows.push(item)
    return item
  }
  const add = button('Параметр', 'plus', () => render(make().name), 'mk-subtle')
  add.dataset.maker = 'add-function-param'
  for (const [key, type] of initial) make(key, type)
  render()
  return {
    node: el('section', 'mk-section', heading('Параметры', add), list, note),
    read: () => parametersOf(source, rows.map(item => [item.name.value, item.choice.value])),
  }
}

// The parent redraws the list on commit, replacing the original opener.
function refocus(ctx, modal, key) {
  modal.addEventListener('close', () => {
    const list = ctx.root.querySelector('dialog[open] .mk-function-section')
    if (!list) return
    const target = [...list.querySelectorAll('[data-function]')].find(n => n.dataset.function === key)
    const button = target?.querySelector('.mk-item') || list.querySelector('[data-maker="add-function"]')
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
  }, { once: true })
}

function functionDialog(ctx, before) {
  const { source } = ctx
  const current = before === undefined ? {} : get(source.rules.functions, before)
  const name = input(before, 'Например, ценаСоСкидкой')
  name.readOnly = before !== undefined
  name.required = true
  const choices = [...typeChoices(source, { entities: true }), ['Null', typeLabel('Null')]]
  const params = parameterRows(source, current.params, choices, before !== undefined)
  let kind = kindOf(current)
  const mode = select([['calc', 'Вычисление'], ['when', 'Условие']], kind)
  const result = typedSelect(choices, kind === 'calc' ? current.returns ?? 'Number' : 'Number')
  const fixed = typedSelect(choices, 'Boolean')
  fixed.disabled = true
  const resultSlot = box('')
  const formulaSlot = box('')
  const returns = () => kind === 'when' ? 'Boolean' : result.value
  // A project function has no implicit actor, grant owner or random input.
  // Read the current argument order whenever the visual editor is opened.
  const scope = () => ({
    selfType: '', fields: undefined, grantedBy: null, params: params.read(),
    expected: returns(), allowRoll: false,
  })
  let formula
  function show(body) {
    const predicate = kind === 'when'
    resultSlot.replaceChildren(labeled('Тип результата', predicate ? fixed : result))
    formula = expression(ctx, predicate ? 'Условие функции' : 'Формула функции', body,
      categoryOf(kind), undefined, {
        scope, placeholder: predicate ? 'Например, запас > 0' : 'Например, цена - скидка',
        blank: 'Соберите выражение кнопкой ниже или введите NP Script.',
      })
    formulaSlot.replaceChildren(formula.node)
  }
  mode.onchange = () => {
    try {
      const body = functionBody(formula.read(), kind, mode.value)
      kind = mode.value
      show(body)
    } catch (error) {
      mode.value = kind
      formula.report(error)
    }
  }
  show(current[kind])
  const body = stack(box('mk-function-signature', labeled('Имя функции', name),
    labeled('Вид функции', mode), resultSlot), params.node, formulaSlot)
  const modal = dialog(ctx, before ? 'Функция · ' + before : 'Новая функция', body, () => {
    const data = { name: name.value, kind, params: params.read(), result: returns(), body: formula.read() }
    ctx.edit('Функция · ' + name.value.trim(), s => writeFunction(s, before, data))
    refocus(ctx, modal, name.value.trim())
  }, { cls: 'mk-wide mk-function-dialog', ok: before ? 'Применить' : 'Добавить', focus: before ? mode : name })
}

function editable(fn) {
  return record(fn) && !(own(fn, 'calc') && own(fn, 'when')) &&
    (fn.params === undefined || record(fn.params) && entries(fn.params).every(([, t]) => typeof t === 'string')) &&
    (fn.returns == null || typeof fn.returns === 'string')
}

function signature(fn) {
  const args = entries(fn.params).map(([name, type]) => name + ' · ' + typeLabel(type))
  const kind = kindOf(fn)
  const result = typeLabel(fn.returns ?? defaultResult(kind))
  return (args.join(', ') || 'Без параметров') + ' → ' + (kind === 'when' ? 'условие' : result)
}

export function functionSection(ctx) {
  const functions = ctx.source.rules.functions
  const add = button('Функция', 'plus', () => functionDialog(ctx), 'mk-subtle')
  add.dataset.maker = 'add-function'
  add.disabled = functions !== undefined && !record(functions)
  const items = entries(functions).map(([name, fn]) => {
    const remove = mini('Удалить функцию · ' + name, 'trash', () => {
      const body = stack(el('strong', '', name),
        hint('Вызовы останутся в формулах. Замените их перед запуском кампании.'))
      const modal = confirmEdit(ctx, 'Удалить функцию?', body, 'Удалить', () => {
        ctx.edit('Удалена функция · ' + name, s => removeFunction(s, name))
        refocus(ctx, modal)
      })
    })
    remove.dataset.maker = 'function-remove'
    const valid = editable(fn)
    const node = recordRow(name, valid ? signature(fn) : 'Проверьте описание в исходнике правил.',
      'formula', valid ? () => functionDialog(ctx, name) : ctx.rulesJSON, remove)
    if (!valid && !ctx.rulesJSON) node.querySelector('.mk-item').disabled = true
    node.dataset.function = name
    return node
  })
  return el('section', 'mk-section mk-function-section', heading('Функции', add), items,
    add.disabled ? hint('Проверьте раздел functions в исходнике правил.') :
      !items.length && hint('Вынесите общий расчёт или условие в функцию и вызывайте её из разных формул.'))
}
