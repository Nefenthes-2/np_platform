import { cellCenter } from '../engine/grid.js'
import { hexCell } from './hex-paint.js'
import { materialColor, validColor } from './landscape.js'
import { assetOf } from './model.js'
import { previewURL } from './asset-registry.js'

const marks = {
  grass: 'M6 17l-2-4m3 4 2-6m7 1-2-5m3 5 3-4',
  forest: 'M12 3 6 11h3l-5 6h16l-5-6h3zM12 17v4',
  rock: 'M2 19 9 6l5 8 3-5 5 10zM7 10l3 2 2-2',
  water: 'M2 9q3-3 6 0t6 0t7 0M3 15q3-3 6 0t6 0t7 0',
  road: 'M2 16q9-8 20-9M2 20q9-8 20-9',
  sand: 'M3 13q6-7 11 0t7 0M4 17h4m4-10h3',
  marsh: 'M3 17h18M7 17v-6l-3-3m8 9V7m5 10v-4l3-4',
  snow: 'M12 3v18M4 7l16 10M4 17 20 7M9 5l3 2 3-2m-6 14 3-2 3 2',
  floor: 'M4 8h16M4 16h16M9 4v4m6 0v8m-6 0v4',
  wall: 'M3 7h18v11H3zM3 12h18M9 7v5m6 0v6',
  bridge: 'M3 7h18M3 17h18M6 5v14m4-14v14m4-14v14m4-14v14',
  ruins: 'M4 19V8h4V4h4v11h4V9h4v10zM4 14h8m0 1h8',
}
const paths = new Map()
const colorCache = new Map()
export function rgb(color) {
  if (!colorCache.has(color)) {
    const n = parseInt(color.slice(1), 16)
    if (colorCache.size > 512) colorCache.clear()
    colorCache.set(color, [n >> 16, n >> 8 & 255, n & 255])
  }
  return colorCache.get(color)
}

export function glyph(g, kind, px, py, step, color) {
  if (!Object.hasOwn(marks, kind)) return
  if (!paths.has(kind)) paths.set(kind, new Path2D(marks[kind]))
  const [r, green, b] = rgb(color)
  const scale = Math.min(48, step * 0.84) / 24
  g.save()
  g.translate(px + step / 2 - 12 * scale, py + step / 2 - 12 * scale)
  g.scale(scale, scale)
  g.lineWidth = 1.65
  g.strokeStyle = r * 0.3 + green * 0.6 + b * 0.1 > 140 ? '#24250fb0' : '#f6f7d686'
  g.stroke(paths.get(kind))
  g.restore()
}

// A material becomes an ordinary, portable texture. It never rewrites the
// landscape or silently depends on a legend in a different project.
export function materialTile(entry) {
  const tile = document.createElement('canvas')
  tile.width = tile.height = 64
  const g = tile.getContext('2d')
  const color = materialColor(entry, 1)
  g.fillStyle = color
  g.fillRect(0, 0, 64, 64)
  glyph(g, entry.kind, 0, 0, 64, color)
  return tile
}

export function previewVisibility(mask, areas, cols) {
  if (!mask) return
  for (const { x, y, visibility } of areas.cells.values()) {
    if (visibility === 'hide') mask[y * cols + x] = 0
    if (visibility === 'show') mask[y * cols + x] = 1
  }
  return mask
}

function layerName(zone) {
  return (zone.label || zone.id) + (zone.hidden ? ' (скрыта)' : '') + (zone.logic?.portal ? ' · портал' : '')
}

export function layerDescription(areas, key, vision) {
  const cell = areas.cells.get(key)
  if (!cell) return ''
  return cell.layers.filter(zone => !vision || !zone.hidden && zone.visual).map(layerName).join(' · ')
}

