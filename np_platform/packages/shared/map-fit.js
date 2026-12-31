import { gridSize, hexHeight, isHex, rowStep } from '../engine/grid.js'

// The rectangle covered by the whole board, relative to the original image.
// x and width are fractions of the image width, y and height of its height.
// Rotation in degrees is clockwise about the rectangle's top-left corner.
// The source image and the grid's logical coordinate system never change.
const keys = ['x', 'y', 'width', 'height', 'angle']

export function validFit(fit) {
  return !!fit && typeof fit === 'object' && !Array.isArray(fit) &&
    Object.keys(fit).length === keys.length && keys.every(k => Object.hasOwn(fit, k) && Number.isFinite(fit[k])) &&
    Math.abs(fit.x) <= 64 && Math.abs(fit.y) <= 64 &&
    fit.width >= .001 && fit.width <= 64 && fit.height >= .001 && fit.height <= 64 &&
    Math.abs(fit.angle) <= 180
}

// Normalized image coordinates to normalized board coordinates. The angle
// lives in the pixel plane, before non-uniform scaling to the two axes.
export function fitMatrix(fit, width, height) {
  if (!fit) return [1, 0, 0, 1, 0, 0]
  const angle = fit.angle * Math.PI / 180
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const a = cos / fit.width, c = sin * height / width / fit.width
  const b = -sin * width / height / fit.height, d = cos / fit.height
  return [a, b, c, d, -a * fit.x - c * fit.y, -b * fit.x - d * fit.y]
}

export function paintMapImage(g, image, fit, width, height) {
  if (!validFit(fit)) return g.drawImage(image, 0, 0, width, height)
  const ab = fitMatrix(fit, image.naturalWidth, image.naturalHeight)
  g.save()
  g.beginPath()
  g.rect(0, 0, width, height)
  g.clip()
  g.scale(width, height)
  g.transform(...ab)
  g.drawImage(image, 0, 0, 1, 1)
  g.restore()
}

// A parent clips to the board outline, while its 100% by 100% child scales
// with board zoom. Translation percentages remain in board units.
export function imageTransform(fit, image, extent) {
  const [a, b, c, d, x, y] = fitMatrix(fit, image.naturalWidth, image.naturalHeight)
  const ratio = extent.width / extent.height
  return 'translate(' + x * 100 + '%,' + y * 100 + '%) matrix(' +
    [a, b / ratio, c * ratio, d, 0, 0].join(',') + ')'
}

// Outline only the outer edges. The number of vertices is proportional
// to the perimeter, independent of the zoom or the number of tiles inside.
function border(map, w, h) {
  if (!isHex(map)) return [[0, 0], [1, 0], [1, 1], [0, 1]]
  const { width, height } = gridSize(map, w, h)
  const points = []
  function add(x, y) {
    points.push([x / width, y / height])
  }
  for (let x = 0; x < w; x++) {
    add(x, hexHeight / 4)
    add(x + .5, 0)
  }
  for (let y = 0; y < h; y++) {
    const right = w + (y & 1) / 2
    add(right, y * rowStep + hexHeight / 4)
    add(right, y * rowStep + rowStep)
  }
  for (let x = w - 1; x >= 0; x--) {
    const left = x + ((h - 1) & 1) / 2
    add(left + .5, height)
    add(left, height - hexHeight / 4)
  }
  for (let y = h - 1; y > 0; y--) {
    add((y & 1) / 2, y * rowStep + hexHeight / 4)
    add(((y - 1) & 1) / 2, y * rowStep)
  }
  return points
}

const percent = ([x, y]) => (x * 100).toFixed(6) + '% ' + (y * 100).toFixed(6) + '%'

export function boardOutline(map) {
  if (!isHex(map)) return ''
  return 'polygon(' + border(map, map.tiles[0].length, map.tiles.length).map(percent).join(',') + ')'
}

// Put the board boundary in the original image's coordinates. Cutting this
// shape out of the dim copy keeps even translucent artwork unchanged inside.
export function imageCutout(fit, image, map, cols, rows) {
  if (!validFit(fit) || !image.naturalWidth || !image.naturalHeight) return
  const [a, b, c, d, left, top] = fitMatrix(fit, image.naturalWidth, image.naturalHeight)
  if (!isHex(map) && left + Math.min(a, 0) + Math.min(c, 0) >= 0 &&
      top + Math.min(b, 0) + Math.min(d, 0) >= 0 && left + Math.max(a, 0) + Math.max(c, 0) <= 1 &&
      top + Math.max(b, 0) + Math.max(d, 0) <= 1) return
  const det = a * d - b * c
  return border(map, cols, rows).map(([x, y]) => [
    (d * (x - left) - c * (y - top)) / det, (a * (y - top) - b * (x - left)) / det,
  ])
}

export const marginFilter = 'brightness(42%)'

// The caller decides whether this viewer can see outside the board. Reuse
// the decoded local asset and move the copy with the board, never with cells.
export function mapMargin(fit, image, map, cols, rows) {
  const polygon = imageCutout(fit, image, map, cols, rows)
  if (!polygon) return
  const copy = image.cloneNode(false)
  copy.removeAttribute('style')
  copy.alt = ''
  copy.draggable = false
  copy.setAttribute('aria-hidden', 'true')
  Object.assign(copy.style, {
    display: 'block', width: '100%', height: '100%', maxWidth: 'none', pointerEvents: 'none',
    userSelect: 'none', filter: marginFilter, transformOrigin: '0 0',
    transform: imageTransform(fit, image, gridSize(map, cols, rows)),
    clipPath: 'polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,' +
      polygon.map(percent).join(',') + ',' + percent(polygon[0]) + ')',
  })
  return copy
}
