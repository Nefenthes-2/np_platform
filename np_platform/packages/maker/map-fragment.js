// A fragment is a snapshot in editor memory, never a project property.
// Edits below run on an isolated candidate before a single Draft edit.
import {
  catalogue, check, copy, detachPiece, group, inCampaign, list, set, updateList,
} from './model.js'
import { gridKind } from '../engine/grid.js'
import { isLayer } from '../shared/zone-layers.js'
import { boardSource, editBoard } from './atlas.js'
import { acceptsPosition, terrainOf } from './board.js'
import { cellKey } from './modes.js'
import { checkUnlinked } from './zone-paint.js'
import { cloneInstances, freeName } from './entity-clones.js'
import { translatePoint } from './fragment-selection.js'
import { changeSurface } from './fragment-surface.js'
import { word } from './map-words.js'

export const outsideBoard = () => word('Фрагмент выходит за край карты.', 'The fragment extends beyond the board.')
const moved = (clip, to) => point => translatePoint(clip.hex, point, clip.anchor, to)

export function coordinateIssue(piece, p) {
  if (acceptsPosition(piece.limits, p)) return
  return word('Клетка за границами полей координат', 'Cell outside the coordinate field limits') +
    ' · ' + piece.id + ' (' + p.x + ', ' + p.y + ')'
}

function inside(tiles, p) {
  return Number.isSafeInteger(p.x) && Number.isSafeInteger(p.y) && tiles[p.y]?.[p.x] != null
}

// Validate every target point before writing a row, even when the source
// overlaps the destination. A hole in a hex row is not a rectangular cell.
function destinations(clip, target, tiles) {
  const shift = moved(clip, target)
  const cells = clip.cells.map(shift)
  check(cells.every(p => inside(tiles, p)) &&
    clip.pieces.every(p => inside(tiles, shift(p))), outsideBoard())
  for (const piece of clip.pieces) {
    const issue = coordinateIssue(piece, shift(piece))
    if (issue) throw new Error(issue)
  }
  return { cells, shift }
}

function portalLinks(scene, board, clip, shift, mode, zones, options) {
  const names = new Set(list(scene.portals).map(link => link.id))
  const labels = new Set(list(scene.portals).map(link => link.label))
  if (mode === 'copy' && options.links) {
    for (const { portal, end } of clip.links) {
      const link = copy(portal)
      const other = end === 'from' ? 'to' : 'from'
      check(link[other].board !== board.id,
        word('Для связи нужна другая карта. Отключите копирование переходов.',
          'A link needs another map. Turn off copying links.'))
      link.id = freeName(names, portal.id)
      link.label = freeName(labels, portal.label, ' ', 120)
      const door = link[end]
      door.board = board.id
      door.zone = zones.get(door.zone)
      if (clip.keys.has(cellKey(door.spawn))) door.spawn = shift(door.spawn)
      scene.portals ??= []
      scene.portals.push(link)
    }
  } else if (mode === 'move') {
    for (const link of list(scene.portals)) {
      for (const door of [link.from, link.to]) {
        if (door.board === board.id && zones.has(door.zone) && clip.keys.has(cellKey(door.spawn)))
          door.spawn = shift(door.spawn)
      }
    }
  }
}

