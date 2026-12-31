// Layer choices are local to the open editor. The original clipboard is an
// immutable snapshot, including the layers omitted from this particular paste.
import { cellKey } from './modes.js'
import { captureFragment, layerKeys, numberKey, ruleLayers } from './fragment-selection.js'

export const layerNames = {
  pieces: ['Фигуры', 'Pieces'], zones: ['Зоны', 'Zones'], landscape: ['Ландшафт', 'Terrain'],
  walls: ['Стены', 'Walls'], prices: ['Цена шага', 'Move cost'], sight: ['Обзор', 'Sight'],
}

export function captureTransfer(source, inspection, board, shape, directMove = false) {
  // A plain drag of selected pieces is never a request to move the ground.
  // When copying them, also offer the layers below their actual cells.
  if (shape.kind === 'pieces' && !directMove) {
    const numbers = ruleLayers(source, inspection, board).map(item => numberKey(item.field))
    shape = { ...shape, layers: new Set([...layerKeys, ...numbers]) }
  }
  return captureFragment(source, inspection, board, shape)
}

function options(clip) {
  const rows = []
  const add = (key, count, kind = key, item) => {
    if (count) rows.push({ key, count, kind, item })
  }
  add('pieces', clip.pieces.length)
  for (const item of clip.zones) {
    const z = item.zone
    // Named zones have their own identity. Older mode triggers have no ID.
    const key = z.id ? 'zone:' + z.id : 'mode:' + JSON.stringify([z.mode, item.index])
    add(key, z.cells.length, 'zones', item)
  }
  const size = clip.cells.length
  if (clip.palette && clip.layers.has('landscape')) add('landscape', size)
  const blocked = clip.prices.filter(value => !value).length
  if (clip.layers.has('walls')) add('walls', blocked)
  // Preserve the one-step copy gesture on a plain, unit-cost board.
  const plainPiece = clip.kind === 'pieces' && !clip.palette && !clip.numbers.length &&
    !clip.zones.length && clip.prices.every(cost => cost === 1)
  if (clip.layers.has('prices') && !plainPiece) add('prices', size - blocked)
  if (clip.palette && clip.layers.has('sight')) add('sight', size)
  for (const item of clip.numbers) add(numberKey(item.field), size, 'number', item)
  return rows
}

// Previews are disposable. A new wall or an extra zone must never opt itself
// into a saved choice, and a missing checked row invalidates the whole set.
export function transferPlan(state, clip) {
  const entries = options(clip)
  const keys = new Set(entries.map(row => row.key))
  const remembered = !!state.fragmentChoice?.every(key => keys.has(key))
  const defaults = clip.kind === 'pieces' ? ['pieces'] : keys
  const checked = new Set(remembered ? state.fragmentChoice : defaults)
  return { clip, entries, remembered, checked, review: entries.length > 1 }
}

// Only replace the selection on a new clipboard capture or a committed edit.
// A transfer without a dialog keeps an existing compatible choice.
export function rememberLayers(state, plan, choice) {
  if (choice?.remember) state.fragmentChoice = [...choice.keys]
  else if (choice || !plan.remembered) delete state.fragmentChoice
}

export function selectedLayers(plan, checked = plan.checked) {
  const { clip, entries } = plan
  const active = entries.filter(row => checked.has(row.key))
  if (!active.length) return
  const layers = new Set(active.map(row => row.kind === 'zones' ? 'zones' : row.key))
  const zones = active.filter(row => row.kind === 'zones').map(row => row.item)
  const numbers = active.filter(row => row.kind === 'number').map(row => row.item)
  const doors = new Set(zones.map(item => item.zone.id).filter(Boolean))
  const links = clip.links.filter(({ end, portal }) => doors.has(portal[end].zone))
  const pieces = layers.has('pieces') ? clip.pieces : []
  const instances = pieces.length ? clip.instances : { rows: new Map(), people: new Set(), items: new Map() }
  const palette = layers.has('landscape') || layers.has('sight') ? clip.palette : null
  let cells = clip.cells, prices = clip.prices
  const walls = layers.has('walls'), costs = layers.has('prices')
  if (!palette && !numbers.length && walls !== costs) {
    // Wall and move cost share one source grid. Retain the selected half of
    // it and any zone cells. Piece destinations are checked independently.
    const required = new Set()
    for (const { zone } of zones) for (const p of zone.cells) required.add(cellKey(p))
    cells = []
    prices = []
    clip.cells.forEach((point, i) => {
      const price = clip.prices[i]
      if ((price === 0 ? walls : costs) || required.has(cellKey(point))) {
        cells.push(point)
        prices.push(price)
      }
    })
  } else if (!palette && !numbers.length && !walls && !costs) {
    // Removed ground must not block a single piece near the edge of a map.
    const points = new Map()
    for (const p of pieces) points.set(cellKey(p), { x: p.x, y: p.y })
    for (const { zone } of zones) for (const p of zone.cells) points.set(cellKey(p), p)
    cells = [...points.values()]
    prices = []
  }
  const kind = layers.size === 1 && pieces.length ? 'pieces' : clip.kind === 'zone' ? 'zone' : 'area'
  return { ...clip, kind, layers, cells, prices, palette, pieces, zones, numbers, links, instances }
}
