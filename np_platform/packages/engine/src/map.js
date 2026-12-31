import { requireThat, counter, record, token } from './protocol.js'
import { gridKind, isHex, neighbors } from '../grid.js'
import { validFit } from '../../shared/map-fit.js'
import { validateVisibility } from './visibility.js'
import { configureLayers, layerTiles } from './layers.js'

// Работаем только с локальной копией сцены. В старые карты и снимки
// поле grid не добавляем, политику правил в NP Script не передаём.
export function configureMaps(scene, { grid = 'square', assets }) {
  requireThat(['square', 'hex', 'both'].includes(grid), 'MAP', 'Неизвестный тип сетки в правилах')
  for (const board of [scene, ...Object.values(scene.atlas?.boards ?? {})]) {
    const map = board?.map
    if (!map) continue
    requireThat(record(map) && ['visibility', 'standard', 'materialHistory', 'layers', 'manual'].every(k => !Object.hasOwn(map, k)),
      'MAP', 'Правки ведущего не входят в описание исходной карты')
    requireThat(map.grid === undefined || ['square', 'hex'].includes(map.grid),
      'MAP', 'Укажите квадратную или шестиугольную сетку карты')
    const kind = gridKind(grid, map)
    requireThat(grid === 'both' || grid === kind, 'MAP', 'Правила не поддерживают сетку карты')
    if (kind === 'hex') map.grid = kind
    if (map.background !== undefined) requireThat(token(map.background) && record(assets) &&
      Object.hasOwn(assets, map.background), 'MAP', 'Проверьте ссылку на фон карты')
    if (map.backgroundFit !== undefined) requireThat(map.background !== undefined && validFit(map.backgroundFit),
      'MAP', 'Проверьте привязку фона карты')
    configureLayers(board, assets)
  }
}

export function configurePresence(build, schema) {
  const areas = build.atlas?.areas.values() ?? [build]
  for (const { scene: { map, participants } } of areas) {
    if (map?.presence === undefined) continue
    requireThat(record(map.presence) && Array.isArray(map.pieces), 'MAP', 'Для условий появления нужен словарь полей')
    for (const [id, field] of Object.entries(map.presence)) {
      const type = build.script.entities[id]?.type
      requireThat(map.pieces.includes(id) && !participants.includes(id) && token(field) &&
        schema.types[type]?.fields[field]?.type === 'Boolean',
      'MAP', 'Для появления нужна фигура вне состава и её логическое поле')
      build.conditionalPieces = true
    }
  }
}

export function absent(map, world, id) {
  return map?.presence && Object.hasOwn(map.presence, id) && world.get(id, map.presence[id]) !== true
}

export function indexMap(world, map, stacks) {
  if (map == null) return null
  return withPositions(world, map, terrainIndex(world, map), stacks)
}

// Вне активной доски нужна только матрица. Общая фигура может сейчас
// находиться за границами другой карты или на клетке местного жителя.
export function terrainIndex(world, map) {
  const { x, y, pieces, terrain } = map
  requireThat(token(x) && token(y) && x !== y && Array.isArray(pieces) && new Set(pieces).size === pieces.length,
    'MAP', 'Проверьте поля позиций и список объектов карты')
  const base = Array.isArray(terrain) ? terrain : world.get(terrain.id, terrain.field)
  const width = base[0]?.length
  requireThat(width > 0 && base.every(row => Array.isArray(row) && row.length === width &&
    row.every(cost => Number.isFinite(cost) && cost >= 0)), 'MAP', 'Нужна прямоугольная сетка стоимости клеток')
  const tiles = layerTiles(map, base)
  if (map.landscape) requireThat(map.landscape.rows?.length === tiles.length &&
    map.landscape.rows[0]?.length === width, 'MAP', 'Размер настила должен совпасть с оформлением')
  validateVisibility(map, width, tiles.length)
  let minCost = Infinity
  for (const row of tiles) for (const cost of row) if (cost > 0 && cost < minCost) minCost = cost
  return { tiles, width, minCost, ...(tiles !== base && { underlay: base }) }
}

