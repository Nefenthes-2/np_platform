// Personal notes never enter a command, a view, a project, or a save.
// Scope only by public view data and the existing local Runner profile.
import { sight } from './camera.js'

export const maxNoteLength = 2000
export const maxNotes = 1024
const maxStoredLength = 6 * 1024 * 1024
const position = ({ x, y }) => x + ',' + y
const valid = n => Number.isSafeInteger(n) && n >= 0
const present = value => typeof value === 'string' && value.length > 0
const nextId = () => Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)),
  n => n.toString(16).padStart(8, '0')).join('')

export function canNote(view, point) {
  return !!view?.map && valid(point?.x) && valid(point?.y) &&
    sight(view.map, point.x, point.y) === 2
}

export function noteScope(view, profile) {
  if (!view?.map || !present(profile)) return null
  const board = view.map.board?.id ?? view.scene
  if (!present(board)) return null
  const persistent = present(view.projectId)
  const project = persistent ? view.projectId : view.sessionId
  if (!present(project)) return null
  const key = JSON.stringify([profile, view.role, project, board])
  return { persistent, key: (persistent ? 'np.runner.mapNotes.v1.' : 'session:') + key }
}

function unpack(raw) {
  const result = new Map(), ids = new Set()
  if (raw === null) return result
  if (typeof raw !== 'string' || raw.length > maxStoredLength) return null
  let data
  try { data = JSON.parse(raw) } catch { return null }
  if (!Array.isArray(data) || data.length > maxNotes) return null
  for (const row of data) {
    const { id, x, y, text } = row ?? {}
    if (!present(id) || !/^[a-f0-9]{32}$/.test(id) || !valid(x) || !valid(y) ||
        !present(text) || !text.trim() || text.length > maxNoteLength ||
        result.has(position(row)) || ids.has(id)) return null
    ids.add(id)
    result.set(position(row), { id, x, y, text })
  }
  return result
}

// Never overwrite a corrupt key. A blocked or full local store falls back to
// this window, with a visible warning. Re-read before committing a draft so
// that another tab's changes at other cells survive a local edit.
export function noteStore(storage) {
  const memory = new Map()
  const target = () => storage ?? globalThis.localStorage
  let scope, rows = new Map()

  function reload() {
    if (!scope) return
    const { key, persistent } = scope
    if (memory.has(key)) {
      rows = memory.get(key)
      return
    }
    if (persistent) {
      try {
        const data = unpack(target().getItem(key))
        if (data) { rows = data; return }
      } catch { /* Fall back to the last readable copy. */ }
    }
    memory.set(key, rows)
  }

  function switchTo(next) {
    if (next?.key === scope?.key) return false
    scope = next
    rows = new Map()
    reload()
    return true
  }
  function change(point, original, text) {
    if (!scope || !valid(point?.x) || !valid(point?.y)) return 'stale'
    const remove = text === null
    if (!remove && (!present(text) || !text.trim() || text.length > maxNoteLength)) return 'empty'
    reload()
    const pos = position(point), saved = rows.get(pos)
    if (saved?.id !== original?.id || saved?.text !== original?.text || (remove && !saved)) return 'stale'
    if (remove) rows.delete(pos)
    else {
      if (!saved && rows.size >= maxNotes) return 'full'
      rows.set(pos, { id: saved?.id ?? nextId(), x: point.x, y: point.y, text: text.trim() })
    }
    if (!memory.has(scope.key)) {
      try {
        if (!rows.size) target().removeItem(scope.key)
        else {
          const raw = JSON.stringify([...rows.values()])
          if (raw.length <= maxStoredLength) target().setItem(scope.key, raw)
          else memory.set(scope.key, rows)
        }
      } catch { memory.set(scope.key, rows) }
    }
    return memory.has(scope.key) ? 'temporary' : 'saved'
  }
  return {
    switchTo, reload, change, key: () => scope?.key,
    temporary: () => memory.has(scope?.key),
    at: point => rows.get(position(point)),
    values: () => rows.values(), size: () => rows.size,
  }
}
