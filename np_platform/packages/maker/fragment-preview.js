import { cellCenter, hexHeight, neighbors, rowStep } from '../engine/grid.js'
import { materialColor } from './landscape.js'
import { cellKey } from './modes.js'
import { rectBounds, translatePoint } from './fragment-selection.js'
import { coordinateIssue, outsideBoard } from './map-fragment.js'
import { word as w } from './map-words.js'

const square = [[1, 0], [1, 1], [0, 1], [0, 0]]
const hex = [[1, .25], [1, .75], [.5, 1], [0, .75], [0, .25], [.5, 0]]
const edges = [[1, 0], [0, 1], [-1, 0], [0, -1]]
const hexMap = { grid: 'hex' }

function polygon(path, shape, point) {
  const dx = point.x + .5 * (point.y & 1), dy = point.y * rowStep
  path.moveTo(dx + 1, dy + .25 * hexHeight)
  for (let i = 1; i < shape.length; i++) path.lineTo(shape[i][0] + dx, shape[i][1] * hexHeight + dy)
  path.closePath()
}

function outline(points, isHex) {
  const fill = new Path2D(), line = new Path2D()
  const shape = isHex ? hex : square
  const keys = new Set(points.map(cellKey))
  for (const p of points) {
    const left = isHex ? p.x + (p.y & 1) / 2 : p.x, top = isHex ? p.y * rowStep : p.y
    const h = isHex ? hexHeight : 1
    const around = isHex ? neighbors(hexMap, p) : null
    if (isHex) polygon(fill, shape, p)
    else fill.rect(left, top, 1, 1)
    for (let i = 0; i < shape.length; i++) {
      if (keys.has(isHex ? cellKey(around[i]) : (p.x + edges[i][0]) + ',' + (p.y + edges[i][1]))) continue
      const [x, y] = shape[i], [u, v] = shape[(i + 1) % shape.length]
      line.moveTo(left + x, top + h * y)
      line.lineTo(left + u, top + h * v)
    }
  }
  return { fill, line }
}

const cache = new WeakMap()

// Retain the geometry at unit scale. During panning or paste only the
// transform changes, including when a hex group shifts onto an odd row.
function geometry(fragment) {
  if (cache.has(fragment)) return cache.get(fragment)
  const { cells, hex: isHex, layers, palette } = fragment
  const result = outline(cells, isHex)
  const zones = [], materials = new Map(), prices = []
  if (fragment.prices) {
    for (const { zone } of fragment.zones)
      zones.push({ ...outline(zone.cells, isHex), color: zone.visual?.color || '#cb92ff' })
    cells.forEach((point, i) => {
      const price = fragment.prices[i], wall = price === 0 && layers.has('walls')
      const entry = palette?.legend[palette.codes[i]]
      const color = wall ? '#251d20' : entry && layers.has('landscape') ? materialColor(entry, price) :
        entry?.opaque && layers.has('sight') ? '#b9674e' : null
      if (color) {
        if (!materials.has(color)) materials.set(color, new Path2D())
        const path = materials.get(color)
        if (isHex) polygon(path, hex, point)
        else path.rect(point.x, point.y, 1, 1)
      }
      const label = wall ? '×' : price > 1 && layers.has('prices') ? price : fragment.numbers?.[0]?.values[i]
      if (label != null) prices.push({ ...cellCenter(isHex ? hexMap : null, point), label })
    })
  }
  Object.assign(result, { zones, materials, prices })
  cache.set(fragment, result)
  return result
}

function showShape(g, frame, shape, target, tone, ghost = false) {
  const { step, top, left } = frame
  const map = shape.hex ? hexMap : null
  const base = cellCenter(map, shape.anchor), goal = cellCenter(map, target)
  const { fill, line, zones, materials, prices } = geometry(shape)
  g.save()
  g.translate(left + (goal.x - base.x) * step, top + (goal.y - base.y) * step)
  g.scale(step, step)
  g.globalAlpha = ghost ? .28 : .13
  g.fillStyle = tone
  g.fill(fill)
  if (ghost) {
    g.globalAlpha = .76
    for (const [color, path] of materials) {
      g.fillStyle = color
      g.fill(path)
    }
    for (const zone of zones) {
      g.globalAlpha = .41
      g.fillStyle = zone.color
      g.fill(zone.fill)
      g.globalAlpha = .9
      g.strokeStyle = zone.color
      g.lineWidth = 2 / step
      g.stroke(zone.line)
    }
    g.globalAlpha = 1
    g.fillStyle = '#fff6e2'
    g.strokeStyle = '#172734'
    g.font = 'bold .36px sans-serif'
    g.lineWidth = .065
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    if (step > 16) for (const { x, y, label } of prices) {
      g.strokeText(label, x, y)
      g.fillText(label, x, y)
    }
    for (const piece of shape.pieces) {
      const { x, y } = cellCenter(map, piece)
      g.fillStyle = '#152633'
      g.strokeStyle = tone
      g.lineWidth = Math.min(.13, 2 / step)
      g.beginPath()
      g.arc(x, y, .33, 0, Math.PI * 2)
      g.fill()
      g.stroke()
      g.fillStyle = '#fff'
      if (step > 16) g.fillText(shape.instances.rows.get(piece.id).label.slice(0, 1), x, y)
    }
  }
  g.globalAlpha = .97
  g.strokeStyle = '#122231'
  g.lineWidth = 3.5 / step
  g.stroke(line)
  g.strokeStyle = tone
  g.lineWidth = 2 / step
  if (!ghost) g.setLineDash([6 / step, 3 / step])
  g.stroke(line)
  g.restore()
}

