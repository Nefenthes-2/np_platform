import { check, entries, identifier, list, own, record, same } from './model.js'
import { collectionItem, collectionOperators, makeCollection, validCollection } from './formula-collections.js'

// Undefined is an unfilled slot in this dialog only. Null is an actual NP Script value.
const primitive = { Number: 'Число', String: 'Текст', Boolean: 'Да / нет', Null: 'Пусто' }
export function typeLabel(type) {
  if (typeof type !== 'string' || !type || type === 'Any') return 'Любой тип'
  if (type.endsWith('?')) return typeLabel(type.slice(0, -1)) + ' или пусто'
  if (collectionItem(type)) return (type.startsWith('Set') ? 'Множество' : 'Список') + ' · ' + typeLabel(collectionItem(type))
  return own(primitive, type) ? primitive[type] : type
}

// Enum constants use a dotted variable path. A quoted "Режим.Занят"
// is intentionally a different node, even when it looks the same.
export function enumChoices(source) {
  const choices = new Map()
  for (const [type, variants] of entries(source?.rules?.enums)) {
    for (const label of list(variants)) {
      if (typeof label !== 'string') continue
      try { identifier(type); identifier(label) } catch { continue } // Unfinished declaration.
      const path = type + '.' + label
      choices.set(path, { path, label, type, group: 'Перечисление · ' + type, enumeration: true })
    }
  }
  return choices
}

export function formulaOperators(source, inspection) {
  const ops = new Map()
  function add(key, label, group, roles, inputs, result, extra = {}) {
    ops.set(key, { key, label, group, roles, inputs, result, min: roles.length, ...extra })
  }
  const numbers = ['Number', 'Number']
  const operands = ['Слева', 'Справа']
  for (const [key, label] of [['+', '+  Сложить'], ['-', '−  Вычесть'], ['*', '×  Умножить'],
    ['/', '÷  Разделить'], ['%', 'Остаток']]) {
    add(key, label, 'math', operands, numbers, 'Number', { family: 'math', many: key === '+' || key === '*' })
  }
  add('negative', 'Сменить знак', 'math', ['Значение'], ['Number'], 'Number', { operator: '-' })
  for (const [key, label] of [['==', '=  Равно'], ['!=', '≠  Не равно'], ['>', '>  Больше'],
    ['<', '<  Меньше'], ['>=', '≥  Не меньше'], ['<=', '≤  Не больше']]) {
    add(key, label, 'compare', operands, key === '==' || key === '!=' ? [] : numbers, 'Boolean',
      { family: 'compare' })
  }
  for (const [key, label] of [['and', 'Все условия'], ['or', 'Любое условие']]) {
    add(key, label, 'logic', ['Условие 1', 'Условие 2'], ['Boolean', 'Boolean'], 'Boolean',
      { family: 'join', many: true, extend: 'Ещё условие' })
  }
  add('not', 'Не', 'logic', ['Условие'], ['Boolean'], 'Boolean')
  add('if', 'Если → то → иначе', 'logic', ['Если', 'То', 'Иначе'], ['Boolean'], undefined)
  for (const [key, label] of [['min', 'Минимум'], ['max', 'Максимум']]) {
    add(key, label, 'math', ['Число 1', 'Число 2'], numbers, 'Number',
      { family: 'range', min: 1, many: true, extend: 'Ещё число' })
  }
  for (const [key, label] of [['round', 'Округлить'], ['floor', 'Округлить вниз'], ['ceil', 'Округлить вверх'],
    ['trunc', 'Целая часть'], ['abs', 'Модуль']]) {
    add(key, label, 'math', ['Значение'], ['Number'], 'Number', { family: 'unary' })
  }
  add('clamp', 'В границах', 'math', ['Число', 'Нижняя граница', 'Верхняя граница'],
    ['Number', 'Number', 'Number'], 'Number')
  for (const op of collectionOperators) ops.set(op.key, op)
  // Indexing and field access after a selector also parse as get. Keeping the
  // operands visible lets authors reach sort_by(...)[0].скорость in Заслон.
  add('get', 'По номеру или ключу', 'access', ['Источник', 'Номер или ключ'], [])
  add('has', 'Содержит', 'access', ['Набор', 'Элемент или ключ'], [], 'Boolean')
  // Project functions are positional. Never sort dictionary keys, including inherited project data.
  const functions = inspection?.schema?.functions ?? source?.rules?.functions
  for (const [name, def] of entries(functions)) {
    if (!record(def) || def.category === 'effect' || own(def, 'do') || name === 'var' || name === 'roll') continue
    const params = entries(def.params)
    add('call:' + name, name, 'project', params.map(([k]) => k), params.map(([, type]) => type),
      def.returns || (own(def, 'when') ? 'Boolean' : undefined), { operator: name })
  }
  return ops
}

