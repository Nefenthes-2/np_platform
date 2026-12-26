// Геометрия сетки без зависимостей от Node, браузера и правил конкретной игры.
// Для серии проверок можно один раз построить индекс из { tiles, landscape? }.
export function sightGrid({ tiles, landscape }) {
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
  return { width, height, opaque: blocked ? opaque : null }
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

export function lineOfSight(map, from, to) {
  const grid = map.tiles ? sightGrid(map) : map
  return inside(grid, from) && inside(grid, to) && clear(grid, from.x, from.y, to.x, to.y)
}

export function visitVisible(grid, source, visit) {
  if (!inside(grid, source) || !Number.isFinite(source.radius)) return
  const radius = Math.max(0, Math.min(64, source.radius))
  const { x, y } = source
  const min = Math.max(0, Math.ceil(y - radius)), max = Math.min(grid.height - 1, Math.floor(y + radius))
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
