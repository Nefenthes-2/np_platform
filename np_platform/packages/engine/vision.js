import { isHex } from './grid.js'

// Геометрия сетки без зависимостей от Node, браузера и правил конкретной игры.
// Для серии проверок можно один раз построить индекс из { tiles, landscape?, grid? }.
export function sightGrid({ tiles, landscape, grid }) {
  const width = tiles[0].length, height = tiles.length
  const opaque = new Uint8Array(width * height)
  let blocked = false
  for (let y = 0; y < height; y++) {
    const row = tiles[y], codes = landscape?.rows[y]
    for (let x = 0; x < width; x++) {
      const wall = codes && landscape.legend[codes[x]]?.opaque
      if (row[x] == null || (wall ?? row[x] === 0)) {
        opaque[y * width + x] = 1
        blocked = true
      }
    }
  }
  const result = { width, height, opaque: blocked ? opaque : null }
  if (grid === 'hex') result.grid = grid
  return result
}

function inside({ width, height }, { x, y }) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height
}

// Луч идёт между центрами клеток. Сравнение целых сохраняет симметрию
// в обоих направлениях. Через угол двух сомкнутых стен смотреть нельзя.
function clear({ width, opaque }, x, y, tx, ty) {
  if (!opaque) return true
  const dx = Math.abs(tx - x), dy = Math.abs(ty - y)
  const sx = x < tx ? 1 : -1, sy = y < ty ? 1 : -1
  let nextX = dy, nextY = dx
  while (x !== tx || y !== ty) {
    if (nextX === nextY) {
      if (opaque[y * width + x + sx] && opaque[(y + sy) * width + x]) return false
      x += sx
      y += sy
      nextX += dy * 2
      nextY += dx * 2
    } else if (nextX < nextY) {
      x += sx
      nextX += dy * 2
    } else {
      y += sy
      nextY += dx * 2
    }
    if (x === tx && y === ty) return true
    if (opaque[y * width + x]) return false
  }
  return true
}

// В координатах (2x + чётность ряда, y) квадрат длины пропорционален
// dx² + 3dy². Граница двух гексов равноудалена от их центров. Ищем
// ближайшее пересечение с одной из трёх пар граней целыми дробями.
function blockedHex({ width, height, opaque }, col, row) {
  const x = Math.floor(col / 2)
  return x < 0 || x >= width || row < 0 || row >= height || opaque[row * width + x]
}

function clearHex(grid, x, y, tx, ty) {
  if (!grid.opaque || (x === tx && y === ty)) return true
  const start = 2 * x + (y & 1), end = 2 * tx + (ty & 1)
  // Проекции на три оси соседства (2, 0), (1, 1), (1, −1).
  const a = end - start, b = (a + 3 * (ty - y)) / 2, c = a - b
  const sa = Math.sign(a), sb = Math.sign(b), sc = Math.sign(c)
  const va = Math.abs(a), vb = Math.abs(b), vc = Math.abs(c)
  let col = start, row = y
  while (col !== end || row !== ty) {
    const i = col - start, j = (i + 3 * (row - y)) / 2
    const da = 1 + sa * i, db = 1 + sb * j, dc = 1 + sc * (i - j)
    // Сравниваем da/va, db/vb и dc/vc без округления. При касании
    // вершины выбираем грань с большей скоростью пересечения.
    let u = 2 * sa, v = 0, distance = da, speed = va
    let alongX = 0, alongY = 0
    const ab = db * va - da * vb
    if (ab < 0 || (ab === 0 && vb > va)) {
      u = sb
      v = sb
      distance = db
      speed = vb
    } else if (ab === 0 && va === vb) {
      alongX = alongY = sb
    }
    const last = dc * speed - distance * vc
    if (last < 0 || (last === 0 && vc > speed)) {
      u = sc
      v = -sc
      alongX = 0
    } else if (last === 0 && speed === vc) {
      alongX = sc
      alongY = -sc
    }
    const cx = col + u, cy = row + v
    if (cx === end && cy === ty) return true
    // На общем ребре луч виден хотя бы с одной открытой стороны.
    if (blockedHex(grid, cx, cy) && (!alongX || blockedHex(grid, col + alongX, row + alongY))) return false
    col = cx
    row = cy
  }
  return true
}

export function lineOfSight(map, from, to) {
  const grid = map.tiles ? sightGrid(map) : map
  const visible = isHex(grid) ? clearHex : clear
  return inside(grid, from) && inside(grid, to) && visible(grid, from.x, from.y, to.x, to.y)
}

export function visitVisible(grid, source, visit) {
  if (!inside(grid, source) || !Number.isFinite(source.radius)) return
  const radius = Math.max(0, Math.min(64, source.radius))
  const { x, y } = source
  const min = Math.max(0, Math.ceil(y - radius)), max = Math.min(grid.height - 1, Math.floor(y + radius))
  if (isHex(grid)) {
    // В осевых координатах |dq|, |dr| и |dq + dr| не превышают радиус.
    const reach = Math.floor(radius), q = x - Math.floor(y / 2)
    for (let ty = min; ty <= max; ty++) {
      const base = q + Math.floor(ty / 2), dr = ty - y
      const left = Math.max(0, base - reach - Math.min(0, dr))
      const right = Math.min(grid.width - 1, base + reach - Math.max(0, dr))
      for (let tx = left; tx <= right; tx++) {
        if (clearHex(grid, x, y, tx, ty)) visit(ty * grid.width + tx)
      }
    }
    return
  }
  for (let ty = min; ty <= max; ty++) {
    const span = Math.floor(Math.sqrt(radius * radius - (ty - y) ** 2))
    const end = Math.min(grid.width - 1, x + span)
    for (let tx = Math.max(0, x - span); tx <= end; tx++) {
      if (clear(grid, x, y, tx, ty)) visit(ty * grid.width + tx)
    }
  }
}

// Номер клетки в маске равен y * width + x. Единица означает прямую видимость.
export function visibilityMask(map, sources) {
  const grid = map.tiles ? sightGrid(map) : map
  const mask = new Uint8Array(grid.width * grid.height)
  for (const source of sources) visitVisible(grid, source, cell => { mask[cell] = 1 })
  return mask
}
