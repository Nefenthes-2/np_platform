import { isLayer, layerIssue } from '../../shared/zone-layers.js'
import { counter, requireThat, token } from './protocol.js'
import { manualMask, withLayerMask } from './visibility.js'

const key = (x, y) => x + ',' + y
const empty = []

export function layersAt(map, x, y) {
  return map?.layers?.cells.get(key(x, y)) ?? empty
}

export function inLayer(map, id, x, y) {
  return typeof id === 'string' && counter(x) && counter(y) &&
    layersAt(map, x, y).some(zone => zone.id === id)
}

export function terrainAt(map, x, y) {
  if (!counter(x) || !counter(y)) return ''
  const code = map?.landscape?.rows[y]?.[x]
  return !code || code === ' ' ? '' : code
}

// Положение ищем в работающем мире. Внутри действия оно может уже
// отличаться от позиции на начало пробы. В карту ничего не записываем.
export function scriptMap(map, world, actor) {
  if (!map) return
  const placed = map.pieces.includes(actor)
  function pos(axis, value) {
    if (value !== undefined || !placed) return value
    if (map.presence && Object.hasOwn(map.presence, actor) && !world.get(actor, map.presence[actor])) return
    return world.get(actor, map[axis])
  }
  return {
    inZone: (id, x, y) => inLayer(map, id, pos('x', x), pos('y', y)),
    terrainAt: (x, y) => terrainAt(map, pos('x', x), pos('y', y)),
  }
}

// Подготовка выполняется один раз на доску и при правке её формы.
// И порядок выдачи, и очередь событий соответствуют порядку объявления.
// Для каждого независимого свойства побеждает последняя явная запись.
function indexed(map, zones) {
  const cells = new Map(), tiles = [], rows = new Map()
  let motion = false, turn = false, width = 0, height = 0, hidden = 0
  for (const zone of zones.values()) {
    // Скрытие меняет только выдачу слоя и доступ к двери. Для правил
    // достаточно неизменяемой части, общей для всех клеток этого слоя.
    const ref = { id: zone.id, label: zone.label, logic: zone.logic }
    const events = zone.logic?.events
    if (events?.enter || events?.leave || events?.stay) motion = true
    if (events?.turn) turn = true
    for (const { x, y } of zone.cells) {
      const k = key(x, y)
      if (!cells.has(k)) cells.set(k, [])
      cells.get(k).push(ref)
      width = Math.max(width, x + 1)
      height = Math.max(height, y + 1)
    }
  }
  for (const [k, list] of cells) {
    let passable, cost, visibility
    for (const { logic } of list) {
      if (!logic) continue
      passable = logic.passable ?? passable
      cost = logic.cost ?? cost
      visibility = logic.visibility ?? visibility
    }
    const [x, y] = k.split(',').map(Number)
    if (passable !== undefined || cost !== undefined) tiles.push({ x, y, passable, cost })
    if (visibility === 'hide' || visibility === 'show') {
      if (!rows.has(y)) rows.set(y, new Map())
      rows.get(y).set(x, visibility === 'hide' ? '1' : '2')
      if (visibility === 'hide') hidden++
    }
  }
  const layers = { zones, cells, tiles, width, height, motion, turn }
  if (rows.size) layers.mask = { rows, hidden }
  return withLayerMask({ ...map, layers }, manualMask(map))
}

export function configureLayers(board, assets) {
  const zones = new Map()
  if (!Array.isArray(board.zones)) return
  for (const zone of board.zones) {
    if (!isLayer(zone)) continue
    const issue = layerIssue(zone, { assets: assets ?? {} })
    requireThat(!issue, 'ZONE', issue?.message)
    requireThat(board.map && !zones.has(zone.id), 'ZONE', 'Зоне нужна карта и уникальный ID на этой доске')
    zones.set(zone.id, zone)
  }
  if (zones.size) board.map = indexed(board.map, zones)
}

// Сохраняем исходную матрицу для NP Script и кисти цены. Обзор, поиск
// пути, расстановка и память пользуются одной эффективной сеткой.
export function layerTiles(map, base) {
  const { layers } = map
  if (!layers) return base
  requireThat(layers.width <= base[0].length && layers.height <= base.length,
    'MAP', 'Клетки зоны должны находиться внутри карты')
  if (!layers.tiles.length) return base
  const rows = base.slice()
  for (const { x, y, passable, cost } of layers.tiles) {
    const initial = base[y][x]
    const open = passable ?? (initial > 0)
    const price = open ? cost ?? (initial || 1) : 0
    if (price === initial) continue
    if (rows[y] === base[y]) rows[y] = base[y].slice()
    rows[y][x] = price
  }
  return rows
}

export function editLayer(map, { kind, id, hidden, cells, erase }) {
  const layer = map?.layers?.zones.get(id)
  requireThat(token(id) && layer, 'ZONE', 'Выберите существующую зону на текущей карте')
  const zones = new Map(map.layers.zones)
  if (kind === 'zoneVisibility') {
    requireThat(typeof hidden === 'boolean' && hidden !== !!layer.hidden,
      'ZONE', 'Укажите новое состояние видимости зоны')
    zones.set(id, { ...layer, hidden })
    return { ...map, layers: { ...map.layers, zones } }
  }
  requireThat(typeof erase === 'boolean', 'ZONE', 'Выберите добавление или стирание клеток зоны')
  const next = new Map(layer.cells.map(cell => [key(cell.x, cell.y), cell]))
  for (const { x, y } of cells) {
    if (erase) next.delete(key(x, y))
    else next.set(key(x, y), { x, y })
  }
  requireThat(next.size, 'ZONE', 'В зоне должна остаться хотя бы одна клетка')
  requireThat(next.size !== layer.cells.length, 'ZONE', 'Эти клетки не меняют форму зоны')
  const updated = { ...layer, cells: [...next.values()] }
  const issue = layerIssue(updated)
  requireThat(!issue, 'ZONE', issue?.message)
  zones.set(id, updated)
  return indexed(map, zones)
}
