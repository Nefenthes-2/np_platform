import { gridKind } from '../engine/grid.js'
import { check, copy, get, list } from './model.js'
import { boardSource } from './atlas.js'
import { positionLimits, positions, terrainOf } from './board.js'
import { numberLayer } from './numbers.js'
import { cellKey } from './modes.js'
import { captureInstances } from './entity-clones.js'
import { chooseIds, selectionIds } from './selection.js'
import { word } from './map-words.js'

export const layerKeys = ['pieces', 'zones', 'landscape', 'walls', 'prices', 'sight']
export const numberKey = name => 'number:' + name
export const rectBounds = (a, b) => ({
  left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y),
})

export function rectanglePoints(a, b) {
  const { top, bottom, left, right } = rectBounds(a, b)
  const points = []
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) points.push({ x, y })
  return points
}

// Odd rows are shifted half a step. Moving in axial coordinates preserves the
// neighbours of every hexagon, including when a group crosses an odd row.
export function translatePoint(hex, point, from, to) {
  const y = point.y + to.y - from.y
  let x = point.x + to.x - from.x
  if (hex) x += Math.floor(y / 2) - Math.floor(point.y / 2) - Math.floor(to.y / 2) + Math.floor(from.y / 2)
  return { x, y }
}

export function translatedAnchor(shape, from, to) {
  return translatePoint(shape.hex, shape.anchor, from, to)
}

export function ruleLayers(source, inspection, key) {
  const { fields } = numberLayer(source, inspection, key)
  return fields.map(field => numberLayer(source, inspection, key, field)).filter(layer => layer.ready)
}

export function boxSelection(source, inspection, key, a, b, layers) {
  const local = boardSource(source, key)
  const { map } = local.campaign.scene
  const cells = rectanglePoints(a, b)
  const keys = new Set(cells.map(cellKey))
  const ids = [...positions(local, inspection).pieces].filter(([, p]) => keys.has(cellKey(p))).map(([id]) => id)
  const numbers = ruleLayers(source, inspection, key).map(layer => numberKey(layer.field))
  return { cells, ids, layers: new Set(layers ?? [...layerKeys, ...numbers]), anchor: cells[0],
    hex: gridKind(source.rules.grid, map) === 'hex', kind: 'area' }
}

export function selectionPatch(shape) {
  const ids = shape.layers.has('pieces') ? shape.ids : []
  return { ...chooseIds(ids), fragment: shape, tool: 'select', multiple: false,
    mapFocus: shape.anchor, cursor: shape.anchor }
}

export function selectedArea(ctx, placement) {
  const { source, state, inspection } = ctx
  if (state.fragment) return state.fragment
  const { scene } = source.campaign
  const ids = selectionIds(state)
  const hex = gridKind(source.rules.grid, scene.map) === 'hex'
  if (ids.length) {
    if (!ids.every(id => placement.pieces.has(id))) return
    const cells = [...new Map(ids.map(id => {
      const p = placement.pieces.get(id)
      return [cellKey(p), p]
    })).values()]
    return { kind: 'pieces', hex, cells, ids, anchor: cells[0], layers: new Set(['pieces']) }
  }
  if (state.inspectedZone != null) {
    const cells = list(scene.zones?.[state.inspectedZone]?.cells)
    if (!cells.length) return
    return { kind: 'zone', hex, cells, ids: [], anchor: cells[0],
      zone: state.inspectedZone, layers: new Set(['zones']) }
  }
  if (state.cursor) {
    // Picking the cell in a stack explicitly leaves its occupants out.
    const cell = boxSelection((ctx.world || ctx).source, inspection, state.boardKey, state.cursor, state.cursor)
    cell.layers.delete('pieces')
    cell.ids = []
    return cell
  }
}

export function captureFragment(source, inspection, key, shape) {
  const local = boardSource(source, key)
  const { scene } = local.campaign
  const { map } = scene
  const tiles = terrainOf(local, inspection)
  const { anchor, layers } = shape
  const cells = shape.cells.map(({ x, y }) => {
    check(Number.isSafeInteger(x) && Number.isSafeInteger(y) && tiles[y]?.[x] != null,
      word('Обновите выделение внутри карты.', 'Select an area within the board.'))
    return { x, y }
  })
  const keys = new Set(cells.map(cellKey))
  const zones = []
  if (layers.has('zones')) {
    list(scene.zones).forEach((zone, index) => {
      if (shape.zone != null && index !== shape.zone) return
      if (shape.zoneIndexes && !shape.zoneIndexes.has(index)) return
      const part = list(zone.cells).filter(p => keys.has(cellKey(p)))
      if (part.length) zones.push({ index, zone: copy({ ...zone, cells: part }) })
    })
  }
  const numbers = []
  for (const layer of layers) if (layer.startsWith('number:')) {
    const data = numberLayer(source, inspection, key, layer.slice(7))
    check(data.ready, data.reason)
    numbers.push({ field: data.field, values: cells.map(({ x, y }) => data.values[y][x]) })
  }
  const spots = positions(local, inspection)
  const ids = layers.has('pieces') ? shape.ids : []
  const instances = captureInstances(source, inspection, map, ids)
  const pieces = ids.map(id => {
    const point = spots.pieces.get(id)
    check(point && tiles[point.y]?.[point.x] != null, word('Проверьте расстановку', 'Check placement') + ' · ' + id)
    return { id, ...point, reserve: spots.reserve.has(id), limits: positionLimits(inspection, map, id) }
  })
  const prices = cells.map(({ x, y }) => tiles[y][x])
  const materials = (layers.has('landscape') || layers.has('sight')) && map.landscape
  const codes = materials && cells.map(({ x, y }) => materials.rows[y][x])
  const legend = codes && Object.fromEntries([...new Set(codes)].map(code => [code, copy(get(materials.legend, code))]))
  const palette = codes ? { codes, legend } : null
  const doors = new Set(zones.map(item => item.zone.id).filter(Boolean))
  const links = list(source.campaign.scene.portals).flatMap(portal =>
    ['from', 'to'].filter(end => portal[end].board === scene.id && doors.has(portal[end].zone))
      .map(end => ({ end, portal: copy(portal) })))
  const costs = prices.some(cost => layers.has(cost ? 'prices' : 'walls'))
  check(costs || pieces.length || zones.length || palette || numbers.length,
    word('На выбранных слоях ничего нет.', 'The selected layers are empty.'))
  return { cells, anchor, keys, layers: new Set(layers), kind: shape.kind, prices, palette, numbers, pieces,
    zones, links, instances, board: key ?? null, axes: [map.x, map.y], hex: gridKind(source.rules.grid, map) === 'hex' }
}
