import {
  active, area, badge, box, button, el, hint, input, labeled, mini, row, select, stack,
} from './ui.js'
import { diceText, diceValues, typeLabel } from './formula-tree.js'
import { collectionItem, collectionOperators, makeCollection, renameItem } from './formula-collections.js'

export function command(name, label, glyph, run, cls = '') {
  const b = button(label, glyph, run, cls)
  b.dataset.formula = name
  return b
}

export function palette({ ops, fields, enums, node, wrap, choose, useOp, allowRoll }) {
  const values = box('mk-fx-grid')
  if (!wrap) {
    for (const [kind, name, glyph] of [
      ['field', 'Поле / параметр', 'link'], ['number', 'Число', 'numbers'], ['text', 'Текст', 'book'],
      ['boolean', 'Да / нет', 'check'], ['null', 'Пусто', 'erase'], ['enum', 'Перечисление', 'flag'],
      ['dice', 'Бросок', 'dice'],
    ]) {
      if (kind === 'dice' && !allowRoll) continue
      if (kind === 'field' && !fields.size || kind === 'enum' && !enums.size) continue
      const b = command(kind, name, glyph, () => choose(kind))
      if (kind === 'dice') b.dataset.npHint = 'Только в командах действия'
      values.append(b)
    }
  }
  const tabs = row(), actions = box('mk-fx-grid')
  const operators = [...ops.values()].filter(op => !wrap || op.roles.length)
  const groups = [['math', 'Счёт'], ['logic', 'Условия'], ['collections', 'Наборы'], ['project', 'Из правил']]
  function show(group) {
    for (const control of tabs.children) active(control, control.dataset.formula === group)
    actions.classList.toggle('mk-fx-functions', group === 'project')
    const visible = operators.filter(op => op.group === group || group === 'logic' && op.group === 'compare' ||
      group === 'collections' && op.group === 'access')
    actions.replaceChildren(...visible.map(op => {
      const b = button(op.label, '', () => useOp(op))
      b.dataset.formulaOp = op.key
      if (op.help) b.dataset.npHint = op.help
      if (op.group === 'project') {
        b.dataset.npHint = op.label + '(' + op.roles.join(', ') + ')'
        b.append(el('small', '', op.roles.join(' · ') || 'Без параметров'))
      }
      return b
    }))
  }
  for (const [key, name] of groups) {
    if (operators.some(op => op.group === key))
      tabs.append(command(key, name, '', () => show(key), 'mk-subtle'))
  }
  if (node.collectionInput || wrap && collectionItem(node.type)) show('collections')
  else show(node.expected === 'Boolean' || wrap && node.type === 'Boolean' ? 'logic' : 'math')
  return stack(!wrap && values, tabs, actions)
}

function fieldHint(field) {
  if (field.enumeration) return field.path
  return [field.group, field.path].filter(Boolean).join(' · ')
}

export function fieldPicker(fields, selected, expected, pick, enumeration = false) {
  if (!fields.size) return hint('Доступных полей и параметров нет. Выберите значение или операцию.')
  const query = input('', 'Поиск по названию, типу или пути', 'search')
  query.setAttribute('aria-label', enumeration ? 'Найти вариант перечисления' : 'Найти поле или параметр')
  const results = box('mk-fx-fields')
  const choices = [...fields.values()].map(field => ({
    field, text: [field.label, field.path, field.group, field.type, typeLabel(field.type)].join(' ').toLowerCase(),
  }))
  const preferred = typeof expected === 'string' && expected.replace(/\?$/, '')
  if (preferred) choices.sort((a, b) => Number(b.field.type === preferred) - Number(a.field.type === preferred))
  const render = () => {
    const words = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean)
    const matches = choices.filter(entry => words.every(w => entry.text.includes(w)))
    results.replaceChildren()
    const append = (start = 0) => {
      for (const { field } of matches.slice(start, start + 80)) {
        const node = active(button('', '', () => pick(field.path), 'mk-fx-field'), field.path === selected)
        node.dataset.formulaField = field.path
        if (enumeration) node.dataset.formulaEnum = field.path
        node.append(box('', el('strong', '', field.label || field.path), el('small', '', fieldHint(field))),
          badge(typeLabel(field.type)))
        node.dataset.npHint = fieldHint(field) + ' · ' + typeLabel(field.type)
        results.append(node)
      }
      if (matches.length > start + 80) {
        const more = button('Показать ещё', 'down', () => {
          more.remove()
          append(start + 80)
          results.children[start + 80]?.focus()
        })
        results.append(more)
      }
    }
    append()
    if (!matches.length) results.append(hint('Совпадений нет. Измените запрос.'))
    results.scrollTop = 0
  }
  query.oninput = render
  query.onkeydown = event => {
    if ((event.key === 'Enter' || event.key === 'ArrowDown') && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      results.querySelector('button')?.focus()
    }
  }
  render()
  return box('mk-fx-picker', query, results)
}

