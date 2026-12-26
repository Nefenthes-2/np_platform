import { check, copy, entries, get, identifier, newProject, own, record, same } from './model.js'

// Строки живут только в окне. Не превращаем неизвестный формат в пустое определение.
export function dataTypeRows(kind, value) {
  if (kind === 'enums')
    return Array.isArray(value) && value.every(v => typeof v === 'string') ? value.map(name => ({ name })) : null
  if (!record(value) || !Object.values(value).every(v => typeof v === 'string')) return null
  return entries(value).map(([name, type]) => ({ name, type }))
}

function definition(kind, rows) {
  const choice = kind === 'enums'
  check(Array.isArray(rows) && (!choice || rows.length), 'Добавьте хотя бы один вариант.')
  const names = new Set()
  const items = rows.map(({ name, type }, index) => {
    const key = name.trim()
    const label = (choice ? 'Вариант ' : 'Поле ') + (index + 1)
    check(key, label + ' · введите имя.')
    identifier(key)
    check(!names.has(key), label + ' · имя «' + key + '» уже есть в этом списке.')
    names.add(key)
    if (choice) return key
    check(typeof type === 'string' && type.trim(), 'Выберите тип поля «' + key + '».')
    return [key, type]
  })
  return choice ? items : Object.fromEntries(items)
}

// Собираем только заменяемый раздел. При переименовании ключ остаётся на прежнем месте.
export function withDataType(source, { kind, before, name, rows, remove = false }) {
  check(kind === 'enums' || kind === 'structs', 'Выберите список или структуру.')
  const { rules } = source
  const table = rules[kind] ?? {}
  check(record(table), 'Проверьте раздел «' + kind + '» в NP Script.')
  const editing = before !== undefined
  if (editing) check(own(table, before), 'Это определение уже удалено.')
  let changed
  if (remove) {
    check(editing, 'Выберите определение для удаления.')
    changed = entries(table).filter(([key]) => key !== before)
  } else {
    if (editing && name === before && same(rows, dataTypeRows(kind, table[before]))) return source
    const key = identifier(name.trim())
    check(!['Number', 'Boolean', 'String', 'Null'].includes(key) &&
      !own(rules.types, key) && !own(rules[kind === 'enums' ? 'structs' : 'enums'], key) &&
      (key === before || !own(table, key)), 'Тип «' + key + '» уже определён.')
    const entry = [key, definition(kind, rows)]
    changed = entries(table).map(item => item[0] === before ? entry : item)
    if (!editing) changed.push(entry)
  }
  const next = Object.fromEntries(changed)
  if (same(table, next)) return source
  return { ...source, rules: { ...rules, [kind]: next } }
}

function sameProblem(a, b) {
  return a.code === b.code && a.path === b.path && a.message === b.message
}

// Без схемы нельзя установить, кто ещё читает старый тип. Перестановка, новые варианты
// и необязательные поля совместимы с существующими значениями.
function retainsValues(kind, previous, next) {
  if (kind === 'enums') {
    if (!Array.isArray(previous) || !Array.isArray(next)) return false
    const values = new Set(next)
    return previous.every(value => values.has(value))
  }
  return record(previous) && record(next) &&
    entries(previous).every(([key, type]) => get(next, key) === type) &&
    entries(next).every(([key, type]) => own(previous, key) || type.trim().endsWith('?'))
}

// Одно исправление может открыть следующую ошибку в другом определении.
function fixedDeclaration(old, issue, { kind, name, before, remove }) {
  if (remove) return false
  const path = 'rules.' + kind + '.' + name.trim()
  const here = error => error.path === path || error.path?.startsWith(path + '.')
  return !here(issue) && (before === undefined || (before === name.trim() && here(old)))
}

// Проверка через тот же мост, что у «Проверить проект». До её завершения нет записи в историю.
export async function commitDataType(ctx, change, active = () => true) {
  const source = ctx.source
  const next = withDataType(source, change)
  if (next === source) return
  const { kind, before, name, remove } = change
  const report = await ctx.api.inspect(next)
  if (!active()) return false
  check(Array.isArray(report?.errors), 'Не удалось проверить типы проекта.')
  const issue = report.errors[0]
  if (issue) {
    const prior = ctx.inspection ?? await ctx.api.inspect(source)
    if (!active()) return false
    const old = prior.errors?.[0]
    const unchanged = old && sameProblem(old, issue)
    if (unchanged && prior.schema && !report.schema) {
      // Проверка кампании могла оборваться ещё до проверки правил. Показываем точное место ошибки.
      const rulesOnly = await ctx.api.inspect({ ...newProject(), rules: next.rules })
      if (!active()) return false
      throw new Error('Изменение не сохранено. ' +
        (rulesOnly.errors?.[0]?.message || 'После правки не удалось собрать правила NP Script.'))
    }
    if (unchanged && !report.schema && before !== undefined)
      check(retainsValues(kind, source.rules[kind][before], get(next.rules[kind], before)),
        'Изменение не сохранено. Проверить использование типа «' + before + '» мешает ошибка. ' + issue.message)
    const repairing = old && !prior.schema && (report.schema || fixedDeclaration(old, issue, change))
    check(unchanged || repairing, 'Изменение не сохранено. ' + issue.message)
  }
  check(ctx.source === source, 'Проект изменился. Откройте определение заново.')
  const label = (kind === 'enums' ? 'Список выбора' : 'Структура') + ' · ' + (remove ? before : name.trim())
  ctx.edit(label, draft => { draft.rules[kind] = copy(next.rules[kind]) })
}
