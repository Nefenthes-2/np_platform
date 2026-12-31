import { assetOf, catalogue, entityInfo, entityLabel, get, list, valuesOf } from './model.js'
import { mapMargin, paintMapImage } from '../shared/map-fit.js'
import { backgroundImage } from './asset-registry.js'
import { markerPiece } from './board.js'
import { terrainFrame } from './camera.js'
import { visibilityMask } from '../engine/vision.js'
import { cellBox, cellCenter, gridSize, hexPoints, isHex, neighbors } from '../engine/grid.js'
import { hexCell, hexContour, hexCursor, hexGround, hexOverview } from './hex-paint.js'
import { cellDescription } from './map-forms.js'
import { materialAt, materialColor, opaqueAt, palette } from './landscape.js'
import { modeName, zoneCells } from './modes.js'
import { brushSettings } from './zones.js'
import { box, el, icon, picture, portrait, span } from './ui.js'
import { mapDisplay, outOfSight } from './map-layers.js'
import { glyph, layerDescription, previewVisibility, rgb, zoneRenderer } from './zone-render.js'


function prepare(canvas, width, height) {
  const scale = Math.min(2, window.devicePixelRatio || 1)
  const w = Math.round(width * scale), h = Math.round(height * scale)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const g = canvas.getContext('2d')
  // Match the rounded bitmap to the exact CSS box, including fractional DPI.
  g.setTransform(width ? w / width : scale, 0, 0, height ? h / height : scale, 0, 0)
  g.clearRect(0, 0, width, height)
  g.imageSmoothingEnabled = false
  return g
}

// The atlas uses one pixel per tile, never one bitmap at the current zoom.
// Unusually long and narrow grids get a downsampled overview.
function makeAtlas(map, tiles, sight, visible, layer, wallsOnly, show) {
  const unknown = show.fog ? [10, 22, 23, 255] : [37, 55, 55, 255]
  const neutral = [51, 72, 73]
  const canvas = document.createElement('canvas')
  const rows = tiles.length, cols = tiles[0].length
  const hex = isHex(map)
  const width = hex ? cols : Math.min(cols, 8192), height = hex ? rows : Math.min(rows, 8192)
  const pixels = new ImageData(width, height)
  let k = 0
  for (let j = 0; j < height; j++) {
    const y = Math.floor(j * rows / height)
    for (let i = 0; i < width; i++) {
      const x = Math.floor(i * cols / width)
      // A masked pixel never depends on material, price or a number field.
      if (visible && !visible[y * cols + x]) {
        pixels.data.set(unknown, k)
        k += 4
        continue
      }
      const cost = tiles[y][x]
      if (wallsOnly) {
        // Keep walkable cells completely clear. A single translucent shadow
        // over blocked cells also works on the miniature and at fit-to-map.
        if (show.terrain && cost === 0) pixels.data[k + 3] = 255
        k += 4
        continue
      }
      const entry = show.terrain && materialAt(map, x, y)
      const [r, green, b] = show.terrain ? rgb(materialColor(entry, cost)) : neutral
      const shade = !show.terrain ? 1 : sight ? opaqueAt(entry, cost) ? 0.36 : 1 :
        cost === 0 ? 0.53 : cost > 1 ? 0.86 : 1
      const value = layer?.ready && layer.values[y][x]
      if (value) {
        const weight = 0.48 + 0.36 * Math.sqrt(Math.abs(value) / layer.scale)
        const base = (1 - weight) * shade
        pixels.data[k++] = r * base + weight * (value > 0 ? 255 : 45)
        pixels.data[k++] = green * base + weight * (value > 0 ? 142 : 179)
        pixels.data[k++] = b * base + weight * (value > 0 ? 59 : 255)
      } else {
        const light = layer?.ready ? shade * 0.6 : shade
        pixels.data[k++] = r * light
        pixels.data[k++] = green * light
        pixels.data[k++] = b * light
      }
      pixels.data[k++] = 255
    }
  }
  if (hex) return { atlas: hexOverview(map, cols, rows, pixels.data), colors: pixels.data }
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d').putImageData(pixels, 0, 0)
  return { atlas: canvas }
}


// Trace the walkable boundary rather than boxing each wall separately. The
// order starts on the east edge, clockwise, as in grid.js and hexCursor.
function wallGuide(g, frame, tiles, editing) {
  const { x0, x1, y0, y1, left, top, step, hex, cellHeight, map } = frame
  const w = step / 2, h = w * cellHeight
  const dx = hex ? [w, w, 0, -w, -w, 0, w] : [w, w, -w, -w, w]
  const dy = hex ? [-h / 2, h / 2, h, h / 2, -h / 2, -h, -h / 2] : [-h, h, h, -h, -h]
  const edges = new Path2D(), crosses = new Path2D(), inside = new Path2D()
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (tiles[y][x] !== 0) continue
    const c = cellCenter(map, { x, y }, step)
    const cx = left + c.x, cy = top + c.y
    const adjacent = hex ? neighbors(map, { x, y }) :
      [{ x: x + 1, y }, { x, y: y + 1 }, { x: x - 1, y }, { x, y: y - 1 }]
    let border = false
    for (let i = 0; i < adjacent.length; i++) {
      const p = adjacent[i]
      if (!(tiles[p.y]?.[p.x] > 0)) continue
      border = true
      edges.moveTo(cx + dx[i], cy + dy[i])
      edges.lineTo(cx + dx[i + 1], cy + dy[i + 1])
    }
    if (step < 14 || !border && !editing && step < 48) continue
    const r = Math.min(editing ? 4 : 3, step * (border ? 0.1 : 0.08))
    const px = hex ? cx : cx + w - 2 * r - 1
    const py = cy - h + (hex ? h * 0.46 : 2 * r + 1)
    const mark = border ? crosses : inside
    mark.moveTo(px - r, py - r)
    mark.lineTo(px + r, py + r)
    mark.moveTo(px - r, py + r)
    mark.lineTo(px + r, py - r)
  }
  g.save()
  g.lineCap = 'round'
  g.strokeStyle = '#28130dba'
  g.lineWidth = editing ? 3.5 : 2.5
  g.stroke(edges)
  g.stroke(crosses)
  g.strokeStyle = editing ? '#ffba7d' : '#f7be85cf'
  g.lineWidth = editing ? 1.8 : 1
  g.stroke(edges)
  g.strokeStyle = '#ffdbb9'
  g.lineWidth = editing ? 1.8 : 1.3
  g.stroke(crosses)
  g.globalAlpha = 0.55
  g.strokeStyle = '#28130d'
  g.lineWidth = 2.5
  g.stroke(inside)
  g.strokeStyle = '#ffdbb9'
  g.lineWidth = 1.25
  g.stroke(inside)
  g.restore()
}

