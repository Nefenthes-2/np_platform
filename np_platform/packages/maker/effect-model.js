import { check, copy, entries, identifier, own, record, same } from './model.js'

export const operations = {
  set: 'Задать значение', add: 'Прибавить', sub: 'Вычесть', mul: 'Умножить',
  link: 'Передать связь', give: 'Добавить в коллекцию', take: 'Убрать из коллекции',
  apply: 'Наложить статус', remove: 'Снять статус', emit: 'Отправить событие',
  log: 'Записать в журнал', if: 'Если / иначе',
  let: 'Локальные значения', for_each: 'Для каждого',
}

export function variable(tree) {
  return record(tree) && Object.keys(tree).length === 1 && typeof tree.var === 'string' ? tree.var : ''
}

// Keep the author's representation beside the parsed node. In particular,
// a string inside a command tree is a literal, not a second piece of source.
function describe(source, tree, error) {
  const opaque = { op: 'opaque', source, error }
  if (!record(tree)) return opaque
  if (own(tree, 'if') && Array.isArray(source?.then))
    return { op: 'if', source, tree }
  if (Array.isArray(tree.do) && Array.isArray(source?.do)) {
    if (record(tree.let) && record(source.let) && Object.keys(tree).length === 2)
      return { op: 'let', source, tree }
    if (own(tree, 'for_each') && typeof tree.as === 'string' && Object.keys(tree).length === 3)
      return { op: 'for_each', source, tree }
  }
  if (Object.keys(tree).length !== 1) return opaque
  const [op] = Object.keys(tree)
  const args = tree[op]
  if (!Array.isArray(args)) return opaque
  if (op === 'log' && args.length) return { op, args, source, tree }
  const path = variable(args[0])
  if (!path) return opaque
  if (['set', 'add', 'sub', 'give', 'take'].includes(op) && args.length === 2 && path.includes('.')) {
    const product = args[1]?.['*']
    if (op === 'set' && Array.isArray(product) && product.length === 2 &&
        Object.keys(args[1]).length === 1 && variable(product[0]) === path) {
      return { op: 'mul', args: [args[0], product[1]], source, tree }
    }
    return { op, args, source, tree }
  }
  if (['apply', 'remove', 'emit'].includes(op) && typeof args[1] === 'string' &&
    (args.length === 2 || (args.length === 3 && op !== 'remove'))) return { op, args, source, tree }
  return opaque
}

export async function readEffects(api, value = []) {
  if (value?.category === 'effect') {
    const { tree } = await api.parse('effect', value)
    check(Array.isArray(tree), 'В дереве последствий нужен список команд.')
    return copy(tree).map(node => describe(node, node))
  }
  if (typeof value === 'string') value = [value]
  check(Array.isArray(value), 'Нужен список последствий. Проверьте исходную запись NP Script.')
  // One bridge call for a normal list. Isolate a broken line in an unfinished
  // rule without blocking all the other rows or rewriting the broken one.
  async function read(list) {
    if (!list.length) return []
    let tree
    try {
      tree = (await api.parse('effect', list)).tree
    } catch (error) {
      if (list.length === 1) return [describe(list[0], null, error.message)]
      const mid = Math.floor(list.length / 2)
      return [...await read(list.slice(0, mid)), ...await read(list.slice(mid))]
    }
    check(Array.isArray(tree) && tree.length === list.length, 'Не удалось прочитать все команды.')
    return list.map((source, i) => describe(source, tree[i]))
  }
  return read(copy(value))
}

export function effectSources(items, original) {
  if (original?.category === 'effect') return { ...original, tree: copy(items.map(item => item.tree ?? item.source)) }
  return copy(items.map(item => item.source))
}

export async function writeCommand(api, op, args, previous) {
  const tree = op === 'mul' ? { set: [args[0], { '*': args }] } :
    { [op === 'link' ? 'set' : op]: args }
  if (same(previous?.tree, tree)) return previous
  const command = describe(tree, tree)
  check(command.op !== 'opaque', 'Проверьте цель и значение команды.')
  if (previous && record(previous.source)) return command

  // Prefer editable text. Some valid expression trees have no lossless text
  // equivalent. They remain native NP Script nodes just as in the source form.
  let source
  try {
    source = op === 'mul'
      ? variable(args[0]) + ' *= ' + await api.format({ category: 'expression', tree: args[1] })
      : (await api.format({ category: 'effect', tree: [tree] }))[0]
  } catch {
    return command
  }
  const parsed = await api.parse('effect', [source])
  check(same(parsed.tree[0], tree), 'Не удалось сохранить команду без изменения её смысла.')
  return { ...command, source }
}

export async function writeCondition(api, predicate, yes, no, previous, native = false) {
  const source = copy(previous?.source ?? {})
  if (!previous || !same(previous.tree.if, predicate.tree)) source.if = native ? predicate.tree : predicate.source
  source.then = yes
  if (no.length || Array.isArray(source.else)) source.else = no
  if (previous && same(source, previous.source)) return previous
  if (native) return describe(source, source)
  const { tree } = await api.parse('effect', [source])
  return describe(source, tree[0])
}

// Each binding keeps both forms. Only the parsed tree is used for inference.
// Preserve the spelling and order of untouched names, even after reordering.
export function blockValues(entry) {
  if (entry.op === 'for_each')
    return [{ name: entry.source.as, source: entry.source.for_each, tree: entry.tree.for_each }]
  return entries(entry.tree.let).map(([name, tree]) => ({ name, source: entry.source.let[name], tree }))
}

export async function writeBlock(api, op, values, commands, previous, native = false) {
  const block = copy(previous?.source ?? {})
  const expression = value => native ? value.tree : value.source
  if (op === 'let') {
    const pairs = values.map(value => [identifier(value.name), expression(value)])
    block.let = Object.fromEntries(pairs)
    check(Object.keys(block.let).length === pairs.length, 'У каждого значения должно быть своё имя.')
  } else {
    check(op === 'for_each' && values.length === 1, 'Нужны коллекция и имя элемента.')
    block.for_each = expression(values[0])
    block.as = identifier(values[0].name)
  }
  block.do = commands
  if (previous && same(block, previous.source)) return previous
  const tree = native ? block : (await api.parse('effect', [block])).tree[0]
  return describe(block, tree)
}

// Draft snapshots share immutable entries. Neither moving nor undoing changes
// the original do list, including any unsupported blocks inside it.
export function effectHistory(initial) {
  let items = initial
  const past = [], future = []
  function change(index, count, ...replacement) {
    const next = items.slice()
    next.splice(index, count, ...replacement)
    past.push(items)
    if (past.length > 40) past.shift()
    future.length = 0
    items = next
  }
  return {
    get items() { return items },
    get canUndo() { return !!past.length },
    get canRedo() { return !!future.length },
    put(index, entry) { if (entry !== items[index]) change(index, 1, entry) },
    remove(index) { change(index, 1) },
    move(index, delta) {
      const first = Math.min(index, index + delta)
      if (Math.abs(delta) === 1 && first >= 0 && first + 1 < items.length)
        change(first, 2, items[first + 1], items[first])
    },
    undo() { if (past.length) { future.push(items); items = past.pop() } },
    redo() { if (future.length) { past.push(items); items = future.pop() } },
  }
}