// Only visible layers request bitmaps. Keep a single decoded texture per
// asset in the current renderer. Opacity, clipping and hidden zones apply to
// the miniature, the main view and the sight preview.
export function zoneRenderer(ctx, areas, mask, selected, redraw, appearance = true, protectedImage) {
  const images = new Map()
  const editing = ctx.state.tool === 'zone'
  function imageFor(id) {
    if (protectedImage?.(id)) return
    const asset = assetOf(ctx.source, id)
    if (!asset || asset.missing) return
    const key = asset.path || id
    if (!images.has(key)) {
      const url = previewURL(asset)
      if (!url) return
      const img = new Image()
      img.decoding = 'async'
      img.onload = img.onerror = redraw
      img.src = url
      images.set(key, img)
    }
    const image = images.get(key)
    return image.complete && image.naturalWidth ? image : undefined
  }
  ctx.dispose.push(() => {
    for (const image of images.values()) image.onload = image.onerror = null
    images.clear()
  })

  function paths(frame) {
    const { x0, x1, y0, y1, left, top, step, cols, hex } = frame
    const result = new Map()
    function add(cell) {
      const { x, y } = cell
      if (x < x0 || y < y0 || x >= x1 || y >= y1 || mask && !mask[y * cols + x]) return
      for (const zone of cell.layers) {
        if (mask && (zone.hidden || !zone.visual) || !zone.visual && !editing) continue
        if (!appearance && zone !== selected) continue
        if (!result.has(zone)) result.set(zone, new Path2D())
        const path = result.get(zone)
        if (hex) hexCell(path, frame, x, y)
        else path.rect(left + x * step, top + y * step, step, step)
      }
    }
    if (areas.cells.size < (x1 - x0) * (y1 - y0)) {
      for (const cell of areas.cells.values()) add(cell)
    } else {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const cell = areas.cells.get(x + ',' + y)
        if (cell) add(cell)
      }
    }
    return result
  }

  function draw(g, frame) {
    if (!areas.layers.length || !appearance && !selected) return
    const byLayer = paths(frame)
    const { left, top, step } = frame
    g.save()
    for (const zone of areas.layers) {
      const path = byLayer.get(zone), style = zone.visual
      if (!appearance || !path || !style || !(style.opacity > 0)) continue
      g.globalAlpha = Math.min(1, style.opacity) * (zone.hidden ? 0.42 : 1)
      g.fillStyle = validColor(style.color) ? style.color : '#769772'
      const image = style.texture && step >= 6 && imageFor(style.texture)
      if (image) {
        const pattern = g.createPattern(image, 'repeat')
        if (pattern) {
          pattern.setTransform(new DOMMatrix().translate(left, top)
            .scale(step / image.naturalWidth, step / image.naturalHeight))
          g.fillStyle = pattern
        }
      }
      g.fill(path)
    }
    g.restore()
    if (step < 8) return
    g.save()
    // Opaque textures may cover another layer. Keep the selected boundary
    // above them, even for a trigger with no visual of its own.
    for (const zone of [...areas.layers.filter(z => z !== selected), selected]) {
      const path = byLayer.get(zone)
      if (!path || (!editing && !zone.hidden)) continue
      g.lineWidth = zone === selected ? 2.5 : 1.3
      g.strokeStyle = zone === selected ? '#ffcf70' : zone.hidden ? '#f0d7b4' : '#93ecdb'
      g.setLineDash(zone.hidden || !zone.visual ? [4, 3] : [])
      g.stroke(path)
    }
    g.restore()
  }

  function mini(g, map, cols, sx, sy) {
    if (!appearance) return
    g.save()
    for (const { x, y, layers } of areas.cells.values()) {
      if (mask && !mask[y * cols + x]) continue
      const p = cellCenter(map, { x, y })
      for (const zone of layers) {
        if (mask && (zone.hidden || !zone.visual)) continue
        if (!zone.visual && !(editing && zone === selected)) continue
        g.globalAlpha = zone === selected ? 1 : Math.min(1, zone.visual?.opacity || 0) * (zone.hidden ? 0.42 : 1)
        g.fillStyle = zone === selected ? '#ffcf70' :
          validColor(zone.visual?.color) ? zone.visual.color : '#769772'
        g.fillRect((p.x - 0.5) * sx, (p.y - 0.5) * sy, Math.max(1, sx), Math.max(1, sy))
      }
    }
    g.restore()
  }
  return { draw, mini }
}
