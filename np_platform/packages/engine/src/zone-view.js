import { exits, openEnds } from './portals.js'

// Явный список полей. Даже ГМ получает для отрисовки только видимые
// атрибуты слоя, без графа, условий, параметров ловушки и обработчиков.
export function attachZones(view, build, state, gm) {
  const { map } = build.scene
  if (!map.layers) return
  const { sight, mentions, portal } = state
  const ids = new Set(), zones = []
  const doors = new Set()
  const options = exits(build)
  if (!gm && options) for (const edge of options.values()) {
    if (openEnds(build, edge)) doors.add(edge.from.zone)
  }
  for (const zone of map.layers.zones.values()) {
    const { id, label, hidden, visual } = zone
    if (!gm && (hidden || mentions?.(id) || mentions?.(label))) continue
    const cells = sight ? zone.cells.filter(({ x, y }) => sight.rows[y]?.[x] === '2') : zone.cells
    if (!cells.length) continue
    const item = { id, label, cells }
    if (gm && hidden) item.hidden = true
    if (zone.logic?.portal && (gm || doors.has(id))) item.portal = true
    if (visual && (gm || visual.opacity > 0)) {
      const { color, opacity, texture } = visual
      item.visual = { color, opacity }
      if (texture && (!sight || texture !== map.background) && !mentions?.(texture))
        item.visual.texture = texture
    }
    ids.add(id)
    zones.push(item)
  }
  if (zones.length) view.map.zones = zones
  if (!portal || (!gm && !view.entities[portal.actor]?.position)) return
  const choices = []
  for (const key of portal.ids) {
    const { id, label, from } = options.get(key)
    if (!ids.has(from.zone) || mentions?.(id) || mentions?.(label)) continue
    choices.push({ id, label })
  }
  if (choices.length) view.portal = { ...choices[0], revision: portal.revision, choices }
}
