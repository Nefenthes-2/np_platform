// A resize produces an immutable plan for both the preview and the final
// write. The author can move the camera and adjust the artwork without
// resampling the board on every pointer event.
import { cellAt, cellCenter, gridKind, gridSize, neighbors } from '../engine/grid.js'
import { boardSource, editBoard, otherBoards } from './atlas.js'
import { acceptsPosition, configureMap, grid, positionLimits, positions, rectangular, terrainOf, writeTerrain } from './board.js'
import { ruleLayers } from './fragment-selection.js'
import { writePolicy, writeShape } from './grid-settings.js'
import { check, copy, entityLabel, group, inCampaign, list, same, set } from './model.js'
import { layerPreview } from './zone-paint.js'
import { word as w } from './map-words.js'

const inside = (p, width, height) =>
  Number.isInteger(p?.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < width && p.y < height
const clamp = (n, limit) => Math.min(limit - 1, Math.max(0, n))
const index = (x, y, width) => y * width + x

export function mapBasis(source, inspection, key = null) {
  const local = boardSource(source, key)
  const { scene } = local.campaign
  const { map } = scene
  const before = terrainOf(local, inspection)
  const tiles = rectangular(before) ? before : []
  const placement = positions(local, inspection)
  const kind = gridKind(source.rules.grid, map)
  const pieces = [...placement.pieces].map(([id, point]) => ({
    id, ...point, label: entityLabel(source, id), reserve: placement.reserve.has(id), limits: positionLimits(inspection, map, id),
    shared: otherBoards(source.campaign.scene, key, id).map(([name, board]) => board.label || name || source.campaign.scene.id),
  }))
  const doors = []
  for (const [i, portal] of list(source.campaign.scene.portals).entries())
    for (const end of ['from', 'to']) if (portal[end]?.board === scene.id)
      doors.push({ index: i, end, label: portal.label, ...portal[end].spawn })
  return { width: tiles[0]?.length ?? 0, height: tiles.length, grid: kind, tiles, pieces, doors,
    zones: list(scene.zones), landscape: map?.landscape, numbers: ruleLayers(source, inspection, key) }
}

function projection(from, to) {
  const start = gridSize(from, from.width, from.height)
  const end = gridSize(to, to.width, to.height)
  const scaleX = end.width / start.width, scaleY = end.height / start.height
  return p => {
    const center = cellCenter(from, p)
    const pixel = { x: center.x * scaleX, y: center.y * scaleY }
    const cell = cellAt(to, pixel)
    if (inside(cell, to.width, to.height)) return cell
    // A clipped hex can be nearer a valid centre in the neighbouring
    // staggered row. Test the nearest column in each candidate row.
    let best, distance = Infinity
    const row = clamp(cell.y, to.height)
    for (let y = Math.max(row - 1, 0); y <= Math.min(row + 1, to.height - 1); y++) {
      const x = clamp(Math.floor(pixel.x - (to.grid === 'hex' ? (y & 1) * .5 : 0)), to.width)
      const c = cellCenter(to, { x, y })
      const d = (c.x - pixel.x) ** 2 + (c.y - pixel.y) ** 2
      if (d < distance) { best = { x, y }; distance = d }
    }
    return best
  }
}

function freeSpot(layout, point, occupied, limits, blocked) {
  const { tiles } = layout
  const height = tiles.length, width = tiles[0].length
  function free(p) {
    if (!tiles[p.y][p.x]) return false
    const other = occupied?.get(index(p.x, p.y, width))
    if (other) blocked.push(other)
    return !other
  }
  if (free(point)) return point
  const seen = new Set([index(point.x, point.y, width)])
  const queue = [point]
  for (let i = 0; i < queue.length; i++) {
    for (const cell of neighbors(layout, queue[i])) {
      if (!inside(cell, width, height) || !acceptsPosition(limits, cell)) continue
      const key = index(cell.x, cell.y, width)
      if (seen.has(key)) continue
      if (free(cell)) return cell
      seen.add(key)
      queue.push(cell)
    }
  }
}

function reserveCell(layout, start, occupied) {
  // A local collision can require vacating a chain of earlier placements.
  // Search for a free destination without disturbing them until the whole
  // chain is known. Equal ranges expose the same set of alternatives.
  const queue = [start], parent = new Map([[start, null]]), searched = new Set()
  const width = layout.tiles[0].length
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i], limits = node.item.limits
    const key = limits && [limits.left, limits.right, limits.top, limits.bottom].join(',')
    if (searched.has(key)) continue
    searched.add(key)
    const blocked = []
    let to = freeSpot(layout, node.dest, occupied, limits, blocked)
    if (to) {
      for (let piece = node; piece; piece = parent.get(piece)) {
        const previous = piece.dest
        piece.dest = to
        occupied?.set(index(to.x, to.y, width), piece)
        to = previous
      }
      return
    }
    for (const piece of blocked) if (!parent.has(piece)) {
      parent.set(piece, node)
      queue.push(piece)
    }
  }
  throw new Error(w('Не хватает проходимых клеток в пределах координат. Увеличьте карту или освободите место.',
    'Not enough walkable cells within the coordinate limits. Enlarge the map or clear some space.'))
}