function tileDetails(g, frame, tiles, map, sight, zones, selectedZone, visible, layer, art, tool, showUnitCost, show) {
  const { x0, x1, y0, y1, left, top, step, hex } = frame
  if (step < 9) return
  const plain = art && (tool !== 'land' || !show.terrain) && !layer?.ready
  const editing = tool === 'wall' || tool === 'floor' || tool === 'waves'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = '600 13px "Segoe UI", sans-serif'
  const sampled = !hex && (tiles[0].length > 8192 || tiles.length > 8192)
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const center = cellCenter(map, { x, y }, step)
      const cx = left + center.x, cy = top + center.y
      const px = cx - step / 2, py = cy - step / 2
      if (visible && !visible[y * frame.cols + x]) continue
      const cost = tiles[y][x], entry = materialAt(map, x, y)
      if (sampled && !plain && show.terrain) {
        const value = layer?.ready && layer.values[y][x]
        g.fillStyle = value ? value > 0 ? '#d57535' : '#3586bf' : materialColor(entry, cost)
        g.fillRect(px, py, step + 0.5, step + 0.5)
      }
      if (layer?.ready) {
        const value = layer.values[y][x]
        if (step >= 20 && (value !== 0 || step >= 42)) {
          const text = String(value)
          const w = Math.min(hex ? step * 0.78 : step - 2, Math.ceil(g.measureText(text).width) + 6)
          const tx = hex ? cx : px + step - w / 2 - 1, ty = hex ? cy : py + 9
          g.fillStyle = value ? '#101817e6' : '#10181780'
          g.fillRect(tx - w / 2, ty - 8, w, 17)
          g.fillStyle = value === 0 ? '#bfd0cc' : value > 0 ? '#ffe0a6' : '#bbebff'
          g.fillText(text, tx, ty, Math.max(5, w - 4))
        }
        continue
      }
      if (show.terrain && !plain && entry && step >= 26) glyph(g, entry.kind, px, py, step, materialColor(entry, cost))
      if (sight && opaqueAt(entry, cost)) {
        g.beginPath()
        const dy = hex ? step * 0.27 : step / 2 - 1
        g.moveTo(px + 1, cy + dy)
        g.lineTo(px + step - 1, cy - dy)
        g.strokeStyle = '#ffc993b3'
        g.lineWidth = 1.8
        g.stroke()
      }
      if (show.labels && (cost === 0 ? !plain : step >= 21 && (cost !== 1 || showUnitCost && step >= 32))) {
        const text = cost === 0 ? '×' : String(cost)
        const boxWidth = Math.min(hex ? step * 0.65 : step, Math.ceil(g.measureText(text).width) + 6)
        const tx = hex ? cx : px + step - boxWidth / 2 - 1
        const ty = hex ? cy - Math.max(0, step * 0.38 - 9) : py + Math.min(step, 18) / 2
        const h = Math.min(hex ? step * 0.72 : step, 17)
        g.fillStyle = cost === 0 ? '#3d1818db' : '#0b211fca'
        g.fillRect(tx - boxWidth / 2, ty - h / 2, boxWidth, h)
        g.fillStyle = cost === 0 ? '#ffbeb0' : '#f7f3ca'
        g.fillText(text, tx, ty, Math.max(3, boxWidth - 4))
      }
      if (zones.size) {
        const index = zones.get(x + ',' + y)
        if (index != null) {
          const tint = index === selectedZone ? '#ffd178' : '#90f5d6'
          g.strokeStyle = tint
          g.lineWidth = 2
          if (hex) {
            g.beginPath()
            hexCell(g, frame, x, y, 1.5)
            g.stroke()
          } else g.strokeRect(px + 1, py + 1, step - 2, step - 2)
          if (show.labels && step >= (hex ? 38 : 24)) {
            const w = Math.min(hex ? step * 0.6 : step - 4, 33)
            const tx = hex ? cx : px + 2 + w / 2, ty = hex ? cy + step * 0.26 : py + step - 10
            g.fillStyle = '#071e1c'
            g.fillRect(tx - w / 2, ty - 7, w, 15)
            g.fillStyle = tint
            g.fillText('№' + (index + 1), tx, ty, w - 2)
          }
        }
      }
    }
  }
  if (show.grid) drawGrid(g, frame, plain, show.opacity)
  if (plain && show.labels) wallGuide(g, frame, tiles, editing)
}