function rollEditor(node, write) {
  const settings = diceValues(node.value.roll[0])
  const inputs = settings.map((value, i) => {
    const control = input(value, '', 'number')
    control.step = 1
    control.required = true
    if (i !== 2) control.min = 1
    if (i === 0) control.max = 100
    return control
  })
  const note = hint('')
  function update() {
    try {
      const values = inputs.map(control => control.valueAsNumber)
      const notation = diceText(...values)
      const original = values.every((n, i) => n === settings[i])
      const value = original ? node.value : { roll: [notation] }
      note.className = 'mk-ok'
      note.textContent = 'Бросок · ' + value.roll[0]
      write(value)
    } catch (error) {
      note.className = 'mk-alert'
      note.textContent = error.message
      write(undefined)
    }
  }
  inputs.forEach(control => { control.oninput = update })
  note.textContent = 'Бросок · ' + node.value.roll[0]
  return stack(box('mk-fx-grid', ...inputs.map((control, i) =>
    labeled(['Кубики', 'Грани', 'Поправка'][i], control))), note,
  hint('Бросок доступен только внутри команд действия. Кубики бросаются в партии.'))
}

export function valueEditor(node, write, pick) {
  const { kind, value, field } = node
  if (kind === 'number') {
    const number = input(value, '', 'number')
    number.required = true
    number.oninput = () => write(Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : undefined)
    return labeled('Число', number)
  }
  if (kind === 'text') {
    const text = area(value, 3)
    text.className = ''
    const initial = text.value
    text.oninput = () => write(text.value === initial ? value : text.value)
    return labeled('Текст', text, 'Кавычки добавятся автоматически. Пустая строка сохраняется как текст.')
  }
  if (kind === 'boolean') {
    const control = select([['true', 'Да'], ['false', 'Нет']], String(value))
    control.onchange = () => write(control.value === 'true')
    return labeled('Логическое значение', control)
  }
  if (kind === 'null') return hint('Пусто · отсутствие значения или ссылки.')
  if (kind === 'dice') return rollEditor(node, write)
  if (kind === 'field') return stack(
    el('strong', '', node.title), el('code', 'mk-fx-code', value.var),
    field ? hint(field.group) : hint('Этого пути нет в списке. Текущая ссылка сохранится.'),
    !!field?.guards?.length && hint('Сначала проверьте, что ссылки заполнены · ' + field.guards.join(', ')),
    row(command('choose-field', field?.enumeration ? 'Другой вариант' : 'Другое поле', 'link', pick)))
  return stack(hint('Этот фрагмент сохранится целиком. Его можно вложить в операцию или заменить.'),
    el('pre', 'mk-tree', JSON.stringify(value, null, 2)))
}