function projectZones(basis, size, forward, lookup) {
  const { width, height } = size
  const zones = []
  if (!basis.zones.length) return zones
  // Index once. Hundreds of one-cell triggers should not require hundreds
  // of complete passes over a large board on every dimension change.
  const first = new Int32Array(basis.width * basis.height).fill(-1)
  const next = new Int32Array(lookup.length)
  for (let i = lookup.length - 1; i >= 0; i--) {
    const source = lookup[i]
    if (source < 0) continue
    next[i] = first[source]
    first[source] = i
  }
  for (const zone of basis.zones) {
    const cells = [], seen = new Set()
    for (const cell of list(zone.cells)) {
      check(inside(cell, basis.width, basis.height), w('Проверьте клетки зоны.', 'Check the zone cells.'))
      const start = first[index(cell.x, cell.y, basis.width)]
      // A one-cell doorway must survive a reduction even if the nearest
      // neighbour sampler skipped its original cell.
      for (let i = start; i >= 0; i = next[i]) {
        if (!seen.has(i)) cells.push({ x: i % width, y: Math.floor(i / width) })
        seen.add(i)
      }
      if (start >= 0) continue
      const p = forward(cell)
      check(inside(p, width, height), w('Зона выходит за край. Включите пересчёт.',
        'Zone out of bounds. Enable repositioning.'))
      const id = index(p.x, p.y, width)
      if (!seen.has(id)) { seen.add(id); cells.push(p) }
    }
    zones.push({ ...zone, cells })
  }
  return zones
}

