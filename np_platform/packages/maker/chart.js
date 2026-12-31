import { check, entityLabel } from './model.js'
import { checkPlacement, markerPiece, paint, place } from './board.js'
import { paintNumbers } from './numbers.js'
import { checkOtherPositions } from './atlas.js'
import { brushFor, flood, line, materialAt, paintLandscape, rectangle } from './landscape.js'
import { cameraFrame, clamp, panCamera, pointAt, revealCamera, zoomCamera } from './camera.js'
import { resolvedMap } from './grid-settings.js'
import { gridKind } from '../engine/grid.js'
import { cellDescription, jumpDialog } from './map-forms.js'
import { mapRenderer } from './map-render.js'
import { outOfSight } from './map-layers.js'
import { layerDescription } from './zone-render.js'
import { brushZone } from './zones.js'
import { fragmentTools } from './fragment-ui.js'
import { box } from './ui.js'
import { addingToSelection, pointSelection, toggleId } from './selection.js'
import { chooseTarget } from './selection-ui.js'
import { hitsLabel } from '../shared/inline-name.js'
import { renameAt } from './inline-rename.js'
import {
  cancelPlacement, cellMenu, disposePlacement, draggedSample, editMapFigure, pendingPlacement, putSample,
} from './map-menu.js'

const motionThreshold = 6
const sameCell = (a, b) => a?.x === b?.x && a?.y === b?.y