// Both the source expression and the per-item branch use the same outline.
// A direct list/set choice is the short path for action parameters and fields.
export function collectionEditor(node, { current, put, rename, selectBranch }) {
  const { op, scope, children: [source, body] } = node
  const args = () => current().value[op.key]
  const kind = select(collectionOperators.map(op => [op.key, op.label]), op.key)
  kind.dataset.formula = 'collection-op'
  kind.onchange = () => {
    const next = collectionOperators.find(item => item.key === kind.value)
    put(makeCollection(next, args()[0], scope, args()[1]))
  }
  const sources = [...scope.fields.values()].filter(field => collectionItem(field.type))
  const empty = source.kind !== 'slot' ? 'Формула · ' + source.title :
    sources.length ? 'Выберите список или множество' : 'Задайте набор формулой'
  const choices = sources.map(field => [field.path, field.path + ' · ' + typeLabel(collectionItem(field.type))])
  const value = sources.some(f => f.path === source.value?.var) ? source.value.var : ''
  const list = select([['', empty], ...choices], value)
  list.disabled = !sources.length
  list.options[0].disabled = true
  list.dataset.formula = 'collection-source'
  list.dataset.npHint = list.selectedOptions[0].text
  list.onchange = () => put(makeCollection(op, { var: list.value }, scope, args()[1]))
  const expression = command('collection-expression', 'Формула набора', 'formula', () => selectBranch(source.key))
  const sourceRow = box('mk-fx-pair', labeled('Набор', list), expression)
  const controls = stack(labeled('Операция', kind), hint(op.help), sourceRow)
  controls.classList.add('mk-fx-collection')
  if (source.kind === 'slot') (list.disabled ? expression : list).dataset.fxFocus = ''
  if (!body) {
    controls.append(row(command('add-lambda', op.key === 'count' ? 'Считать по условию' : 'Число для каждого',
      'plus', () => put(makeCollection(op, args()[0], scope, null, true)))))
    return controls
  }
  const name = input(args()[1].lambda[0])
  name.dataset.formula = 'lambda-name'
  name.spellcheck = false
  if (body.kind === 'slot' && source.kind !== 'slot') name.dataset.fxFocus = ''
  const test = op.bodyType === 'Boolean'
  const open = command('lambda-body', test ? 'Условие для каждого' : 'Формула для каждого', 'right',
    () => selectBranch(body.key), 'mk-primary')
  const remove = op.optional && (op.key === 'count' || ['Number', 'Any'].includes(node.itemType)) &&
    command('remove-lambda', test ? 'Убрать условие' : 'Сложить сами числа', 'trash',
      () => put({ [op.key]: [args()[0]] }), 'mk-subtle')
  const note = hint('')
  const help = 'Тип элемента · ' + typeLabel(node.itemType) + '. Это имя видно только внутри этой ветки.'
  note.textContent = help
  note.setAttribute('aria-live', 'polite')
  name.oninput = () => {
    let message = ''
    try { rename(renameItem(node, name.value)) }
    catch (error) { message = error.message }
    name.setCustomValidity(message)
    name.setAttribute('aria-invalid', !!message)
    note.className = message ? 'mk-alert' : 'mk-hint'
    note.textContent = message || help
    kind.disabled = open.disabled = !!message
    list.disabled = !!message || !sources.length
    if (remove) remove.disabled = !!message
  }
  name.oninvalid = event => { event.preventDefault(); name.focus() }
  name.onkeydown = event => {
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      if (name.validity.valid) selectBranch(body.key)
    }
  }
  controls.append(box('mk-fx-pair', labeled('Имя элемента', name), open), row(note, remove))
  return controls
}

export function operationEditor(node, ops, { selectBranch, change, extend, remove }) {
  const { op, children } = node
  const siblings = [...ops.values()].filter(o => op.family && o.family === op.family &&
    (o.many || o.roles.length === children.length))
  const kind = siblings.length > 1 ? select(siblings.map(o => [o.key, o.label]), op.key) : null
  if (kind) kind.onchange = () => change(ops.get(kind.value))
  return stack(kind ? labeled('Операция', kind) : el('strong', '', op.label),
    ...children.map((child, i) => {
      const edit = button('', 'right', () => selectBranch(child.key), 'mk-fx-operand')
      edit.dataset.formulaChild = i
      edit.dataset.npHint = [child.role, child.field?.group, child.title].filter(Boolean).join(' · ')
      edit.append(el('span', '', child.role), el('strong', '', child.title))
      return row(edit, op.extend && children.length > op.min &&
        mini('Убрать · ' + child.role, 'trash', () => remove(i)))
    }),
    op.extend && row(command('extend', op.extend, 'plus', extend)))
}
