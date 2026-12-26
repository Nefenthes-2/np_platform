import { catalogue, entityLabel, get, list, valuesOf } from './model.js'
import { visibilityMask } from '../engine/vision.js'
import { cellDescription } from './map-forms.js'
import { materialAt, materialColor, opaqueAt, palette } from './landscape.js'
import { modeName, zoneCells } from './modes.js'
import { brushSettings } from './zones.js'
import { box, el, icon, portrait, span } from './ui.js'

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
function rgb(color) {
  if (!colorCache.has(color)) {
    const n = parseInt(color.slice(1), 16)
    if (colorCache.size > 512) colorCache.clear()
    colorCache.set(color, [n >> 16, n >> 8 & 255, n & 255])
  }
  return colorCache.get(color)
}

function prepare(canvas, width, height) {
  const scale = Math.min(2, window.devicePixelRatio || 1)
  const w = Math.round(width * scale), h = Math.round(height * scale)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const g = canvas.getContext('2d')
  g.setTransform(scale, 0, 0, scale, 0, 0)
  g.clearRect(0, 0, width, height)
  g.imageSmoothingEnabled = false
  return g
}

// The atlas uses one pixel per tile, never one bitmap at the current zoom.
// Unusually long and narrow grids get a downsampled overview.
function makeAtlas(map, tiles, sight, visible, layer) {
  const canvas = document.createElement('canvas')
  const rows = tiles.length, cols = tiles[0].length
  canvas.width = Math.min(cols, 8192)
  canvas.height = Math.min(rows, 8192)
  const g = canvas.getContext('2d'), pixels = g.createImageData(canvas.width, canvas.height)
  let k = 0
  for (let j = 0; j < canvas.height; j++) {
    const y = Math.floor(j * rows / canvas.height)
    for (let i = 0; i < canvas.width; i++) {
      const x = Math.floor(i * cols / canvas.width)
      const cost = tiles[y][x], entry = materialAt(map, x, y)
      const [r, green, b] = rgb(materialColor(entry, cost))
      const shade = visible && !visible[y * cols + x] ? 0.14 :
        sight ? opaqueAt(entry, cost) ? 0.36 : 1 : cost === 0 ? 0.53 : cost > 1 ? 0.86 : 1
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
  g.putImageData(pixels, 0, 0)
  return canvas
}

function glyph(g, kind, px, py, step, color) {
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

function tileDetails(g, frame, tiles, map, sight, zones, selectedZone, visible, layer) {
  const { x0, x1, y0, y1, left, top, step } = frame
  if (step < 9) return
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = '600 13px "Segoe UI", sans-serif'
  const sampled = tiles[0].length > 8192 || tiles.length > 8192
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const px = left + x * step, py = top + y * step
      if (visible && !visible[y * frame.cols + x]) continue
      const cost = tiles[y][x], entry = materialAt(map, x, y)
      if (sampled) {
        const value = layer?.ready && layer.values[y][x]
        g.fillStyle = value ? value > 0 ? '#d57535' : '#3586bf' : materialColor(entry, cost)
        g.fillRect(px, py, step + 0.5, step + 0.5)
      }
      if (layer?.ready) {
        const value = layer.values[y][x]
        if (step >= 20 && (value !== 0 || step >= 42)) {
          const text = String(value)
          const w = Math.min(step - 2, Math.ceil(g.measureText(text).width) + 6)
          const center = px + step - w / 2 - 1
          g.fillStyle = value ? '#101817e6' : '#10181780'
          g.fillRect(px + step - w - 1, py + 1, w, 17)
          g.fillStyle = value === 0 ? '#bfd0cc' : value > 0 ? '#ffe0a6' : '#bbebff'
          g.fillText(text, center, py + 9, Math.max(5, w - 4))
        }
        continue
      }
      if (entry && step >= 26) glyph(g, entry.kind, px, py, step, materialColor(entry, cost))
      if (sight && opaqueAt(entry, cost)) {
        g.beginPath()
        g.moveTo(px + 1, py + step - 1)
        g.lineTo(px + step - 1, py + 1)
        g.strokeStyle = '#ffc993b3'
        g.lineWidth = 1.8
        g.stroke()
      }
      if (cost === 0 || step >= 21 && (cost !== 1 || step >= 50)) {
        const text = cost === 0 ? '×' : String(cost)
        const boxWidth = Math.min(step, Math.ceil(g.measureText(text).width) + 6)
        const center = px + step - boxWidth / 2 - 1
        g.fillStyle = cost === 0 ? '#3d1818db' : '#0b211fca'
        g.fillRect(px + step - boxWidth - 1, py + 1, boxWidth, Math.min(step, 17))
        g.fillStyle = cost === 0 ? '#ffbeb0' : '#f7f3ca'
        g.fillText(text, center, py + Math.min(step, 18) / 2, Math.max(3, boxWidth - 4))
      }
      if (zones.size) {
        const index = zones.get(x + ',' + y)
        if (index != null) {
          const tint = index === selectedZone ? '#ffd178' : '#90f5d6'
          g.strokeStyle = tint
          g.lineWidth = 2
          g.strokeRect(px + 1, py + 1, step - 2, step - 2)
          if (step >= 24) {
            g.fillStyle = '#071e1c'
            g.fillRect(px + 2, py + step - 17, Math.min(step - 4, 33), 15)
            g.fillStyle = tint
            g.fillText('№' + (index + 1), px + Math.min(step, 35) / 2, py + step - 10, Math.min(step - 4, 30))
          }
        }
      }
    }
  }
  g.beginPath()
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
  g.strokeStyle = '#0a211d80'
  g.lineWidth = 1
  g.stroke()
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
    tick(x, left + (x + 0.5) * step, Math.max(8, top - 12))
  for (let y = Math.ceil(y0 / every) * every; y < y1; y += every)
    tick(y, Math.max(13, left - 14), top + (y + 0.5) * step)
}

function previewMask(ctx, tiles, map) {
  const { source, state, inspection } = ctx
  const id = state.visionId
  if (!map.fog || !id || !list(map.pieces).includes(id)) return
  const values = valuesOf(source, inspection, id, catalogue(source).get(id)?.entity)
  const x = get(values, map.x), y = get(values, map.y)
  if (!Number.isInteger(x) || !Number.isInteger(y) || tiles[y]?.[x] == null) return
  const value = map.fog.field && get(values, map.fog.field)
  const radius = Number.isFinite(value) ? value : map.fog.radius
  const landscape = map.landscape?.rows && map.landscape?.legend ? map.landscape : undefined
  return visibilityMask({ tiles, landscape }, [{ x, y, radius }])
}

export function mapRenderer(ctx, tiles, placement, viewport, layer) {
  const { state, source } = ctx
  const { markers: cells, reserve } = placement
  const scene = source.campaign.scene, map = scene.map
  const rows = tiles.length, cols = tiles[0].length
  const zones = zoneCells(scene), zone = state.tool === 'zone' && brushSettings(ctx)
  const sight = state.tool === 'sight'
  const visible = !layer && !reserve.has(state.visionId) && previewMask(ctx, tiles, map)
  const atlas = makeAtlas(map, tiles, sight, visible, layer)
  const ground = el('canvas', 'mk-ground')
  const actors = box('mk-board')
  const marks = el('canvas', 'mk-stroke')
  const mini = el('canvas', 'mk-minimap')
  mini.style.setProperty('--ratio', Math.min(4, Math.max(0.5, cols / rows)))
  mini.setAttribute('aria-label', 'Навигатор карты. Щёлкните для перехода к месту.')
  mini.title = 'Перетащите рамку или щёлкните по месту на карте'
  for (const canvas of [ground, marks]) canvas.setAttribute('aria-hidden', 'true')
  viewport.append(ground, actors, marks)
  const nodes = new Map()
  const pieces = [...cells].map(([key, ids]) => {
    const [x, y] = key.split(',').map(Number)
    return { key, x, y, ids }
  })
  const compact = cols * rows <= 480
  const classic = compact && !map.landscape && !sight && !visible && !layer?.ready
  actors.classList.toggle('mk-canvas-cells', !classic)

  function cell(x, y) {
    const key = x + ',' + y
    const occupants = cells.get(key) || []
    const id = occupants[0], index = zones.get(key)
    const waiting = occupants.filter(key => reserve.has(key)).length
    const name = occupants.map(id => entityLabel(source, id) + (reserve.has(id) ? ' (резерв)' : '')).join(', ')
    const tip = [cellDescription(map, tiles, x, y, layer), name, index == null ? '' :
      'Зона № ' + (index + 1) + ' · ' + modeName(scene, scene.zones[index].mode)].filter(Boolean).join(' · ')
    const tile = el('button', 'mk-tile')
    tile.type = 'button'
    tile.dataset.cell = key
    if (layer?.ready) tile.dataset.number = layer.values[y][x]
    if (visible) tile.dataset.visible = String(!!visible[y * cols + x])
    tile.tabIndex = -1
    tile.title = tip
    tile.setAttribute('aria-label', tip)
    if (classic) {
      const cost = tiles[y][x]
      tile.classList.toggle('mk-wall', cost === 0)
      tile.classList.toggle('mk-shallow', cost !== 0 && cost !== 1)
      tile.append(span('mk-cost', cost === 0 ? '×' : cost))
    }
    if (id) {
      tile.append(portrait(source, id), span('mk-tile-name', entityLabel(source, id)))
      if (layer?.ready && layer.values[y][x] !== 0)
        tile.append(span('mk-piece-value', layer.values[y][x]))
      if (waiting) {
        tile.dataset.reserve = waiting
        tile.classList.toggle('mk-waiting', reserve.has(id))
        tile.append(span('mk-reserve', waiting > 1 ? 'Р' + waiting : 'Р'))
      }
      if (list(scene.hidden).includes(id)) tile.append(span('mk-secret', icon('lock', 14)))
      tile.classList.toggle('mk-selected', occupants.includes(state.id))
      tile.classList.toggle('mk-conflict', !reserve.has(id) &&
        (occupants.length - waiting > 1 || tiles[y][x] === 0))
    }
    if (index != null) {
      tile.dataset.zoneCell = index
      tile.classList.toggle('mk-zone-active', index === zone?.index)
      if (classic) tile.append(span('mk-zone-number', '№' + (index + 1)))
    }
    if (state.cursor?.x === x && state.cursor?.y === y) tile.classList.add('mk-target')
    return tile
  }

  function overview(frame) {
    if (!mini.clientWidth || !mini.clientHeight) return
    const width = mini.clientWidth, height = mini.clientHeight
    const g = prepare(mini, width, height)
    const sx = width / cols, sy = height / rows
    g.drawImage(atlas, 0, 0, width, height)
    for (const { x, y, ids } of pieces) {
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue
      g.globalAlpha = visible && !visible[y * cols + x] ? 0.38 : 1
      g.fillStyle = ids.includes(state.id) ? '#ffd470' : reserve.has(ids[0]) ? '#89cedc' : '#fff5db'
      g.fillRect((x + 0.5) * sx - 1.5, (y + 0.5) * sy - 1.5, 3, 3)
    }
    g.globalAlpha = 1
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

  function draw(frame, focus) {
    const { width, height, x0, x1, y0, y1, left, top, step } = frame
    const g = prepare(ground, width, height)
    g.drawImage(atlas, left, top, cols * step, rows * step)
    if (!classic || step < 24) tileDetails(g, frame, tiles, map, sight, zones, zone?.index, visible, layer)
    if (!layer?.ready && step < 9 && zones.size) {
      g.fillStyle = '#ffce67'
      for (const key of zones.keys()) {
        const [x, y] = key.split(',').map(Number)
        if (visible && !visible[y * cols + x]) continue
        g.fillRect(left + x * step, top + y * step, step, step)
      }
    }
    g.strokeStyle = '#c9aa67'
    g.lineWidth = 2
    g.strokeRect(left - 1, top - 1, cols * step + 2, rows * step + 2)

    // Small maps keep cell buttons. On a continent only pieces and the active
    // keyboard cell need DOM nodes. Canvas handles the rest of the terrain.
    actors.style.setProperty('--step', step + 'px')
    actors.classList.toggle('mk-small-tiles', step < 78)
    actors.classList.toggle('mk-distant', step < 24)
    const seen = new Set()
    function add(x, y) {
      const key = x + ',' + y
      if (seen.has(key)) return
      seen.add(key)
      let n = nodes.get(key)
      if (!n) {
        n = cell(x, y)
        nodes.set(key, n)
        actors.append(n)
      }
      n.tabIndex = x === focus.x && y === focus.y ? 0 : -1
      n.style.transform = 'translate(' + (left + x * step) + 'px,' + (top + y * step) + 'px)'
    }
    if (compact && step >= 24) {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) add(x, y)
    } else {
      for (const { x, y, ids } of pieces) {
        if (x < x0 || y < y0 || x >= x1 || y >= y1) continue
        if (step >= 24) add(x, y)
        else {
          g.globalAlpha = visible && !visible[y * cols + x] ? 0.38 : 1
          g.beginPath()
          g.arc(left + (x + 0.5) * step, top + (y + 0.5) * step, Math.max(3.2, step * 0.37), 0, Math.PI * 2)
          const waiting = reserve.has(ids[0])
          const color = ids.includes(state.id) ? '#ffd063' : waiting ? '#94e9ff' : '#caf8e8'
          g.fillStyle = waiting ? '#132829a0' : color
          g.fill()
          g.strokeStyle = waiting ? color : '#172423'
          g.lineWidth = 1.6
          g.stroke()
          g.globalAlpha = 1
        }
      }
      add(focus.x, focus.y)
      const p = state.cursor
      if (p && p.x >= x0 && p.x < x1 && p.y >= y0 && p.y < y1) add(p.x, p.y)
    }
    for (const [key, node] of nodes) {
      if (!seen.has(key)) { node.remove(); nodes.delete(key) }
    }
    overview(frame)
    return nodes.get(focus.x + ',' + focus.y)
  }

  function preview(frame, stroke, hover, brush) {
    const { width, height, left, top, step } = frame
    const g = prepare(marks, width, height)
    axes(g, frame)
    if (stroke) {
      const { tool, cost, code, opaque } = stroke.brush
      const color = tool === 'numbers' ? stroke.brush.value === 0 ? '#442e26' :
        stroke.brush.value > 0 ? '#ff953e' : '#4dbdf5' :
        tool === 'land' ? materialColor(palette(map)?.[code], 1) :
        tool === 'sight' ? opaque ? '#fa9e79' : '#89ddcc' :
          tool === 'zone' ? zone.erase ? '#d88b47' : '#2ad9ab' :
            cost === 0 ? '#381d17' : cost === 1 ? '#c1d9a9' : '#69bddf'
      g.globalAlpha = 0.7
      g.fillStyle = color
      if (stroke.method === 'rect') {
        const { start, last } = stroke
        g.fillRect(left + Math.min(start.x, last.x) * step, top + Math.min(start.y, last.y) * step,
          (Math.abs(last.x - start.x) + 1) * step, (Math.abs(last.y - start.y) + 1) * step)
      } else {
        for (const point of stroke.points.values()) {
          const { x, y } = point
          if (tool === 'zone') {
            const occupied = zones.get(x + ',' + y)
            const bad = zone.erase ? occupied !== zone.index : tiles[y][x] === 0 || occupied != null && occupied !== zone.index
            g.fillStyle = bad ? '#d44439' : color
          }
          g.fillRect(left + x * step, top + y * step, step + 0.5, step + 0.5)
        }
      }
      g.globalAlpha = 1
    }
    if (!hover) return
    const r = brush && brush.tool !== 'zone' && state.method === 'brush' && stroke?.method !== 'rect' ?
      Math.floor(state.brushSize / 2) : 0
    const a = Math.max(0, hover.x - r), b = Math.max(0, hover.y - r)
    const c = Math.min(cols, hover.x + r + 1), d = Math.min(rows, hover.y + r + 1)
    g.strokeStyle = '#faffc6'
    g.lineWidth = 1.8
    g.strokeRect(left + a * step, top + b * step, (c - a) * step, (d - b) * step)
  }
  return { draw, preview, mini, zones }
}
