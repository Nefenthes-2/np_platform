import { cellAt, cellBox, cellCenter, gridSize, hexDistance, isHex } from '../../engine/grid.js'
import { overBoard } from './camera.js'
import { limits } from './world-tools.js'

function inside(map, { x, y }) {
  // Zero is a wall. It is intentionally just as editable as a floor.
  return map.tiles[y]?.[x] != null
}

// Points are in cell units, not screen pixels. Densify long pointer moves
// so a quick drag at overview zoom still paints a continuous stroke.
export function brushSegment(map, cells, from, to, radius) {
  const count = from ? Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 3)) : 1
  const width = map.tiles[0].length
  let previous
  for (let i = 1; i <= count; i++) {
    // Resolve a stroke exactly along a shared hex edge consistently,
    // including the reverse drag. Endpoints use the board's normal hit test.
    const center = cellAt(map, i === count ? to : {
      x: (from.x * (count - i) + to.x * i) / count + 1e-9,
      y: (from.y * (count - i) + to.y * i) / count + 2e-9,
    })
    if (!inside(map, center) || previous?.x === center.x && previous.y === center.y) continue
    previous = center
    for (let y = center.y - radius; y <= center.y + radius; y++) {
      for (let x = center.x - radius; x <= center.x + radius; x++) {
        const cell = { x, y }
        if (!inside(map, cell) || (isHex(map) && hexDistance(center, cell) > radius)) continue
        const key = y * width + x
        if (!cells.has(key)) cells.set(key, cell)
      }
    }
  }
}

// Endpoints are cell centres, so the outline and result don't depend on
// pointer speed, zoom or which corner of the hex was clicked.
export function brushShape(map, cells, from, to, shape, radius = 0) {
  cells.clear()
  const a = cellAt(map, from), b = cellAt(map, to)
  if (shape === 'line') {
    const start = cellCenter(map, a)
    brushSegment(map, cells, null, start, radius)
    brushSegment(map, cells, start, cellCenter(map, b), radius)
    return
  }
  const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x)
  const top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y)
  const width = map.tiles[0].length
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const border = x === left || x === right || y === top || y === bottom
      if (border && radius) brushSegment(map, cells, null, cellCenter(map, { x, y }), radius)
      else if ((shape === 'area' || border) && inside(map, { x, y })) cells.set(y * width + x, { x, y })
    }
  }
}

function outline(map, cell) {
  const { x, y, height } = cellBox(map, cell)
  if (!isHex(map)) return 'M' + x + ' ' + y + 'h1v1h-1Z'
  const q = height / 4
  return 'M' + (x + .5) + ' ' + y + 'l.5 ' + q + 'v' + (2 * q) +
    'l-.5 ' + q + 'l-.5 -' + q + 'v-' + (2 * q) + 'Z'
}

