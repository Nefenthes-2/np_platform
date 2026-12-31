import { isDeepStrictEqual } from 'node:util'
import { buildProject } from '../packages/project/index.js'
import { compileProject } from '../script.js'

const maxRows = 64
const maxText = 256

// Для длинных значений сохраняем контекст первого различия.
function excerpt(text, focus = 0) {
  if (text.length <= maxText) return text
  let start = Math.max(0, Math.min(focus - 48, text.length - maxText))
  let end = start + maxText
  if (start && /[\uDC00-\uDFFF]/u.test(text[start])) start--
  if (end < text.length && /[\uD800-\uDBFF]/u.test(text[end - 1])) end++
  const left = start ? '(' + start + ' симв.) …' : ''
  const right = end < text.length ? '… (ещё ' + (text.length - end) + ' симв.)' : ''
  return left + text.slice(start, end) + right
}

// Для настила одного размера показываем адреса изменённых клеток в записи NP Script.
function matrixChange({ id, field, before, after }) {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return
  const cells = []
  let omitted = 0
  for (let y = 0; y < before.length; y++) {
    const a = before[y], b = after[y]
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return
    for (let x = 0; x < a.length; x++) {
      if (!Number.isFinite(a[x]) || !Number.isFinite(b[x])) return
      if (a[x] === b[x]) continue
      if (cells.length < 6) cells.push([y, x])
      else omitted++
    }
  }
  const suffix = omitted ? '… (пропущено ячеек ' + omitted + ')' : ''
  const show = rows => cells.map(([y, x]) => '[' + y + '][' + x + '] = ' + rows[y][x]).join(', ') + suffix
  return { id, field, before: show(before), after: show(after) }
}

function showChange(change) {
  const { before, after } = change
  const [a, b] = [before, after].map(v => typeof v === 'string' ? v : JSON.stringify(v))
  if (a.length <= maxText && b.length <= maxText) return change
  const matrix = matrixChange(change)
  if (matrix) return matrix
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return {
    ...change,
    before: a.length <= maxText ? before : excerpt(a, i),
    after: b.length <= maxText ? after : excerpt(b, i),
  }
}

// NP Script сообщает каждую запись и каждый пересчёт с учётом модификаторов.
// Сводим их в порядке первого изменения, сравнивая полные значения до сокращения.
function netChanges(changes) {
  const fields = new Map()
  for (const { id, field, before, after } of changes) {
    const key = JSON.stringify([id, field])
    const first = fields.get(key)
    if (first) first.after = after
    else fields.set(key, { id, field, before, after })
  }
  return [...fields.values()].filter(row => !isDeepStrictEqual(row.before, row.after))
}

function statusChanges(initial, final) {
  const changes = []
  for (const id of Object.keys(initial)) {
    const a = initial[id].statuses, b = final[id].statuses
    if (!a && !b) continue
    for (const status of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
      const before = a && Object.hasOwn(a, status) ? a[status] : null
      const after = b && Object.hasOwn(b, status) ? b[status] : null
      if (!isDeepStrictEqual(before, after)) changes.push({ id, status, before, after })
    }
  }
  return changes
}

function limitedRows(rows) {
  const result = {}
  for (const [key, list] of Object.entries(rows)) {
    result[key] = list.slice(0, maxRows)
    if (list.length > maxRows) (result.omitted ??= {})[key] = list.length - maxRows
  }
  return result
}

// У каждой группы свой порядок. Не передаём значения событий, граф вызовов
// и другие служебные данные из отчёта NP Script.
function trialDetails({ changes: writes, recomputed, events, warnings, suppressed }) {
  const details = limitedRows({ writes, recomputed, events, warnings, suppressed })
  details.writes = details.writes.map(({ id, field, before, after }) => showChange({ id, field, before, after }))
  details.events = details.events.map(({ id, name, field }) => field ? { id, name, field } : { id, name })
  details.warnings = details.warnings.map(({ message, path }) => excerpt(path ? message + ' · ' + path : message))
  details.suppressed = details.suppressed.map(({ id, path, field }) => field ? { id, path, field } : { id, path })
  return details
}

function failure(seed, error) {
  return {
    ok: false, code: error.code ?? 'INVALID', path: error.path ?? '$',
    message: excerpt(error.detail ?? error.message ?? 'Не удалось проверить действие'),
    seed, costs: [], changes: [], rolls: [], log: [], statuses: [],
  }
}

// Только начальные значения собранного проекта. Каждый запуск получает новый
// мир NP Script без стола, очереди, тумана и автоматических событий сцены.
export function tryAction(source, options) {
  const { actor, action, args = {}, seed = 1, via } = options ?? {}
  if (!Number.isSafeInteger(seed))
    return failure(null, { code: 'SEED', path: 'seed', message: 'Нужно целое начальное значение' })
  try {
    const build = buildProject(source)
    const world = compileProject(build.script, { seed })
    // Предмет выбирают в форме. При совпадении имён приоритет остаётся за NP Script.
    if (via !== undefined && world.actions(actor).find(a => a.name === action)?.via?.source !== via) {
      return failure(seed, {
        code: 'SOURCE', path: 'via',
        message: 'Одноимённое действие сейчас предоставляет другой источник или правило самого исполнителя',
      })
    }
    const meta = build.ui?.actions
    const point = meta && Object.hasOwn(meta, action) && meta[action].modifier
    let values = args, modifier
    if (point) {
      const by = options.adjustment ?? 0
      if (Object.hasOwn(args, point.param) || !Number.isSafeInteger(by) || Math.abs(by) > 9999)
        return failure(seed, { code: 'MODIFIER', path: 'adjustment', message: 'Укажите целую поправку от −9999 до 9999.' })
      const base = world.get(actor, point.field)
      const total = base + by
      if (!Number.isFinite(total) || by !== 0 && total === base)
        return failure(seed, { code: 'MODIFIER', path: 'adjustment', message: 'Проверьте значение поля и поправку.' })
      modifier = { base, by, total }
      values = { ...args, [point.param]: total }
    } else if (options.adjustment != null) {
      return failure(seed, { code: 'MODIFIER', path: 'adjustment', message: 'Для этого действия поправка не предусмотрена.' })
    }
    const check = world.check(actor, action, values)
    if (!check.ok) return modifier ? { ...failure(seed, check), modifier } : failure(seed, check)

    const initial = world.save().entities
    const receipt = world.run(actor, action, values)
    const { changes, rolls, log } = receipt
    const statuses = statusChanges(initial, world.save().entities)
    const rows = { costs: check.costs, changes: netChanges(changes), rolls, log, statuses }
    const result = { ok: true, seed, ...limitedRows(rows) }
    if (modifier) result.modifier = modifier
    result.changes = result.changes.map(showChange)
    result.log = result.log.map(line => excerpt(line))
    if (options?.details === true) result.details = trialDetails(receipt)
    return result
  } catch (error) {
    return failure(seed, error)
  }
}
