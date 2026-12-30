// The camera uses physical cell-width units. Row/column indices are logical
// coordinates, so a hex map needs a different visible extent on both axes.
import { cellAt, cellBox, cellCenter, gridSize, isHex } from '../engine/grid.js'
export const margin = 25
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export function cameraFrame(width, height, cols, rows, camera = {}, map) {
  const extent = gridSize(map, cols, rows)
  const hex = isHex(map)
  const cellHeight = cellBox(map, { x: 0, y: 0 }).height
  const pitch = cellBox(map, { x: 0, y: 1 }).y
  const overview = Math.max(0.0001, Math.min((width - 2 * margin) / extent.width, (height - 2 * margin) / extent.height, 164))
  const step = camera.zoom == null ? overview : clamp(camera.zoom, overview, 210)
  const cx = camera.cx == null ? extent.width / 2 : clamp(camera.cx, 0, extent.width)
  const cy = camera.cy == null ? extent.height / 2 : clamp(camera.cy, 0, extent.height)
  const left = width / 2 - cx * step, top = height / 2 - cy * step
  const x0 = Math.max(0, Math.floor(-left / step - (hex ? 0.5 : 0)))
  const y0 = Math.max(0, Math.floor((-top / step - (cellHeight - pitch)) / pitch))
  const x1 = Math.min(cols, Math.ceil((width - left) / step))
  const y1 = Math.min(rows, Math.ceil((height - top) / (step * pitch)))
  return { width, height, cols, rows, extent, cellHeight, pitch, hex, map, overview, step, left, top, cx, cy, x0, y0, x1, y1 }
}

// Extra pixels on all four sides keep short pans within the painted area.
// Retain the current zoom even when it is below the larger canvas's fit zoom.
export function paddedFrame(frame, pad) {
  const { step, pitch, width, height, x0, x1, y0, y1, left, top } = frame
  const dx = Math.ceil(pad / step), dy = Math.ceil(pad / (step * pitch))
  return { ...frame, width: width + 2 * pad, height: height + 2 * pad, left: left + pad, top: top + pad,
    x0: Math.max(0, x0 - dx), x1: Math.min(frame.cols, x1 + dx),
    y0: Math.max(0, y0 - dy), y1: Math.min(frame.rows, y1 + dy) }
}

// A fitted board is already smaller than the viewport. Paint it centered
// once, even when the editor opens at a remembered off-center position.
// At other scales keep just a small margin around the visible part.
export function terrainFrame(frame, pan, previous) {
  const { width, height, cols, rows, step, overview, left, top, map } = frame
  const fit = step === overview
  if (!fit && !pan) return frame
  const pad = fit ? 0 : 144
  if (previous?.step === step && previous.width === width + 2 * pad && previous.height === height + 2 * pad &&
      previous.map === map && previous.cols === cols && previous.rows === rows &&
      (fit ? previous.step === previous.overview :
        Math.abs(left + pad - previous.left) <= pad && Math.abs(top + pad - previous.top) <= pad))
    return previous
  return fit ? cameraFrame(width, height, cols, rows, {}, map) : paddedFrame(frame, pad)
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
  return { zoom: frame.step, cx: clamp(frame.cx - dx / frame.step, 0, frame.extent.width),
    cy: clamp(frame.cy - dy / frame.step, 0, frame.extent.height) }
}

export function pointAt(frame, px, py) {
  const { x, y } = cellAt(frame.map, { x: px - frame.left, y: py - frame.top }, frame.step)
  return x < 0 || y < 0 || x >= frame.cols || y >= frame.rows ? null : { x, y }
}

export function revealCamera(frame, x, y, center = false) {
  // When every cell already fits at a readable scale, keep the full board
  // visible instead of pushing its opposite side out of the viewport.
  if (center && frame.step === frame.overview && frame.step >= 38) return {}
  const step = center ? Math.max(38, frame.step) : frame.step
  const dx = Math.max(0, (frame.width / 2 - margin) / step - 0.5)
  const dy = Math.max(0, (frame.height / 2 - margin) / step - frame.cellHeight / 2)
  const { x: cx, y: cy } = cellCenter(frame.map, { x, y })
  return { zoom: step, cx: center ? cx : clamp(frame.cx, cx - dx, cx + dx),
    cy: center ? cy : clamp(frame.cy, cy - dy, cy + dy) }
}
