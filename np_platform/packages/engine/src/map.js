import { requireThat, counter, token } from './protocol.js'

export function indexMap(world, map) {
  if (map == null) return null
  const { x, y, pieces, terrain } = map
  requireThat(token(x) && token(y) && x !== y && Array.isArray(pieces) && new Set(pieces).size === pieces.length,
    'MAP', 'Проверьте поля позиций и список объектов карты')
  const tiles = Array.isArray(terrain) ? terrain : world.get(terrain.id, terrain.field)
  const width = tiles[0]?.length
  requireThat(width > 0 && tiles.every(row => Array.isArray(row) && row.length === width &&
    row.every(cost => Number.isFinite(cost) && cost >= 0)), 'MAP', 'Нужна прямоугольная сетка стоимости клеток')
  let minCost = Infinity
  for (const row of tiles) for (const cost of row) if (cost > 0 && cost < minCost) minCost = cost
  return withPositions(world, map, { tiles, width, minCost })
}

function withPositions(world, { x, y, pieces }, { tiles, width, minCost }) {
  const positions = new Map()
  const occupied = new Set()
  for (const id of pieces) {
    const px = world.get(id, x), py = world.get(id, y)
    requireThat(counter(px) && counter(py) && tiles[py]?.[px] > 0 && !occupied.has(py * width + px),
      'MAP', 'Недопустимая позиция объекта на карте')
    occupied.add(py * width + px)
    positions.set(id, { x: px, y: py })
  }
  return { tiles, positions, occupied, width, minCost }
}

// Внутри маршрута отчёт NP Script включает итоговые изменения полей,
// в том числе вычисляемых. Не копируем большую сетку на каждый шаг,
// когда изменились только позиции. Перед публикацией проверяем всё заново.
export function afterStep(world, map, index, receipt) {
  if (!Array.isArray(receipt?.changes)) return indexMap(world, map)
  let moved = false
  for (const { id, field } of receipt.changes) {
    if (id === map.terrain.id && field === map.terrain.field) return indexMap(world, map)
    if ((field === map.x || field === map.y) && index.positions.has(id)) moved = true
  }
  return moved ? withPositions(world, map, index) : index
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
