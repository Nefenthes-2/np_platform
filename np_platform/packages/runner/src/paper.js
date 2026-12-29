import { createHash, randomUUID } from 'node:crypto'

export const paperVersion = 1

// A book belongs to one open table. No part of it is an Engine field, an
// asset or a save file. Coordinates are integers on a 1024 × 640 sheet.
const maxPoints = 16384, maxLines = 256, maxGroups = 12
const hostKey = '@owner'
const fail = (code, message) => ({ ok: false, code, message })
const invalid = () => fail('INVALID', 'Проверьте параметры рисунка.')
const unavailable = () => fail('FORBIDDEN', 'Этот лист недоступен.')
const full = () => fail('LIMIT', 'Лист заполнен. Сотрите часть штрихов.')
const stale = () => fail('STALE', 'Лист изменился. Проверьте рисунок и повторите действие.')
const number = n => Number.isSafeInteger(n) && n >= 0
const token = s => typeof s === 'string' && s.length <= 128 && !!s.trim()
const record = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Reflect.ownKeys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k))
const list = (a, max) => Array.isArray(a) && a.length <= max &&
  Reflect.ownKeys(a).length === a.length + 1 && !Array.from(a).includes(undefined)
const envelope = ['kind', 'paperId', 'page', 'members', 'sessionId', 'revision', 'requestId']
const operations = { add: ['line'], remove: ['ids'], clear: [], clearAll: [], undo: [] }

function valid(cmd, read) {
  if (!cmd || cmd.kind !== 'paper' || !token(cmd.paperId) || !token(cmd.sessionId) ||
      !number(cmd.revision) || !(token(cmd.requestId) || number(cmd.requestId)) ||
      !['common', 'personal', 'group'].includes(cmd.page) ||
      !list(cmd.members, 25) || !cmd.members.every(token) ||
      new Set(cmd.members).size !== cmd.members.length ||
      (cmd.page === 'group' ? cmd.members.length < 2 : cmd.members.length !== 0)) return false
  if (read) return record(cmd, envelope)
  if (typeof cmd.op !== 'string' || !Object.hasOwn(operations, cmd.op) || !number(cmd.version) ||
      !record(cmd, [...envelope, 'op', 'version', ...operations[cmd.op]])) return false
  if (cmd.op === 'remove') return !!cmd.ids?.length && list(cmd.ids, maxLines) &&
    cmd.ids.every(number) && new Set(cmd.ids).size === cmd.ids.length
  if (cmd.op !== 'add') return true
  const { line } = cmd
  return record(line, ['points', 'color', 'size']) && typeof line.color === 'string' &&
    /^#[a-f0-9]{6}$/i.test(line.color) && number(line.size) && line.size >= 1 && line.size <= 40 &&
    list(line.points, 1024) && line.points.length >= 2 && !(line.points.length % 2) &&
    line.points.every((v, i) => number(v) && v <= (i % 2 ? 640 : 1024))
}

const points = lines => lines.reduce((n, l) => n + l.points.length / 2, 0)
const sheetKey = (page, seats) => JSON.stringify([page, ...seats])
const blank = (page, seats) => ({ page, seats, version: 0, reset: 0, lines: [], history: [] })

// A history entry is an inverse operation, never a full board snapshot.
// Undo cannot roll back other authors' work, even if they drew in between.
function edit(sheet, author, cmd, gm) {
  const { lines, history, version } = sheet
  if (cmd.version > version || cmd.version < sheet.reset ||
      (cmd.op !== 'add' && cmd.version !== version)) return stale()
  const next = version + 1
  if (cmd.op === 'clearAll') {
    if (!gm || sheet.page !== 'common') return unavailable()
    if (!lines.length) return stale()
    sheet.lines = []
    history.length = 0
    sheet.reset = next
  } else if (cmd.op === 'undo') {
    const index = history.findLastIndex(item => item.author === author)
    if (index < 0) return fail('EMPTY', 'Нет своих действий для отмены.')
    const { added, removed } = history[index]
    if (added) sheet.lines = lines.filter(line => line.id !== added)
    else {
      if (lines.length + removed.length > maxLines || points(lines) + points(removed) > maxPoints) return full()
      sheet.lines = [...lines, ...removed].sort((a, b) => a.id - b.id)
    }
    history.splice(index, 1)
  } else if (cmd.op === 'add') {
    if (lines.length >= maxLines || points(lines) + cmd.line.points.length / 2 > maxPoints) return full()
    const { color, size, points: path } = cmd.line
    lines.push({ id: next, author, color, size, points: [...path] })
    history.push({ author, added: next })
  } else {
    const ids = cmd.op === 'remove' ? new Set(cmd.ids) : null
    const removed = lines.filter(l => l.author === author && (!ids || ids.has(l.id)))
    if (!removed.length || (ids && ids.size !== removed.length)) return unavailable()
    sheet.lines = lines.filter(l => l.author !== author || (ids && !ids.has(l.id)))
    history.push({ author, removed })
  }
  // Bound retained erasures as well as visible points. Keep a suffix of
  // operations so an earlier addition never survives its forgotten erasure.
  let saved = 0
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].removed) saved += points(history[i].removed)
    if (history.length - i > 64 || saved > maxPoints) { history.splice(0, i + 1); break }
  }
  sheet.version = next
  return { ok: true }
}

