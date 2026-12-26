import { own, record } from './model.js'
import { fieldChoices } from './scope-fields.js'
import { localScope, valueType } from './local-scope.js'

// The source and body are separate branches. Only the body can see the item.
export function formulaScope(ctx, options, items = []) {
  let fields
  return {
    get fields() {
      if (!fields) {
        fields = new Map(fieldChoices(ctx, options).map(field => [field.path, field]))
        for (const name of items) {
          const field = fields.get(name)
          if (field) fields.set(name, { ...field, group: 'Элемент набора' })
        }
      }
      return fields
    },
    typeOf(tree) { return valueType(ctx, options, tree) },
    bind(name, type) { return formulaScope(ctx, localScope(ctx, options, name, type), [...items, name]) },
    has(name) {
      return own(options.params, name) || own(ctx.source?.rules?.enums, name) ||
        own(ctx.inspection?.schema?.enums, name)
    },
  }
}

export function collectionItem(type) {
  return typeof type === 'string' ? /^(?:List|Set)<(.+)>\??$/.exec(type)?.[1] : undefined
}

export const collectionOperators = [
  ['count', 'Количество', 'Посчитать все элементы или только подходящие.', 'Boolean', 'Number'],
  ['all', 'Подходят все', 'Проверить, что условие выполнено для каждого элемента. Для пустого набора ответ «Да».', 'Boolean', 'Boolean'],
  ['any', 'Подходит хотя бы один', 'Проверить, что условие выполнено хотя бы для одного элемента.', 'Boolean', 'Boolean'],
  ['filter', 'Отобрать', 'Оставить в списке только подходящие элементы.', 'Boolean'],
  ['sum', 'Сумма', 'Сложить числа или вычислить и сложить значения для каждого элемента.', 'Number', 'Number'],
  ['map', 'Преобразовать', 'Собрать список результатов формулы в порядке исходного набора.'],
  ['min_by', 'Найти минимум', 'Выбрать элемент с наименьшим значением. Для пустого набора результат пуст.', 'Number'],
  ['max_by', 'Найти максимум', 'Выбрать элемент с наибольшим значением. Для пустого набора результат пуст.', 'Number'],
  ['sort_by', 'Упорядочить', 'Составить список по возрастанию числа для каждого элемента.', 'Number'],
].map(([key, label, help, bodyType, result]) => ({
  key, label, help, bodyType, result, group: 'collections', optional: key === 'count' || key === 'sum',
  roles: ['Набор', bodyType === 'Boolean' ? 'Условие' : 'Формула'],
}))

export function validCollection(op, args) {
  if (!Array.isArray(args)) return false
  if (args.length === 1) return op.optional
  const body = args[1]
  return args.length === 2 && record(body) && Object.keys(body).length === 1 &&
    Array.isArray(body.lambda) && body.lambda.length === 2 && typeof body.lambda[0] === 'string'
}

export function makeCollection(op, source, scope, lambda, requireBody = false) {
  if (!lambda && op.optional && !requireBody) {
    const item = op.key === 'sum' && source !== undefined ? collectionItem(scope?.typeOf(source)) : null
    if (!item || item === 'Number' || item === 'Any') return { [op.key]: [source] }
  }
  if (!lambda) {
    let name = 'элемент'
    for (let i = 2; scope?.has(name); i++) name = 'элемент' + i
    lambda = { lambda: [name, undefined] }
  }
  return { [op.key]: [source, lambda] }
}

// Rebind variable roots only. A matching string literal, member name or
// project function name is unrelated. Never capture a nested lambda.
export function renameItem(node, name) {
  const { op, value, itemType, scope } = node
  const [source, { lambda: [before, body] }] = value[op.key]
  const binding = scope.bind(name, itemType)
  if (before === name) return value
  function rename(tree, local) {
    if (Array.isArray(tree)) return tree.map(child => rename(child, local))
    if (!record(tree) || Object.keys(tree).length !== 1) return tree
    const [key] = Object.keys(tree)
    const args = tree[key]
    if (key === 'var' && typeof args === 'string') {
      const root = args.split('.', 1)[0]
      return root === before ? { var: name + args.slice(root.length) } : tree
    }
    if (!Array.isArray(args)) return tree
    if (key === 'lambda' && args.length === 2) {
      if (args[0] === before) return tree
      // Recheck the nested declaration against its new environment before
      // changing any paths. Only localScope decides which names are legal.
      const inner = local.bind(args[0], 'Any')
      return { lambda: [args[0], rename(args[1], inner)] }
    }
    return { [key]: rename(args, local) }
  }
  return { [op.key]: [source, { lambda: [name, rename(body, binding)] }] }
}
