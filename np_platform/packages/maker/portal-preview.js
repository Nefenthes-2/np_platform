// Maker thumbnails share the table's square and odd-row hex geometry.
// Coordinates refer to the unscaled preview even when the graph is zoomed.
import { cellAt, cellBox, cellCenter, gridSize, isHex } from '../engine/grid.js'
import { assetOf } from './model.js'
import { paintMapImage } from '../shared/map-fit.js'
import { backgroundImage } from './asset-registry.js'
import { materialAt, materialColor, validColor } from './landscape.js'
import { box, el } from './ui.js'

const width = 208, height = 106

function projection(board) {
  const size = gridSize(board, board.width, board.height)
  const scale = size.width && size.height ? Math.min((width - 10) / size.width, (height - 8) / size.height) : 1
  const dx = (width - size.width * scale) / 2, dy = (height - size.height * scale) / 2
  return {
    scale, dx, dy, size,
    center(point) {
      const c = cellCenter(board, point, scale)
      return { x: dx + c.x, y: dy + c.y }
    },
    at(rect, event) {
      const x = (event.clientX - rect.left) * width / rect.width - dx
      const y = (event.clientY - rect.top) * height / rect.height - dy
      const cell = cellAt(board, { x, y }, scale)
      if (board.tiles[cell.y]?.[cell.x] !== undefined) return cell
    },
  }
}

function tile(context, board, cell, scale) {
  const { x, y, width: w, height: h } = cellBox(board, cell, scale)
  if (scale < 2 || !isHex(board)) {
    const gap = scale < 6 ? 0 : .65
    context.fillRect(x, y, Math.max(.65, w - gap), Math.max(.65, h - gap))
    return
  }
  context.beginPath()
  context.moveTo(x + w * .5, y)
  context.lineTo(x + w, y + h * .25)
  context.lineTo(x + w, y + h * .75)
  context.lineTo(x + w * .5, y + h)
  context.lineTo(x, y + h * .75)
  context.lineTo(x, y + h * .25)
  context.closePath()
  context.fill()
}

function paint(canvas, board, frame, image) {
  const g = canvas.getContext('2d')
  const { dx, dy, scale, size } = frame
  g.setTransform(2, 0, 0, 2, 0, 0)
  g.clearRect(0, 0, width, height)
  g.translate(dx, dy)
  const backdrop = !!image?.naturalWidth
  if (backdrop) paintMapImage(g, image, board.map?.backgroundFit, size.width * scale, size.height * scale)
  // Large grids are sampled at the resolution of the preview. Exact hit
  // testing and the positions of doors and spawns use the original grid.
  const stride = Math.max(1, Math.floor(.65 / scale))
  for (let y = 0; y < board.height; y += stride) for (let x = 0; x < board.width; x += stride) {
    const cost = board.tiles[y][x]
    const terrain = materialAt(board.map, x, y)
    g.fillStyle = materialColor(terrain, cost)
    g.globalAlpha = backdrop ? cost === 0 ? .8 : .17 : 1
    tile(g, board, { x, y }, scale)
  }
  for (const cell of board.cells.values()) for (const zone of cell.layers) {
    const visual = zone.visual
    if (!validColor(visual?.color)) continue
    g.fillStyle = visual.color
    g.globalAlpha = (visual.opacity ?? 1) * (zone.hidden ? .35 : 1)
    tile(g, board, cell, scale)
  }
  g.globalAlpha = 1
  for (const key of board.pieces.keys()) {
    const [x, y] = key.split(',').map(Number)
    const p = cellCenter(board, { x, y }, scale)
    g.fillStyle = '#fff2be'
    g.strokeStyle = '#372814'
    g.beginPath()
    g.arc(p.x, p.y, Math.min(3.2, Math.max(1.5, scale * .24)), 0, Math.PI * 2)
    g.fill()
    g.stroke()
  }
}

export function preview(board, source, t) {
  const canvas = el('canvas')
  canvas.width = width * 2
  canvas.height = height * 2
  const node = box('pg-preview', canvas)
  node.dataset.portal = 'preview'
  const frame = projection(board)
  if (board.width && board.height) {
    const image = board.map?.background && backgroundImage(assetOf(source, board.map.background))
    paint(canvas, board, frame, image)
    if (image && !image.complete) image.addEventListener('load', () => {
      if (node.isConnected) paint(canvas, board, frame, image)
    }, { once: true })
  } else node.append(el('small', '', t('matrix')))
  const at = e => board.width ? frame.at(canvas.getBoundingClientRect(), e) : undefined
  function mark(element, point) {
    if (!point || board.tiles[point.y]?.[point.x] === undefined) return
    const { x, y } = frame.center(point)
    element.style.left = x + 'px'
    element.style.top = y + 'px'
    node.append(element)
  }
  node.onpointermove = event => {
    const cell = at(event)
    if (cell) node.dataset.cell = t('point', cell.x, cell.y)
    else delete node.dataset.cell
  }
  node.onpointerleave = () => { delete node.dataset.cell }
  return { node, at, mark }
}