// members() returns the physical owner first, then compatible seats. Only
// that owner's ID can change ('gm' → UUID). Never key a page by the GM role.
export function createPaper(members = () => ['gm']) {
  const id = randomUUID(), sheets = new Map(), recent = new Map()
  const internal = (seat, roster) => seat === roster[0] ? hostKey : seat
  const external = (seat, roster) => seat === hostKey ? roster[0] : seat

  function summary(me) {
    const roster = members()
    const author = internal(me, roster)
    const pages = []
    for (const sheet of sheets.values()) {
      if (sheet.page !== 'common' && !sheet.seats.includes(author)) continue
      pages.push({
        page: sheet.page, version: sheet.version,
        members: sheet.page === 'group' ? sheet.seats.map(s => external(s, roster)).sort() : [],
        count: sheet.lines.length, mine: sheet.lines.filter(l => l.author === author).length,
        canUndo: sheet.history.some(item => item.author === author),
      })
    }
    return { id, members: roster, pages }
  }

  function run(me, read, cmd, view) {
    if (!valid(cmd, read)) return invalid()
    if (cmd.paperId !== id || cmd.sessionId !== view.sessionId)
      return fail('SESSION', 'Стол изменился. Откройте листочек заново.')
    if (cmd.revision > view.revision) return stale()
    const roster = members()
    if (!roster.includes(me) || (cmd.page === 'group' &&
        (!cmd.members.includes(me) || !cmd.members.every(s => roster.includes(s))))) return unavailable()
    const author = internal(me, roster)
    const seats = cmd.page === 'personal' ? [author] : cmd.members.map(s => internal(s, roster)).sort()
    const key = sheetKey(cmd.page, seats)
    const sheet = sheets.get(key) ?? blank(cmd.page, seats)
    if (read) {
      const lines = sheet.lines.map(({ author, id, color, size, points }) =>
        ({ id, owner: external(author, roster), color, size, points: [...points] }))
      return { ok: true, sheet: { version: sheet.version, lines } }
    }
    // A seat keeps its strokes across an edition or role change. Request
    // numbers, however, belong to the authenticated session that sent them.
    const history = recent.get(author)
    const seen = history?.sessionId === cmd.sessionId ? history.requests : new Map()
    const fingerprint = createHash('sha256').update(JSON.stringify(cmd)).digest('hex')
    if (seen.has(cmd.requestId)) return seen.get(cmd.requestId) === fingerprint
      ? { ok: true, duplicate: true } : fail('CONFLICT', 'Номер запроса уже использован.')
    if (cmd.page === 'group' && !sheets.has(key)) {
      const groups = [...sheets.values()].filter(s => s.page === 'group')
      if (seats.some(s => groups.filter(g => g.seats.includes(s)).length >= maxGroups))
        return fail('LIMIT', 'Достигнут лимит бесед. Выберите существующую беседу.')
    }
    const answer = edit(sheet, author, cmd, view.role === 'gm')
    if (answer.ok) {
      sheets.set(key, sheet)
      seen.set(cmd.requestId, fingerprint)
      if (seen.size > 128) seen.delete(seen.keys().next().value)
      recent.set(author, { sessionId: cmd.sessionId, requests: seen })
    }
    return answer
  }

  // A transient disconnect keeps the seat. A deliberate leave revokes its
  // ticket and retires the exact group. A namesake gets an unrelated seat.
  function forget(peer) {
    recent.delete(peer)
    for (const [key, sheet] of sheets) {
      if (sheet.seats.includes(peer)) sheets.delete(key)
      else sheet.history = sheet.history.filter(item => item.author !== peer)
    }
  }

  return { summary, run, forget }
}