export function planResize(basis, options) {
  const { width, height, grid: kind, reposition = true, numbers = true } = options
  const size = { width, height, grid: kind }
  check(Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 &&
    width * height <= 490000, w('Допустимо от 1 до 490 000 клеток. Укажите целые размеры.',
      'Use whole dimensions for 1 to 490,000 cells.'))
  check(kind === 'square' || kind === 'hex', w('Выберите форму сетки.', 'Choose the grid shape.'))
  const resizing = width !== basis.width || height !== basis.height
  const changed = resizing || kind !== basis.grid
  const plan = { ...basis, ...size, resizing, changed, reposition, altered: 0, adjusted: 0, numbers: [] }
  if (basis.replacement) plan.tiles = grid(width, height, basis.replacement)
  if (!changed) return plan
  if (!basis.height) return { ...plan, tiles: grid(width, height, basis.replacement) }
  const scale = resizing && reposition
  const forward = scale ? projection(basis, size) : p => ({ x: p.x, y: p.y })
  const reverse = scale ? projection(size, basis) : p => p
  const lookup = new Int32Array(width * height)
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    const p = reverse({ x, y })
    lookup[i] = inside(p, basis.width, basis.height) ? index(p.x, p.y, basis.width) : -1
  }
  function resample(array, fill, string = false) {
    const rows = []
    for (let y = 0, i = 0; y < height; y++) {
      const row = new Array(width)
      for (let x = 0; x < width; x++, i++) {
        const cell = lookup[i]
        row[x] = cell === -1 ? fill : array[Math.floor(cell / basis.width)][cell % basis.width]
      }
      rows.push(string ? row.join('') : row)
    }
    return rows
  }
  if (!basis.replacement && resizing) plan.tiles = resample(basis.tiles, 1)
  if (resizing && basis.landscape) {
    const { rows, legend } = basis.landscape
    const keys = Object.keys(legend)
    const fill = keys.find(k => legend[k]?.kind === 'grass') ?? keys[0]
    plan.landscape = { legend, rows: resample(rows, fill, true) }
  }
  if (resizing && numbers) plan.numbers = basis.numbers.map(({ id, field, values }) =>
    ({ id, field, values: resample(values, 0) }))
  if (resizing) plan.zones = projectZones(basis, size, forward, lookup)

  const effective = { grid: kind, tiles: layerPreview(plan, plan.tiles).tiles }
  function aim(item) {
    check(inside(item, basis.width, basis.height), w('Проверьте начальную позицию', 'Check the starting position') + ' · ' + item.label)
    const goal = forward(item)
    check(inside(goal, width, height), w('За краем карты. Включите пересчёт', 'Outside board. Enable repositioning') + ' · ' + item.label)
    let seed = goal
    const limited = scale && !acceptsPosition(item.limits, goal)
    if (limited) {
      const { left, top, right, bottom } = item.limits
      seed = { x: Math.max(left, Math.min(right, goal.x)), y: Math.max(top, Math.min(bottom, goal.y)) }
      check(inside(seed, width, height) && acceptsPosition(item.limits, seed),
        w('На карте нет допустимых координат', 'No valid coordinates on the board') + ' · ' + item.label)
    }
    return { item, goal, dest: seed, limited }
  }
  function report({ item, goal, dest, limited }) {
    const moved = item.x !== dest.x || item.y !== dest.y
    const adjusted = goal.x !== dest.x || goal.y !== dest.y
    if (moved) plan.altered++
    if (adjusted) plan.adjusted++
    return { ...item, ...dest, before: { x: item.x, y: item.y }, moved, adjusted, limited }
  }
  // Give a piece locked to a narrow range its choice before a free-moving
  // piece can take the only reachable cell. Never reorder the roster itself.
  const span = (low, high, size) => Math.max(0, Math.min(size - 1, high) - Math.max(0, low) + 1)
  const area = ({ limits: b }) => b ?
    span(b.left, b.right, width) * span(b.top, b.bottom, height) : width * height
  const pieces = basis.pieces.map(aim), doors = basis.doors.map(aim)
  if (scale) {
    const occupied = new Map()
    const active = pieces.filter(p => !p.item.reserve)
    active.sort((a, b) => area(a.item) - area(b.item))
    for (const p of active) reserveCell(effective, p, occupied)
    for (const door of doors) reserveCell(effective, door)
  }
  plan.pieces = pieces.map(report)
  plan.doors = doors.map(report)
  return plan
}

// Apply only to an isolated candidate. Callers validate that entire project,
// including other boards sharing these coordinate fields, before editing.
export function writeResize(source, inspection, key, plan, options) {
  const { grid: kind, width, height } = plan
  const { x, y, ref, useTarget = false, fit } = options
  const policy = source.rules.grid ?? 'square'
  if (policy !== 'both' && kind !== policy) {
    check(options.expandPolicy, w('Разрешите обе сетки в правилах.', 'Allow both grid shapes in the rules.'))
    writePolicy(source, 'both')
  }
  editBoard(source, key, local => {
    const { scene } = local.campaign
    if (useTarget) scene.map = { ...scene.map, terrain: ref }
    configureMap(local, inspection, { x, y, width, height, ref })
    const map = scene.map
    writeShape(local, map, kind)
    if (plan.resizing && (!useTarget || !same(plan.tiles, terrainOf(local, inspection))))
      writeTerrain(local, copy(plan.tiles), inspection)
    if (plan.resizing && plan.landscape) map.landscape = copy(plan.landscape)
    if (plan.resizing && plan.zones.length) scene.zones = copy(plan.zones)
    if (options.background) options.background.write(local, map, 'background')
    if (fit !== undefined) set(map, 'backgroundFit', fit && map.background ? { ...fit } : undefined)
  })
  for (const piece of plan.pieces) {
    if (!piece.moved) continue
    const fields = group(inCampaign(source, piece.id), 'fields')
    set(fields, x, piece.x)
    set(fields, y, piece.y)
  }
  for (const door of plan.doors) {
    if (!door.moved) continue
    source.campaign.scene.portals[door.index][door.end].spawn = { x: door.x, y: door.y }
  }
  for (const { id, field, values } of plan.numbers) {
    // A caller can plan with the old field and select a different price field at commit.
    if (ref?.id === id && ref.field === field) continue
    set(group(inCampaign(source, id), 'fields'), field, copy(values))
  }
}
