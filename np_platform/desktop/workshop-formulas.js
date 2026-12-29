import { isDeepStrictEqual as same } from 'node:util'
import { describeProject, formatLambda, parseExpression, parseStatement } from '../script.js'
import { checkJson, digest } from '../packages/project/src/json.js'
import { ensure, record } from '../packages/project/src/checks.js'

const entries = obj => Object.entries(obj ?? {})
const isNode = value => value !== null && typeof value === 'object'
const signs = { set: '=', add: '+=', sub: '-=', give: 'добавить в', take: 'убрать из' }
const handlers = { on_apply: 'при наложении', on_tick: 'при тике', on_expire: 'при снятии' }

// Массив ключей строит только сервер. Точки внутри имени не разделяют путь.
// Копируем ветку отдельно, поскольку две декларации в проекте, созданном
// программно, могут ссылаться на один объект даже после structuredClone.
function replace(script, path, value) {
  const next = structuredClone(script)
  let parent = next
  for (const key of path.slice(0, -1)) {
    ensure(Object.hasOwn(parent, key), 'PATH', 'id', 'место формулы изменилось')
    const child = parent[key]
    parent[key] = Array.isArray(child) ? child.slice() : { ...child }
    parent = parent[key]
  }
  const last = path.at(-1)
  ensure(Object.hasOwn(parent, last), 'PATH', 'id', 'место формулы изменилось')
  parent[last] = value
  return next
}

// Команду уже разобрал NP Script. Границы аргументов нужны для сохранения
// авторской записи, включая вложенные вызовы, запятые в строках и пробелы.
// После подстановки сверяем всё дерево команды повторным разбором.
function argumentRanges(text) {
  const ranges = []
  let from = text.indexOf('(', text.search(/[\p{L}_]/u)) + 1
  let depth = 0, quote = ''
  for (let i = from; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\' && (text[i + 1] === quote || text[i + 1] === '\\')) i++
      else if (ch === quote) quote = ''
    } else if (ch === "'" || ch === '"') quote = ch
    else if (!depth && (ch === ',' || ch === ')')) {
      if (text.slice(from, i).trim()) ranges.push([from, i])
      if (ch === ')') break
      from = i + 1
    } else if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
  }
  return ranges
}

function command(source, path, group, label, add, treeValue) {
  const text = typeof source === 'string'
  const node = text ? parseStatement(source, label) : source
  const [op] = Object.keys(node)
  const args = node[op]
  const write = Object.hasOwn(signs, op)
  const payload = (op === 'apply' || op === 'emit') && args.length === 3
  if (!write && !payload && op !== 'log') return

  const assignment = text && write && /^[\s().\p{L}\p{N}_]+([+*-]?=)/u.exec(source)
  const multiply = assignment?.[1] === '*='
  const ranges = text && !assignment && argumentRanges(source)
  const first = write ? 1 : payload ? 2 : 0
  const target = write ? args[0].var : payload ? args[1] : ''
  for (let i = first; i < args.length; i++) {
    const detail = op === 'give' || op === 'take' ? signs[op] + ' ' + target
      : write ? target + ' ' + (multiply ? '*=' : signs[op])
      : payload ? (op === 'apply' ? 'число наложений ' : 'значение события ') + target
      : 'журнал · аргумент ' + (i + 1)
    const name = label + ' · ' + detail
    if (!text) {
      treeValue([...path, op, i], group, name, args[i], true, target)
      continue
    }

    // В вызове через точку первый аргумент задан слева от имени операции.
    const range = assignment ? [assignment[0].length, source.length] : ranges[i + ranges.length - args.length]
    if (!range) continue
    const raw = source.slice(...range)
    const start = range[0] + raw.length - raw.trimStart().length
    const end = range[0] + raw.trimEnd().length
    const expression = source.slice(start, end)
    const operand = multiply ? args[i]['*'][1] : args[i]
    ensure(same(parseExpression(expression, name), operand), 'FORMAT', name, 'не удалось выделить выражение')
    add(path, group, name, expression, (input, tree) => {
      const updated = source.slice(0, start) + input.trim() + source.slice(end)
      const values = args.slice()
      values[i] = multiply ? { '*': [args[0], tree] } : tree
      ensure(same(parseStatement(updated, name), { [op]: values }),
        'FORMAT', name, 'допускается изменение только выбранного выражения')
      return updated
    }, [multiply ? '*=' : op, target, i])
  }
}

