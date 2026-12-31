import { gridSize } from '../engine/grid.js'
import { backgroundImage } from './asset-registry.js'
import { paintBackdrop, paintPlan } from './calibration-paint.js'
import { word as w } from './map-words.js'

const clamp = (n, min, max) => Math.min(max, Math.max(min, n))

export async function decodeBackdrop(asset) {
  if (!asset) return null
  const image = backgroundImage(asset)
  try {
    await image?.decode()
    if (image?.naturalWidth && image.naturalHeight) return image
  } catch { /* Report a single, translatable message. */ }
  throw new Error(w('Не удалось прочитать изображение. Выберите другое.',
    'Could not load the artwork. Choose another image.'))
}

export function calibrationStage(dialog, canvas, panel, image, size, state, callbacks) {
  const g = canvas.getContext('2d')
  const view = { x: 0, y: 0, scale: 1 }
  let frame = 0, motion, pending, space, layout, panelDrag, disposed = false
  let width, height, minZoom
  const project = p => ({ x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale })
  function local(event, node = canvas) {
    const rect = node.getBoundingClientRect()
    return { x: (event.clientX - rect.left) * node.clientWidth / rect.width,
      y: (event.clientY - rect.top) * node.clientHeight / rect.height }
  }
  function showSample(a, b) {
    const x = view.x + a.x * view.scale, y = view.y + a.y * view.scale
    const u = view.x + b.x * view.scale, v = view.y + b.y * view.scale
    const t = state.model.angle * Math.PI / 180
    g.save()
    g.translate(x, y)
    g.rotate(t)
    const w = (u - x) * Math.cos(t) + (v - y) * Math.sin(t)
    const h = (v - y) * Math.cos(t) - (u - x) * Math.sin(t)
    g.fillStyle = '#ffcb5925'
    g.fillRect(0, 0, w, h)
    g.strokeStyle = '#152235'
    g.lineWidth = 4
    g.strokeRect(0, 0, w, h)
    g.lineWidth = 2
    g.strokeStyle = '#ffdf86'
    g.strokeRect(0, 0, w, h)
    g.restore()
    for (const [px, py] of [[x, y], [u, v]]) {
      g.strokeStyle = '#132536'
      g.lineWidth = 2
      g.fillStyle = '#ffe898'
      g.beginPath()
      g.arc(px, py, 5, 0, 2 * Math.PI)
      g.fill()
      g.stroke()
    }
  }
  function paint() {
    frame = 0
    if (disposed || !width || !height) return
    const { model, plan, result, opacity, axes, content } = state
    g.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    g.clearRect(0, 0, width, height)
    g.save()
    g.translate(view.x, view.y)
    g.scale(view.scale, view.scale)
    if (image && !result) g.drawImage(image, 0, 0)
    if (plan) {
      let sx = model.sx, sy = model.sy
      if (result) {
        const extent = gridSize(plan, plan.width, plan.height)
        sx = sy = size.width / extent.width
      } else {
        g.translate(model.x, model.y)
        g.rotate(model.angle * Math.PI / 180)
      }
      g.scale(sx, sy)
      if (result && image) paintBackdrop(g, plan, image, state.fit)
      paintPlan(g, plan, { scale: view.scale * Math.min(sx, sy), art: !!image, content, opacity, axes })
    }
    g.restore()
    if (pending && !result) showSample(pending.a, pending.b)
    Object.assign(canvas.dataset, { scale: view.scale, left: view.x, top: view.y })
    callbacks.zoom(view.scale)
  }
  function draw() {
    if (!disposed && !frame) frame = requestAnimationFrame(paint)
  }
  function fit() {
    const room = Math.max(100, width - panel.offsetWidth - 68)
    let h = size.height
    if (state.result && state.plan) {
      const ext = gridSize(state.plan, state.plan.width, state.plan.height)
      h = size.width * ext.height / ext.width
    }
    const scale = Math.min(room / size.width, Math.max(100, height - 122) / h)
    minZoom = scale / 3
    Object.assign(view, { scale, x: 30 + (room - size.width * scale) / 2, y: 64 + (height - 110 - h * scale) / 2 })
    draw()
  }
  function zoom(factor, point) {
    const scale = clamp(view.scale * factor, minZoom, Math.max(minZoom * 48, 16))
    const anchor = point || { x: (width - panel.offsetWidth) / 2, y: height / 2 }
    const p = project(anchor)
    Object.assign(view, { scale, x: anchor.x - p.x * scale, y: anchor.y - p.y * scale })
    draw()
  }

  function cancelSample() {
    motion = pending = undefined
    canvas.classList.remove('mk-fit-dragging')
    draw()
  }
  function drag(event) {
    const p = local(event)
    if (!motion) {
      if (pending && state.sample) {
        pending.b = project(p)
        draw()
      }
      return
    }
    if (motion.id !== event.pointerId) return
    const dx = p.x - motion.start.x, dy = p.y - motion.start.y
    if (motion.mode === 'pan') {
      view.x = motion.x + dx
      view.y = motion.y + dy
    } else if (motion.mode === 'move') {
      callbacks.move(motion.x + dx / view.scale, motion.y + dy / view.scale)
    } else if (pending) {
      pending.b = project(p)
      if (Math.hypot(dx, dy) > 3) motion.complete = true
    }
    draw()
  }
  canvas.onpointerdown = event => {
    if (motion || !event.isPrimary || event.button > 2) return
    event.preventDefault()
    canvas.focus({ preventScroll: true })
    const start = local(event)
    const pan = space || event.button !== 0 || state.result || !image
    const mode = pan ? 'pan' : state.sample ? 'sample' : 'move'
    const { x, y } = pan ? view : state.model
    motion = { mode, start, x, y, id: event.pointerId, complete: !!pending }
    if (mode === 'sample') pending ??= { a: project(start), b: project(start) }
    canvas.classList.toggle('mk-fit-dragging', mode !== 'sample')
    canvas.setPointerCapture(event.pointerId)
    draw()
  }
  canvas.onpointermove = drag
  canvas.oncontextmenu = event => event.preventDefault()
  canvas.onpointerup = event => {
    if (!motion || motion.id !== event.pointerId) return
    drag(event)
    const sample = motion.mode === 'sample' && motion.complete
    motion = undefined
    canvas.classList.remove('mk-fit-dragging')
    if (sample && pending) {
      const { a, b } = pending
      pending = undefined
      callbacks.measure(a, b)
      draw()
    }
  }
  canvas.onpointercancel = cancelSample
  canvas.onlostpointercapture = e => { if (motion?.id === e.pointerId) cancelSample() }
  canvas.onwheel = e => {
    e.preventDefault()
    if (!motion) zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -280, 280) * .002), local(e))
  }
  canvas.onkeydown = e => {
    if (e.code === 'Space') space = true
    else if (e.code === 'Digit0') fit()
    else if (e.code === 'Equal' || e.code === 'Minus') zoom(e.code === 'Equal' ? 1.25 : .8)
    else {
      const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key]
      if (!dir) return
      const amount = e.shiftKey ? 10 : e.altKey ? .1 : 1
      if (image && !space && !state.result) {
        callbacks.move(state.model.x + dir[0] * amount, state.model.y + dir[1] * amount)
      } else {
        view.x -= dir[0] * 24
        view.y -= dir[1] * 24
        draw()
      }
    }
    e.preventDefault()
  }
  dialog.addEventListener('keyup', e => { if (e.code === 'Space') space = false })
  canvas.onblur = () => { space = false }
  function position(x, y) {
    panel.style.right = 'auto'
    panel.style.left = clamp(x, 6, Math.max(6, width - panel.offsetWidth - 6)) + 'px'
    panel.style.top = clamp(y, 6, Math.max(6, height - panel.offsetHeight - 6)) + 'px'
  }
  function dock() {
    panel.style.removeProperty('left')
    panel.style.removeProperty('top')
    panel.style.removeProperty('right')
  }
  const handle = panel.querySelector('.mk-fit-handle')
  handle.onpointerdown = e => {
    if (e.target.closest('button') || e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    const p = local(e, dialog)
    panelDrag = { x: panel.offsetLeft - p.x, y: panel.offsetTop - p.y, id: e.pointerId }
    handle.setPointerCapture(e.pointerId)
  }
  handle.onpointermove = e => {
    if (panelDrag?.id !== e.pointerId) return
    const p = local(e, dialog)
    position(panelDrag.x + p.x, panelDrag.y + p.y)
  }
  handle.onpointerup = handle.onlostpointercapture = () => { panelDrag = null }
  handle.ondblclick = e => { if (!e.target.closest('button')) dock() }
  handle.onkeydown = e => {
    if (e.target !== handle || !e.key.startsWith('Arrow')) return
    e.preventDefault()
    position(panel.offsetLeft + (e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0),
      panel.offsetTop + (e.key === 'ArrowUp' ? -24 : e.key === 'ArrowDown' ? 24 : 0))
  }
  function sizeCanvas() {
    if (disposed || !dialog.open) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    if (width !== canvas.clientWidth || height !== canvas.clientHeight || layout !== ratio) {
      width = canvas.clientWidth
      height = canvas.clientHeight
      layout = ratio
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      fit()
    }
    if (panel.style.left) position(panel.offsetLeft, panel.offsetTop)
  }
  const resize = new ResizeObserver(sizeCanvas)
  resize.observe(canvas)
  resize.observe(panel)
  sizeCanvas()
  return { draw, fit, zoom, cancelSample, dock, dispose() {
    disposed = true
    if (frame) cancelAnimationFrame(frame)
    resize.disconnect()
  } }
}