// Decorate the three kinds of plain square once per scale. The editor keeps
// real buttons for hit testing, accessible names, costs and keyboard focus.
// Repainting hundreds of CSS gradients and inset shadows on those buttons
// when hover or focus changes can stall even a small, otherwise empty map.
function floorStamp(step, kind) {
  const tile = document.createElement('canvas')
  const g = prepare(tile, step, step)
  const wall = kind === 0, water = kind === 2
  const shade = g.createLinearGradient(0, 0, wall ? 0 : step, step)
  shade.addColorStop(0, wall ? '#343f3b' : water ? '#426f6b' : '#657565')
  shade.addColorStop(1, wall ? '#1c2a28' : water ? '#214948' : '#485d54')
  g.fillStyle = shade
  g.fillRect(0, 0, step, step)
  if (wall) {
    g.strokeStyle = '#10181877'
    g.lineWidth = 5
    g.beginPath()
    for (let x = 0; x < step * 2; x += 16) {
      g.moveTo(x, 0)
      g.lineTo(x - step, step)
    }
    g.stroke()
    g.strokeStyle = '#293431'
    g.lineWidth = 4
    g.strokeRect(2, 2, step - 4, step - 4)
    g.lineWidth = 2
    g.strokeStyle = '#62685e'
    g.strokeRect(5, 5, step - 10, step - 10)
  } else if (water) {
    g.strokeStyle = '#88c7bb40'
    g.lineWidth = 1.5
    for (let i = 0; i < 10; i++) {
      g.beginPath()
      g.ellipse(0.2 * step, 1.4 * step, 0.75 * step * i, 0.17 * step * i, 0, 0, 2 * Math.PI)
      g.stroke()
    }
  } else {
    for (let y = 0; y < step; y += 8) {
      g.fillStyle = '#ffffff03'
      g.fillRect(0, y, step, 2)
      g.fillStyle = '#14221d06'
      g.fillRect(0, y + 2, step, 3)
    }
    for (let i = 1; i < 4; i++) {
      const y = Math.round(i * step / 4)
      g.fillStyle = '#f3edcf16'
      g.fillRect(0, y - 1, step, 1)
      g.fillStyle = '#1c28264d'
      g.fillRect(0, y, step, 1)
    }
    g.fillStyle = '#162e2ca1'
    for (const p of [7, step - 7]) {
      g.beginPath()
      g.arc(p, p, 1.6, 0, Math.PI * 2)
      g.fill()
    }
    const edge = Math.min(20, step / 2)
    const shadow = g.createLinearGradient(0, 0, edge, 0)
    shadow.addColorStop(0, '#10231f38')
    shadow.addColorStop(1, '#10231f00')
    g.fillStyle = shadow
    for (let i = 0; i < 4; i++) {
      g.fillRect(0, 0, edge, step)
      g.translate(step, 0)
      g.rotate(Math.PI / 2)
    }
    g.strokeStyle = '#f4dc9e33'
    g.strokeRect(1.5, 1.5, step - 3, step - 3)
  }
  g.lineWidth = 1
  g.strokeStyle = '#112424dc'
  g.strokeRect(0.5, 0.5, step - 1, step - 1)
  return tile
}

function floorTiles(g, { x0, x1, y0, y1, step, left, top }, tiles) {
  const stamps = []
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const cost = tiles[y][x], kind = cost === 0 ? 0 : cost === 1 ? 1 : 2
    const tile = stamps[kind] ??= floorStamp(step, kind)
    g.drawImage(tile, left + step * x, top + step * y, step, step)
  }
}

function drawGrid(g, frame, plain, opacity) {
  if (!opacity) return
  g.save()
  g.globalAlpha = opacity
  const { x0, x1, y0, y1, left, top, step, hex } = frame
  g.beginPath()
  if (hex) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hexCell(g, frame, x, y)
  } else {
    for (let x = x0; x <= x1; x++) {
      const px = Math.floor(left + x * step) + 0.5
      g.moveTo(px, top + y0 * step)
      g.lineTo(px, top + y1 * step)
    }
    for (let y = y0; y <= y1; y++) {
      const py = Math.floor(top + y * step) + 0.5
      g.moveTo(left + x0 * step, py)
      g.lineTo(left + x1 * step, py)
    }
  }
  if (plain) {
    g.strokeStyle = '#fff2cd29'
    g.lineWidth = 2
    g.stroke()
  }
  g.strokeStyle = plain ? '#091c1c68' : '#0a211d80'
  g.lineWidth = 1
  g.stroke()
  g.restore()
}

function axes(g, frame) {
  const { x0, x1, y0, y1, step, left, top } = frame
  const gap = Math.max(1, Math.ceil(32 / step))
  const every = gap <= 1 ? 1 : gap <= 2 ? 2 : gap <= 5 ? 5 : Math.ceil(gap / 10) * 10
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = '12px "Segoe UI", sans-serif'
  function tick(n, x, y) {
    if (x < 13 || x > frame.width - 13 || y < 8 || y > frame.height - 8) return
    g.fillStyle = '#102523dc'
    g.fillRect(x - 13, y - 8, 26, 16)
    g.fillStyle = '#e5d7b2'
    g.fillText(String(n), x, y, 25)
  }
  for (let x = Math.ceil(x0 / every) * every; x < x1; x += every)
    tick(x, left + cellCenter(frame.map, { x, y: y0 }, step).x, Math.max(8, top - 12))
  for (let y = Math.ceil(y0 / every) * every; y < y1; y += every)
    tick(y, Math.max(13, left - 14), top + cellCenter(frame.map, { x: 0, y }, step).y)
}

