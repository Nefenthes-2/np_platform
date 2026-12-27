// All positions come from the same odd-row geometry as hit testing. The
// overview is bounded in size even on extremely long, one-cell-wide boards.
import { cellAt, cellBox, cellCenter, gridSize, neighbors } from '../engine/grid.js'
import { hexDisk } from './landscape.js'

export function hexOverview(map, cols, rows, colors) {
  const { width, height } = gridSize(map, cols, rows)
  const scale = Math.min(6, Math.sqrt(600000 / (width * height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(8192, Math.ceil(width * scale))
  canvas.height = Math.min(8192, Math.ceil(height * scale))
  const g = canvas.getContext('2d')
  const pixels = g.createImageData(canvas.width, canvas.height)
  const input = new Uint32Array(colors.buffer), output = new Uint32Array(pixels.data.buffer)
  const sx = width / canvas.width, sy = height / canvas.height
  for (let j = 0; j < canvas.height; j++) {
    for (let i = 0; i < canvas.width; i++) {
      const { x, y } = cellAt(map, { x: (i + 0.5) * sx, y: (j + 0.5) * sy })
      if (x >= 0 && x < cols && y >= 0 && y < rows) output[j * canvas.width + i] = input[y * cols + x]
    }
  }
  g.putImageData(pixels, 0, 0)
  return canvas
}

// The outer contour follows both the tapered tips and alternating row ends.
// Crop off-screen edges to keep the path short on very thin maps.
export function hexContour(map, cols, rows, frame) {
  const path = new Path2D()
  const x0 = Math.max(0, (frame?.x0 ?? 0) - 1), x1 = Math.min(cols, (frame?.x1 ?? cols) + 1)
  const y0 = Math.max(0, (frame?.y0 ?? 0) - 1), y1 = Math.min(rows, (frame?.y1 ?? rows) + 1)
  const { x: first, y: top, height } = cellBox(map, { x: x0, y: y0 })
  const dy = height / 4
  const last = cellBox(map, { x: x0, y: y1 - 1 })
  if (x1 - x0 + y1 - y0 > 16384) {
    const size = gridSize(map, cols, rows)
    path.rect(0, 0, size.width, size.height)
    return path
  }
  path.moveTo(first, top + dy)
  for (let i = 0; i < x1 - x0; i++) {
    path.lineTo(first + i + 0.5, top)
    path.lineTo(first + i + 1, top + dy)
  }
  for (let y = y0; y < y1; y++) {
    const b = cellBox(map, { x: x1, y })
    path.lineTo(b.x, b.y + dy)
    path.lineTo(b.x, b.y + 3 * dy)
  }
  for (let i = x1 - x0 - 1; i >= 0; i--) {
    path.lineTo(last.x + i + 0.5, last.y + height)
    path.lineTo(last.x + i, last.y + 3 * dy)
  }
  for (let y = y1 - 1; y >= y0; y--) {
    const b = cellBox(map, { x: x0, y })
    path.lineTo(b.x, b.y + 3 * dy)
    path.lineTo(b.x, b.y + dy)
  }
  path.closePath()
  return path
}

// Append one polygon to the current canvas path. Inset is in screen pixels.
export function hexCell(g, frame, x, y, inset = 0) {
  const { step, left, top, cellHeight, map } = frame
  const center = cellCenter(map, { x, y }, step)
  const cx = left + center.x, cy = top + center.y
  const w = Math.max(0.1, step / 2 - inset), h = cellHeight * w
  g.moveTo(cx, cy - h)
  g.lineTo(cx + w, cy - h / 2)
  g.lineTo(cx + w, cy + h / 2)
  g.lineTo(cx, cy + h)
  g.lineTo(cx - w, cy + h / 2)
  g.lineTo(cx - w, cy - h / 2)
  g.closePath()
}

export function hexGround(g, frame, colors) {
  const { x0, x1, y0, y1, cols } = frame
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * cols + x) * 4
    if (!colors[i + 3]) continue
    g.fillStyle = 'rgb(' + colors[i] + ',' + colors[i + 1] + ',' + colors[i + 2] + ')'
    g.beginPath()
    hexCell(g, frame, x, y, -0.25)
    g.fill()
  }
}

export function hexCursor(g, frame, point, radius) {
  const { cols, rows, map, left, top, step, cellHeight } = frame
  g.beginPath()
  if (!radius) {
    hexCell(g, frame, point.x, point.y, 0.8)
  } else {
    const disk = new Map()
    hexDisk(disk, point, cols, rows, radius)
    const w = step / 2, h = cellHeight * w
    const dx = [w, w, 0, -w, -w, 0], dy = [-h / 2, h / 2, h, h / 2, -h / 2, -h]
    for (const cell of disk.values()) {
      const p = cellCenter(map, cell, step)
      const adjacent = neighbors(map, cell)
      for (let i = 0; i < 6; i++) {
        const { x, y } = adjacent[i]
        if (x >= 0 && x < cols && y >= 0 && y < rows && disk.has(y * cols + x)) continue
        g.moveTo(left + p.x + dx[i], top + p.y + dy[i])
        g.lineTo(left + p.x + dx[(i + 1) % 6], top + p.y + dy[(i + 1) % 6])
      }
    }
  }
  g.stroke()
}
