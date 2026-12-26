import { ancestry, check, fieldsOf, get, identifier, own, record } from './model.js'
import { scopeRoots, scopeStructure, typeName } from './scope-fields.js'

const number = new Set(['+', '-', '*', '/', '%', 'min', 'max', 'abs', 'round', 'trunc', 'ceil', 'floor',
  'clamp', 'roll', 'count', 'sum'])
const boolean = new Set(['==', '!=', '<', '>', '<=', '>=', 'not', 'and', 'or', 'has', 'all', 'any'])
const bare = type => type.replace(/\?$/, '')
const canonical = type => typeName(type) || 'Any'
const element = type => /^(?:List<|Set<|Map<String,)(.+)>$/.exec(bare(type))?.[1]

// Компилятор выбирает одну ветку для константы. Не исполняем функции или броски в редакторе.
function literalCondition(test) {
  if (typeof test === 'boolean') return test
  if (!record(test)) return
  const [op] = Object.keys(test)
  const pair = test[op]
  if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isFinite)) return
  const [left, right] = pair
  if (op === '<') return left < right
  if (op === '<=') return left <= right
  if (op === '>') return left > right
  if (op === '>=') return left >= right
}

// Вложенная форма получает свой словарь. Добавление следующей строки не меняет предыдущие.
export function localScope(ctx, options, name, type) {
  check(typeof name === 'string' && name.trim(), 'Укажите имя переменной.')
  check(!['true', 'false', 'null', 'constructor', 'prototype', '__proto__'].includes(name),
    'Имя «' + name + '» зарезервировано в NP Script.')
  identifier(name)
  check(!scopeRoots(ctx, options).some(root => root.path === name) && !own(options.params, name) &&
    !own(ctx.inspection?.schema?.enums, name) && !own(ctx.source?.rules?.enums, name),
    'Имя «' + name + '» уже занято. Выберите другое имя переменной.')
  return { ...options, params: { ...options.params, [name]: canonical(type) } }
}

