// Host / authoring only. Reachability is directional and assumes every
// Boolean condition can become true. No attempt to infer script-driven travel.
import { cellIssue, isLayer, isPortalZone, objectIssue, zoneKey, zoneLabel } from './zone-layers.js'

const pairs = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : []
const list = value => Array.isArray(value) ? value : []

// Applied passability has precedence over a cost. A painted price alone
// cannot make a wall walkable, including in the preview of a spawn point.
export function passageIndex(zones) {
  const flags = new Map()
  for (const zone of list(zones)) {
    if (!isLayer(zone) || typeof zone.logic?.passable !== 'boolean') continue
    for (const cell of list(zone.cells)) if (cell) flags.set(cell.x + ',' + cell.y, zone.logic.passable)
  }
  return (rows, x, y) => rows?.[y]?.[x] !== undefined && (flags.get(x + ',' + y) ?? rows[y][x] > 0)
}

function boardIndex(scene, rows) {
  const boards = new Map()
  function add(id, entry) {
    const grid = rows?.has(id) ? rows.get(id) : entry?.map?.terrain
    const layers = list(entry?.zones)
    const exits = new Map(layers.filter(isPortalZone).map(zone => [zone.id, zone]))
    const passable = passageIndex(layers), concealed = new Set(), blocked = new Set()
    // A hidden door closes both ends. In contrast, an opaque cell mask
    // prevents entering here, but the other end can still lead to this map.
    if (exits.size) {
      for (const zone of layers) {
        const visibility = zone?.logic?.visibility
        if (visibility === undefined) continue
        for (const cell of list(zone.cells)) if (cell) {
          const key = cell.x + ',' + cell.y
          if (visibility === 'hide') concealed.add(key)
          else concealed.delete(key)
        }
      }
      for (const [key, zone] of exits) {
        if (!list(zone.cells).some(c => c && !concealed.has(c.x + ',' + c.y) &&
          (!Array.isArray(grid) || passable(grid, c.x, c.y)))) blocked.add(key)
      }
    }
    boards.set(id, { id, label: entry?.label ?? id, exits, passable, blocked,
      rows: Array.isArray(grid) ? grid : undefined })
  }
  if (scene.map) add(scene.id, scene)
  for (const [id, board] of pairs(scene.atlas?.boards)) add(id, board)
  return boards
}

function layoutIssues(layout, boards, issues) {
  if (layout === undefined) return
  const shape = objectIssue(layout, 'boardLayout')
  if (shape) return void issues.push(shape)
  for (const [id, entry] of Object.entries(layout)) {
    const path = 'boardLayout.' + id
    const fail = (code, key, message) => issues.push({ code, path: path + key, message, board: id })
    if (!boards.has(id)) {
      fail('MISSING_REF', '', 'в раскладке указана отсутствующая карта')
      continue
    }
    const invalid = objectIssue(entry, path, ['x', 'y', 'region', 'floor', 'location'])
    if (invalid) {
      issues.push({ ...invalid, board: id })
      continue
    }
    for (const axis of ['x', 'y']) if (!Number.isFinite(entry[axis]))
      fail('MAP', '.' + axis, 'нужна числовая координата узла')
    for (const key of ['region', 'floor', 'location']) {
      if (entry[key] !== undefined && !zoneLabel(entry[key]))
        fail('TEXT', '.' + key, 'нужно название до 120 символов')
    }
  }
}

function endIssue(end, path, boards) {
  const issue = objectIssue(end, path, ['board', 'zone', 'spawn'])
  if (issue) return issue
  const node = boards.get(end.board)
  if (!node) return { code: 'MISSING_REF', path: path + '.board', message: 'карта не найдена' }
  if (!node.exits.has(end.zone))
    return { code: 'MISSING_REF', path: path + '.zone', message: 'на этой карте нет такой зоны-портала' }
  const point = path + '.spawn'
  const invalid = cellIssue(end.spawn, point, node.rows)
  if (invalid) return invalid
  if (node.rows && !node.passable(node.rows, end.spawn.x, end.spawn.y))
    return { code: 'MAP', path: point, message: 'для появления выберите проходимую клетку' }
  return null
}

