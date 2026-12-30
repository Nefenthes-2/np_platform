// The cursor and the entry to settings always stay reachable. Only the
// middle of the rail is customizable. No settings travel with a save.
export const defaultOrder = Object.freeze(['add', 'paint', 'shapes', 'pieces', 'draw', 'stamp', 'list', 'undo'])
export const pinLimit = 16

const list = value => Array.isArray(value) ? value : []
const known = value => [...new Set(list(value).filter(key => defaultOrder.includes(key)))]
const identifier = id => typeof id === 'string' && id.length > 0 && id.length <= 512

export function layoutOf(value) {
  const order = known(value?.order)
  return { order: [...order, ...defaultOrder.filter(key => !order.includes(key))], hidden: known(value?.hidden) }
}

// Never deserialize a command. A preset can only describe the same controls
// as the terrain editor. Check availability against the live map on every use.
export function presetOf(value) {
  if (!Number.isInteger(value?.radius) || value.radius < 0 || value.radius > 3) return
  const { shape, radius, cost, material, kind } = value
  if (!['free', 'line', 'rect', 'area'].includes(shape)) return
  if (cost !== undefined && (!Number.isFinite(cost) || cost < 0)) return
  if (material !== undefined && (!identifier(material) || !identifier(kind))) return
  if (cost === undefined && material === undefined) return
  return { shape, radius, ...(material !== undefined && { material, kind }), ...(cost !== undefined && { cost }) }
}

export function pinsOf(value) {
  const ids = [...new Set(list(value?.ids).filter(identifier))].slice(0, pinLimit)
  const brushes = []
  for (const raw of list(value?.brushes)) {
    const brush = presetOf(raw)
    if (brush && !brushes.some(row => samePreset(row, brush))) brushes.push(brush)
    if (brushes.length === pinLimit) break
  }
  return { ids, brushes }
}

export function samePreset(a, b) {
  return a.shape === b.shape && a.radius === b.radius && a.cost === b.cost &&
    a.material === b.material && a.kind === b.kind
}

// Use separate keys so a template pin cannot overwrite the profile layout,
// or move an author's private sources to an unrelated project.
export function preferences(profile, campaign, storage) {
  const user = profile.normalize('NFC').trim().toLowerCase()
  const key = 'np.runner.palette.v1.' + JSON.stringify(['gm', user])
  const pinsKey = key + '.' + JSON.stringify(campaign)
  function read(name) {
    try { return JSON.parse((storage ?? globalThis.localStorage).getItem(name)) }
    catch { return null }
  }
  function save(name, value) {
    try {
      const target = storage ?? globalThis.localStorage
      target.setItem(name, JSON.stringify(value))
      return true
    } catch { return false }
  }
  const layout = layoutOf(read(key))
  const pins = pinsOf(read(pinsKey))
  return {
    layout, pins,
    saveLayout: () => save(key, layoutOf(layout)),
    savePins: () => save(pinsKey, pinsOf(pins)),
  }
}
