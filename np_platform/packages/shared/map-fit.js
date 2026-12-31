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