function conditionIssue(when, path, fields) {
  const shape = objectIssue(when, path, ['id', 'field', 'equals'])
  if (shape) return shape
  if (!zoneKey(when.id) || (fields && !fields.has(when.id)))
    return { code: 'MISSING_REF', path: path + '.id', message: 'объект условия не найден' }
  if (!zoneKey(when.field)) return { code: 'ID', path: path + '.field', message: 'укажите поле условия' }
  if (fields) {
    const definitions = fields.get(when.id)
    if (!Object.hasOwn(definitions, when.field))
      return { code: 'MISSING_REF', path: path + '.field', message: 'у объекта нет такого поля' }
    if (definitions[when.field]?.type !== 'Boolean')
      return { code: 'INPUT', path: path + '.field', message: 'для условия перехода нужно поле Boolean' }
  }
  if (when.equals !== undefined && typeof when.equals !== 'boolean')
    return { code: 'INPUT', path: path + '.equals', message: 'ожидается true или false' }
  return null
}

function reachedFrom(home, edges) {
  const next = new Map()
  const connect = (a, b) => {
    if (!next.has(a)) next.set(a, new Set())
    next.get(a).add(b)
  }
  for (const edge of edges) {
    if (!edge.valid || edge.hiddenFrom || edge.hiddenTo) continue
    if (!edge.blockedFrom) connect(edge.from, edge.to)
    if (edge.twoWay && !edge.blockedTo) connect(edge.to, edge.from)
  }
  const reached = new Set([home])
  for (const id of reached) for (const other of next.get(id) ?? []) reached.add(other)
  return reached
}

// rows is a Map of resolved matrices (including NP Script fields). fields
// maps entity IDs to the effective schema, including inherited properties.
// Without either lookup an unfinished draft can still display broken links.
export function portalReport(scene, { rows, fields } = {}) {
  const boards = boardIndex(scene, rows)
  const issues = [], edges = [], ids = new Set()
  layoutIssues(scene.boardLayout, boards, issues)
  if (scene.portals !== undefined && !Array.isArray(scene.portals))
    issues.push({ code: 'SHAPE', path: 'portals', message: 'нужен список переходов' })
  for (const [index, portal] of list(scene.portals).entries()) {
    const path = 'portals[' + index + ']'
    const start = issues.length
    const add = problem => { if (problem) issues.push({ ...problem, index }) }
    const fail = (code, key, message) => add({ code, path: path + '.' + key, message })
    const shape = objectIssue(portal, path, ['id', 'label', 'from', 'to', 'twoWay', 'when'])
    if (shape) add(shape)
    else {
      if (!zoneKey(portal.id)) fail('ID', 'id', 'укажите ID перехода')
      else if (ids.has(portal.id)) fail('DUPLICATE', 'id', 'ID перехода повторяется')
      else ids.add(portal.id)
      if (!zoneLabel(portal.label)) fail('TEXT', 'label', 'нужно название перехода до 120 символов')
      add(endIssue(portal.from, path + '.from', boards))
      add(endIssue(portal.to, path + '.to', boards))
      if (portal.from?.board && portal.from.board === portal.to?.board)
        fail('MAP', 'to.board', 'укажите другую карту')
      if (typeof portal.twoWay !== 'boolean') fail('INPUT', 'twoWay', 'укажите направление перехода')
      if (portal.when !== undefined) add(conditionIssue(portal.when, path + '.when', fields))
    }
    const from = portal?.from?.board, to = portal?.to?.board
    edges.push({ index, id: portal?.id, from, to, valid: issues.length === start, twoWay: portal?.twoWay === true,
      hiddenFrom: !!boards.get(from)?.exits.get(portal?.from?.zone)?.hidden,
      hiddenTo: !!boards.get(to)?.exits.get(portal?.to?.zone)?.hidden,
      blockedFrom: !!boards.get(from)?.blocked.has(portal?.from?.zone),
      blockedTo: !!boards.get(to)?.blocked.has(portal?.to?.zone) })
  }
  const reached = reachedFrom(scene.id, edges)
  const nodes = Array.from(boards.values(), ({ id, label, exits }) =>
    ({ id, label, zones: [...exits.keys()], reachable: reached.has(id) }))
  return { nodes, edges, issues, unreachable: nodes.filter(n => !n.reachable).map(n => n.id) }
}