export function worldStrokes({ board, scroller, palette, status, blocked, step, focus }) {
  const scope = new AbortController()
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  svg.classList.add('rn-world-stroke')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('preserveAspectRatio', 'none')
  path.setAttribute('vector-effect', 'non-scaling-stroke')
  svg.append(path)
  const imprint = document.createElement('div')
  imprint.className = 'rn-world-imprint'
  imprint.setAttribute('role', 'status')
  const placing = () => palette.mode === 'create'
  let stroke, frame, lastHover, heldClick
  const enabled = () => palette.active && status().view?.role === 'gm' && status().view.map
  const panning = () => scroller.classList.contains('rn-pan-key') || scroller.classList.contains('rn-dragging')
  const on = (name, handler) => scroller.addEventListener(name, handler,
    { capture: true, passive: false, signal: scope.signal })
  const eat = event => {
    event.stopImmediatePropagation()
    event.preventDefault()
  }

  function point(map, event) {
    const clip = scroller.getBoundingClientRect()
    const { clientX: x, clientY: y } = event
    if (x < clip.left || y < clip.top || x >= clip.left + scroller.clientWidth || y >= clip.top + scroller.clientHeight) return
    const box = board.getBoundingClientRect()
    if (x < box.left || y < box.top || x >= box.right || y >= box.bottom) return
    // Pointer capture hides the real event target. A fast drag can also
    // jump across a whole floating panel between two pointer events.
    if (!overBoard(board, event)) return
    if (stroke) {
      const dx = stroke.x - x, dy = stroke.y - y
      const steps = Math.ceil(Math.hypot(dx, dy) / 12)
      for (let i = 1; i < steps; i++) {
        if (!overBoard(board, { clientX: x + dx * i / steps, clientY: y + dy * i / steps })) return
      }
      stroke.x = x
      stroke.y = y
    }
    const size = gridSize(map, map.tiles[0].length, map.tiles.length)
    const p = { x: (x - box.left) * size.width / box.width, y: (y - box.top) * size.height / box.height }
    if (inside(map, cellAt(map, p))) return p
  }

  function label(map, cell, reason) {
    const { x, y } = cell
    const name = palette.sample
    if (!name) return
    const { width, height } = gridSize(map, map.tiles[0].length, map.tiles.length)
    const center = cellCenter(map, cell)
    const stage = scroller.parentElement
    const bounds = stage.getBoundingClientRect()
    const rect = board.getBoundingClientRect()
    const left = (rect.left - bounds.left + center.x * rect.width / width) * stage.clientWidth / bounds.width
    const top = (rect.top - bounds.top + center.y * rect.height / height) * stage.clientHeight / bounds.height
    imprint.dataset.cellPreview = x + ',' + y
    imprint.classList.toggle('rn-negative', !!reason)
    imprint.textContent = '(' + x + ', ' + y + ') · ' + (reason || name)
    if (!imprint.isConnected) stage.append(imprint)
    const w = imprint.offsetWidth, h = imprint.offsetHeight
    const dy = Math.max(18, board.offsetHeight / height / 2 + 5)
    imprint.style.left = Math.max(4, Math.min(left - w / 2, stage.clientWidth - w - 4)) + 'px'
    imprint.style.top = Math.max(4, Math.min(top >= h + dy + 4 ? top - h - dy : top + dy, stage.clientHeight - h - 4)) + 'px'
  }

  function preview(map, cells) {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = null
      if (!enabled() || blocked() || panning()) return clear()
      const { width, height } = gridSize(map, map.tiles[0].length, map.tiles.length)
      svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
      svg.dataset.mode = palette.visibility || palette.mode
      const point = placing() && cells.values().next().value
      const reason = point && palette.placementReason(point)
      if (point) label(map, point, reason)
      svg.classList.toggle('rn-over-limit', !!reason || cells.size > (limits[palette.mode] ?? Infinity))
      path.setAttribute('d', Array.from(cells.values(), cell => outline(map, cell)).join(''))
      if (!svg.parentNode) board.append(svg)
    })
  }

  function clear() {
    cancelAnimationFrame(frame)
    frame = lastHover = null
    svg.remove()
    imprint.remove()
    imprint.textContent = ''
    path.removeAttribute('d')
  }

  function cancel() {
    clear()
    const id = stroke?.id
    stroke = null
    if (id !== undefined && scroller.hasPointerCapture(id)) scroller.releasePointerCapture(id)
    return id !== undefined
  }

  function add(map, p) {
    if (placing()) {
      // A placement has exactly one destination, the cell under release.
      const end = cellAt(map, p)
      if (end.x === stroke.last?.x && end.y === stroke.last.y) return
      stroke.last = end
      stroke.cells.set(0, end)
      return preview(map, stroke.cells)
    }
    if (stroke.shape && stroke.shape !== 'free') {
      const end = cellAt(map, p)
      if (end.x === stroke.last?.x && end.y === stroke.last.y) return
      stroke.last = end
      brushShape(map, stroke.cells, stroke.start, p, stroke.shape, palette.radius)
      return preview(map, stroke.cells)
    }
    const start = stroke.cells.size
    brushSegment(map, stroke.cells, stroke.last, p, palette.radius)
    stroke.last = p
    if (start !== stroke.cells.size) preview(map, stroke.cells)
  }

  function showCell(map, cell) {
    if (!inside(map, cell)) return clear()
    clear()
    lastHover = cell
    preview(map, new Map([[0, cell]]))
  }

  function coordinate(tile) {
    const [x, y] = tile.dataset.cell.split(',').map(Number)
    return { x, y }
  }

  function refocus(point) {
    if (!placing() || !enabled() || !board.isConnected || blocked()) return
    if (document.activeElement !== document.body && !board.contains(document.activeElement)) return
    if (focus) focus(point)
    else requestAnimationFrame(() => {
      if (placing() && enabled() && !blocked() && document.activeElement === document.body)
        board.querySelector('[data-cell="' + point.x + ',' + point.y + '"]')?.focus({ preventScroll: true })
    })
  }

  on('focusin', event => {
    const tile = event.target.closest('.rn-cell')
    const map = enabled()
    if (tile && placing() && map && !blocked()) showCell(map, coordinate(tile))
  })
  on('focusout', () => { if (!stroke && placing()) clear() })
  on('keydown', event => {
    const tile = event.target.closest('.rn-cell')
    const map = enabled()
    if (!tile || !map || !placing() || event.altKey || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.isComposing || event.defaultPrevented) return
    const directions = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const delta = directions[event.key]
    if (!delta && event.key !== 'Enter') return
    eat(event)
    if (stroke || blocked() || panning() || palette.waiting) return
    const cell = coordinate(tile)
    if (delta) {
      if (step) step(event.key)
      else board.querySelector('[data-cell="' + (cell.x + delta[0]) + ',' + (cell.y + delta[1]) + '"]')?.focus()
    } else if (!event.repeat) void palette.apply([cell], refocus)
  })

  on('pointerdown', event => {
    heldClick = false
    const map = enabled()
    if (!map || event.button === 1 || panning()) return
    eat(event)
    if (event.button !== 0 || !event.isPrimary || stroke || blocked() || palette.waiting) return
    heldClick = placing()
    const p = point(map, event)
    if (!p) return
    clear()
    try { scroller.setPointerCapture(event.pointerId) } catch { return }
    stroke = { id: event.pointerId, start: p, shape: palette.shape, x: event.clientX, y: event.clientY, cells: new Map() }
    add(map, p)
  })
  on('pointermove', event => {
    const map = enabled()
    // Let the camera receive the very first move of a middle-button pan,
    // before it has crossed its drag threshold and taken pointer capture.
    if (!map || (event.buttons & 4) || panning() || blocked() || palette.waiting) return cancel()
    if (stroke && stroke.id !== event.pointerId) return
    eat(event)
    const p = point(map, event)
    if (stroke) {
      if (!p) return cancel()
      add(map, p)
    } else if (p && !event.buttons) {
      const cell = cellAt(map, p)
      if (lastHover?.x === cell.x && lastHover.y === cell.y && svg.parentNode) return
      clear()
      lastHover = cell
      const cells = new Map()
      brushSegment(map, cells, null, p, palette.radius)
      preview(map, cells)
    } else clear()
  })
  on('pointerup', event => {
    if (stroke?.id !== event.pointerId) return
    eat(event)
    const map = enabled()
    const p = map && !blocked() && !panning() && point(map, event)
    if (!p) return cancel()
    add(map, p)
    const cells = Array.from(stroke.cells.values())
    cancel()
    void palette.apply(cells)
  })
  on('pointerleave', () => { if (!stroke) clear() })
  on('pointercancel', e => { if (stroke?.id === e.pointerId) cancel() })
  on('lostpointercapture', e => { if (stroke?.id === e.pointerId) cancel() })
  on('wheel', e => { if (stroke) eat(e); else clear() })
  on('scroll', () => {
    if (stroke) return cancel()
    const tile = document.activeElement
    if (placing() && enabled() && !blocked() && board.contains(tile) && tile.matches('.rn-cell:focus-visible'))
      showCell(enabled(), coordinate(tile))
    else clear()
  })
  on('contextmenu', e => {
    if (!enabled()) return
    eat(e)
    cancel()
    palette.cancel()
  })
  on('click', e => {
    if (enabled() || heldClick && e.detail) eat(e)
    heldClick = false
  })

  return {
    cancel,
    update() {
      cancel()
      scroller.classList.toggle('rn-brushing', !!enabled())
    },
    destroy() {
      cancel()
      scope.abort()
    },
  }
}