export function makeOperation(op, first, scope) {
  if (op.group === 'collections') return makeCollection(op, first, scope)
  const args = op.roles.map(() => undefined)
  if (first !== undefined) {
    check(args.length > 0, 'У этой функции нет аргументов.')
    args[0] = first
  }
  return { [op.operator || op.key]: args }
}

export function diceText(count, sides, bonus) {
  check(Number.isInteger(count) && count >= 1 && count <= 100, 'Выберите от 1 до 100 кубиков.')
  check(Number.isSafeInteger(sides) && sides >= 1, 'Число граней должно быть положительным целым.')
  check(Number.isSafeInteger(bonus), 'Поправка к броску должна быть целым числом.')
  return count + 'd' + sides + (bonus > 0 ? '+' + bonus : bonus || '')
}

export function diceValues(value) {
  const match = typeof value === 'string' && /^(\d*)[dD](\d+)([+-]\d+)?$/.exec(value)
  if (!match) return
  const values = [Number(match[1] || 1), Number(match[2]), Number(match[3] || 0)]
  try { diceText(...values); return values } catch { return }
}

export function branchKey(path) {
  return path.length ? path.join('.') : 'root'
}

export function replaceBranch(tree, path, next) {
  if (!path.length) return next
  const [index, ...tail] = path
  const key = Object.keys(tree)[0]
  const args = tree[key].slice()
  args[index] = replaceBranch(args[index], tail, next)
  return { [key]: args }
}

// Only flag conclusive conflicts. The compiler resolves inheritance, enums,
// null guards, collection types and fragments the visual editor doesn't own.
function incompatible(expected, actual) {
  if (typeof expected !== 'string' || typeof actual !== 'string' || !expected || !actual) return false
  if (expected === 'Any' || actual === 'Any') return false
  if (actual === 'Null') return !expected.endsWith('?') && expected !== 'Null'
  const wanted = expected.replace(/\?$/, '')
  const got = actual.replace(/\?$/, '')
  if (wanted === got || wanted === 'Any' || got === 'Any') return false
  return ['Number', 'Boolean'].includes(wanted) || ['Number', 'Boolean'].includes(got)
}

function literal(value) {
  if (value === undefined) return { kind: 'slot', title: 'Выбрать значение' }
  if (value === null) return { kind: 'null', title: 'Пусто', type: 'Null' }
  if (typeof value === 'number') return { kind: 'number', title: String(value), type: 'Number' }
  if (typeof value === 'boolean') return { kind: 'boolean', title: value ? 'Да' : 'Нет', type: 'Boolean' }
  if (typeof value === 'string') return { kind: 'text', title: '«' + value + '»', type: 'String' }
}