function changeZones(scene, board, clip, shift, mode, mapping, options) {
  if (!clip.zones.length) return []
  const listOfZones = board.zones ??= []
  const ids = new Set(listOfZones.map(z => z.id)), labels = new Set(listOfZones.map(z => z.label))
  const zones = new Map(), selected = [], removed = new Set()
  for (const { zone, index } of clip.zones) {
    if (mode === 'copy') {
      const next = copy(zone)
      if (isLayer(next)) {
        next.id = freeName(ids, zone.id)
        next.label = freeName(labels, zone.label, ' ', 120)
        zones.set(zone.id, next.id)
      } else if (Array.isArray(next.participants)) {
        // Explicit rosters must only include real participants.
        next.participants = next.participants.map(id =>
          scene.participants.includes(mapping.get(id)) ? mapping.get(id) : id)
      }
      next.cells = zone.cells.map(shift)
      selected.push(listOfZones.push(next) - 1)
      continue
    }
    const original = listOfZones[index]
    check(original && original.id === zone.id && original.mode === zone.mode,
      word('Состав зон изменился. Выберите область ещё раз.', 'Zones have changed. Select the area again.'))
    const points = new Map()
    for (const p of original.cells) if (!clip.keys.has(cellKey(p))) points.set(cellKey(p), p)
    if (mode === 'move') {
      for (const p of zone.cells.map(shift)) points.set(cellKey(p), p)
      if (isLayer(zone)) zones.set(zone.id, zone.id)
      selected.push(index)
    }
    if (points.size) original.cells = [...points.values()]
    else {
      checkUnlinked(board, original)
      removed.add(original)
    }
  }
  if (removed.size) {
    board.zones = listOfZones.filter(zone => !removed.has(zone))
    if (!board.zones.length) delete board.zones
  }
  portalLinks(scene, board, clip, shift, mode, zones, options)
  return selected
}

function changePieces(source, map, clip, shift, mode, mapping) {
  if (!clip.pieces.length) return []
  const ids = []
  const original = catalogue(source)
  for (const piece of clip.pieces) {
    const id = mode === 'copy' ? mapping.get(piece.id) : piece.id
    if (mode === 'delete') {
      detachPiece(map, id)
      continue
    }
    check(original.has(id), word('Нет фигуры', 'Missing piece') + ' · ' + id)
    if (mode === 'copy') {
      map.pieces = updateList(map.pieces, id, true)
      const condition = clip.instances.rows.get(piece.id).presence
      if (condition) set(group(map, 'presence'), id, condition)
    }
    const entity = inCampaign(source, id)
    const fields = group(entity, 'fields'), point = shift(piece)
    set(fields, map.x, point.x)
    set(fields, map.y, point.y)
    ids.push(id)
  }
  return ids
}

export function editFragment(source, inspection, key, clip, mode, target, options = {}) {
  const local = boardSource(source, key)
  const { map } = local.campaign.scene
  check(['copy', 'move', 'delete'].includes(mode), word('Выберите действие.', 'Choose an action.'))
  check(mode === 'copy' || (key ?? null) === clip.board,
    word('Перенос возможен на исходной карте.', 'Move within the source board.'))
  check((gridKind(source.rules.grid, map) === 'hex') === clip.hex,
    word('Для фрагмента нужна та же форма клеток.', 'Match the cell shape of the source board.'))
  check(!clip.pieces.length || map.x === clip.axes[0] && map.y === clip.axes[1],
    word('Изменились поля координат. Скопируйте ещё раз.', 'Coordinates have changed. Copy again.'))
  const from = terrainOf(local, inspection)
  const { cells, shift } = destinations(clip, mode === 'delete' ? clip.anchor : target, from)
  const mapping = mode === 'copy' ? cloneInstances(source, clip.instances, options) : new Map()
  const ids = changePieces(source, map, clip, shift, mode, mapping)
  let indexes
  editBoard(source, key, draft => {
    changeSurface(source, inspection, key, draft, clip, mode === 'delete' ? [] : cells, mode !== 'copy', from)
    indexes = changeZones(source.campaign.scene, draft.campaign.scene, clip, shift, mode, mapping, options)
  })
  if (mode === 'delete') return { ids, mapping }
  const shape = { kind: clip.kind, cells, anchor: { ...target }, ids, layers: new Set(clip.layers), hex: clip.hex }
  if (clip.kind === 'zone') shape.zone = indexes[0]
  // Reusing the result should not pick up unrelated zones at the destination.
  else if (indexes.length) shape.zoneIndexes = new Set(indexes)
  const placed = clip.pieces.map((piece, index) => ({ id: ids[index], ...shift(piece) }))
  return { shape, ids, placed, indexes, mapping }
}
