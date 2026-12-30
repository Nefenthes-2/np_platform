import { ensure, ProjectError } from './checks.js'
import { isLayer, layerIssue } from '../../shared/zone-layers.js'
import { portalReport } from '../../shared/portal-network.js'

// The same ID may name a door on different floors. Legacy mode zones have
// their own cell ownership checks and do not claim IDs or cells here.
export function checkLayers(zones, root, rows, assets) {
  if (zones === undefined) return
  ensure(Array.isArray(zones), 'SHAPE', root, 'нужен список зон')
  const ids = new Set()
  for (const [i, zone] of zones.entries()) {
    if (!isLayer(zone)) continue
    const path = root + '[' + i + ']'
    const issue = layerIssue(zone, { rows, assets })
    if (issue) throw new ProjectError(issue.code, issue.path ? path + '.' + issue.path : path, issue.message)
    ensure(!ids.has(zone.id), 'DUPLICATE', path + '.id', 'на этой карте уже есть зона «' + zone.id + '»')
    ids.add(zone.id)
  }
}

export function checkPortals(scene, boards, { assets, types, entities }) {
  for (const board of boards) checkLayers(board.zones, board.path, board.rows, assets)
  if (scene.portals === undefined && scene.boardLayout === undefined) return
  // Only live boards are addressable. An unbound map with the same ID in
  // the pack catalogue must not supply a different matrix for validation.
  const rows = new Map(boards.filter(b => b.id !== undefined).map(b => [b.id, b.rows]))
  const fields = new Map(Object.entries(entities).map(([id, entity]) => [id, types[entity.type].fields]))
  const [problem] = portalReport(scene, { rows, fields }).issues
  if (problem) throw new ProjectError(problem.code, 'campaign.scene.' + problem.path, problem.message)
  if (scene.portals?.length) {
    const { id, field } = scene.atlas
    const selector = fields.get(id)[field]
    ensure(selector.writable && !selector.constant, 'INPUT', 'campaign.scene.atlas.field',
      'для переходов нужно записываемое поле String')
  }
}