export function validateZones(scene, index) {
  for (const zone of scene.zones ?? []) {
    if (zone.mode === undefined) continue
    requireThat(zone.cells.every(({ x, y }) => index.tiles[y]?.[x] > 0),
      'ZONE', 'Клетка зоны должна быть проходимой и находиться на карте')
  }
}

export const directions = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]]

// Для A* достаточно двух наборов смещений. Порядок старых восьми
// направлений сохраняем для равных по стоимости квадратных маршрутов.
const hexDirections = [0, 1].map(y => neighbors({ grid: 'hex' }, { x: 0, y })
  .map(cell => [cell.x, cell.y - y]))

export function directionsFor(map, y) {
  return isHex(map) ? hexDirections[y & 1] : directions
}

// Сохранить можно только прежнюю группу на той же клетке за вычетом
// ушедших. Добавить фигуру разрешает ровно один проверенный шаг. Порядок
// map.pieces не определяет, кто внизу, а реакции не дают новых разрешений.
function sharedCells(occupied, width, previous, arrival) {
  const stacks = []
  for (const [key, pieces] of occupied) {
    if (pieces.length === 1) continue
    const x = key % width, y = Math.floor(key / width)
    const allowed = arrival && x === arrival.x && y === arrival.y
      ? [...arrival.others, arrival.actor]
      : previous?.find(cell => cell.x === x && cell.y === y)?.ids
    const present = new Set(pieces)
    const ids = allowed?.filter(id => present.has(id))
    requireThat(ids?.length === pieces.length && new Set(ids).size === pieces.length,
      'MAP', 'Недопустимое совмещение фигур')
    occupied.set(key, ids)
    stacks.push({ x, y, ids })
  }
  if (stacks.length) return stacks.sort((a, b) => a.y - b.y || a.x - b.x)
}

function withPositions(world, map, { tiles, width, minCost, underlay }, previous, arrival) {
  const { x, y, pieces } = map
  const positions = new Map()
  const occupied = new Map()
  const missing = map.presence && new Set()
  for (const id of pieces) {
    const px = world.get(id, x), py = world.get(id, y)
    requireThat(counter(px) && counter(py) && px < width && py < tiles.length,
      'MAP', 'Недопустимая позиция объекта на карте')
    if (absent(map, world, id)) {
      missing.add(id)
      continue
    }
    requireThat(tiles[py][px] > 0, 'MAP', 'Недопустимая позиция объекта на карте')
    const key = py * width + px
    if (occupied.has(key)) occupied.get(key).push(id)
    else occupied.set(key, [id])
    positions.set(id, { x: px, y: py })
  }
  const stacks = occupied.size < positions.size ? sharedCells(occupied, width, previous, arrival) : undefined
  return { tiles, positions, occupied, width, minCost, missing, stacks, grid: map.grid, underlay }
}

// Для пробных шагов и целей перечитываем только изменившиеся слои.
// Отчёты NP Script включают и изменения вычисляемых полей.
// Перед публикацией по-прежнему проверяем всю карту с нуля.
export function afterStep(world, map, index, receipts, arrival) {
  if (!map) return null
  const rebuild = () => withPositions(world, map, terrainIndex(world, map), index.stacks, arrival)
  let moved = false
  for (const receipt of receipts) {
    if (!Array.isArray(receipt?.changes)) return rebuild()
    for (const { id, field } of receipt.changes) {
      if (id === map.terrain.id && field === map.terrain.field) return rebuild()
      if (map.presence?.[id] === field || ((field === map.x || field === map.y) &&
          (index.positions.has(id) || index.missing?.has(id)))) moved = true
    }
  }
  return moved ? withPositions(world, map, index, index.stacks, arrival) : index
}

export function freeCell(index, x, y) {
  return index && counter(x) && counter(y) && index.tiles[y]?.[x] > 0 &&
    !index.occupied.has(y * index.width + x)
}

export function place(world, map, index, id, x, y) {
  requireThat(index?.positions.has(id))
  requireThat(freeCell(index, x, y), 'CELL', 'Клетка недоступна')
  return world.update([{ id, field: map.x, value: x }, { id, field: map.y, value: y }])
}