function previewMask(ctx, { tiles, cells }, map, reserve) {
  const { source, state, inspection } = ctx
  const id = state.visionId
  if (!id) return
  const none = () => new Uint8Array(tiles.length * tiles[0].length)
  if (reserve.has(id) || !list(map.pieces).includes(id)) return none()
  const values = valuesOf(source, inspection, id, catalogue(source).get(id)?.entity)
  const x = get(values, map.x), y = get(values, map.y)
  if (!Number.isInteger(x) || !Number.isInteger(y) || tiles[y]?.[x] == null) return none()
  // A hidden layer can cover cells even without a campaign fog. With
  // fog, a figure standing in a concealed cell contributes no sight at all.
  if (!map.fog) return none().fill(1)
  if (cells.get(x + ',' + y)?.visibility === 'hide') return none()
  const value = map.fog.field && get(values, map.fog.field)
  const radius = Number.isFinite(value) ? value : map.fog.radius
  const landscape = map.landscape?.rows && map.landscape?.legend ? map.landscape : undefined
  return visibilityMask({ tiles, landscape, grid: map.grid }, [{ x, y, radius }])
}

// Only the display index is filtered. Occupancy checks use placement.cells.
function sightMarkers(placement, scene, canSee) {
  const hidden = new Set(list(scene.hidden)), markers = new Map()
  for (const [key, ids] of placement.cells) {
    const [x, y] = key.split(',').map(Number)
    if (!canSee(x, y)) continue
    const shown = ids.filter(id => !hidden.has(id))
    if (shown.length) markers.set(key, shown)
  }
  return markers
}

function markerShape() {
  const shape = document.documentElement.dataset.npShape
  return shape === 'hex' || shape === 'circle' ? shape : 'square'
}

function marker(g, shape, x, y, r) {
  g.beginPath()
  if (shape === 'circle') g.arc(x, y, r, 0, Math.PI * 2)
  else if (shape === 'hex') {
    g.moveTo(x, y - r)
    g.lineTo(x + r, y - r / 2)
    g.lineTo(x + r, y + r / 2)
    g.lineTo(x, y + r)
    g.lineTo(x - r, y + r / 2)
    g.lineTo(x - r, y - r / 2)
    g.closePath()
  } else g.rect(x - r, y - r, r * 2, r * 2)
}

function loadBackdrop(ctx, viewport, asset, redraw, notice) {
  function report(status) {
    viewport.dataset.background = status
    notice.classList.toggle('mk-alert', status === 'error')
    notice.textContent = status === 'error' ? 'Подложка не загружена' :
      status === 'loading' ? 'Загрузка подложки…' : ''
    notice.dataset.npHint = status === 'error' ? 'Откройте параметры сетки и выберите изображение.' : notice.textContent
  }
  const image = backgroundImage(asset)
  if (!image) {
    report('error')
    return
  }
  function update() {
    report(image.naturalWidth ? 'ready' : 'error')
    if (!image.naturalWidth) ctx.message('Не удалось прочитать подложку. Проверьте изображение в настройках сетки.', true)
    redraw()
  }
  if (image.complete) report(image.naturalWidth ? 'ready' : 'error')
  else {
    report('loading')
    image.addEventListener('load', update)
    image.addEventListener('error', update)
    ctx.dispose.push(() => {
      image.removeEventListener('load', update)
      image.removeEventListener('error', update)
    })
  }
  return image
}

