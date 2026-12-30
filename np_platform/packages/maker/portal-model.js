// A local draft owns the graph. Reading a catalogue binding must never
// copy its map into the authored scene or silently change its pack.
import { gridKind } from '../engine/grid.js'
import { portalReport } from '../shared/portal-network.js'
import { isPortalZone, zoneKey } from '../shared/zone-layers.js'
import { addBoard, maxBoards } from './atlas.js'
import { configureMap, positions, rectangular, terrainOf } from './board.js'
import {
  catalogue, check, copy, entityLabel, entries, fieldsOf, fieldUI, get, group,
  list, names, own, sceneBoards, set,
} from './model.js'
import { layerPreview, newLayer } from './zone-paint.js'

const boardAt = (scene, id) => scene.id === id ? scene : get(scene.atlas?.boards, id)
const pointKey = ({ x, y }) => x + ',' + y
const pair = ({ x, y }) => ({ x, y })

function effectiveScene(source, maps) {
  const { scene, map_bindings: bindings } = source.campaign
  if (source.pack_format !== 2 || !names(bindings).length) return scene
  const projected = { ...scene }
  if (scene.atlas) projected.atlas = { ...scene.atlas, boards: { ...scene.atlas.boards } }
  for (const [id, key] of entries(bindings)) {
    const entry = get(maps, key), board = boardAt(scene, id)
    if (!board || !entry?.map) continue
    const target = id === scene.id ? projected : set(projected.atlas.boards, id, { ...board })
    target.map = entry.map
    if (own(entry, 'zones')) target.zones = entry.zones
  }
  return projected
}

// Resolve conditions on effective entities including inherited and computed
// Booleans. A condition is an ID and a field, never a dot-split string.
export function graphOf(source, inspection, maps = {}) {
  const scene = effectiveScene(source, maps)
  const all = catalogue(source), fields = new Map(), conditions = []
  const rows = new Map(), boards = new Map(), extra = []
  for (const [id, { entity }] of all) {
    const defs = fieldsOf(source, inspection, entity?.type)
    fields.set(id, defs)
    for (const [field, def] of entries(defs)) {
      if (def?.type !== 'Boolean' || def.relation) continue
      conditions.push({ id, field, name: entityLabel(source, id),
        label: fieldUI(source, entity.type, field).label || field })
    }
  }
  for (const [key, board] of sceneBoards(scene)) {
    if (!board?.map && key === null) continue
    const id = key ?? scene.id, map = board?.map
    const binding = source.pack_format === 2 && get(source.campaign.map_bindings, id)
    const bound = binding && get(maps, binding)
    const data = terrainOf(source, inspection, map)
    const valid = rectangular(data)
    if (valid) rows.set(id, data)
    if (binding && !bound?.map) extra.push({ code: 'BOUND', board: id, path: 'map_bindings.' + id })
    else if (!valid) extra.push({ code: 'TERRAIN', board: id, path: id + '.map.terrain' })
    const { tiles, cells, layers } = layerPreview(board, valid ? data : [])
    const doors = layers.filter(isPortalZone)
    const pieces = map ? positions(source, inspection, all, map).cells : new Map()
    boards.set(id, {
      id, key, label: board?.label || id, binding, locked: !!binding && (!bound?.map || own(bound, 'zones')),
      layout: get(scene.boardLayout, id), map, rows: valid ? data : [], tiles, cells, doors, pieces,
      width: tiles[0]?.length || 0, height: tiles.length, grid: gridKind(source.rules?.grid, map),
    })
  }
  const report = portalReport(scene, { rows, fields })
  const selector = get(fields.get(scene.atlas?.id), scene.atlas?.field)
  const readOnly = scene.atlas && (!selector?.writable || selector.constant || selector.type !== 'String')
  if (readOnly && report.edges.length) extra.push({ code: 'SELECTOR', path: 'atlas.field' })
  return { ...report, issues: [...extra, ...report.issues], scene, boards, conditions, readOnly: !!readOnly }
}

