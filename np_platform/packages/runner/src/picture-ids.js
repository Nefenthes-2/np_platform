export const pictureId = id => typeof id === 'string' && id.length > 0 && id.length <= 256

// The engine already projects cells and portraits for this viewer. The same
// allow-list is re-evaluated by the host, TLS reader and HTTP image cache.
export function pictureIds(view) {
  const keys = new Set()
  const map = view?.map
  for (const entity of Object.values(view?.entities ?? {}))
    if (pictureId(entity.portrait)) keys.add(entity.portrait)
  if (pictureId(map?.background) && !map.fog) keys.add(map.background)
  for (const layer of map?.zones ?? []) {
    const id = layer.visual?.texture
    if (!pictureId(id) || !layer.cells?.length) continue
    if (view.role !== 'gm') {
      if (layer.hidden) continue
      if (map.fog && !layer.cells.some(({ x, y }) => map.fog.rows?.[y]?.[x] === '2')) continue
    }
    keys.add(id)
  }
  if (map?.fog) keys.delete(map.background)
  return keys
}
