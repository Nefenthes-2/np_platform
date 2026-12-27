// Shared by the host, Runner and Maker. Distances are in steps. Coordinates
// are zero-based, odd rows are offset to the right by half a cell.
export const hexPoints = '50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%'
export const isHex = map => map?.grid === 'hex'
export const gridKind = (policy, map) => map?.grid ?? (policy === 'hex' ? 'hex' : 'square')
export const hexHeight = 2 / Math.sqrt(3)
export const rowStep = Math.sqrt(3) / 2

export function neighbors(map, { x, y }) {
  if (isHex(map)) {
    const right = x + (y & 1)
    return [
      { x: x + 1, y }, { x: right, y: y + 1 }, { x: right - 1, y: y + 1 },
      { x: x - 1, y }, { x: right - 1, y: y - 1 }, { x: right, y: y - 1 },
    ]
  }
  const points = []
  for (let j = y - 1; j <= y + 1; j++)
    for (let i = x - 1; i <= x + 1; i++)
      if (i !== x || j !== y) points.push({ x: i, y: j })
  return points
}

export function hexDistance(a, b) {
  const q = (a.x - Math.floor(a.y / 2)) - (b.x - Math.floor(b.y / 2))
  const r = a.y - b.y
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r))
}

export function cellBox(map, { x, y }, size = 1) {
  if (!isHex(map)) return { x: x * size, y: y * size, width: size, height: size }
  return { x: (x + (y & 1) / 2) * size, y: y * rowStep * size, width: size, height: hexHeight * size }
}

export function cellCenter(map, cell, size = 1) {
  const { x, y, width, height } = cellBox(map, cell, size)
  return { x: x + width / 2, y: y + height / 2 }
}

export function gridSize(map, width, height, size = 1) {
  if (!isHex(map)) return { width: width * size, height: height * size }
  return {
    width: (width + (height > 1 ? .5 : 0)) * size,
    height: height ? ((height - 1) * rowStep + hexHeight) * size : 0,
  }
}

// On a regular hex grid the nearest centre gives the containing polygon.
// Evaluate the two neighbouring rows, including *outside* the board. Clamping
// a missing cell to the edge would turn a click on the margin into an action.
export function cellAt(map, point, size = 1) {
  const px = point.x / size, py = point.y / size
  if (!isHex(map)) return { x: Math.floor(px), y: Math.floor(py) }
  const r = (py - hexHeight / 2) / rowStep
  const y = Math.floor(r)
  const x = Math.floor(px - (y & 1) * .5)
  const next = Math.floor(px - ((y + 1) & 1) * .5)
  const dx = px - x - .5 - (y & 1) * .5
  const nx = px - next - .5 - ((y + 1) & 1) * .5
  const k = r - y
  return dx * dx + .75 * k * k <= nx * nx + .75 * (1 - k) * (1 - k)
    ? { x, y } : { x: next, y: y + 1 }
}
