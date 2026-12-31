// Improve an existing square-grid measurement only if the picture supplies
// repeated evidence near both clicks. No image data is saved in the project.
function profile(image, vertical) {
  const size = vertical ? image.naturalWidth : image.naturalHeight
  const lines = Math.min(160, vertical ? image.naturalHeight : image.naturalWidth)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = lines
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!vertical) g.setTransform(0, 1, 1, 0, 0, 0)
  g.drawImage(image, 0, 0, vertical ? size : lines, vertical ? lines : size)
  const { data } = g.getImageData(0, 0, size, lines)
  const result = new Float32Array(size)
  for (let j = 0, n = 0; j < lines; j++) {
    for (let i = 0; i < size; i++, n += 4) {
      const brightness = (data[n] * 2 + data[n + 1] * 5 + data[n + 2]) / 8
      result[i] += (brightness - 128) * data[n + 3] / (255 * lines)
    }
  }
  return result
}

function signal(values, delta) {
  const response = new Float32Array(values.length)
  let sum = 0, squares = 0
  for (let i = delta; i < values.length - delta; i++) {
    // Look for either a dark or a light line, not the edge of a filled area.
    const a = values[i - delta] - values[i], b = values[i + delta] - values[i]
    const score = Math.min(1, Math.max(0, Math.min(a, b), Math.min(-a, -b)) / 16)
    response[i] = score
    sum += score
    squares += score * score
  }
  const mean = sum / values.length
  const spread = Math.sqrt(Math.max(0, squares / values.length - mean * mean))
  return { response, mean, spread }
}

export function matchAxis(values, start, end, steps) {
  const length = values.length
  const pitch = Math.abs(start - end) / steps
  const n = Math.round(length / pitch)
  if (!Number.isSafeInteger(steps) || !Number.isFinite(pitch) || pitch < 8 || n < 6 || n > 320 || !(steps > 0) || n < steps) return
  const { response, mean, spread } = signal(values, Math.min(5, Math.max(2, Math.round(pitch * .075))))
  if (spread < .05) return
  const base = Math.min(start, end)
  const tolerance = Math.min(8, pitch * .18)
  const range = Math.min(2 * tolerance / steps, pitch * .075)
  let best = 0, origin, step
  for (let d = pitch - range; d <= pitch + range; d += .6 / n) {
    for (let u = base - tolerance; u <= base + tolerance; u += .5) {
      if (Math.abs(u - base + (d - pitch) * steps) > tolerance) continue
      const offset = u - Math.round(u / d) * d
      let score = 0, count = 0
      for (let p = offset; p < length - 1; p += d) {
        if (p < 1) continue
        const i = Math.floor(p)
        score += response[i] + .55 * (response[i - 1] + response[i + 1])
        count++
      }
      score /= Math.max(1, count)
      if (score > best) { best = score; origin = offset; step = d }
    }
  }
  if (best < Math.max(.27, 2.1 * mean + 7 * spread / Math.sqrt(n))) return
  // Regress the sub-pixel centres of the matching lines to avoid accumulating
  // a rounding error over the full length of the map.
  let hits = 0, indices = 0, positions = 0, product = 0, sum2 = 0
  for (let i = 0; origin + i * step < length; i++) {
    const center = origin + i * step
    if (center < 2 || center > length - 2) continue
    let x = 0, total = 0
    for (let j = Math.floor(center) - 2; j <= Math.floor(center) + 2; j++) {
      const weight = (response[j] || 0) ** 2
      x += (j + .5) * weight
      total += weight
    }
    if (total < .16) continue
    x /= total
    indices += i
    positions += x
    product += i * x
    sum2 += i * i
    hits++
  }
  if (hits < 5 || hits < (length / step - 1) * .45) return
  step = (hits * product - indices * positions) / (hits * sum2 - indices * indices)
  origin = (positions - indices * step) / hits
  const first = origin + Math.round((base - origin) / step) * step
  if (Math.max(Math.abs(first - base), Math.abs(first - base + (step - pitch) * steps)) > tolerance + .5) return
  const whole = Math.round(length / step)
  if (Math.abs(origin) < .6 && Math.abs(origin + whole * step - length) < .6)
    return { origin: 0, step: length / whole }
  return { origin, step }
}

export function printedGrid(image, a, b, columns, rows) {
  try {
    const x = matchAxis(profile(image, true), a.x, b.x, columns)
    const y = x && matchAxis(profile(image, false), a.y, b.y, rows)
    if (y) return { x: x.origin, y: y.origin, sx: x.step, sy: y.step }
  } catch { /* The original point measurement is always usable. */ }
}