export function paintSelection(g, frame, selected, preview) {
  if (selected) showShape(g, frame, selected, selected.anchor, '#ffd579')
  if (!preview?.point) return
  const { point, from, clip, issue } = preview
  const color = issue ? '#ff8264' : '#81f8de'
  if (clip) return showShape(g, frame, clip, point, color, true)
  if (from) {
    const { left, right, top, bottom } = rectBounds(from, point)
    const { step } = frame
    const path = new Path2D()
    if (preview.hex) {
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) polygon(path, hex, { x, y })
    } else path.rect(left, top, right - left + 1, bottom - top + 1)
    g.save()
    g.translate(frame.left, frame.top)
    g.scale(step, step)
    g.globalAlpha = .26
    g.fillStyle = color
    g.fill(path)
    g.globalAlpha = 1
    g.lineWidth = (preview.hex ? 1 : 2) / step
    g.strokeStyle = color
    g.stroke(path)
    g.restore()
  }
}

// The diagram lives inside the modal so a small board or a centred target
// is still reviewable. Keep the whole source footprint as a reference when
// the only included layer is a single zone off the top-left corner.
export function paintTransfer(canvas, source, active, target, issue) {
  const g = canvas.getContext('2d')
  const map = source.hex ? hexMap : null
  const w = canvas.width / 2, h = canvas.height / 2
  const base = cellCenter(map, source.anchor)
  let left = base.x, right = left, top = base.y, bottom = top
  for (const cells of [source.cells, source.pieces]) for (const p of cells) {
    const { x, y } = cellCenter(map, p)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  const step = Math.min(68, (w - 32) / (right - left + 1), (h - 32) / (bottom - top + (map ? hexHeight : 1)))
  const goal = cellCenter(map, target)
  const frame = {
    step,
    left: w / 2 - ((left + right) / 2 + goal.x - base.x) * step,
    top: h / 2 - ((top + bottom) / 2 + goal.y - base.y) * step,
  }
  g.save()
  g.scale(2, 2)
  g.clearRect(0, 0, w, h)
  showShape(g, frame, source, target, '#9caeac')
  if (active) showShape(g, frame, active, target, issue ? '#ff8264' : '#81f8de', true)
  if (step > 8) {
    const grid = new Path2D()
    for (const p of source.cells) {
      if (map) polygon(grid, hex, p)
      else grid.rect(p.x, p.y, 1, 1)
    }
    g.translate(w / 2 - (left + right) * step / 2, h / 2 - (top + bottom) * step / 2)
    g.scale(step, step)
    g.strokeStyle = '#d5efef45'
    g.lineWidth = 1 / step
    g.stroke(grid)
  }
  g.restore()
}

// Cheap, local rejections during pointer movement. The full project is
// checked once, against a separate candidate, when the author confirms.
export function previewIssue(tiles, placement, clip, target, move) {
  if (!target) return outsideBoard()
  const shift = point => translatePoint(clip.hex, point, clip.anchor, target)
  for (const cell of clip.cells) {
    const p = shift(cell)
    if (tiles[p.y]?.[p.x] == null) return outsideBoard()
  }
  if (placement.modeZones?.size && clip.zones.length) {
    const moving = new Set(clip.zones.map(item => item.index))
    for (const { zone, index } of clip.zones) {
      if (zone.id) continue
      for (const cell of zone.cells) {
        const p = shift(cell)
        const key = cellKey(p), occupied = placement.modeZones.get(key)
        if (occupied == null || move && (occupied === index || moving.has(occupied) && clip.keys.has(key))) continue
        return w('Уже есть переход в режим', 'A mode trigger already occupies this cell') + ' · ' + p.x + ', ' + p.y
      }
    }
  }
  for (const piece of clip.pieces) {
    const p = shift(piece)
    if (tiles[p.y]?.[p.x] == null) return outsideBoard()
    const issue = coordinateIssue(piece, p)
    if (issue) return issue
    if (piece.reserve) continue
    const ids = placement.cells.get(cellKey(p))
    if (ids?.some(id => !placement.reserve.has(id) && !(move && clip.instances.people.has(id))))
      return w('Клетка занята', 'Cell is occupied') + ' · ' + p.x + ', ' + p.y
    if (!clip.layers.has('walls') && !clip.layers.has('zones') && !placement.areas.tiles[p.y][p.x])
      return w('Клетка непроходима', 'Cell is blocked') + ' · ' + p.x + ', ' + p.y
  }
}