export function doorAt(board, cell) {
  return board?.cells.get(pointKey(cell))?.layers.findLast(isPortalZone)
}

export function openCell(board, cell) {
  return !!cell && board.tiles[cell.y]?.[cell.x] > 0
}

// Prefer a clear tile near the chosen entrance. A wall is fine for a drawn
// door, but a landing may never be in a wall. Piece occupancy can change.
function landing(board, near, entrance) {
  const aim = near ?? { x: (board.width - 1) / 2, y: (board.height - 1) / 2 }
  let best, score = Infinity
  for (let y = 0; y < board.height; y++) for (let x = 0; x < board.width; x++) {
    if (!(board.tiles[y][x] > 0)) continue
    const key = x + ',' + y
    const slot = board.cells.get(key)
    if (entrance && slot?.visibility === 'hide') continue
    const distance = Math.abs(x - aim.x) + Math.abs(y - aim.y) +
      (board.pieces.has(key) ? board.width + board.height : 0) +
      (entrance && slot?.layers.some(isPortalZone) ? (board.width + board.height) * 2 : 0)
    if (distance < score) {
      best = { x, y }
      score = distance
      if (!score) return best
    }
  }
  return best
}

function nextId(prefix, used, start = 1) {
  let n = start
  while (used.has(prefix + n)) n++
  return prefix + n
}

export function mapDefaults(graph, from) {
  const board = graph.boards.get(from)
  return {
    key: nextId('map_', new Set([graph.scene.id, ...graph.boards.keys()]), graph.boards.size + 1),
    width: board?.width || 12, height: board?.height || 8, number: graph.boards.size + 1,
  }
}

export function createMap(source, inspection, graph, from, values, t) {
  const { scene } = source.campaign
  const { key, label, width, height } = values
  check(Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 &&
    width * height <= 490000, t('sizeError'))
  if (!scene.map && !graph.boards.size) {
    configureMap(source, inspection, { x: 'x', y: 'y', width, height, keep: false })
    return scene.id
  }
  check(graph.boards.size <= maxBoards, t('limit'))
  check(zoneKey(key) && key !== scene.id && !graph.boards.has(key), t('keyError'))
  check(label?.trim() && label.length <= 120, t('nameError'))
  const template = graph.boards.get(from)
  // A bound board may have a completely different set of pieces. Project
  // its active map temporarily for addBoard, then restore the authored map.
  const original = boardAt(scene, from)
  const previous = original?.map
  try {
    if (template?.binding && original) original.map = template.map
    addBoard(source, inspection, { key, label, width, height, from: template?.key ?? null,
      pieces: values.party === false ? 'none' : 'party' })
  } finally {
    if (template?.binding && original) original.map = previous
  }
  if (template?.map?.grid) scene.atlas.boards[key].map.grid = template.map.grid
  return key
}

export function endpoint(source, graph, selection, t) {
  const { board: id, zone, cell } = selection
  const board = graph.boards.get(id)
  check(board, t('missingMap'))
  const requested = zone && board.doors.find(z => z.id === zone)
  check(!zone || requested, t('missingDoor'))
  let door = requested || (!selection.create && (cell ? doorAt(board, cell) : board.doors[0]))
  if (!door) {
    check(!board.locked, t('boundEdit', board.label))
    const here = cell ?? landing(board, null, true)
    check(openCell(board, here), t('blockedLanding', board.label))
    const target = boardAt(source.campaign.scene, id)
    door = newLayer(target, { id: 'portal' })
    door.label = t('doorName', board.doors.length + 1)
    door.cells.push(pair(here))
    if (target.zones === undefined) target.zones = []
    check(Array.isArray(target.zones), t('badZones'))
    target.zones.push(door)
  }
  const cells = list(door.cells).filter(Boolean)
  const preferred = cell ?? cells.find(c => openCell(board, c)) ?? cells[0]
  const spawn = openCell(board, preferred) ? preferred : landing(board, preferred, false)
  check(spawn, t('blockedLanding', board.label))
  return { board: id, zone: door.id, spawn: pair(spawn) }
}