export function describeFormula(tree, ops, fields, expected, allowRoll = true, rootScope) {
  const list = [], byKey = new Map()
  function visit(value, path, role, want, scope) {
    const node = { value, path, role, expected: want, key: branchKey(path), children: [], scope }
    list.push(node)
    byKey.set(node.key, node)
    const scalar = literal(value)
    const keys = record(value) ? Object.keys(value) : []
    const key = keys.length === 1 ? keys[0] : undefined
    const args = key === undefined ? undefined : value[key]
    const standard = key === '-' && args?.length === 1 ? ops.get('negative') : ops.get(key)
    const op = standard && (standard.operator || standard.key) === key ? standard : ops.get('call:' + key)
    if (scalar) Object.assign(node, scalar)
    else if (key === 'var' && typeof args === 'string') {
      const field = fields.get(args) ?? scope?.fields.get(args)
      Object.assign(node, { kind: 'field', type: field?.type, title: field?.label || args, field })
    } else if (key === 'roll' && Array.isArray(args) && args.length === 1 && diceValues(args[0])) {
      Object.assign(node, { kind: 'dice', type: 'Number', title: 'Бросок · ' + args[0] })
    } else if (op?.group === 'collections' && validCollection(op, args)) {
      const type = op.result ?? scope?.typeOf(value)
      Object.assign(node, { kind: 'collection', op, type, title: op.label })
      const source = visit(args[0], path.concat(0), op.roles[0], undefined, scope)
      source.collectionInput = true
      node.children.push(source)
      const input = source.type || scope?.typeOf(args[0])
      node.itemType = collectionItem(input) || 'Any'
      if (input && input !== 'Any' && !collectionItem(input))
        source.error = 'Для операции «' + op.label + '» нужен список или множество.'
      if (args.length === 2) {
        const [name, body] = args[1].lambda
        let inner
        try { inner = scope?.bind(name, node.itemType) }
        catch (error) { node.error = error.message }
        const result = op.bodyType || collectionItem(want)
        const child = visit(body, path.concat(1, 1), op.roles[1] + ' · ' + name, result, inner ?? scope)
        // The intermediate lambda is structural. Its name is edited on the parent.
        child.parentKey = node.key
        node.children.push(child)
      } else if (key === 'sum' && !['Number', 'Any'].includes(node.itemType)) {
        node.error = 'Укажите, какое число складывать для каждого элемента.'
      }
    } else if (op && Array.isArray(args) && args.length >= op.min &&
        (op.many || args.length === op.roles.length || key === 'get' && args.length === 3)) {
      const type = key === 'get' ? scope?.typeOf(value) : op.result
      Object.assign(node, { kind: 'operation', op, type, title: op.label })
      node.children = args.map((arg, i) => {
        const name = op.roles[i] || (key === 'get' ? 'Если нет' :
          (op.family === 'join' ? 'Условие ' : 'Число ') + (i + 1))
        const type = key === 'if' && i ? want : op.inputs[i] || (op.many ? op.inputs[0] : undefined)
        return visit(arg, path.concat(i), name, type, scope)
      })
      if (key === 'if') {
        const [, yes, no] = node.children
        if (yes.type === no.type) node.type = yes.type
        else if (yes.type !== 'Null' && no.type !== 'Null' && incompatible(yes.type, no.type))
          node.error = 'Варианты «То» и «Иначе» должны возвращать совместимые значения.'
      }
      if (key === '==' || key === '!=') {
        const [left, right] = node.children
        // Rank choices by the other operand without treating this as a
        // required type. A nullable link can still be compared with null.
        if (left.type !== 'Null') right.preferred = left.type
        if (right.type !== 'Null') left.preferred = right.type
        if (left.type !== 'Null' && right.type !== 'Null' && incompatible(left.type, right.type))
          node.error = 'Сравнивайте значения совместимых типов.'
      }
    } else {
      node.kind = 'opaque'
      node.title = key ? 'NP Script · ' + key : 'Фрагмент NP Script'
    }
    if (incompatible(want, node.type))
      node.error = role + ' · нужно значение типа «' + typeLabel(want) + '», получено «' + typeLabel(node.type) + '».'
    if (node.kind === 'dice' && !allowRoll)
      node.error = 'Бросок доступен только в значении команды. Для условия сначала сохраните результат в переменной.'
    return node
  }
  visit(tree, [], 'Результат', expected, rootScope)
  return { list, byKey, slots: list.filter(n => n.kind === 'slot'), problem: list.find(n => n.error) }
}

// Local snapshots share unchanged branches. A complete editing session is
// committed to the outer form only by its explicit Apply callback.
export class FormulaDraft {
  constructor(tree) {
    this.initial = tree
    this.tree = tree
    this.selected = 'root'
    this.past = []
    this.future = []
  }
  get changed() { return !same(this.tree, this.initial) }
  replace(path, value, selection = path, group) {
    const next = replaceBranch(this.tree, path, value)
    if (same(next, this.tree)) return false
    if (!group || this.group !== group) {
      this.past.push({ tree: this.tree, selected: branchKey(path) })
      if (this.past.length > 80) this.past.shift()
    }
    this.tree = next
    this.selected = branchKey(selection)
    this.group = group
    this.future.length = 0
    return true
  }
  undo(redo = false) {
    const step = (redo ? this.future : this.past).pop()
    if (!step) return
    const target = redo ? this.past : this.future
    target.push({ tree: this.tree, selected: this.selected })
    Object.assign(this, step)
    this.group = null
  }
}