// Это подсказка для редактора. Строка в разобранном дереве — литерал, а путь имеет вид { var: ... }.
// Окончательно проверяет операцию и её аргументы компилятор NP Script.
export function valueType(ctx, options, tree) {
  const { source = {}, inspection } = ctx
  const schema = inspection?.schema
  const rules = source.rules
  const hierarchy = schema?.types ? { rules: schema } : source
  const enums = schema?.enums ?? rules?.enums
  const structs = schema?.structs ?? rules?.structs
  const functions = schema?.functions ?? rules?.functions
  const fields = new Map()
  let roots
  let remaining = 4096

  function member(type, key) {
    const base = bare(type)
    const structure = scopeStructure(structs, base)
    if (structure) return canonical(get(structure, key))
    if (!own(schema?.types, base) && !own(rules?.types, base)) return 'Any'
    if (key === 'id') return 'String'
    if (!fields.has(base)) fields.set(base, fieldsOf(source, inspection, base))
    return canonical(get(fields.get(base), key)?.type)
  }

  function variable(path, scope) {
    if (typeof path !== 'string' || path.length > 16384) return 'Any'
    const [name, ...parts] = path.split('.')
    if (parts.length > 96) return 'Any'
    const variants = get(enums, name)
    if (Array.isArray(variants)) return parts.length === 1 && variants.includes(parts[0]) ? name : 'Any'
    if (own(scope.params, name)) return parts.reduce(member, canonical(scope.params[name]))
    roots ??= scopeRoots(ctx, options)
    const root = roots.find(item => item.path === name)
    if (!root) return 'Any'
    if (parts.length && own(root.fields, parts[0]))
      return parts.slice(1).reduce(member, canonical(root.fields[parts[0]]?.type))
    return parts.reduce(member, root.type)
  }

  function common(a, b) {
    if (a === b) return a
    if (a === 'Any' || b === 'Any') return 'Any'
    if (a === 'Null') return bare(b) + '?'
    if (b === 'Null') return bare(a) + '?'
    function accepts(to, from, depth = 0) {
      if (depth > 96) return false
      if (to === 'Any' || from === 'Any') return true
      if (from === 'Null') return to === 'Null' || to.endsWith('?')
      if (from.endsWith('?') && !to.endsWith('?')) return false
      if (bare(to) === bare(from)) return true
      if (own(enums, bare(to)) && bare(from) === 'String') return true
      if (element(to) && element(from) && to.split('<', 1)[0] === from.split('<', 1)[0])
        return accepts(element(to), element(from), depth + 1)
      return ancestry(hierarchy, bare(from)).includes(bare(to))
    }
    return accepts(a, b) ? a : accepts(b, a) ? b : 'Any'
  }

  // Уточняем только ссылку из выбранной ветки. Проверка не переходит в соседний блок do.
  function present(test, path, yes, depth = 0) {
    if (!path || !record(test) || depth > 96 || --remaining < 0) return false
    if (Array.isArray(test.not)) return present(test.not[0], path, !yes, depth + 1)
    const terms = test[yes ? 'and' : 'or']
    if (Array.isArray(terms)) return terms.some(term => present(term, path, yes, depth + 1))
    const pair = test[yes ? '!=' : '==']
    return Array.isArray(pair) && pair.length === 2 && pair.includes(null) && pair.some(x => x?.var === path)
  }

  function infer(node, scope, depth) {
    if (depth > 96 || --remaining < 0) return 'Any'
    if (node === null) return 'Null'
    if (typeof node === 'string') return 'String'
    if (typeof node === 'boolean') return 'Boolean'
    if (Number.isFinite(node)) return 'Number'
    const child = arg => infer(arg, scope, depth + 1)
    if (Array.isArray(node)) {
      if (!node.length) return 'List<Any>'
      let item = child(node[0])
      for (let i = 1; i < node.length && item !== 'Any'; i++) item = common(item, child(node[i]))
      return item === 'Any' ? 'Any' : 'List<' + item + '>'
    }
    if (!record(node) || Object.keys(node).length !== 1) return 'Any'
    const [op] = Object.keys(node)
    const args = node[op]
    if (op === 'var') return variable(args, scope)
    if (!Array.isArray(args)) return 'Any'
    if (number.has(op)) return 'Number'
    if (boolean.has(op)) return 'Boolean'
    const [a, b, c] = args
    if (op === 'if' && args.length === 3) {
      const known = literalCondition(a)
      if (known !== undefined) return child(known ? b : c)
      const branch = (value, yes) => {
        const type = child(value)
        return type.endsWith('?') && present(a, value?.var, yes) ? bare(type) : type
      }
      return common(branch(b, true), branch(c, false))
    }
    if (op === 'get') {
      const type = child(a)
      return element(type) ?? (typeof b === 'string' ? member(type, b) : 'Any')
    }
    if (['filter', 'sort_by', 'min_by', 'max_by', 'map'].includes(op)) {
      const type = child(a)
      const item = element(type)
      if (!item || type.startsWith('Map<')) return 'Any'
      if (op === 'min_by' || op === 'max_by') return item === 'Any' ? 'Any' : bare(item) + '?'
      if (op !== 'map') return 'List<' + item + '>'
      if (!Array.isArray(b?.lambda) || b.lambda.length !== 2) return 'Any'
      const [name, body] = b.lambda
      let inner
      try { inner = localScope(ctx, scope, name, item) } catch { return 'Any' }
      return 'List<' + infer(body, inner, depth + 1) + '>'
    }
    const fn = get(functions, op)
    if (!record(fn) || own(fn, 'do') || fn.category === 'effect') return 'Any'
    return canonical(fn.returns ?? (own(fn, 'when') ? 'Boolean' : own(fn, 'calc') ? 'Number' : 'Any'))
  }

  if (own(tree, 'category') && own(tree, 'tree'))
    return ['predicate', 'expression'].includes(tree.category) ? infer(tree.tree, options, 0) : 'Any'
  return infer(tree, options, 0)
}