// Call from a single Draft.edit so a failed drop also rolls back the new
// board, hidden selector, entrance and any other provisional changes.
export function connect(source, graph, from, to, t) {
  const { scene } = source.campaign
  check(from.board !== to.board, t('sameBoard'))
  check(!graph.readOnly, t('readOnly'))
  if (scene.portals === undefined) scene.portals = []
  check(Array.isArray(scene.portals), t('badPortals'))
  const a = endpoint(source, graph, from, t)
  const b = endpoint(source, graph, to, t)
  const id = nextId('link_', new Set(scene.portals.map(p => p?.id)))
  const label = graph.boards.get(a.board).label + ' · ' + graph.boards.get(b.board).label
  scene.portals.push({ id, label: label.length <= 120 ? label : t('linkName', scene.portals.length + 1),
    from: a, to: b, twoWay: true })
  return scene.portals.length - 1
}

export function reveal(source, board, zone, t) {
  check(!board.locked, t('boundEdit', board.label))
  const door = list(boardAt(source.campaign.scene, board.id)?.zones).find(z => isPortalZone(z) && z.id === zone)
  check(door, t('missingDoor'))
  delete door.hidden
}

// Keep the shape of the zone on both square and odd-row hex boards.
// Spawns explicitly placed outside the door are independent of its shape.
export function moveDoor(source, board, zone, point, t) {
  check(!board.locked, t('boundEdit', board.label))
  const scene = source.campaign.scene
  const layer = boardAt(scene, board.id)
  const door = list(layer?.zones).find(z => isPortalZone(z) && z.id === zone)
  check(door?.cells?.length, t('missingDoor'))
  const first = door.cells[0]
  const shift = y => board.grid === 'hex' ? Math.floor(y / 2) : 0
  const dy = point.y - first.y
  const dq = point.x - shift(point.y) - first.x + shift(first.y)
  const moved = new Map()
  for (const cell of door.cells) {
    const y = cell.y + dy
    const x = cell.x + dq - shift(cell.y) + shift(y)
    check(board.rows[y]?.[x] !== undefined, t('beyond'))
    moved.set(pointKey(cell), { x, y })
  }
  door.cells = [...moved.values()]
  const { tiles } = layerPreview(layer, board.rows)
  check(door.cells.some(c => tiles[c.y][c.x] > 0), t('blockedLanding', board.label))
  for (const link of list(scene.portals)) for (const end of [link?.from, link?.to]) {
    if (end?.board !== board.id || end.zone !== zone || !end.spawn) continue
    const match = moved.get(pointKey(end.spawn))
    if (match) end.spawn = pair(match)
  }
}

export function setLayout(scene, id, point, patch = {}) {
  const layout = group(scene, 'boardLayout')
  const item = { ...get(layout, id), x: point.x, y: point.y, ...patch }
  for (const key of ['region', 'floor', 'location']) if (!item[key]) delete item[key]
  set(layout, id, item)
}

// Only graph changes and the selector generated by addBoard can leave the
// local draft. In particular keep the asset registry and pack order intact.
export function applyGraph(target, draft) {
  const scene = draft.campaign.scene
  if (!target.campaign.scene.atlas && scene.atlas) {
    const selector = get(draft.campaign.entities, scene.atlas.id)
    if (selector) {
      set(group(target.rules, 'types'), selector.type, copy(draft.rules.types[selector.type]))
      set(group(target.campaign, 'entities'), scene.atlas.id, copy(selector))
    }
  }
  for (const key of ['map', 'zones', 'hidden', 'atlas', 'portals', 'boardLayout']) {
    if (own(scene, key) || own(target.campaign.scene, key)) set(target.campaign.scene, key, copy(scene[key]))
  }
}
