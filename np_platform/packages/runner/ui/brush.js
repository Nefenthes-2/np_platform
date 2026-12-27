// All geometry in this module is in board units. Screen-space tolerances
// make curves look equally smooth at different zoom levels. Never snap to
// a tile or to its centre.
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const round = value => Math.round(value * 1000) / 1000
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

export function boardPoint(x, y, width, height) {
  if (!(x >= 0 && y >= 0 && x < width && y < height)) return
  // Высота проекции odd-r дробная. Сохраняем тысячные и внутри неё.
  return { x: Math.min((Math.ceil(width * 1000) - 1) / 1000, round(x)),
    y: Math.min((Math.ceil(height * 1000) - 1) / 1000, round(y)) }
}

// Iterative Ramer–Douglas–Peucker also handles loops where the first and
// last samples coincide. Limit the live buffer as well as the wire format.
function simplify(points, tolerance) {
  if (points.length <= 2) return points
  const keep = new Uint8Array(points.length)
  const stack = [0, points.length - 1]
  keep[0] = keep[points.length - 1] = 1
  while (stack.length) {
    const end = stack.pop(), start = stack.pop()
    const a = points[start], b = points[end]
    const dx = b.x - a.x, dy = b.y - a.y, span = dx * dx + dy * dy
    let best = tolerance * tolerance, at = -1
    for (let i = start + 1; i < end; i++) {
      const px = points[i].x - a.x, py = points[i].y - a.y
      const t = span ? Math.max(0, Math.min(1, (px * dx + py * dy) / span)) : 0
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2
      if (d > best) { best = d; at = i }
    }
    if (at >= 0) {
      keep[at] = 1
      stack.push(start, at, at, end)
    }
  }
  return points.filter((_, i) => keep[i])
}

function fit(points, max, tolerance) {
  let result = simplify(points, tolerance)
  for (let i = 0; result.length > max && i < 6; i++) {
    tolerance *= 1.8
    result = simplify(result, tolerance)
  }
  // An extreme zigzag may still have more corners than the table allows.
  // Keep the first and last points even in that case.
  if (result.length <= max) return result
  return Array.from({ length: max }, (_, i) => result[Math.round(i * (result.length - 1) / (max - 1))])
}

export function recordPoint(trace, point, unit) {
  if (!point || dist(trace.at(-1), point) * unit < 1.4) return
  trace.push(point)
  if (trace.length >= 512) trace.splice(0, trace.length, ...fit(trace, 220, .6 / unit))
}

function soften(points, unit) {
  const smooth = [points[0]]
  for (let i = 1; i < points.length - 1; i++) {
    const corner = points[i]
    // Round at most four screen pixels and retain endpoints exactly.
    for (const p of [points[i - 1], points[i + 1]]) {
      const a = mix(corner, p, Math.min(.25, 4 / unit / dist(corner, p)))
      smooth.push({ x: round(a.x), y: round(a.y) })
    }
  }
  smooth.push(points.at(-1))
  return smooth
}

export function strokePoints(trace, to, unit, freehand) {
  const from = trace[0]
  if (!freehand || trace.length === 1) return [from, to]
  const path = fit([...trace, to], 128, .65 / unit)
  if (path.length <= 2) return path
  const smooth = fit(soften(path, unit), 128, .32 / unit)
  return smooth.filter((p, i) => !i || dist(p, smooth[i - 1]) > 0)
}

// Match the table's minimum length at exactly 120 thousandths, including
// a stroke that turns back on itself. Preserve higher precision coordinates.
function thousandths(value) {
  const scaled = value * 1000, integer = Math.round(scaled)
  return integer / 1000 === value ? integer : scaled
}

export function arcLength(points) {
  let d = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    d += Math.hypot(thousandths(b.x) - thousandths(a.x), thousandths(b.y) - thousandths(a.y))
  }
  return d / 1000
}

// Cut both ends by distance along the curve. An arrow rotates with the
// stroke near its endpoint, even if it ends up pointing back at the start.
function cut(points, amount) {
  let i = 1
  for (; i < points.length; i++) {
    const segment = dist(points[i - 1], points[i])
    if (segment > amount) break
    amount -= segment
  }
  if (i === points.length) return [points.at(-1)]
  const a = points[i - 1], b = points[i]
  return [amount > 0 ? mix(a, b, amount / dist(a, b)) : a, ...points.slice(i)]
}

function wings(tip, base, size, fallback) {
  if (dist(tip, base) < size * .15) base = fallback
  const span = dist(tip, base)
  if (!span) return []
  const dx = (base.x - tip.x) / span, dy = (base.y - tip.y) / span
  const wing = sign => ({
    x: tip.x + size * (dx - sign * dy * .65),
    y: tip.y + size * (dy + sign * dx * .65),
  })
  return [[wing(-1), tip], [tip, wing(1)]]
}

export function curvedSegments({ shape, from, via, to }, unit) {
  let points = [from, ...via, to].filter((p, i, all) => !i || dist(p, all[i-1]) > 0)
  const d = arcLength(points)
  if (!d) return []
  const head = Math.min(d * (shape === 'inward' ? .3 : .55), Math.max(10 / unit, Math.min(.23, 18 / unit)))
  let tips = []
  if (shape === 'arrow') {
    const end = cut([...points].reverse(), head)[0]
    tips = wings(to, end, head, points.at(-2))
  } else if (shape === 'inward') {
    points = cut(cut(points, head).reverse(), head).reverse()
    tips = [...wings(points[0], from, head, from), ...wings(points.at(-1), to, head, to)]
  }
  return [...points.slice(1).map((p, i) => [points[i], p]), ...tips]
}

// A host can seat 24 players plus the GM. Deliberately separate the first
// six common seats in both lightness and hue. Players keep manual overrides.
const seats = [
  '#FFD166', '#62D9FF', '#FF786E', '#83ED99', '#D7A2FF', '#FFFFFF',
  '#FF99CF', '#51F7DB', '#FFAE70', '#9EAFFF', '#CDFA68', '#FF6EAD',
  '#40B7FB', '#F6E991', '#A2F4D1', '#CE80FA', '#FFB7A8', '#8AD65E',
  '#66BFB8', '#DD9C62', '#A3BAF7', '#FFC5F5', '#B4EA81', '#FD9254', '#98F0FC',
]
export function seatColor(member, index) {
  if (member?.id === 'gm') return seats[0]
  const slot = member?.inkSlot
  if (Number.isInteger(slot) && slot >= 1 && slot < seats.length) return seats[slot]
  return seats[1 + Math.max(0, index - 1) % (seats.length - 1)]
}