export function mapRenderer(ctx, base, placement, viewport, layer, map, redraw) {
  const { state, source } = ctx
  const { reserve, areas } = placement
  const show = mapDisplay(state.hiddenMapLayers)
  show.opacity = (state.gridOpacity ?? 100) / 100
  function setGridOpacity(value) {
    show.opacity = value / 100
    backdrop = null
    redraw()
  }
  const editingBase = ['floor', 'wall', 'waves', 'land', 'sight'].includes(state.tool) && !state.visionId
  const tiles = editingBase ? base : areas.tiles
  const scene = source.campaign.scene, hex = isHex(map)
  const rows = tiles.length, cols = tiles[0].length
  const extent = gridSize(map, cols, rows)
  const zones = zoneCells(scene), zone = state.tool === 'zone' && brushSettings(ctx)
  const sight = state.tool === 'sight'
  const visible = previewVisibility(previewMask(ctx, areas, map, reserve), areas, cols)
  const canSee = (x, y) => !visible || x >= 0 && x < cols && y >= 0 && y < rows && !!visible[y * cols + x]
  const cells = visible ? sightMarkers(placement, scene, canSee) : placement.markers
  const modeMarks = !visible && show.zones ? zones : new Map()
  const notice = show.image && !visible && map.background && span('mk-background-status')
  if (notice) notice.setAttribute('role', 'status')
  const image = notice && loadBackdrop(ctx, viewport, assetOf(source, map.background), redraw, notice)
  let paint, wallsOnly, backdrop, miniPaint, lastScale
  const blocked = visible && map.background && assetOf(source, map.background)
  const protectedImage = id => {
    if (!id || !visible || !map.background) return false
    const asset = assetOf(source, id)
    return id === map.background || !!blocked && (asset === blocked || blocked.path && asset?.path === blocked.path ||
      blocked.data && asset?.data === blocked.data)
  }
  function faceOf(id) {
    return visible && protectedImage(entityInfo(source, id)?.portrait) ?
      picture(undefined, '', 'user') : portrait(source, id)
  }
  const overlays = zoneRenderer(ctx, areas, visible, zone?.zone, () => { backdrop = null; redraw() },
    show.zones, protectedImage)
  let shape = markerShape()
  const profile = new MutationObserver(() => {
    if (shape === markerShape()) return
    shape = markerShape()
    miniPaint = backdrop = null
    redraw()
  })
  profile.observe(document.documentElement, { attributes: true, attributeFilter: ['data-np-shape'] })
  ctx.dispose.push(() => profile.disconnect())
  const ground = el('canvas', 'mk-ground')
  const actors = box('mk-board')
  const marks = el('canvas', 'mk-stroke')
  const mini = el('canvas', 'mk-minimap')
  mini.style.setProperty('--ratio', Math.min(4, Math.max(0.5, extent.width / extent.height)))
  mini.setAttribute('aria-label', 'Навигатор карты. Щёлкните для перехода к месту.')
  mini.dataset.npHint = 'Перетащите рамку или щёлкните по месту на карте'
  for (const canvas of [ground, marks]) canvas.setAttribute('aria-hidden', 'true')
  viewport.append(ground, actors, marks)
  const selected = ids => ids.includes(state.id) || ids.some(id => state.selectedIds?.has(id))
  const nodes = new Map()
  const pieces = [...cells].map(([key, ids]) => {
    const [x, y] = key.split(',').map(Number)
    return { key, x, y, ids }
  })
  const compact = cols * rows <= 480
  const classic = compact && !hex && !image && !map.landscape && !sight && !visible && !layer?.ready &&
    !areas.layers.length && show.terrain
  actors.classList.toggle('mk-canvas-cells', !classic)
  actors.classList.toggle('mk-hex', hex)
  if (hex) actors.style.setProperty('--hex-shape', 'polygon(' + hexPoints + ')')

  function terrain(g, left, top, sx, sy, frame) {
    const outline = hex && hexContour(map, cols, rows, frame)
    const art = !!(image?.complete && image.naturalWidth)
    const mask = art && !layer?.ready && (!show.terrain || !sight && state.tool !== 'land')
    // Keep the normal terrain until decoding succeeds. Rebuild the atlas
    // only on that transition, never on a pan, zoom or pointer move.
    if (mask !== wallsOnly) {
      wallsOnly = mask
      paint = makeAtlas(map, tiles, sight, visible, layer, wallsOnly, show)
    }
    if (art) {
      g.save()
      g.translate(left, top)
      g.scale(sx, sy)
      if (outline) g.clip(outline)
      g.imageSmoothingEnabled = true
      paintMapImage(g, image, map.backgroundFit, extent.width, extent.height)
      g.restore()
      if (wallsOnly) g.globalAlpha = frame?.step >= 9 ? 0.17 : 0.36
      else g.globalAlpha = layer?.ready || sight ? 0.75 : map.landscape ? 0.46 : 0.24
    }
    if (hex && frame?.step >= 7) hexGround(g, frame, paint.colors)
    else g.drawImage(paint.atlas, left, top, extent.width * sx, extent.height * sy)
    g.globalAlpha = 1
    return { outline, art }
  }

  function cell(x, y) {
    const key = x + ',' + y
    const occupants = cells.get(key) || []
    const id = markerPiece(occupants, state.id), index = modeMarks.get(key)
    const waiting = occupants.filter(key => reserve.has(key)).length
    const name = occupants.map(id => entityLabel(source, id) + (reserve.has(id) ? ' (резерв)' : '')).join(', ')
    const tip = !canSee(x, y) ? x + ', ' + y + ' · ' + outOfSight() :
      [cellDescription(map, tiles, x, y, layer), name, layerDescription(areas, key, visible), index == null ? '' :
      'Зона № ' + (index + 1) + ' · ' + modeName(scene, scene.zones[index].mode)].filter(Boolean).join(' · ')
    const tile = el('button', 'mk-tile')
    tile.type = 'button'
    tile.dataset.cell = key
    const area = areas.cells.get(key)
    if (area && (!visible || visible[y * cols + x])) {
      const shown = area.layers.filter(z => !visible || !z.hidden && z.visual)
      if (shown.length) tile.dataset.layers = JSON.stringify(shown.map(z => z.id))
    }
    if (layer?.ready && canSee(x, y)) tile.dataset.number = layer.values[y][x]
    if (visible) tile.dataset.visible = String(!!visible[y * cols + x])
    tile.tabIndex = -1
    tile.dataset.npHint = tip
    tile.setAttribute('aria-label', tip)
    if (classic) {
      const cost = tiles[y][x]
      tile.classList.toggle('mk-wall', cost === 0)
      tile.classList.toggle('mk-shallow', cost !== 0 && cost !== 1)
      if (show.labels && (cost !== 1 || state.showUnitCost)) tile.append(span('mk-cost', cost === 0 ? '×' : cost))
    }
    if (id) {
      const face = faceOf(id)
      const label = span('mk-tile-name', entityLabel(source, id))
      label.setAttribute('translate', 'no')
      if (state.tool === 'select' && !state.visionId && !state.multiple && !state.selectedIds?.size) {
        tile.setAttribute('aria-keyshortcuts', 'F2')
        if (occupants.length === 1) label.dataset.inlineLabel = ''
      }
      face.style.width = face.style.height = 'var(--piece-size)'
      face.style.gridTemplate = 'minmax(0, 1fr) / minmax(0, 1fr)'
      // Geometry follows the camera without rebuilding portraits on zoom.
      // Keep short prefixes visible even where an ellipsis alone would fill the cell.
      Object.assign(label.style, {
        display: 'var(--piece-label)', flex: 'none', marginTop: 'var(--piece-gap)',
        fontSize: 'var(--piece-font)', lineHeight: '1.1', padding: '0 var(--piece-pad)',
        maxWidth: 'var(--piece-width)', textOverflow: 'var(--piece-overflow)',
      })
      tile.append(face, label)
      if (layer?.ready && layer.values[y][x] !== 0)
        tile.append(span('mk-piece-value', layer.values[y][x]))
      if (waiting) {
        tile.dataset.reserve = waiting
        tile.classList.toggle('mk-waiting', reserve.has(id))
        const badge = span('mk-reserve', waiting > 1 ? 'Р' + waiting : 'Р')
        Object.assign(badge.style, { bottom: 'var(--piece-badge-bottom)', fontSize: 'var(--piece-font)',
          padding: '1px 3px', lineHeight: '1.1' })
        if (classic && index == null && !list(scene.hidden).includes(id)) {
          badge.style.left = '1px'
          badge.style.right = 'auto'
        }
        tile.append(badge)
      }
      if (list(scene.hidden).includes(id)) tile.append(span('mk-secret', icon('lock', 14)))
      tile.classList.toggle('mk-selected', selected(occupants))
      const active = occupants.length - waiting
      tile.classList.toggle('mk-conflict', active > 1 || active === 1 && tiles[y][x] === 0)
    }
    if (index != null) {
      tile.dataset.zoneCell = index
      tile.classList.toggle('mk-zone-active', index === zone?.index)
      if (classic && show.labels) {
        const badge = span('mk-zone-number', '№' + (index + 1))
        if (id) Object.assign(badge.style, { bottom: 'var(--piece-badge-bottom)',
          fontSize: 'var(--piece-font)', padding: '1px 2px', lineHeight: '1.1' })
        tile.append(badge)
      }
    }
    if (state.cursor?.x === x && state.cursor?.y === y &&
        (!visible || !state.id || occupants.includes(state.id))) tile.classList.add('mk-target')
    return tile
  }

  function miniTerrain(g, sx, sy) {
    terrain(g, 0, 0, sx, sy)
    if (!layer?.ready && !editingBase) overlays.mini(g, map, cols, sx, sy)
    if (modeMarks.size && !layer?.ready) {
      g.fillStyle = '#ffcb797d'
      for (const key of modeMarks.keys()) {
        const [x, y] = key.split(',').map(Number)
        if (visible && !visible[y * cols + x]) continue
        const p = cellCenter(map, { x, y })
        g.fillRect(p.x * sx - 1, p.y * sy - 1, 2, 2)
      }
    }
    for (const { x, y, ids } of pieces) {
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue
      g.fillStyle = selected(ids) ? '#ffd470' : reserve.has(ids[0]) ? '#89cedc' : '#fff5db'
      const p = cellCenter(map, { x, y })
      marker(g, shape, p.x * sx, p.y * sy, 1.5)
      g.fill()
    }
    g.globalAlpha = 1
  }

  function overview(frame, width, height) {
    if (!width || !height) return
    const sx = width / extent.width, sy = height / extent.height
    const g = prepare(mini, width, height)
    if (miniPaint?.atlas !== paint || miniPaint?.width !== width || miniPaint?.height !== height) {
      const canvas = document.createElement('canvas')
      miniTerrain(prepare(canvas, width, height), sx, sy)
      miniPaint = { atlas: paint, width, height, canvas }
    }
    g.drawImage(miniPaint.canvas, 0, 0, width, height)
    const l = Math.max(0, -frame.left / frame.step * sx), t = Math.max(0, -frame.top / frame.step * sy)
    const r = Math.min(width, (frame.width - frame.left) / frame.step * sx)
    const b = Math.min(height, (frame.height - frame.top) / frame.step * sy)
    g.fillStyle = '#04110e6e'
    g.beginPath()
    g.rect(0, 0, width, height)
    g.rect(l, t, r - l, b - t)
    g.fill('evenodd')
    g.lineWidth = 2
    g.strokeStyle = '#ffdf91'
    g.strokeRect(l + 1, t + 1, Math.max(2, r - l - 2), Math.max(2, b - t - 2))
  }

  function groundPass(frame) {
    const { width, height, x0, x1, y0, y1, left, top, step } = frame
    const g = prepare(ground, width, height)
    const { outline, art } = terrain(g, left, top, step, step, frame)
    if (!layer?.ready && !editingBase) overlays.draw(g, frame)
    if (classic && step >= 24) {
      if (show.grid && show.opacity) {
        g.globalAlpha = show.opacity
        floorTiles(g, frame, tiles)
        g.globalAlpha = 1
      }
    } else tileDetails(g, frame, tiles, map, sight, modeMarks, zone?.index, visible, layer, art, state.tool, state.showUnitCost, show)
    if (!layer?.ready && step < 9 && modeMarks.size) {
      g.fillStyle = '#ffce67'
      for (const key of modeMarks.keys()) {
        const [x, y] = key.split(',').map(Number)
        if (visible && !visible[y * cols + x]) continue
        if (hex) {
          g.beginPath()
          hexCell(g, frame, x, y)
          g.fill()
        } else g.fillRect(left + x * step, top + y * step, step, step)
      }
    }
    g.strokeStyle = '#c9aa67'
    g.lineWidth = 2
    if (outline) {
      g.save()
      g.translate(left, top)
      g.scale(step, step)
      g.lineWidth = Math.min(0.35, 2 / step)
      g.stroke(outline)
      g.restore()
    } else g.strokeRect(left - 1, top - 1, cols * step + 2, rows * step + 2)

    if (step < 24) {
      for (const { x, y, ids } of pieces) {
        if (x < x0 || y < y0 || x >= x1 || y >= y1) continue
        const p = cellCenter(map, { x, y }, step)
        marker(g, shape, left + p.x, top + p.y, Math.max(3.2, step * 0.37))
        const waiting = reserve.has(ids[0]), chosen = selected(ids)
        const color = chosen ? '#ffd063' : waiting ? '#94e9ff' : '#caf8e8'
        g.fillStyle = waiting ? '#132829a0' : color
        g.fill()
        if (waiting || chosen || shape === 'circle') {
          g.strokeStyle = waiting ? color : '#172423'
          g.lineWidth = 1.6
          g.stroke()
        }
      }
    }
  }

  // A fitted ground canvas is cached and can slide across the viewport.
  // Keep the outside artwork in board space so panning reveals the whole
  // image, including parts that were off-screen on the first frame.
  let margin, marginStep
  function moveMargin({ left, top, step }) {
    if (marginStep === undefined) {
      const rim = mapMargin(map.backgroundFit, image, map, cols, rows)
      if (rim) {
        margin = box('mk-map-margin')
        margin.append(rim)
        ground.before(margin)
      }
    }
    if (margin && marginStep !== step) {
      margin.style.width = extent.width * step + 'px'
      margin.style.height = extent.height * step + 'px'
    }
    marginStep = step
    if (margin) margin.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)'
  }

  function drawTerrain(frame, pan) {
    const art = !!(image?.complete && image.naturalWidth)
    if (art && map.backgroundFit && !state.visionId) moveMargin(frame)
    const dpr = window.devicePixelRatio
    const cached = backdrop?.art === art && backdrop.dpr === dpr ? backdrop.area : null
    const area = terrainFrame(frame, pan, cached)
    if (area !== cached) {
      // Keep the fitted surface on its own layer through the zero offset.
      ground.style.willChange = frame.step === frame.overview ? 'transform' : ''
      ground.style.width = area.width === frame.width ? '' : area.width + 'px'
      ground.style.height = area.height === frame.height ? '' : area.height + 'px'
      groundPass(area)
      backdrop = { area, art, dpr }
    }
    const dx = frame.left - area.left, dy = frame.top - area.top
    ground.style.transform = dx || dy ? 'translate3d(' + dx + 'px,' + dy + 'px,0)' : ''
  }

  function scaleActors(frame, names) {
    const { step } = frame
    actors.style.setProperty('--step', step + 'px')
    if (hex) actors.style.setProperty('--hex-height', frame.cellHeight * step + 'px')
    const font = step < 24 ? Math.min(10, step * 0.82, Math.max(8, step * 0.49)) :
      Math.min(13, Math.max(10, step * 0.28))
    const gap = Math.min(hex ? 2 : 5, Math.max(0, (step - 25) * 0.08))
    const labelHeight = 1.1 * font
    const size = Math.max(0, Math.min(step * 0.59, (hex ? step * 0.8 : step - 4) - labelHeight - gap))
    const bottom = (frame.cellHeight * step - size - gap + labelHeight) / 2 + 1
    actors.style.setProperty('--piece-size', size + 'px')
    actors.style.setProperty('--piece-label', names ? 'block' : 'none')
    actors.style.setProperty('--piece-width', step < 24 ? '100%' : hex ? '74%' : '96%')
    actors.style.setProperty('--piece-font', font + 'px')
    actors.style.setProperty('--piece-gap', gap + 'px')
    actors.style.setProperty('--piece-pad', Math.min(6, Math.max(0, (step - 24) / 10)) + 'px')
    actors.style.setProperty('--piece-overflow', step < 38 ? 'clip' : 'ellipsis')
    actors.style.setProperty('--piece-badge-bottom', bottom + 'px')
    actors.classList.toggle('mk-small-tiles', step < 78)
    actors.classList.toggle('mk-distant', step < 24)
  }

  function draw(frame, focus, pan) {
    const { x0, x1, y0, y1, left, top, step } = frame
    // Read layout before writing the new transforms.
    const mw = compact ? 0 : mini.clientWidth, mh = compact ? 0 : mini.clientHeight
    drawTerrain(frame, pan)
    overview(frame, mw, mh)
    const names = step >= 24 || step > frame.overview
    const fitted = step === frame.overview
    const resized = lastScale?.step !== step || lastScale?.names !== names || lastScale?.fitted !== fitted
    if (resized) {
      scaleActors(frame, names)
      actors.style.willChange = fitted ? 'transform' : ''
      lastScale = { step, names, fitted }
    }

    // Only the container moves when panning. A piece keeps its local position
    // and portrait until the zoom changes or it leaves the viewport.
    actors.style.transform = 'translate(' + left + 'px,' + top + 'px)'
    // The whole overview fits in one viewport. Retain the same painted tiles
    // when an edge is clipped by a pan, including at the zero offset.
    if (pan && fitted && !resized) return nodes.get(focus.x + ',' + focus.y)
    const seen = new Set()
    function add(x, y) {
      const key = x + ',' + y
      if (seen.has(key)) return
      seen.add(key)
      let n = nodes.get(key)
      const fresh = !n
      if (fresh) {
        n = cell(x, y)
        nodes.set(key, n)
        actors.append(n)
      }
      const index = x === focus.x && y === focus.y ? 0 : -1
      if (n.tabIndex !== index) n.tabIndex = index
      if (resized || fresh) {
        n.style.borderWidth = step < 24 ? '0' : ''
        const p = cellBox(map, { x, y }, step)
        n.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px)'
      }
    }
    if (compact && step >= 24) {
      const right = fitted ? cols : x1, bottom = fitted ? rows : y1
      for (let y = fitted ? 0 : y0; y < bottom; y++) for (let x = fitted ? 0 : x0; x < right; x++) add(x, y)
      // Let the keyboard anchor leave the clip while the pointer is held.
      if (pan) add(focus.x, focus.y)
    } else {
      if (names) {
        for (const { x, y } of pieces) {
          if (fitted || x >= x0 && y >= y0 && x < x1 && y < y1) add(x, y)
        }
      }
      add(focus.x, focus.y)
      const p = state.cursor
      // Keep the one selected tile at fit zoom. Recreating it as the edge
      // crosses the cursor repeatedly registers its portrait and focus.
      if (p && (step === frame.overview ? p.x >= 0 && p.x < cols && p.y >= 0 && p.y < rows :
        p.x >= x0 && p.x < x1 && p.y >= y0 && p.y < y1)) add(p.x, p.y)
    }
    for (const [key, node] of nodes) {
      if (!seen.has(key)) { node.remove(); nodes.delete(key) }
    }
    return nodes.get(focus.x + ',' + focus.y)
  }

  let ghost, origin
  function endDrag() {
    if (!ghost) return
    ghost.remove()
    origin?.style.removeProperty('opacity')
    ghost = origin = null
  }
  function dragPreview(frame, drag) {
    if (!ghost) {
      origin = nodes.get(drag.start.x + ',' + drag.start.y)
      if (origin) origin.style.opacity = '0.5'
      ghost = faceOf(drag.id)
      ghost.classList.add('mk-drag-piece')
      ghost.setAttribute('aria-hidden', 'true')
      const size = Math.min(86, Math.max(22, frame.step * 0.58)) + 'px'
      Object.assign(ghost.style, { position: 'absolute', top: '0', left: '0', pointerEvents: 'none',
        width: size, height: size, zIndex: '6', opacity: '0.88' })
      viewport.append(ghost)
    }
    ghost.style.transform = 'translate(' + drag.pos.x + 'px,' + drag.pos.y + 'px) translate(-50%,-50%)'
    ghost.style.borderColor = drag.blocked ? 'var(--danger)' : 'var(--accent)'
  }
  function preview(frame, stroke, hover, brush, drag, drop, fragments) {
    const { width, height, left, top, step } = frame
    const g = prepare(marks, width, height)
    if (show.coordinates) axes(g, frame)
    if (drag) dragPreview(frame, drag)
    if (hex) {
      for (const [key, node] of nodes) {
        const color = node.classList.contains('mk-conflict') ? '#ff8b76' :
          node.matches(':focus-visible') ? '#99ead1' :
            node.classList.contains('mk-selected') || node.classList.contains('mk-target') ? '#ffda80' : null
        if (!color) continue
        const [x, y] = key.split(',').map(Number)
        g.strokeStyle = color
        g.lineWidth = step > 18 ? 3 : 1.5
        g.beginPath()
        hexCell(g, frame, x, y, Math.min(step / 5, 2))
        g.stroke()
      }
    }
    if (stroke) {
      const { tool, cost, code, opaque } = stroke.brush
      const color = tool === 'numbers' ? stroke.brush.value === 0 ? '#442e26' :
        stroke.brush.value > 0 ? '#ff953e' : '#4dbdf5' :
        tool === 'land' ? materialColor(palette(map)?.[code], 1) :
        tool === 'sight' ? opaque ? '#fa9e79' : '#89ddcc' :
          tool === 'zone' ? zone.erase ? '#d88b47' : zone.layer?.visual?.color || '#2ad9ab' :
            cost === 0 ? '#381d17' : cost === 1 ? '#c1d9a9' : '#69bddf'
      g.globalAlpha = 0.7
      g.fillStyle = color
      if (stroke.method === 'rect') {
        const { start, last } = stroke
        if (hex) {
          const x1 = Math.min(frame.x1 - 1, Math.max(start.x, last.x))
          const y1 = Math.min(frame.y1 - 1, Math.max(start.y, last.y))
          for (let y = Math.max(frame.y0, Math.min(start.y, last.y)); y <= y1; y++) {
            g.beginPath()
            for (let x = Math.max(frame.x0, Math.min(start.x, last.x)); x <= x1; x++) hexCell(g, frame, x, y)
            g.fill()
          }
        } else g.fillRect(left + Math.min(start.x, last.x) * step, top + Math.min(start.y, last.y) * step,
          (Math.abs(last.x - start.x) + 1) * step, (Math.abs(last.y - start.y) + 1) * step)
      } else {
        for (const point of stroke.points.values()) {
          const { x, y } = point
          if (tool === 'zone') {
            const occupied = zones.get(x + ',' + y)
            const bad = zone.layer ? zone.erase && !areas.cells.get(x + ',' + y)?.layers.includes(zone.zone) :
              zone.erase ? occupied !== zone.index : areas.tiles[y][x] === 0 || occupied != null && occupied !== zone.index
            g.fillStyle = bad ? '#d44439' : color
          }
          if (hex) {
            if (x < frame.x0 || x >= frame.x1 || y < frame.y0 || y >= frame.y1) continue
            g.beginPath()
            hexCell(g, frame, x, y)
            g.fill()
          } else g.fillRect(left + x * step, top + y * step, step + 0.5, step + 0.5)
        }
      }
      g.globalAlpha = 1
    }
    fragments?.paint(g, frame)
    if (!hover || fragments?.active) return
    const r = !brush || stroke?.method === 'rect' ? 0 : brush.tool === 'zone' ?
      zone.layer && (state.zoneMethod || 'brush') === 'brush' ? Math.floor((state.zoneSize || 1) / 2) : 0 :
      state.method === 'brush' ? Math.floor(state.brushSize / 2) : 0
    const a = Math.max(0, hover.x - r), b = Math.max(0, hover.y - r)
    const c = Math.min(cols, hover.x + r + 1), d = Math.min(rows, hover.y + r + 1)
    const placement = drop || drag
    g.strokeStyle = placement ? placement.blocked ? '#ff8b76' : '#99ead1' : '#faffc6'
    g.lineWidth = drag ? 3 : 1.8
    if (hex) return hexCursor(g, frame, hover, r)
    g.strokeRect(left + a * step, top + b * step, (c - a) * step, (d - b) * step)
  }
  return { draw, preview, setGridOpacity, endDrag, mini, zones, notice, canSee, markers: cells }
}
