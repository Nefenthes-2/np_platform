// Window geometry is personal. It must not be copied to a project, an undo
// snapshot or another player's view. Maps and other pages have different rails.
export const slots = ['left', 'inspector', 'log', 'party']
const storageKey = 'np.maker.layout.v1'
const clamp = (x, min, max) => Math.min(max, Math.max(min, x))
const finite = n => Number.isFinite(n) && Math.abs(n) <= 32768
const dims = ['x', 'y', 'w', 'h', 'size']

export function readLayout(page, store) {
  let obj
  try { obj = JSON.parse((store ?? localStorage).getItem(storageKey))?.[page] } catch { /* Optional. */ }
  const layout = {}
  for (const id of slots) {
    const row = obj?.[id]
    const pane = layout[id] = { floating: row?.floating === true, hidden: row?.hidden === true }
    for (const key of dims) if (finite(row?.[key])) pane[key] = row[key]
  }
  return layout
}

export function saveLayout(page, layout, store) {
  try {
    const other = page === 'map' ? 'edit' : 'map'
    const record = { [page]: layout, [other]: readLayout(other, store) }
    const target = store ?? localStorage
    target.setItem(storageKey, JSON.stringify(record))
    return true
  } catch { return false }
}

export function measureLayout(model, map, width, height, top) {
  const available = Math.max(0, height - top)
  const docked = id => !model[id].hidden && !model[id].floating
  const side = docked('inspector'), journal = docked('log')
  const compact = width < 960
  const leftDefault = map ? clamp(width * .067, 92, 100) : clamp(width * .18, 195, 275)
  const leftLimit = Math.min(map ? 210 : 420, width * (map ? .19 : .28))
  const left = docked('left')
    ? clamp(model.left.size ?? leftDefault, map ? 82 : 176, leftLimit) : 0
  const maxRight = Math.min(672, Math.max(0, width - left - (compact ? 320 : 440)))
  const right = side || journal
    ? clamp(model.inspector.size ?? clamp(width * .25, 300, 370), compact ? 245 : 292, maxRight) : 0
  const bottom = docked('party')
    ? clamp(model.party.size ?? clamp(height * .14, 106, 124), 85, Math.min(258, available * .35)) : 0
  const log = journal && side
    ? clamp(model.log.size ?? clamp(height * .26, 160, 255), 106, Math.max(0, available - 172))
    : journal ? available : 0
  return { left, right, bottom, log }
}

export function fitFloating(row, name, map, width, height, top) {
  const rail = name === 'left' && map
  const strip = name === 'party'
  const log = name === 'log'
  const w = clamp(row.w ?? (strip ? 575 : rail ? 112 : 354),
    strip ? 255 : rail ? 92 : 275, Math.max(0, width - 8))
  const h = clamp(row.h ?? (strip ? 150 : log ? 240 : 530),
    strip ? 113 : log ? 136 : 214, Math.max(0, height - top - 8))
  const x = clamp(row.x ?? (name === 'left' ? 24 : width - w - 24), 4, width - w - 4)
  const y = clamp(row.y ?? (log || strip ? height - h - 24 : top + 24), top + 4, height - h - 4)
  return { x, y, w, h }
}
