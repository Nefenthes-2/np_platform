import { cellCenter, gridSize, hexHeight, rowStep } from '../engine/grid.js'
import { fitMatrix, imageCutout, marginFilter, paintMapImage } from '../shared/map-fit.js'
import { hexContour } from './hex-paint.js'
import { materialColor } from './landscape.js'

function tile(path, hex, x, y, w = 1, h = 1) {
  if (!hex) return path.rect(x, y, w, h)
  const left = x + (y & 1) * .5, top = y * rowStep
  path.moveTo(left + .5, top)
  path.lineTo(left + 1, top + hexHeight / 4)
  path.lineTo(left + 1, top + hexHeight * .75)
  path.lineTo(left + .5, top + hexHeight)
  path.lineTo(left, top + hexHeight * .75)
  path.lineTo(left, top + hexHeight / 4)
  path.closePath()
}

function outline(g, path, stroke, scale, color) {
  g.strokeStyle = '#09111a'
  g.lineWidth = (stroke + 1.4) / scale
  g.stroke(path)
  g.strokeStyle = color
  g.lineWidth = stroke / scale
  g.stroke(path)
}

function lattice(plan, hex, scale) {
  const edges = new Path2D()
  const { width, height } = plan
  if (hex) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) tile(edges, true, x, y)
  } else {
    const stride = Math.max(1, Math.ceil(3 / scale))
    for (let x = stride; x < width; x += stride) { edges.moveTo(x, 0); edges.lineTo(x, height) }
    for (let y = stride; y < height; y += stride) { edges.moveTo(0, y); edges.lineTo(width, y) }
    edges.rect(0, 0, width, height)
  }
  return edges
}

function marker(g, shape, point, r, label, fill, color, scale) {
  const { x, y } = cellCenter(shape, point)
  g.beginPath()
  g.arc(x, y, r, 0, 2 * Math.PI)
  g.fillStyle = fill
  g.fill()
  g.lineWidth = Math.min(.13, 2 / scale)
  g.strokeStyle = color
  g.stroke()
  if (label && scale > 12) {
    g.textBaseline = 'middle'
    g.textAlign = 'center'
    g.fillStyle = '#fff'
    g.font = 'bold .36px sans-serif'
    g.fillText(label, x, y, r * 1.5)
  }
}

// Draw at board-unit scale. A cached unit path keeps manual nudging cheap.
// At very low zoom omit subpixel lines instead of filling the scan with ink.
const shapes = new WeakMap()

export function paintPlan(g, plan, { scale, opacity = .6, art = false, content = true, axes = true }) {
  const { width, height } = plan
  const hex = plan.grid === 'hex'
  const extent = gridSize(plan, width, height)
  g.save()
  g.lineJoin = 'round'
  if (content || !art) {
    const palette = plan.landscape?.legend
    const skip = Math.max(1, Math.ceil(Math.sqrt(width * height / 65000)))
    const cells = new Map()
    for (let y = 0; y < height; y += skip) for (let x = 0; x < width; x += skip) {
      const cost = plan.tiles[y][x]
      if (art && cost === 1) continue
      const color = cost ? materialColor(palette?.[plan.landscape?.rows[y]?.[x]], cost) : '#16202d'
      if (!cells.has(color)) cells.set(color, new Path2D())
      tile(cells.get(color), hex && skip === 1, x, hex && skip > 1 ? y * rowStep : y, skip, hex ? skip * rowStep : skip)
    }
    g.globalAlpha = art ? .52 : 1
    for (const [color, path] of cells) { g.fillStyle = color; g.fill(path) }
    for (const zone of plan.zones) {
      const area = new Path2D()
      for (const { x, y } of zone.cells) tile(area, hex, x, y)
      g.fillStyle = zone.visual?.color || (zone.logic?.portal ? '#ffae58' : '#aa7cd2')
      g.globalAlpha = .45
      g.fill(area)
      g.globalAlpha = .9
      g.lineWidth = 1.6 / scale
      g.strokeStyle = zone.visual?.color || '#f7be72'
      g.stroke(area)
    }
  }
  g.globalAlpha = opacity
  if (opacity > 0) {
    const cache = shapes.get(plan)
    const stride = Math.max(1, Math.ceil(3 / scale))
    if (hex && (scale < 3 || width * height > 90000)) {
      g.strokeStyle = '#9bffe4'
      g.lineWidth = 2 / scale
      g.strokeRect(0, 0, extent.width, extent.height)
    } else {
      const path = cache?.stride === stride ? cache.path : lattice(plan, hex, scale)
      shapes.set(plan, { stride, path })
      outline(g, path, 1.1, scale, '#81f9e3')
    }
  }
  if (axes && scale >= 8) {
    g.fillStyle = '#faffff'
    g.strokeStyle = '#102631'
    g.lineWidth = 3 / scale
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.globalAlpha = 1
    g.font = 'bold ' + 11 / scale + 'px sans-serif'
    const stride = Math.max(1, Math.ceil(27 / scale))
    function label(value, x, y) { g.strokeText(value, x, y); g.fillText(value, x, y) }
    for (let x = 0; x < width; x += stride) label(x, x + .5, -11 / scale)
    for (let y = 0; y < height; y += stride) label(y, -15 / scale, hex ? y * rowStep + hexHeight / 2 : y + .5)
  }
  if (content) {
    g.globalAlpha = 1
    for (const p of plan.doors) marker(g, plan, p, .43, '↗', '#714131', '#ffbc77', scale)
    for (const p of plan.pieces) {
      g.globalAlpha = p.reserve ? .58 : 1
      marker(g, plan, p, Math.max(.32, 3 / scale), p.label?.slice(0, 1), '#13253d',
        p.adjusted ? '#ff927d' : '#ffda80', scale)
    }
  }
  g.restore()
}

export function paintBackdrop(g, plan, image, fit) {
  const size = gridSize(plan, plan.width, plan.height)
  const cutout = imageCutout(fit, image, plan, plan.width, plan.height)
  if (cutout) {
    // Match the final map in the result view. The measurement view keeps
    // the complete source at its original brightness for picking landmarks.
    const outside = new Path2D()
    outside.rect(0, 0, 1, 1)
    outside.moveTo(...cutout[0])
    for (const point of cutout) outside.lineTo(...point)
    outside.closePath()
    g.save()
    g.scale(size.width, size.height)
    g.transform(...fitMatrix(fit, image.naturalWidth, image.naturalHeight))
    g.clip(outside, 'evenodd')
    g.filter = marginFilter
    g.drawImage(image, 0, 0, 1, 1)
    g.restore()
  }
  g.save()
  if (plan.grid === 'hex') g.clip(hexContour(plan, plan.width, plan.height))
  paintMapImage(g, image, fit, size.width, size.height)
  g.restore()
}

export function paintResult(canvas, plan, image, fit) {
  const g = canvas.getContext('2d')
  const { width, height } = canvas
  const extent = gridSize(plan, plan.width, plan.height)
  const scale = Math.min((width - 10) / extent.width, (height - 10) / extent.height)
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, width, height)
  g.translate((width - extent.width * scale) / 2, (height - extent.height * scale) / 2)
  g.scale(scale, scale)
  if (image?.naturalWidth) paintBackdrop(g, plan, image, fit)
  paintPlan(g, plan, { scale, opacity: .46, axes: false, art: !!image?.naturalWidth })
}