// The camera and in-progress brush are UI state. Never inspect a project,
// rebuild the editor or mutate the draft merely because a pointer moved.
export function chart(ctx, tiles, placement, caption, status, removePiece, layer) {
  const { state, source, inspection } = ctx
  const { reserve, areas } = placement
  const map = resolvedMap(source)
  const cols = tiles[0].length, rows = tiles.length
  const wrap = box('mk-chart')
  wrap.setAttribute('role', 'group')
  wrap.setAttribute('aria-label', 'Карта · ' + cols + ' × ' + rows)
  const renderer = mapRenderer(ctx, tiles, placement, wrap, layer, map, () => schedule(true))
  // Target lists, keyboard, context menu and atlas share the display index.
  // The actual occupancy index is still used for placement validation.
  const cells = renderer.markers
  placement.markers = cells
  placement.modeZones = renderer.zones
  const unseen = p => p && !renderer.canSee(p.x, p.y)
  function hiddenTarget(point) {
    if (!point || !state.visionId) return false
    const key = point.x + ',' + point.y
    // A public floor may have an invisible occupant. Do not send that
    // occupant's name to a tooltip or placement error in sight preview.
    return unseen(point) || (placement.cells.get(key)?.length || 0) > (cells.get(key)?.length || 0)
  }
  const selectedBrush = () => layer && !layer.ready ? null : brushFor(map, state)
  wrap.dataset.maker = 'map-viewport'
  wrap.dataset.grid = gridKind(source.rules.grid, map)
  wrap.classList.toggle('mk-paint', !!selectedBrush() || state.tool === 'spawn')
  let frame, hover, motion, drop, active, animation = 0, redraw = false, disposed = false
  let space = false, refresh = false, pointerFocus = false
  let focus = state.mapFocus ?? state.cursor ?? { x: 0, y: 0 }

  const fragments = fragmentTools(ctx, wrap, tiles, placement, schedule, () => hover ?? focus)

  // Keep the fractional CSS box at non-integer Windows DPI. The viewport
  // rect includes the shell's CSS zoom, but our canvas and tiles inherit it
  // themselves. Pointer coordinates go through the inverse mapping in local().
  function viewportSize() {
    const { width, height } = wrap.getBoundingClientRect()
    const scale = wrap.currentCSSZoom
    if (scale) return { width: width / scale, height: height / scale }
    const css = getComputedStyle(wrap)
    return { width: parseFloat(css.width) || width, height: parseFloat(css.height) || height }
  }
  function updateFrame({ width, height } = viewportSize()) {
    frame = cameraFrame(width, height, cols, rows, state.camera, map)
  }
  function draw() {
    animation = 0
    if (disposed || !frame || !frame.width || !frame.height) return
    if (redraw) {
      redraw = false
      const { x0, x1, y0, y1, step, left, top } = frame
      if (!motion?.pan && !(focus.x >= x0 && focus.x < x1 && focus.y >= y0 && focus.y < y1)) {
        focus = { x: Math.floor((x0 + x1) / 2), y: Math.floor((y0 + y1) / 2) }
      }
      const hadFocus = wrap.contains(document.activeElement)
      active = renderer.draw(frame, focus, motion?.pan)
      if (hadFocus && document.activeElement !== active) active?.focus({ preventScroll: true })
      if (+wrap.dataset.step !== step) {
        wrap.dataset.step = step
        caption.textContent = (step < 10 ? step.toFixed(1) : Math.round(step)) + ' px'
        caption.dataset.npHint = 'Размер клетки. Колесо меняет масштаб у указателя, 0 вписывает всю карту.'
      }
      wrap.dataset.left = left
      wrap.dataset.top = top
    }
    renderer.preview(frame, motion?.stroke, motion?.pan ? null : hover, drop ? null : selectedBrush(), motion?.drag, drop, fragments)
  }
  function schedule(full = false) {
    redraw ||= full
    if (!animation && !disposed) animation = requestAnimationFrame(draw)
  }
  function now() {
    if (animation) cancelAnimationFrame(animation)
    redraw = true
    draw()
  }
  function fit() {
    const size = viewportSize()
    if (!size.width || !size.height) return
    updateFrame(size)
    now()
  }
  function changeCamera(next) {
    state.camera = next
    frame = cameraFrame(frame.width, frame.height, cols, rows, next, map)
    schedule(true)
  }
  function zoom(factor, x, y) {
    if (!frame || motion) return
    changeCamera(zoomCamera(frame, factor, x, y))
    showPoint(x == null ? null : pointAt(frame, x, y))
    if (hover) fragments.aim(hover)
  }
  function focusCell(x, y, center = false) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= cols || y >= rows) return
    state.mapFocus = focus = { x, y }
    if (!frame) return
    const next = revealCamera(frame, x, y, center)
    if (center || next.cx !== frame.cx || next.cy !== frame.cy) {
      state.camera = next
      updateFrame()
    }
    now()
    active?.focus({ preventScroll: true })
    showPoint(focus)
    fragments.aim(focus)
  }
  function local(event, rect = motion?.rect || wrap.getBoundingClientRect()) {
    return { x: (event.clientX - rect.left) * frame.width / rect.width,
      y: (event.clientY - rect.top) * frame.height / rect.height }
  }
  function showPoint(point) {
    if (sameCell(point, hover)) return
    hover = point
    if (!point) status.textContent = 'X, Y'
    else if (unseen(point)) status.textContent = point.x + ', ' + point.y + ' · ' + outOfSight()
    else {
      const { x, y } = point
      const key = x + ',' + y
      const zone = state.visionId ? null : renderer.zones.get(key)
      const names = cells.get(key)?.map(id => entityLabel(source, id) + (reserve.has(id) ? ' (резерв)' : '')).join(', ')
      status.textContent = layer?.ready ? x + ', ' + y + ' · ' + layer.field + ' = ' + layer.values[y][x] +
        ' · цена ' + tiles[y][x] : [cellDescription(map, areas.tiles, x, y), names,
          areas.tiles[y][x] !== tiles[y][x] && 'Основа · ' + tiles[y][x], layerDescription(areas, key, state.visionId),
          zone == null ? '' : 'Зона № ' + (zone + 1)].filter(Boolean).join(' · ')
    }
    status.dataset.npHint = status.textContent
    schedule()
  }

  function sample({ x, y }) {
    const cost = tiles[y][x]
    const entry = materialAt(map, x, y)
    if (layer?.ready) {
      ctx.go({ numberValue: layer.values[y][x], numberErase: false })
    } else if (state.tool === 'land') {
      ctx.go({ material: map.landscape?.rows?.[y]?.[x] ?? (cost === 0 ? 'x' : 'g'), landPrice: cost })
    } else if (state.tool === 'sight') {
      ctx.go({ opacity: entry?.opaque == null ? 'auto' : entry.opaque ? 'block' : 'clear' })
    } else {
      ctx.go({ tool: cost === 0 ? 'wall' : cost === 1 ? 'floor' : 'waves', price: cost || state.price })
    }
  }

  function startStroke(point, brush, shift) {
    const area = brush.tool === 'zone' && (state.zonePattern || areas.layers.includes(source.campaign.scene.zones?.[state.zoneIndex]))
    const method = shift ? 'rect' : area ? state.zoneMethod || 'brush' : brush.tool === 'zone' ? 'brush' : state.method
    const size = area ? state.zoneSize || 1 : brush.tool === 'zone' ? 1 : state.brushSize
    const points = method === 'fill' ? flood(map, layer?.ready ? layer.values : tiles, point, brush.tool) : new Map()
    if (method === 'brush') line(points, point, point, cols, rows, size, map)
    return { brush, start: point, last: point, points, method, size }
  }
  function updateStroke(stroke, point) {
    if (!point || stroke.method === 'fill' ||
        stroke.last.x === point.x && stroke.last.y === point.y) return
    if (stroke.method === 'brush') line(stroke.points, stroke.last, point, cols, rows, stroke.size, map)
    stroke.last = point
    schedule()
  }
  function commit(stroke) {
    const { points, start, last, method, brush } = stroke
    if (method === 'rect') rectangle(points, start, last, cols, rows)
    state.mapFocus = last
    if (brush.tool === 'zone') return brushZone(ctx, tiles, [...points.values()])
    if (brush.tool === 'numbers') {
      check(Number.isFinite(brush.value), 'Укажите число для кисти или выберите ластик.')
      const world = ctx.world || ctx
      return world.edit(layer.id + '.' + layer.field + ' = ' + brush.value + ' · клеток ' + points.size,
        s => paintNumbers(s, inspection, state.boardKey, layer, points.values(), brush.value), { cursor: last })
    }
    const title = brush.tool === 'land' ? 'Ландшафт · ' + brush.code :
      brush.tool === 'sight' ? 'Зрение' : 'Кисть · цена ' + brush.cost
    ctx.edit(title + ' · клеток ' + points.size, s => {
      if (brush.tool === 'land' || brush.tool === 'sight') {
        paintLandscape(s.campaign.scene.map, tiles, points.values(), brush)
      }
      if (brush.cost !== undefined) paint(s, inspection, points.values(), brush.cost)
    }, { cursor: last })
  }
  function putPiece(id, point) {
    const { x, y } = point
    checkOtherPositions((ctx.world || ctx).source, inspection, state.boardKey, id, x, y)
    ctx.edit('Расстановка · ' + entityLabel(source, id),
      s => place(s, inspection, id, x, y), { id, cursor: point, mapFocus: point, layer: null })
  }
  function activate(point, event) {
    if (fragments.active) return fragments.confirm(point)
    const { x, y } = point
    if (unseen(point)) {
      delete state.mapTap
      if (state.tool === 'select' && !state.selectedIds?.size && !addingToSelection(state, event))
        ctx.go(pointSelection(point, null))
      return
    }
    const stack = cells.get(x + ',' + y) || []
    const current = state.cursor?.x === x && state.cursor?.y === y ? stack.indexOf(state.id) : -1
    const cycle = state.stackCell === x + ',' + y ? current : -1
    const id = stack.length ? stack[(cycle + 1) % stack.length] : undefined
    state.mapFocus = point
    if (layer && !layer.ready) return ctx.message(layer.reason)
    const brush = selectedBrush()
    if (brush) return commit(startStroke(point, brush, false))
    if ((state.tool === 'spawn' || state.tool === 'place') && hiddenTarget(point)) return
    if (state.tool === 'spawn') return putSample(ctx, state.stamp, point)
    if (state.tool === 'select' && id && addingToSelection(state, event)) {
      if (stack.length > 1)
        return chooseTarget(ctx, placement, point, event, !event.detail && !event.pointerType, true)
      ctx.go({ ...toggleId(state, id), mapFocus: point })
      return
    }
    if (state.tool === 'place') {
      check(state.id, 'Сначала выберите фигуру справа.')
      putPiece(state.id, point)
    } else if (state.tool === 'erase' && id) {
      check(stack.length === 1 || current >= 0, 'Здесь несколько фигур. Выберите нужную в обзоре или в списке справа.')
      removePiece(stack[current] || id)
    } else {
      if (frame.step < 15) state.camera = revealCamera(frame, x, y, true)
      ctx.go({ ...pointSelection(point, id), stackCell: x + ',' + y })
      if (state.tool === 'select') chooseTarget(ctx, placement, point, event, !event?.detail && !event?.pointerType)
    }
  }
  // A click can replace the whole board and its DOM targets. Track a real
  // second tap by cell and screen position across that selection render.
  function tap(point, event) {
    if (unseen(point)) return activate(point, event)
    const ids = cells.get(point.x + ',' + point.y) || []
    const before = state.mapTap
    delete state.mapTap
    if (state.tool === 'select' && !addingToSelection(state, event) && ids.length <= 1) {
      // Pointer capture redirects the up event to the viewport, even if the
      // name was pressed. Test the actual label box at each of the two taps.
      const label = ids.length && !state.visionId &&
        wrap.querySelector('[data-cell="' + point.x + ',' + point.y + '"] .mk-tile-name')
      const onName = hitsLabel(label, event)
      if (before && sameCell(before, point) && before.board === state.boardKey &&
        before.id === ids[0] && event.timeStamp - before.time < 450 &&
        Math.hypot(event.clientX - before.left, event.clientY - before.top) < motionThreshold) {
        if (before.onName && onName) return renameAt(ctx, ids[0], label)
        if (ids.length) return editMapFigure(ctx, ids[0])
        if (state.readyToPlace && !placement.pieces.has(state.readyToPlace) && !hiddenTarget(point))
          return putSample(ctx, { kind: 'move', id: state.readyToPlace }, point)
        return cellMenu(ctx, placement, point, event, removePiece)
      }
      state.mapTap = { ...point, board: state.boardKey, id: ids[0], onName,
        time: event.timeStamp, left: event.clientX, top: event.clientY }
    }
    activate(point, event)
  }
  function finish() {
    const { pointer, pan } = motion
    motion = null
    if (pointer != null && wrap.hasPointerCapture(pointer)) wrap.releasePointerCapture(pointer)
    wrap.classList.remove('mk-dragging')
    wrap.style.removeProperty('cursor')
    renderer.endDrag()
    schedule(pan)
  }
  function refreshIfNeeded() {
    if (refresh && !disposed) ctx.render()
  }
  function cancel() {
    delete state.mapTap
    if (cancelPlacement(ctx)) { refreshIfNeeded(); return true }
    const wasFragment = fragments.cancel()
    if (!motion) {
      if (wasFragment) refreshIfNeeded()
      return wasFragment
    }
    const stroke = motion.stroke
    finish()
    if (stroke) ctx.message('Мазок отменён')
    refreshIfNeeded()
    return true
  }
  function endDrop() {
    if (!drop) return
    drop = undefined
    delete wrap.dataset.drop
    showPoint(null)
    schedule()
  }
  function target(event, final) {
    const selected = draggedSample(ctx, event, final)
    if (!selected || !frame || motion || disposed || fragments.active || fragments.busy || pendingPlacement(ctx)) return
    event.preventDefault()
    const pos = local(event)
    const point = pointAt(frame, pos.x, pos.y)
    if (!point || hiddenTarget(point)) return endDrop()
    if (!sameCell(point, drop?.point)) {
      drop = { point }
      showPoint(point)
      try {
        const id = selected.kind === 'move' ? selected.id : undefined
        checkPlacement(source, areas.tiles, placement, id, point.x, point.y)
        if (id) checkOtherPositions((ctx.world || ctx).source, inspection, state.boardKey, id, point.x, point.y)
      } catch (error) {
        drop.blocked = error.message
        status.textContent = error.message
        status.dataset.npHint = error.message
      }
      wrap.dataset.drop = drop.blocked ? 'blocked' : 'free'
      schedule()
    }
    if (!final) {
      event.dataTransfer.dropEffect = drop.blocked ? 'none' : selected.kind === 'move' ? 'move' : 'copy'
      return
    }
    const blocked = drop.blocked
    endDrop()
    if (blocked) return ctx.message(blocked, true)
    putSample(ctx, selected, point)
  }
  wrap.ondragover = event => target(event, false)
  wrap.ondragleave = event => { if (!wrap.contains(event.relatedTarget)) endDrop() }
  wrap.ondrop = event => target(event, true)
  wrap.oncontextmenu = event => event.preventDefault()
  wrap.onwheel = event => {
    event.preventDefault()
    if (!frame || motion) return
    const p = local(event)
    const delta = event.deltaY * (event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? frame.height : 1)
    zoom(Math.exp(-clamp(delta, -260, 260) * 0.0026), p.x, p.y)
  }
  wrap.onpointerdown = event => {
    if (!frame || motion || fragments.busy || pendingPlacement(ctx) || event.button > 2 || !event.isPrimary) return
    event.preventDefault()
    // Let an edited price commit on blur before sampling the brush. Keep
    // arrow keys on the board through a subsequent asynchronous inspection.
    const rect = wrap.getBoundingClientRect()
    pointerFocus = true
    try { active?.focus({ preventScroll: true }) } finally { pointerFocus = false }
    if (disposed) return
    const pos = local(event, rect)
    const point = pointAt(frame, pos.x, pos.y)
    const menu = !!point && !space && event.button === 2
    const pan = !menu && (space || event.button !== 0 || !point)
    if (menu && fragments.active) { fragments.cancel(); return }
    const fragment = !pan && !menu && fragments.gesture(point, event)
    const brush = pan || menu || unseen(point) ? null : selectedBrush()
    if (brush && brush.tool !== 'zone' && event.altKey) return sample(point)
    // Multiple selection changes taps. A drag on its only member must still
    // pick up that piece, just as a larger selection picks up the group.
    const piece = !pan && !menu && state.tool === 'select' && !event.ctrlKey && !event.metaKey && event.pointerType !== 'touch'
      ? markerPiece(cells.get(point.x + ',' + point.y), state.id) : undefined
    wrap.setPointerCapture(event.pointerId)
    motion = { pointer: event.pointerId, rect, pos, point, frame, pan, menu, piece, fragment,
      stroke: brush ? startStroke(point, brush, event.shiftKey) : null }
    wrap.classList.toggle('mk-dragging', pan)
    showPoint(point)
    schedule()
  }
  function dragPiece(pos) {
    const { piece: id, point: start } = motion
    // Pointer capture continues beyond the viewport. A zoomed board may
    // still have valid cells there, but releasing outside always cancels.
    const point = pos.x >= 0 && pos.x < frame.width && pos.y >= 0 && pos.y < frame.height
      ? pointAt(frame, pos.x, pos.y) : null
    if (!motion.drag) wrap.classList.add('mk-dragging')
    if (!motion.drag || !sameCell(point, motion.drag.point)) {
      const drag = motion.drag = { id, start, point, blocked: !point || hiddenTarget(point) }
      if (!drag.blocked && !sameCell(point, start)) {
        try {
          checkPlacement(source, areas.tiles, placement, id, point.x, point.y)
          checkOtherPositions((ctx.world || ctx).source, inspection, state.boardKey, id, point.x, point.y)
        } catch { drag.blocked = true }
      }
      wrap.style.cursor = drag.blocked ? 'not-allowed' : 'grabbing'
      showPoint(point)
    }
    motion.drag.pos = pos
    schedule()
  }
  function move(event) {
    if (!frame || motion && motion.pointer !== event.pointerId) return
    const pos = local(event)
    if (motion && !motion.stroke) {
      const dx = pos.x - motion.pos.x, dy = pos.y - motion.pos.y
      const threshold = motion.piece || motion.fragment ? clamp(frame.step / 2, 3, motionThreshold) : motionThreshold
      if (motion.pan || motion.drag || motion.selecting || Math.hypot(dx, dy) >= threshold) {
        if (motion.fragment) {
          const point = pos.x >= 0 && pos.x < frame.width && pos.y >= 0 && pos.y < frame.height ?
            pointAt(frame, pos.x, pos.y) : null
          motion.selecting = true
          fragments.drag(motion.fragment, motion.point, point)
          showPoint(point)
          return
        }
        if (motion.piece) return dragPiece(pos)
        motion.pan = true
        wrap.classList.add('mk-dragging')
        if (dx || dy || frame !== motion.frame) changeCamera(panCamera(motion.frame, dx, dy))
        // The same square stays beneath the captured pointer. Resolve the
        // final point at release (the camera can reach its limit).
        return
      }
    }
    const point = pointAt(frame, pos.x, pos.y)
    if (!motion) fragments.aim(point)
    if (motion?.stroke) updateStroke(motion.stroke, point)
    showPoint(point)
  }
  wrap.onpointermove = move
  wrap.onpointerleave = () => { if (!motion) showPoint(null) }
  wrap.onpointercancel = wrap.onlostpointercapture = event => {
    if (motion?.pointer === event.pointerId) cancel()
  }
  wrap.onpointerup = event => {
    if (motion?.pointer !== event.pointerId) return
    if (disposed || ctx.root.closest('[hidden]') || document.querySelector('dialog[open]')) return cancel()
    move(event)
    const { stroke, pan, point, drag, menu, selecting, fragment } = motion
    if (pan) {
      const p = local(event)
      showPoint(p.x < 0 || p.y < 0 || p.x >= frame.width || p.y >= frame.height ? null : pointAt(frame, p.x, p.y))
    }
    finish()
    if (stroke || pan || drag || menu || fragment) delete state.mapTap
    try {
      if (selecting) fragments.confirm(null, true)
      else if (fragment === 'target') fragments.confirm(point)
      else if (menu && !pan) {
        if (!unseen(point)) cellMenu(ctx, placement, point, event, removePiece)
      } else if (drag) {
        if (drag.point && !hiddenTarget(drag.point) && !sameCell(drag.point, point)) putPiece(drag.id, drag.point)
      } else if (stroke) commit(stroke)
      else if (!pan && point) tap(point, event)
    } catch (e) { ctx.message(e.message, true) }
    refreshIfNeeded()
  }
  wrap.onclick = event => {
    if (event.detail || !event.target.closest('[data-cell]')) return
    try { activate(focus, event) } catch (e) { ctx.message(e.message, true) }
  }
  wrap.addEventListener('focusin', event => {
    const key = event.target.dataset.cell
    if (!key) return
    const [x, y] = key.split(',').map(Number)
    if (active && active !== event.target) active.tabIndex = -1
    active = event.target
    active.tabIndex = 0
    state.mapFocus = focus = { x, y }
    // Pointer capture reports its own target. Don't lay out the status line
    // for the previous keyboard cell between the press and the first move.
    if (!pointerFocus) showPoint(focus)
  })
  wrap.onkeydown = event => {
    if (event.key === 'F2' && !event.repeat && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
        !motion && !pendingPlacement(ctx) && state.tool === 'select' && active && !unseen(focus)) {
      event.preventDefault()
      const ids = cells.get(focus.x + ',' + focus.y) || []
      const id = ids.length === 1 ? ids[0] : ids.includes(state.id) ? state.id : undefined
      const label = active.querySelector('.mk-tile-name')
      if (id) renameAt(ctx, id, label?.getClientRects().length ? label : active)
      else if (ids.length > 1) chooseTarget(ctx, placement, focus, active, true)
      return
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !motion &&
        state.tool === 'select' && !pendingPlacement(ctx)) {
      event.preventDefault()
      if (!event.repeat) activate(focus, event)
      return
    }
    if ((event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) && !motion && !pendingPlacement(ctx)) {
      event.preventDefault()
      if (unseen(focus)) return
      const rect = active.getBoundingClientRect()
      cellMenu(ctx, placement, focus, { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }, removePiece)
      return
    }
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[event.key]
    if (!direction || motion) return
    event.preventDefault()
    const n = event.shiftKey ? 10 : 1
    const current = fragments.target || focus
    focusCell(clamp(current.x + direction[0] * n, 0, cols - 1), clamp(current.y + direction[1] * n, 0, rows - 1))
  }
  function spaceDown(event) {
    if (event.code !== 'Space' || ctx.root.closest('[hidden]') || ctx.root.querySelector('dialog[open]')) return
    // The last brush option can still have focus when the pointer is back
    // over the board. Space must not open that menu and turn a pan into paint.
    const overMap = wrap.matches(':hover')
    if (event.target.closest?.('input,textarea,select,[contenteditable]')) return
    if (overMap || wrap.contains(event.target)) event.preventDefault()
    space = true
    wrap.classList.add('mk-panning')
  }
  function spaceUp(event) {
    if (event && event.code !== 'Space') return
    space = false
    wrap.classList.remove('mk-panning')
  }
  function blur() { spaceUp(); cancel() }
  document.addEventListener('keydown', spaceDown)
  document.addEventListener('keyup', spaceUp)
  window.addEventListener('blur', blur)

  const mini = renderer.mini
  function navigate(event) {
    if (!frame || motion || !mini.hasPointerCapture(event.pointerId)) return
    const rect = mini.getBoundingClientRect()
    changeCamera({ zoom: frame.step <= frame.overview + 0.01 ? Math.max(32, frame.step) : frame.step,
      cx: clamp((event.clientX - rect.left) / rect.width, 0, 1) * frame.extent.width,
      cy: clamp((event.clientY - rect.top) / rect.height, 0, 1) * frame.extent.height })
    showPoint(null)
  }
  mini.onpointerdown = event => {
    if (event.button !== 0) return
    event.preventDefault()
    mini.setPointerCapture(event.pointerId)
    navigate(event)
  }
  mini.onpointermove = navigate
  mini.onpointerup = navigate
  const resize = new ResizeObserver(() => {
    if (ctx.root.closest('[hidden]')) return blur()
    const { width, height } = viewportSize()
    if (width !== frame?.width || height !== frame?.height) {
      if (motion) cancel()
      if (!disposed) fit()
    }
    else schedule(true)
  })
  resize.observe(wrap)
  if (cols * rows > 480) resize.observe(mini)
  ctx.dispose.push(() => {
    disposed = true
    disposePlacement(ctx, wrap)
    resize.disconnect()
    if (animation) cancelAnimationFrame(animation)
    document.removeEventListener('keydown', spaceDown)
    document.removeEventListener('keyup', spaceUp)
    window.removeEventListener('blur', blur)
  })
  return { wrap, mini, fragments, fit, focusCell, zoom, setGridOpacity: renderer.setGridOpacity, cancel, endDrop, notice: renderer.notice, canSee: renderer.canSee,
    restoreFocus: () => active?.focus({ preventScroll: true }),
    focusPoint: () => hover ?? focus,
    jump: () => jumpDialog(ctx),
    get busy() { return !!motion || fragments.busy || pendingPlacement(ctx) },
    deferRefresh() { refresh = true },
  }
}
