// Logical coordinates are independent of zoom, window size and pixel density.
// A vector is a flat list of x, y pairs. A single pair is a dot.
const width = 1024, height = 640
const clamp = (n, min, max) => Math.max(min, Math.min(max, n))

function distance2(x, y, a, b, c, d) {
  const dx = c - a, dy = d - b
  const k = clamp(((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1), 0, 1)
  return (x - a - k * dx) ** 2 + (y - b - k * dy) ** 2
}

// A fast swipe can cross a line without either sampled endpoint touching it.
export function touches(line, x, y, u, v, radius) {
  const p = line.points, limit = (radius + line.size / 2) ** 2
  if (distance2(p[0], p[1], x, y, u, v) <= limit) return true
  for (let i = 2; i < p.length; i += 2) {
    const a = p[i - 2], b = p[i - 1], c = p[i], d = p[i + 1]
    if (distance2(c, d, x, y, u, v) <= limit || distance2(x, y, a, b, c, d) <= limit ||
        distance2(u, v, a, b, c, d) <= limit) return true
    const cross = (u - x) * (d - b) - (v - y) * (c - a)
    if (!cross) continue
    const k = ((a - x) * (d - b) - (b - y) * (c - a)) / cross
    const t = ((a - x) * (v - y) - (b - y) * (u - x)) / cross
    if (k >= 0 && k <= 1 && t >= 0 && t <= 1) return true
  }
  return false
}

export function appendPoint(p, x, y) {
  if (p.at(-2) === x && p.at(-1) === y) return
  // Keep the entire gesture, including the first point and current tip.
  if (p.length >= 1024) {
    for (let i = 2; i < 512; i += 2) { p[i] = p[i * 2]; p[i + 1] = p[i * 2 + 1] }
    p.length = 512
  }
  p.push(x, y)
}

function stroke(ctx, { color, size, points }) {
  ctx.beginPath()
  if (points.length === 2) {
    ctx.fillStyle = color
    ctx.arc(points[0], points[1], size / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.lineWidth = size
  ctx.strokeStyle = color
  ctx.moveTo(points[0], points[1])
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1])
  ctx.stroke()
}

export function paperBoard(canvas, { start, submit, miss, busy, hover }) {
  const ctx = canvas.getContext('2d')
  canvas.width = width * 2
  canvas.height = height * 2
  ctx.scale(2, 2)
  ctx.lineCap = ctx.lineJoin = 'round'
  let lines = [], gesture, frame, cursor
  let keyX = width / 2, keyY = height / 2
  function redraw() {
    frame = null
    ctx.clearRect(0, 0, width, height)
    for (const line of lines) if (!gesture?.erased.has(line.id)) stroke(ctx, line)
    if (gesture && !gesture.erase) stroke(ctx, gesture.line)
    if (cursor) {
      ctx.beginPath()
      ctx.arc(cursor.x, cursor.y, cursor.r, 0, Math.PI * 2)
      ctx.strokeStyle = '#fff9dc'
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.strokeStyle = '#342a21'
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
  }
  function schedule() { frame ??= requestAnimationFrame(redraw) }

  function sample(x, y) {
    const g = gesture
    if (g.erase) {
      const radius = Math.max(6, g.line.size / 2)
      for (const line of lines) {
        if (line.owner === g.me && !g.erased.has(line.id) && touches(line, g.x, g.y, x, y, radius))
          g.erased.add(line.id)
      }
      cursor = { x, y, r: radius }
    } else appendPoint(g.line.points, x, y)
    g.x = x
    g.y = y
    schedule()
  }

  function begin(pointer, x, y) {
    if (gesture) return
    const settings = start()
    if (!settings) return
    const { color, size } = settings
    gesture = { ...settings, pointer, x, y, erased: new Set(), line: { color, size, points: [] } }
    busy(true)
    sample(x, y)
  }

  function finish(save = false) {
    const g = gesture
    if (!g) return false
    gesture = cursor = null
    if (g.pointer !== null && canvas.hasPointerCapture(g.pointer)) canvas.releasePointerCapture(g.pointer)
    busy(false)
    if (save && (!g.erase || g.erased.size)) {
      const change = g.erase ? { op: 'remove', ids: [...g.erased] } : { op: 'add', line: g.line }
      submit({ ...g.command, ...change })
    } else if (save) miss()
    schedule()
    return true
  }

  function position(event, rect) {
    return [
      clamp(Math.round((event.clientX - rect.left) * width / rect.width), 0, width),
      clamp(Math.round((event.clientY - rect.top) * height / rect.height), 0, height),
    ]
  }
  canvas.addEventListener('pointerdown', e => {
    if (gesture || e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    canvas.focus({ preventScroll: true })
    cursor = null
    hover()
    begin(e.pointerId, ...position(e, canvas.getBoundingClientRect()))
    if (gesture) canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointerleave', () => hover())
  canvas.addEventListener('pointermove', e => {
    const rect = canvas.getBoundingClientRect()
    if (!gesture) {
      const [x, y] = position(e, rect)
      const hit = lines.findLast(line => touches(line, x, y, x, y, 3))
      hover(hit?.owner)
      return
    }
    if (gesture.pointer !== e.pointerId) return
    for (const item of e.getCoalescedEvents?.() ?? []) sample(...position(item, rect))
    sample(...position(e, rect))
  })
  canvas.addEventListener('pointerup', e => {
    if (gesture?.pointer !== e.pointerId) return
    sample(...position(e, canvas.getBoundingClientRect()))
    finish(true)
  })
  for (const name of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(name, e => {
    if (gesture?.pointer === e.pointerId) finish()
  })
  canvas.addEventListener('contextmenu', e => { e.preventDefault(); finish() })

  // Keyboard drawing uses the same stroke and hit tests as pointer input.
  function showCursor() { cursor = { x: keyX, y: keyY, r: 8 }; schedule() }
  canvas.addEventListener('focus', showCursor)
  canvas.addEventListener('blur', () => { cursor = null; finish(); schedule() })
  canvas.addEventListener('keydown', e => {
    if (gesture && gesture.pointer !== null) return
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (dir) {
      const step = e.shiftKey ? 3 : 16
      keyX = clamp(keyX + dir[0] * step, 0, width)
      keyY = clamp(keyY + dir[1] * step, 0, height)
      if (gesture) sample(keyX, keyY)
    } else if (e.key === 'Enter' || e.code === 'Space') {
      if (!e.repeat) {
        if (gesture) finish(true)
        else begin(null, keyX, keyY)
      }
    } else return
    e.preventDefault()
    showCursor()
  })
  const blur = () => finish()
  window.addEventListener('blur', blur)
  return {
    set(next) { lines = next; hover(); schedule() },
    cancel: () => finish(),
    destroy() {
      window.removeEventListener('blur', blur)
      finish()
      cancelAnimationFrame(frame)
      lines = []
      canvas.width = canvas.height = 1
    },
  }
}

// The top-layer dialog is positioned in viewport pixels, never map units.
export function sizePaper(dialog, grip, stage, canvas, fit, title) {
  const edge = 6
  let drag, placement, full = false
  function place() {
    const { width, height } = dialog.getBoundingClientRect()
    const pos = full || !placement ? { x: (innerWidth - width) / 2, y: (innerHeight - height) / 2 } : placement
    dialog.style.left = Math.round(clamp(pos.x, edge, innerWidth - width - edge)) + 'px'
    dialog.style.top = Math.round(clamp(pos.y, edge, innerHeight - height - edge)) + 'px'
    const ratio = Math.min(stage.clientWidth / 1024, stage.clientHeight / 640)
    canvas.style.width = Math.floor(ratio * 1024) + 'px'
    canvas.style.height = Math.floor(ratio * 640) + 'px'
  }
  function toggle() {
    full = !full
    dialog.classList.toggle('rn-paper-full', full)
    fit.setAttribute('aria-pressed', String(full))
    fit.dataset.npHint = title(full)
    fit.setAttribute('aria-label', fit.dataset.npHint)
    place()
  }
  grip.addEventListener('pointerdown', e => {
    if (full || drag || e.button || !e.isPrimary) return
    const rect = dialog.getBoundingClientRect()
    drag = { id: e.pointerId, dx: e.clientX - rect.left, dy: e.clientY - rect.top }
    grip.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  grip.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return
    placement = { x: e.clientX - drag.dx, y: e.clientY - drag.dy }
    place()
  })
  for (const key of ['lostpointercapture', 'pointerup', 'pointercancel'])
    grip.addEventListener(key, () => { drag = null })
  grip.addEventListener('dblclick', toggle)
  fit.setAttribute('aria-pressed', 'false')
  fit.addEventListener('click', toggle)
  const observer = new ResizeObserver(place)
  observer.observe(stage)
  observer.observe(dialog)
  window.addEventListener('resize', place)
  place()
  return () => { observer.disconnect(); window.removeEventListener('resize', place) }
}
