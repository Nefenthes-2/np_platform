import { gridSize, hexHeight, rowStep } from '../engine/grid.js'
import { validFit } from '../shared/map-fit.js'
import { check } from './model.js'
import { word as w } from './map-words.js'

export const rounded = number => Math.round(number * 1e10) / 1e10
const full = { x: 0, y: 0, width: 1, height: 1, angle: 0 }

function rotate(point, degrees) {
  const rad = degrees * Math.PI / 180
  const c = Math.cos(rad), s = Math.sin(rad)
  return { x: point.x * c - point.y * s, y: point.x * s + point.y * c }
}

// The editable values are in original image pixels. sx and sy are the
// pitches for one unit of the board's physical coordinate system.
export function gridOverImage(image, board, existing) {
  const { width, height, grid } = board
  const fit = validFit(existing) ? existing : full
  const extent = gridSize(board, width, height)
  return { width, height, grid, angle: fit.angle, x: fit.x * image.width, y: fit.y * image.height,
    sx: image.width * fit.width / extent.width, sy: image.height * fit.height / extent.height }
}

export function storeFit(image, model) {
  const extent = gridSize(model, model.width, model.height)
  const fit = {
    x: rounded(model.x / image.width), y: rounded(model.y / image.height),
    width: rounded(model.sx * extent.width / image.width),
    height: rounded(model.sy * extent.height / image.height), angle: rounded(model.angle),
  }
  check(validFit(fit), w('Проверьте размер, угол и смещение сетки.', 'Check grid size, angle and offsets.'))
  return Object.keys(fit).every(key => fit[key] === full[key]) ? null : fit
}

export function gridToImage(model, p) {
  const v = rotate({ x: model.sx * p.x, y: model.sy * p.y }, model.angle)
  return { x: v.x + model.x, y: v.y + model.y }
}

export function imageToGrid(model, p) {
  const v = rotate({ x: p.x - model.x, y: p.y - model.y }, -model.angle)
  return { x: v.x / model.sx, y: v.y / model.sy }
}

function imageCorner(image, angle) {
  // A small deskew should not change which edge is the origin. A quarter
  // turn of the scan swaps its dimensions and rotates the starting corner.
  const quadrant = (Math.round(angle / 90) + 4) % 4
  const corner = { x: quadrant === 1 || quadrant === 2 ? image.width : 0, y: quadrant >= 2 ? image.height : 0 }
  return { ...rotate(corner, -angle), width: quadrant & 1 ? image.height : image.width,
    height: quadrant & 1 ? image.width : image.height }
}

export function countCells(image, model) {
  const hex = model.grid === 'hex'
  const origin = rotate(model, -model.angle)
  const first = imageCorner(image, model.angle)
  const columns = (first.x + first.width - origin.x) / model.sx
  const rows = (first.y + first.height - origin.y) / model.sy
  const height = Math.max(1, Math.round(hex ? (rows - hexHeight) / rowStep + 1 : rows))
  const width = Math.max(1, Math.round(columns - (hex && height > 1 ? .5 : 0)))
  return { ...model, width, height }
}

// Pick any two intersections, not necessarily the map origin. For hexes
// use centres and account for the half-column stagger in each sample row.
// Fix the phase nearest the edge of the source, then count complete steps.
export function measureGrid(image, model, start, end, columns, rows, auto = true) {
  check(Number.isSafeInteger(columns) && columns > 0 && Number.isSafeInteger(rows) && rows > 0,
    w('Укажите целое число шагов по обеим осям.', 'Enter whole steps on both axes.'))
  const a = rotate(start, -model.angle), b = rotate(end, -model.angle)
  const hex = model.grid === 'hex'
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y)
  check(dx >= 2 && dy >= 2, w('Отметьте участок ненулевой ширины и высоты.',
    'Mark an area with both width and height.'))
  const sy = dy / (hex ? rowStep * rows : rows)
  const top = Math.min(a.y, b.y)
  const { x: firstX, y: firstY } = imageCorner(image, model.angle)
  const row = Math.round(((top - firstY) / sy - (hex ? hexHeight / 2 : 0)) / (hex ? rowStep : 1))
  const y = top - sy * (hex ? row * rowStep + hexHeight / 2 : row)
  const leftPoint = a.x <= b.x ? a : b
  const leftRow = leftPoint.y === top ? row : row + rows
  const shift = hex ? (((leftRow + rows) & 1) - (leftRow & 1)) * .5 : 0
  const sx = dx / (columns + shift)
  const half = hex ? .5 + .5 * (leftRow & 1) : 0
  const col = Math.round((leftPoint.x - firstX) / sx - half)
  const x = leftPoint.x - (col + half) * sx
  const origin = rotate({ x, y }, model.angle)
  const result = { ...model, ...origin, sx, sy }
  return auto ? countCells(image, result) : result
}
