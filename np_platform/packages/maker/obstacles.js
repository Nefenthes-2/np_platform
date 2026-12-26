// Deterministic candidate order for the author. A spanning tree in each
// connected component is trimmed one leaf at a time. Every prefix preserves
// all paths between remaining cells, including all pieces, zones and the two
// extreme passable cells of each component (row-major order).
import { catalogue, check, list, sceneBoards } from './model.js'
import { paint, positions, rectangular, terrainOf } from './board.js'

export const maxSeed = 0xffffffff

function chooser(seed) {
  check(Number.isSafeInteger(seed) && seed >= 0 && seed <= maxSeed, 'Seed — целое число от 0 до 4294967295.')
  return size => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(seed / 4294967296 * size)
  }
}

function neighbours(key, width, count, buffer) {
  let n = 0
  if (key % width) buffer[n++] = key - 1
  if ((key + 1) % width) buffer[n++] = key + 1
  if (key >= width) buffer[n++] = key - width
  if (key + width < count) buffer[n++] = key + width
  return n
}

export function obstacleOrder(tiles, pieces, zones, seed) {
  check(rectangular(tiles), 'Для расстановки преград нужна прямоугольная сетка цен.')
  const random = chooser(seed)
  const width = tiles[0].length, height = tiles.length, count = width * height
  const keep = new Uint8Array(count)
  const open = new Uint8Array(count)
  let available = 0, components = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (tiles[y][x] > 0) { open[y * width + x] = 1; available++ }
  }
  function protect(point, marker) {
    const { x, y } = point ?? {}
    check(Number.isInteger(x) && x >= 0 && x < width && Number.isInteger(y) && y >= 0 && y < height &&
      open[y * width + x], 'Сначала исправьте положение фигур и зон на карте.')
    keep[y * width + x] = marker
  }
  for (const zone of list(zones)) for (const point of list(zone?.cells)) protect(point, 2)
  for (const point of pieces) protect(point, 3)

  const distance = new Int32Array(count).fill(-1)
  const buffer = new Int32Array(4)
  const queue = new Int32Array(count)
  for (let start = 0; start < count; start++) {
    if (!open[start] || distance[start] !== -1) continue
    components++
    let end = start, read = 0, write = 1
    queue[0] = start
    distance[start] = 0
    while (read < write) {
      const key = queue[read++]
      end = Math.max(end, key)
      const n = neighbours(key, width, count, buffer)
      for (let i = 0; i < n; i++) {
        const next = buffer[i]
        if (open[next] && distance[next] === -1) {
          distance[next] = distance[key] + 1
          queue[write++] = next
        }
      }
    }
    keep[start] ||= 1
    keep[end] ||= 1
  }

  // Random ties among shortest paths distribute branches across an open map.
  const parent = new Int32Array(count), children = new Uint8Array(count)
  for (let key = 0; key < count; key++) {
    if (distance[key] <= 0) continue
    const n = neighbours(key, width, count, buffer)
    let choices = 0
    for (let i = 0; i < n; i++) {
      if (distance[buffer[i]] === distance[key] - 1) buffer[choices++] = buffer[i]
    }
    const p = buffer[random(choices)]
    parent[key] = p
    children[p]++
  }
  let pending = 0, length = 0
  for (let key = 0; key < count; key++) {
    if (open[key] && !keep[key] && !children[key]) queue[pending++] = key
  }
  const order = new Int32Array(available)
  while (pending) {
    const i = random(pending), key = queue[i], p = parent[key]
    queue[i] = queue[--pending]
    order[length++] = key
    if (--children[p] === 0 && !keep[p]) queue[pending++] = p
  }
  return { width, height, available, components, keep, open, seed, order: order.subarray(0, length) }
}

export function planObstacles(source, inspection, seed, world = source) {
  const tiles = terrainOf(source, inspection)
  const scene = source.campaign.scene
  const ref = scene.map.terrain
  const all = catalogue(world)
  // Two boards may deliberately use the same writable price matrix. Every
  // piece and zone on that matrix must survive, even outside the open board.
  const boards = Array.isArray(ref) ? [scene] : sceneBoards(world.campaign.scene)
    .map(([, b]) => b).filter(b => b?.map?.terrain?.id === ref.id && b.map.terrain.field === ref.field)
  const pieces = boards.flatMap(b => {
    const { pieces, reserve } = positions(world, inspection, all, b.map)
    // A dormant figure may already be on a closed cell. Nothing to protect
    // there, but invalid coordinates and active figures on walls still fail.
    return [...pieces].filter(([id, p]) => !reserve.has(id) || tiles[p.y]?.[p.x] !== 0)
      .map(([, p]) => p)
  })
  const zones = boards.flatMap(b => list(b.zones))
  const plan = obstacleOrder(tiles, pieces, zones, seed)
  return { ...plan, boards: boards.length }
}

export function applyObstacles(source, inspection, plan, count) {
  check(Number.isSafeInteger(count) && count >= 1 && count <= plan.order.length,
    'Для этого варианта допустимо от 1 до ' + plan.order.length + ' преград.')
  function* cells() {
    for (let i = 0; i < count; i++) {
      const key = plan.order[i]
      yield { x: key % plan.width, y: Math.floor(key / plan.width) }
    }
  }
  paint(source, inspection, cells(), 0)
}
