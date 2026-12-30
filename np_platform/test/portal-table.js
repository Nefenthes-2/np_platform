import { openRules } from '../desktop/open-rules.js'

// Two overlapping exits at the first square. The coordinates on the
// destination boards and the switch are deliberately not public until travel.
export function portalTable({ one = false, texture } = {}) {
  const source = openRules({ width: 7, height: 6 })
  const { entities, ui, scene } = source.campaign
  source.rules.types.Compass = { fields: { place: { type: 'String' } } }
  entities.switcher = { type: 'Compass', fields: { place: 'start' } }
  scene.hidden.push('switcher')
  for (const [id, label, y] of [['north', 'Ира', 2], ['south', 'Лев', 3]]) {
    entities[id] = { type: 'Character', fields: { x: 1, y } }
    scene.participants.push(id)
    scene.map.pieces.push(id)
    ui.entities[id] = { label }
  }
  scene.atlas = { id: 'switcher', field: 'place', home: 'start', boards: {} }
  scene.zones = []
  scene.portals = []
  if (texture) source.assets.weave = texture
  for (const [id, label, color, x] of [['arch', 'Арка', '#45BCBE', 3], ['stairs', 'Лестница', '#E3B454', 5]]) {
    const point = { x: 2, y: 2 }, arrival = { x, y: 3 }
    const visual = { color, opacity: 0.6 }
    if (texture && id === 'arch') visual.texture = 'weave'
    scene.zones.push({ id, label, cells: [point], visual, logic: { portal: true, properties: { password: 'concealed' } } })
    scene.atlas.boards[id] = { label, map: structuredClone(scene.map),
      zones: [{ id: 'return', label: 'Назад', cells: [arrival], logic: { portal: true } }] }
    scene.portals.push({ id, label, twoWay: true, from: { board: 'start', zone: id, spawn: point },
      to: { board: id, zone: 'return', spawn: arrival } })
    if (one) break
  }
  return source
}

export const step = x => ({ kind: 'action', actor: 'north', action: 'move', args: { x, y: 2 } })