function walk(script, visit) {
  record(checkJson(script, 'script'), 'script')
  function add(path, group, label, expression, encode, slot) {
    const id = digest(['np-formula', 1, path, slot])
    visit({ id, group, label, expression }, path, encode)
  }

  // В готовом дереве строка — литерал. В обычном значении её разберут как код.
  function treeValue(path, group, label, tree, native = true, slot) {
    let expression
    try {
      expression = formatLambda({ category: 'expression', tree })
    } catch (error) {
      // Например, для узла + с тремя операндами нет точной текстовой записи.
      if (error.code === 'FORMAT' || error.code === 'LIMIT' || error.code === 'SYNTAX') return
      throw error
    }
    add(path, group, label, expression, (input, parsed) => {
      if (!native && typeof parsed === 'string') return input
      if (!native && !isNode(tree) && isNode(parsed)) return input
      // Изменённое дерево тоже должно открываться для следующей правки.
      formatLambda({ category: 'expression', tree: parsed })
      return parsed
    }, slot)
  }

  function value(source, path, group, label, native = false) {
    if (source === undefined) return
    if (!native && typeof source === 'string') add(path, group, label, source, input => input)
    else if (!native && typeof source?.category === 'string' && Object.hasOwn(source, 'tree'))
      treeValue([...path, 'tree'], group, label, source.tree)
    else treeValue(path, group, label, source, native)
  }

  function block(list, path, group, label, native = false) {
    if (list == null) return
    if (list.category === 'effect') return block(list.tree, [...path, 'tree'], group, label, true)
    list.forEach((step, index) => {
      const at = [...path, index], name = label + ' · шаг ' + (index + 1)
      if (Object.hasOwn(step, 'if')) {
        value(step.if, [...at, 'if'], 'Условие', name + ' · если', native)
        block(step.then, [...at, 'then'], group, name + ' · тогда', native)
        block(step.else, [...at, 'else'], group, name + ' · иначе', native)
      } else if (Object.hasOwn(step, 'let')) {
        for (const [key, val] of entries(step.let))
          value(val, [...at, 'let', key], group, name + ' · let ' + key, native)
        block(step.do, [...at, 'do'], group, name, native)
      } else if (Object.hasOwn(step, 'for_each')) {
        value(step.for_each, [...at, 'for_each'], group, name + ' · для каждого ' + step.as, native)
        block(step.do, [...at, 'do'], group, name + ' · ' + step.as, native)
      } else command(step, at, group, name, add, treeValue)
    })
  }

  function rules(owner, path, label) {
    for (const section of ['actions', 'grants', 'triggers']) {
      for (const [key, rule] of entries(owner[section])) {
        if (!rule) continue // Потомок может снять унаследованное правило через null.
        const at = [...path, section, key]
        const trigger = section === 'triggers'
        const group = trigger ? 'Триггер' : 'Действие'
        const member = label + (path.length === 2 ? '.' : ' · ') + key
        const name = member + (trigger ? ' · событие ' + rule.event + (rule.field ? ' · ' + rule.field : '')
          : section === 'grants' ? ' · выданное действие' : ' · действие')
        value(rule.when, [...at, 'when'], 'Условие', name + ' · условие')
        for (const [field, cost] of entries(rule.cost))
          value(cost, [...at, 'cost', field], group, name + ' · цена ' + field)
        block(rule.do, [...at, 'do'], group, name)
      }
    }
  }

  for (const [name, fn] of entries(script.functions)) {
    const label = name + '(' + Object.keys(fn.params ?? {}).join(', ') + ')'
    value(fn.calc, ['functions', name, 'calc'], 'Функция', label + ' · результат')
    value(fn.when, ['functions', name, 'when'], 'Функция', label + ' · условие')
  }
  for (const [type, spec] of entries(script.types)) {
    const path = ['types', type]
    for (const [field, def] of entries(spec.fields)) {
      if (!isNode(def)) continue
      for (const [key, title] of entries({ calc: 'расчёт', min: 'минимум', max: 'максимум' }))
        value(def[key], [...path, 'fields', field, key], 'Поле', type + '.' + field + ' · ' + title)
    }
    rules(spec, path, type)
    for (const [key, status] of entries(spec.statuses)) {
      if (!status) continue
      const at = [...path, 'statuses', key], label = type + '.' + key + ' · статус'
      for (const [name, title] of entries(handlers))
        block(status[name], [...at, name], 'Статус', label + ' · ' + title)
      status.modifiers?.forEach((mod, i) => {
        for (const [op, sign] of entries({ add: 'прибавка', mul: 'множитель', override: 'замена' }))
          value(mod[op], [...at, 'modifiers', i, op], 'Статус',
            label + ' · ' + (i + 1) + ' · ' + mod.field + ' · ' + sign)
      })
      rules(status, at, label)
    }
  }
}

export function formulaCatalog(script) {
  const rows = []
  walk(script, row => rows.push(row))
  return rows
}

export function applyFormula(script, patch) {
  record(checkJson(patch, 'formula'), 'formula', ['id', 'expression'])
  ensure(Object.hasOwn(patch, 'id') && typeof patch.id === 'string' && /^[a-f0-9]{64}$/.test(patch.id),
    'PATH', 'id', 'неизвестная формула')
  ensure(Object.hasOwn(patch, 'expression') && typeof patch.expression === 'string',
    'TYPE', 'expression', 'нужен текст одного выражения NP Script')
  let selected
  walk(script, (row, path, encode) => {
    if (row.id === patch.id) selected = { row, path, encode }
  })
  ensure(selected, 'PATH', 'id', 'формула не найдена в текущих правилах')
  const { row, path, encode } = selected
  const tree = parseExpression(patch.expression, 'expression')
  const next = row.expression === patch.expression ? structuredClone(script)
    : replace(script, path, encode(patch.expression, tree))
  // Проверяем имена, типы, чистоту, наследование и циклы в полном контексте.
  // Сборка проекта и перенос живого мира остаются за контроллером.
  describeProject(next)
  return next
}
