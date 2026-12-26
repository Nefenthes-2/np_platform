// Camera coordinates are in cells. A null zoom follows the size of the viewport.
export const margin = 25
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export function cameraFrame(width, height, cols, rows, camera = {}) {
  const overview = Math.max(0.0001, Math.min((width - 2 * margin) / cols, (height - 2 * margin) / rows, 164))
  const step = camera.zoom == null ? overview : clamp(camera.zoom, overview, 210)
  const cx = camera.cx == null ? cols / 2 : clamp(camera.cx, 0, cols)
  const cy = camera.cy == null ? rows / 2 : clamp(camera.cy, 0, rows)
  const left = width / 2 - cx * step, top = height / 2 - cy * step
  const x0 = Math.max(0, Math.floor(-left / step)), y0 = Math.max(0, Math.floor(-top / step))
  const x1 = Math.min(cols, Math.ceil((width - left) / step)), y1 = Math.min(rows, Math.ceil((height - top) / step))
  return { width, height, cols, rows, overview, step, left, top, cx, cy, x0, y0, x1, y1 }
}

export function zoomCamera(frame, factor, px = frame.width / 2, py = frame.height / 2) {
  const { step, cx, cy, width, height, overview } = frame
  if (!factor) return {}
  const zoom = clamp(step * factor, overview, 210)
  if (zoom === overview) return {}
  return { zoom, cx: cx + (px - width / 2) * (1 / step - 1 / zoom),
    cy: cy + (py - height / 2) * (1 / step - 1 / zoom) }
}

export function panCamera(frame, dx, dy) {
  return { zoom: frame.step, cx: clamp(frame.cx - dx / frame.step, 0, frame.cols),
    cy: clamp(frame.cy - dy / frame.step, 0, frame.rows) }
}

export function pointAt(frame, px, py) {
  const x = Math.floor((px - frame.left) / frame.step), y = Math.floor((py - frame.top) / frame.step)
  return x < 0 || y < 0 || x >= frame.cols || y >= frame.rows ? null : { x, y }
}

export function revealCamera(frame, x, y, center = false) {
  // When every cell already fits at a readable scale, keep the full board
  // visible instead of pushing its opposite side out of the viewport.
  if (center && frame.step === frame.overview && frame.step >= 38) return {}
  const step = center ? Math.max(38, frame.step) : frame.step
  const dx = Math.max(0, (frame.width / 2 - margin) / step - 0.5)
  const dy = Math.max(0, (frame.height / 2 - margin) / step - 0.5)
  const cx = x + 0.5, cy = y + 0.5
  return { zoom: step, cx: center ? cx : clamp(frame.cx, cx - dx, cx + dx),
    cy: center ? cy : clamp(frame.cy, cy - dy, cy + dy) }
}
