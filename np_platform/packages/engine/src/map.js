import { requireThat, counter, record, token } from './protocol.js'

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

export function indexMap(world, map) {
  if (map == null) return null
  return withPositions(world, map, terrainIndex(world, map))
}

// Вне активной доски нужна только матрица. Общая фигура может сейчас
// находиться за границами другой карты или на клетке местного жителя.
export function terrainIndex(world, map) {
  const { x, y, pieces, terrain } = map
  requireThat(token(x) && token(y) && x !== y && Array.isArray(pieces) && new Set(pieces).size === pieces.length,
    'MAP', 'Проверьте поля позиций и список объектов карты')
  const tiles = Array.isArray(terrain) ? terrain : world.get(terrain.id, terrain.field)
  const width = tiles[0]?.length
  requireThat(width > 0 && tiles.every(row => Array.isArray(row) && row.length === width &&
    row.every(cost => Number.isFinite(cost) && cost >= 0)), 'MAP', 'Нужна прямоугольная сетка стоимости клеток')
  if (map.landscape) requireThat(map.landscape.rows?.length === tiles.length &&
    map.landscape.rows[0]?.length === width, 'MAP', 'Размер настила должен совпасть с оформлением')
  let minCost = Infinity
  for (const row of tiles) for (const cost of row) if (cost > 0 && cost < minCost) minCost = cost
  return { tiles, width, minCost }
}

export function validateZones(scene, index) {
  for (const zone of scene.zones ?? []) {
    requireThat(zone.cells.every(({ x, y }) => index.tiles[y]?.[x] > 0),
      'ZONE', 'Клетка зоны должна быть проходимой и находиться на карте')
  }
}

// Только на промежуточном шаге маршрута на одной клетке могут оказаться
// две заранее известные фигуры. Новая фигура из реакции сюда не допускается.
function sharedStep(positions, transit, id, x, y) {
  if (!transit || x !== transit.x || y !== transit.y) return false
  const { actor, other } = transit
  if (id !== actor && id !== other) return false
  const pair = positions.get(id === actor ? other : actor)
  return pair?.x === x && pair.y === y
}

function withPositions(world, map, { tiles, width, minCost }, transit) {
  const { x, y, pieces } = map
  const positions = new Map()
  const occupied = new Set()
  const missing = map.presence && new Set()
  for (const id of pieces) {
    const px = world.get(id, x), py = world.get(id, y)
    requireThat(counter(px) && counter(py) && px < width && py < tiles.length,
      'MAP', 'Недопустимая позиция объекта на карте')
    if (absent(map, world, id)) {
      missing.add(id)
      continue
    }
    requireThat(tiles[py][px] > 0 && (!occupied.has(py * width + px) || sharedStep(positions, transit, id, px, py)),
      'MAP', 'Недопустимая позиция объекта на карте')
    occupied.add(py * width + px)
    positions.set(id, { x: px, y: py })
  }
  return { tiles, positions, occupied, width, minCost, missing }
}

// Для пробных шагов и целей перечитываем только изменившиеся слои.
// Отчёты NP Script включают и изменения вычисляемых полей.
// Перед публикацией по-прежнему проверяем всю карту с нуля.
export function afterStep(world, map, index, receipts, transit) {
  if (!map) return null
  const rebuild = () => withPositions(world, map, terrainIndex(world, map), transit)
  let moved = false
  for (const receipt of receipts) {
    if (!Array.isArray(receipt?.changes)) return rebuild()
    for (const { id, field } of receipt.changes) {
      if (id === map.terrain.id && field === map.terrain.field) return rebuild()
      if (map.presence?.[id] === field || ((field === map.x || field === map.y) &&
          (index.positions.has(id) || index.missing?.has(id)))) moved = true
    }
  }
  return moved ? withPositions(world, map, index, transit) : index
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
