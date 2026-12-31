import { t } from '../locale.js'
import { box, button, icon, portrait, span, meter, resources } from './widgets.js'
import { cellLabel, fontSize, isLabelMode } from './cell-labels.js'
import { terrainLayer, backgroundLayer, boardOutline, zoneLayer, zoneSurface } from './terrain.js'
import { cellAt, cellBox, cellCenter, gridSize, hexHeight, hexPoints, isHex, rowStep } from '../../engine/grid.js'
import { predictedPath, sameTravel } from './actions.js'
import { clamp, margin, scaleLimits, viewport, scrollFor, followScroll, cellWindow,
  sight, tileInfo, legendOf, boardPieces, createOverview, insideArea, overBoard,
  containsCell, distance, pointedCell } from './camera.js'

const key = (x, y) => x + ',' + y
// tileInfo joins the labels of every member of a stack. Keep the opaque
// targeting handle but never use it (or an old label) as a display name.
const visiblePiece = e => e?.anonymous === true ? { ...e, label: '?' } : e
const moved = (a, b) => !!a && !!b && (a.x !== b.x || a.y !== b.y)
const arrows = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

// Камера и фокус — разные вещи. Новое представление мира перерисовывает
// содержимое видимых клеток, но только ввод за столом двигает камеру.
export function createBoard(stage, controls) {
  const scroller = box('rn-scroll')
  const board = box('rn-grid')
  // Keep the focusable cells out of sibling restyles as raster blocks enter and leave.
  const hits = box('rn-hits')
  const refreshTerrain = () => { generation++; draw() }
  const terrain = terrainLayer(board, refreshTerrain)
  const zones = zoneLayer(refreshTerrain, terrain.forgetStamps)
  const background = backgroundLayer(board, refreshTerrain)
  let raster = false, labelMode = 'auto', hiddenLayers = new Set()
  const captions = () => hiddenLayers.has('labels') ? 'off' : labelMode
  board.dataset.labels = labelMode
  board.setAttribute('role', 'group')
  const frame = box('rn-frame', board)
  scroller.append(frame)
  stage.append(scroller)
  const mini = createOverview(stage, point => { manual = true; move(point, undefined, true) })
  let fillFrame, fillDelay, deferred = false, tabStop, density, resumeFill, windowGeneration
  const cells = new Map(), axes = new Map()
  let status, selected, pieces, stacks, marks, session, width, height, size, extent, legend, map
  let highlighted = new Set(), previewFrame, prediction
  let cursor = { x: 0, y: 0 }, range = '', free = false, focusPiece
  let manual = false, custom = false, area, reference, generation = 0, glide
  let drag, ignoreClick, hover, ghost, dropCell, space = false, usedSpace = false, edgeFrame
  const observer = new ResizeObserver(() => layout())
  observer.observe(stage)
  function watchDensity() {
    density?.removeEventListener('change', updateDensity)
    density = window.matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)')
    density.addEventListener('change', updateDensity)
  }
  function updateDensity() {
    watchDensity()
    if (raster && map) { generation++; draw() }
  }
  watchDensity()
  stage.addEventListener('pointerdown', stopFollow, true)
  scroller.addEventListener('scroll', () => {
    // Element scroll events already run once per rendering update. Delaying
    // by another frame can leave a newly exposed tile without a hit target.
    if (map && !glide) draw(true)
  })

  function step(direction) {
    if (!map || !arrows[direction]) return
    // Вертикальная стрелка сохраняет столбец. На odd-r это всегда
    // один из двух соседних гексов следующей строки.
    const [dx, dy] = arrows[direction]
    focus({ x: clamp(cursor.x + dx, 0, width - 1), y: clamp(cursor.y + dy, 0, height - 1) })
  }

  function focus(point = status?.view.entities[selected]?.position ?? cursor, center = false) {
    if (!map || !size) return
    stopFollow()
    if (center) {
      manual = false
      move(cellCenter(map, point))
    } else reveal(point)
    draw()
    cells.get(key(point.x, point.y))?.button.focus({ preventScroll: true })
  }

  function locate(event) {
    const rect = board.getBoundingClientRect()
    const area = scroller.getBoundingClientRect()
    if (event.clientX < area.left || event.clientX >= area.left + scroller.clientWidth ||
        event.clientY < area.top || event.clientY >= area.top + scroller.clientHeight) return
    const hit = pointedCell(map, { x: event.clientX - rect.left, y: event.clientY - rect.top }, size)
    if (!hit) return
    const { x, y } = hit
    return (cells.get(key(x, y)) ?? (deferred && attach(x, y, hits)))?.target
  }

  function panKey(on) {
    space = on
    usedSpace = false
    scroller.classList.toggle('rn-pan-key', on)
  }

  function cancelDrag() {
    const gesture = drag
    drag = null
    if (!gesture) return false
    if (resumeFill) resumeFill()
    cancelAnimationFrame(edgeFrame)
    if (gesture.started) ignoreClick = gesture.id
    if (scroller.hasPointerCapture(gesture.id)) scroller.releasePointerCapture(gesture.id)
    scroller.classList.remove('rn-dragging', 'rn-moving-figure')
    ghost?.remove()
    dropCell?.classList.remove('rn-drop-ok', 'rn-drop-no')
    ghost = dropCell = null
    return gesture.started && !!gesture.actor
  }

  function abort() {
    if (cancelDrag()) controls.cancel()
  }

  function blur() {
    stopFollow()
    panKey(false)
    abort()
  }

  function releaseSpace(event) {
    if (event.code !== 'Space') return
    if (usedSpace) event.preventDefault()
    panKey(false)
  }

  scroller.addEventListener('pointerdown', event => {
    if (free || drag || !event.isPrimary || event.button > 1) return
    const bounds = scroller.getBoundingClientRect()
    if (event.clientX >= bounds.left + scroller.clientWidth || event.clientY >= bounds.top + scroller.clientHeight) return
    ignoreClick = null
    const pan = space || event.button === 1
    const target = !pan && locate(event)
    if (space) usedSpace = true
    const kind = !pan && !event.altKey && target?.entity && controls.dragKind(target.entity, event.shiftKey)
    if (pan) event.preventDefault()
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, actor: kind ? target.entity : null, kind,
      left: scroller.scrollLeft, top: scroller.scrollTop, started: false, pan }
  })

  function preview(event) {
    if (!drag?.actor || !ghost) return
    const rect = stage.getBoundingClientRect()
    ghost.style.transform = 'translate(' + (event.clientX - rect.left) + 'px,' + (event.clientY - rect.top) + 'px)'
    const target = locate(event)
    if (drag.kind === 'place') {
      dropCell?.classList.remove('rn-drop-ok', 'rn-drop-no')
      dropCell = target && cells.get(key(target.x, target.y))?.button
      dropCell?.classList.add(target.cost && !target.entity ? 'rn-drop-ok' : 'rn-drop-no')
    }
    if (target) controls.preview(target, drag.kind)
  }

  // Долгое удержание фишки у края сдвигает окно без отпускания мыши.
  function slide() {
    if (!drag?.actor || !drag.point) return
    const event = drag.point
    const area = scroller.getBoundingClientRect()
    function advance(n, limit) {
      return n < 0 || n >= limit ? 0 : n < 22 ? -8 : n > limit - 22 ? 8 : 0
    }
    const dx = advance(event.clientX - area.left, scroller.clientWidth)
    const dy = advance(event.clientY - area.top, scroller.clientHeight)
    if (!dx && !dy) return
    const { scrollLeft, scrollTop } = scroller
    scroller.scrollBy(dx, dy)
    if (scrollLeft === scroller.scrollLeft && scrollTop === scroller.scrollTop) return
    draw()
    preview(event)
    edgeFrame = requestAnimationFrame(slide)
  }

  function pointerMove(event) {
    if (!drag || drag.id !== event.pointerId) return
    if (!event.buttons) return abort()
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y
    if (!drag.started) {
      if (Math.hypot(dx, dy) < 6) return
      drag.started = true
      try { scroller.setPointerCapture(event.pointerId) } catch { return abort() }
      scroller.classList.add('rn-dragging')
      if (drag.actor) {
        const { kind } = drag
        const actor = status.view.entities[drag.actor.id]
        if (!actor?.position || moved(actor.position, drag.actor.position) ||
            !controls.beginDrag(actor, kind) || !drag) return abort()
        ghost = portrait(status, actor, 'rn-drag-ghost')
        scroller.classList.add('rn-moving-figure')
        stage.append(ghost)
      }
    }
    if (!drag.actor) {
      manual = true
      scroller.scrollTo(drag.left - dx, drag.top - dy)
      return
    }
    drag.point = event
    preview(event)
    cancelAnimationFrame(edgeFrame)
    edgeFrame = requestAnimationFrame(slide)
  }

  function pointerUp(event) {
    if (!drag || drag.id !== event.pointerId) return
    const { started, actor, kind, pan } = drag
    const target = started && actor && overBoard(board, event) ? locate(event) : undefined
    cancelDrag()
    if (pan) ignoreClick = event.pointerId
    if (!started || !actor) return
    if (target) controls.drop(target, kind)
    else controls.cancel()
  }
  scroller.addEventListener('lostpointercapture', event => {
    if (drag?.started && drag.id === event.pointerId && !scroller.hasPointerCapture(event.pointerId)) abort()
  })
  scroller.addEventListener('click', event => {
    if (ignoreClick != null && event.detail) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)
  // После Escape захват кисти уже снят, но браузер ещё может послать
  // общий click на поле при отпускании между двумя клетками. Обрабатываем
  // пустое место только после фильтров рисования и перетаскивания.
  board.addEventListener('click', event => {
    if (event.defaultPrevented || !map || event.target !== board || !event.detail) return
    const target = locate(event)
    if (target) controls.pick(target, event)
  })
  board.addEventListener('pointermove', event => {
    if (deferred && !drag && event.target === board) locate(event)
  })
  function context(event) {
    let node = event.target.closest('.rn-cell, .rn-object')
    if (!node && map && event.target === board) {
      const target = locate(event)
      if (target) node = cells.get(key(target.x, target.y))?.button
    }
    if (!node) return
    const target = cells.get(map ? node.dataset.cell : node.dataset.objectId)?.target
    if (!target) return
    event.preventDefault()
    if (drag || space) return
    if (target.entity || target.mark || (target.cost != null && target.light === 2)) controls.context(target, node, event)
  }
  scroller.addEventListener('contextmenu', context)
  scroller.addEventListener('keydown', event => {
    if (!event.repeat && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) context(event)
  })
  scroller.addEventListener('auxclick', event => { if (!free && event.button === 1) event.preventDefault() })
  scroller.addEventListener('dragstart', event => { if (!free) event.preventDefault() })
  window.addEventListener('pointermove', pointerMove)
  window.addEventListener('pointerup', pointerUp)
  window.addEventListener('pointercancel', abort)
  window.addEventListener('blur', blur)
  window.addEventListener('keyup', releaseSpace)
  scroller.addEventListener('wheel', event => {
    if (!map || event.shiftKey || event.altKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    event.preventDefault()
    if (!drag && event.deltaY) scale(event.deltaY > 0 ? 0.8 : 1.25, event)
  }, { passive: false })

  function render(next, id, path) {
    const before = status?.view
    status = next
    const { view } = next
    const changed = view.sessionId !== session || free !== !view.map || before?.role !== view.role ||
      before?.map?.board?.id !== view.map?.board?.id || isHex(before?.map) !== isHex(view.map)
    const position = view.entities[id]?.position
    const prior = before?.entities[id]?.position
    const switching = changed || id !== selected
    // Only follow keyboard focus that was on this figure before it moved.
    // A separate aim cursor, a floating panel and chat keep their own focus.
    const refocus = !switching && moved(prior, position) &&
      cells.get(key(prior.x, prior.y))?.button === document.activeElement
    let elapsed = 0
    if (prediction) {
      const { cmd, steps, animation } = prediction
      // Чужой шаг не откатывает портрет и не запускает движение с начала.
      // При совпадении с фактом переносим только остаток анимации.
      if (switching || !sameTravel(before, view, id, cmd.action) || !predictedPath(view, cmd, steps)) {
        if (!switching && moved(prior, position) && !moved(steps.at(-1), position)) {
          path = steps
          elapsed = animation?.currentTime ?? 0
        }
        settle()
      }
    }
    if (switching) stopFollow()
    if (changed) {
      cancelFill()
      cancelDrag()
      terrain.reset()
      zones.clear()
      mini.clear()
      manual = custom = false
      session = view.sessionId
      scroller.scrollTo(0, 0)
      range = ''
      hover = focusPiece = area = size = extent = reference = null
      tabStop = null
      cursor = { x: 0, y: 0 }
      highlighted.clear()
      cells.clear()
      axes.clear()
      hits.replaceChildren()
      board.replaceChildren()
      if (view.map) board.append(hits)
    }
    if (position && (switching || moved(prior, position))) cursor = position
    selected = id
    map = view.map
    if (isHex(map)) {
      board.dataset.grid = 'hex'
      board.style.setProperty('--rn-hex', 'polygon(' + hexPoints + ')')
    } else {
      delete board.dataset.grid
      board.style.removeProperty('--rn-hex')
    }
    if (hiddenLayers.has('image')) background.clear()
    else background.update(next)
    zones.update(next)
    free = !map
    scroller.classList.toggle('rn-free', free)
    if (free) {
      board.classList.remove('rn-plain-base')
      controls.mapControls(false, false)
      frame.removeAttribute('style')
      board.removeAttribute('style')
      board.classList.remove('rn-named')
      board.setAttribute('aria-label', t('Объекты сцены'))
      for (const [id, cell] of cells) {
        if (Object.hasOwn(view.entities, id) && view.entities[id].anonymous !== true) continue
        cell.button.remove()
        cells.delete(id)
      }
      for (const entity of Object.values(view.entities)) {
        if (entity.anonymous === true) continue
        let cell = cells.get(entity.id)
        if (!cell) {
          const card = button('', '', () => controls.pick(cell.target), 'rn-object')
          card.dataset.objectId = entity.id
          cell = { button: card }
          cells.set(entity.id, cell)
          board.append(card)
        }
        cell.label = entity.label
        cell.target = { entity }
        cell.button.replaceChildren(portrait(status, entity), box('', span('rn-type', entity.type), nameTag(box('rn-name', entity.label), entity),
          ...resources(entity).map((stat, i) => meter(entity, stat, i))))
        cell.button.classList.toggle('rn-mark', selected === entity.id)
      }
      refresh()
      return
    }
    board.setAttribute('aria-label', view.turns.mode === 'turns' && !view.paused
      ? t('Карта. В свой ход выберите шаг стрелкой. Enter подтверждает, Esc отменяет.')
      : t('Карта. Стрелки для движения, при выборе цели — для курсора. Выбор клетки клавишей Enter.'))
    const resized = width !== map.tiles[0].length || height !== map.tiles.length
    if (resized) terrain.reset()
    width = map.tiles[0].length
    height = map.tiles.length
    legend = legendOf(map)
    marks = new Map((map.marks ?? [])
      .filter(m => (view.role === 'gm' || m.shared === true) && sight(map, m.x, m.y) === 2)
      .map(m => [key(m.x, m.y), m]))
    ;({ pieces, stacks } = boardPieces(view, id))
    if (changed || resized) {
      focusPiece = position ?? { x: Math.floor(width / 2), y: Math.floor(height / 2) }
      cursor = focusPiece
    } else if (!manual && view.role === 'player' && position && view.entities[id]?.controlled &&
      !Object.values(before.entities).some(e => e.controlled)) focusPiece = position
    generation++
    if (resized || changed) board.style.removeProperty('--rn-plain-outline')
    overview(view)
    layout()
    if (refocus) cells.get(key(position.x, position.y))?.button.focus({ preventScroll: true })
    // Следим только за перемещением выбранной управляемой фигуры. Это
    // учитывает и телепорты по любому правилу, независимо от окна действия.
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!switching && !drag && area && moved(prior, position) &&
      (view.entities[id].controlled || (view.role === 'gm' && (view.paused || controls.placing()))))
      follow(prior, position, reduced)
    if (!changed && before && !reduced) {
      for (const e of pieces.values()) {
        const origin = before.entities[e.id]?.position
        if (moved(origin, e.position)) animate(e, origin, e.id === id ? path : null, e.id === id ? elapsed : 0)
      }
    }
  }

  // Смещение только на элементе портрета. Карта, выбор, камера, фокус,
  // мини-карта и подсказки всё время работают с подтверждёнными клетками.
  function overview(view) {
    board.classList.toggle('rn-plain-base', !view.map.fog && hiddenLayers.has('terrain'))
    if (isHex(view.map) && hiddenLayers.has('terrain') && !board.style.getPropertyValue('--rn-plain-outline'))
      board.style.setProperty('--rn-plain-outline', boardOutline(view.map))
    mini.render(view.map, legend, pieces, selected, view.turns.current, hiddenLayers)
  }

  function slideFace(face, origin, steps, anchor, pending, elapsed = 0) {
    const duration = Math.min(1250, steps.length * 135)
    if (elapsed >= duration) return
    const base = cellCenter(map, anchor)
    const frames = [origin, ...steps].map(cell => {
      const { x, y } = cellCenter(map, cell)
      return { transform: 'translate(calc(var(--rn-unit) * ' + (x - base.x) +
        '), calc(var(--rn-unit) * ' + (y - base.y) + '))' }
    })
    const animation = face.animate(frames, {
      duration, easing: steps.length > 1 ? 'linear' : 'ease-out', fill: pending ? 'forwards' : 'none',
    })
    if (elapsed) animation.currentTime = elapsed
    return animation
  }

  function predict(cmd, path) {
    if (cmd.actor !== selected || !map || prediction) return
    const steps = predictedPath(status.view, cmd, path)
    if (!steps) return
    const origin = status.view.entities[selected].position
    const tile = cells.get(key(origin.x, origin.y))?.button
    const face = tile?.querySelector('.rn-portrait')
    if (!face) return
    const end = steps.at(-1)
    tile.dataset.predicted = key(end.x, end.y)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const animation = reduced ? null : slideFace(face, origin, steps, origin, true)
    prediction = { cmd, steps, tile, face, animation }
  }

  function settle() {
    if (!prediction) return
    delete prediction.tile.dataset.predicted
    prediction.animation?.cancel()
    prediction = null
  }

  function animate(entity, origin, path, elapsed) {
    const dest = entity.position
    const tile = cells.get(key(dest.x, dest.y))?.button
    const face = tile?.querySelector('.rn-portrait')
    if (!face) return
    if (sight(map, origin.x, origin.y) !== 2) return
    const nearby = distance(map, origin, dest) === 1
    // Никогда не строим вымышленную траекторию по скрытым клеткам.
    const steps = path?.length && !moved(path.at(-1), dest) ? path : nearby ? [dest] : []
    if (!steps.length || steps.some(({ x, y }) => sight(map, x, y) !== 2)) return
    const animation = slideFace(face, origin, steps, dest, false, elapsed)
    if (!animation) return
    tile.classList.add('rn-moving')
    animation.onfinish = animation.oncancel = () => tile.classList.remove('rn-moving')
  }

  function bounds() {
    return { left: scroller.scrollLeft, top: scroller.scrollTop,
      width: scroller.clientWidth, height: scroller.clientHeight }
  }

  function layout(anchor, pixel, desired) {
    if (!map || !stage.clientWidth || !stage.clientHeight) return
    const limits = scaleLimits(width, height, { width: stage.clientWidth, height: stage.clientHeight }, map)
    const next = clamp(custom ? desired ?? size : limits.initial, limits.min, limits.max)
    // Resizing a dock can change the minimum without changing the cell size.
    board.classList.toggle('rn-named', next > limits.min)
    if (desired != null && size === next) return
    const resizing = area && (area.width !== scroller.clientWidth || area.height !== scroller.clientHeight)
    if (!anchor && resizing && reference) anchor = reference
    const shape = gridSize(map, width, height, next)
    if (size !== next || extent?.width !== shape.width || extent?.height !== shape.height) {
      size = next
      extent = shape
      board.style.setProperty('--rn-cell-height', (isHex(map) ? hexHeight * size : size) + 'px')
      board.style.setProperty('--rn-unit', size + 'px')
      board.style.setProperty('--rn-note-size', fontSize(size) + 'px')
      board.style.width = extent.width + 'px'
      board.style.height = extent.height + 'px'
      board.classList.toggle('rn-small', size < 84)
      board.classList.toggle('rn-tiny', size < 55)
      frame.style.width = extent.width + 2 * margin.x + 'px'
      frame.style.height = extent.height + 2 * margin.y + 'px'
      generation++
      range = ''
    }
    if (focusPiece) {
      anchor = cellCenter(map, focusPiece)
      focusPiece = null
    }
    if (anchor) move(anchor, pixel, desired != null)
    else draw()
  }

  function move(point, pixel, scrolling = false) {
    if (!map || !size) return
    stopFollow()
    scroller.scrollTo(scrollFor(bounds(), width, height, size, point, pixel, map))
    draw(scrolling)
  }

  function stopFollow() {
    if (glide) cancelAnimationFrame(glide.frame)
    glide = null
  }

  function follow(from, to, reduced) {
    const start = bounds()
    // Новое движение может прийти до последнего кадра предыдущего шага.
    // Сравниваем с конечным кадром, не перезапуская уже идущий сдвиг.
    const planned = glide ? { ...start, left: glide.left, top: glide.top } : start
    const rect = viewport(planned, width, height, size, map)
    const inside = point => containsCell(map, rect, point)
    if (manual && !inside(from)) return
    if (!inside(to) || (!glide && mini.covers(cells.get(key(to.x, to.y))?.button))) {
      move(cellCenter(map, to))
      return
    }
    const target = followScroll(planned, width, height, size, from, to, manual, map)
    if (target.left === planned.left && target.top === planned.top) return
    stopFollow()
    if (reduced) {
      scroller.scrollTo(target)
      draw()
      return
    }
    const began = performance.now()
    const motion = glide = target
    function advance(now) {
      if (motion !== glide) return
      const t = clamp((now - began) / 140, 0, 1)
      const eased = 1 - (1 - t) ** 3
      scroller.scrollTo(start.left + (target.left - start.left) * eased,
        start.top + (target.top - start.top) * eased)
      draw()
      if (t < 1) motion.frame = requestAnimationFrame(advance)
      else glide = null
    }
    motion.frame = requestAnimationFrame(advance)
  }

  function reveal({ x, y }) {
    const rect = viewport(bounds(), width, height, size, map)
    if (!containsCell(map, rect, { x, y }) ||
        mini.covers(cells.get(key(x, y))?.button)) move(cellCenter(map, { x, y }))
  }

  function scale(factor, event) {
    if (!map || !size || drag) return
    const rect = board.getBoundingClientRect()
    const box = scroller.getBoundingClientRect()
    const pixel = event && { x: event.clientX - box.left, y: event.clientY - box.top }
    const point = event ? { x: (event.clientX - rect.left) / size, y: (event.clientY - rect.top) / size } : reference
    custom = !!factor
    manual = !!factor
    if (!factor) focusPiece = status.view.entities[selected]?.position ?? cursor
    // Keep the actual size until the requested scale has been clamped. A
    // wheel at either limit must not repaint the board or move its origin.
    layout(point, pixel, factor ? Math.round(size * factor) : undefined)
  }

  // Только отрисованные клетки, один проход на кадр. Геометрия не
  // вызывает hint/check и не показывает ничего под туманом.
  function showArea() {
    cancelAnimationFrame(previewFrame)
    previewFrame = null
    const effect = map && controls.area()
    if (!effect && !highlighted.size) return
    const point = hover?.target ?? effect?.choice
    const next = new Set()
    if (effect && point && sight(map, point.x, point.y) === 2) {
      const center = { x: point.x, y: point.y, light: 2 }
      for (const cell of cells.values()) {
        if (!insideArea(effect.area, center, cell.target, map)) continue
        next.add(cell.button)
        if (!highlighted.has(cell.button)) cell.button.classList.add('rn-area')
      }
    }
    for (const tile of highlighted) if (!next.has(tile)) tile.classList.remove('rn-area')
    highlighted = next
  }

  function inspectCell(cell) {
    hover = cell
    controls.inspect(cell?.target ?? null)
    if (!previewFrame && controls.area()) previewFrame = requestAnimationFrame(showArea)
  }

  function focusStop(tile) {
    if (tabStop === tile) return
    if (tabStop) tabStop.tabIndex = -1
    tabStop = tile
    if (tile) tile.tabIndex = 0
  }

  function tileAt(x, y, id) {
    const tile = button('', '', event => {
      if (!event.altKey && event.target.closest('.rn-pin') && controls.canMark()) controls.mark(cell.target)
      else controls.pick(cell.target, event)
    }, 'rn-cell')
    const cell = { button: tile, target: { x, y } }
    tile.tabIndex = -1
    tile.dataset.cell = id
    tile.addEventListener('focus', () => {
      const { x, y } = cell.target
      focusStop(tile)
      cursor = { x, y }
      inspectCell(cell)
    })
    tile.addEventListener('blur', () => {
      if (hover === cell && !tile.matches(':hover')) inspectCell(null)
    })
    tile.addEventListener('pointerenter', () => inspectCell(cell))
    tile.addEventListener('pointerleave', () => { if (hover === cell) inspectCell(null) })
    return cell
  }

  function infoAt(x, y, entity) {
    const stack = stacks.get(key(x, y))
    const info = tileInfo(map, legend, x, y, visiblePiece(entity), stack?.map(visiblePiece))
    const row = zones.at(x, y)
    if (row) {
      info.zones = row.zones
      for (const zone of row.zones) {
        const name = zone.portal ? t('Портал «{name}»', { name: zone.label }) : t('Зона «{name}»', { name: zone.label })
        info.label += ' · ' + (zone.hidden ? name + ' (' + t('Скрыто от игроков') + ')' : name)
      }
    }
    return info
  }

  function nameTag(node, entity) {
    return controls.nameTag?.(node, entity) ?? node
  }

  function paint(cell, entity) {
    const { button: tile, target: old } = cell
    const { x, y } = old
    const target = cell.target = infoAt(x, y, entity)
    const { cost, surface, light } = target
    const lightRule = status.view.role === 'gm' && status.view.worldTools?.visibility?.[y]?.[x]
    const override = lightRule === '1' ? 'hide' : lightRule === '2' ? 'show' : null
    if (override) target.label += ' · ' + (override === 'hide' ? t('Скрыто от игроков') : t('Открыто игрокам'))
    const mark = marks.get(key(x, y))
    if (mark) {
      target.mark = mark
      target.label = (mark.shared ? t('Общая отметка') : t('Только ведущему')) + ' · ' + mark.text + ' · ' + target.label
    }
    cell.generation = generation
    tile.classList.toggle('rn-mark', !!entity && entity.id === selected)
    tile.classList.toggle('rn-turn', !!entity && entity.id === status.view.turns.current)
    tile.classList.toggle('rn-draggable', !!entity && !!controls.dragKind(entity, false))
    tile.classList.toggle('rn-mine', !!entity?.controlled && status.view.role === 'player')
    const backdrop = background.active()
    const text = cellLabel(captions(), target, size, backdrop)
    const layer = hiddenLayers.has('zones') ? undefined : zones.at(x, y)
    const painted = layer?.layers.length
    const signature = painted ? layer.signature + (raster ? '/raster' : '/' + size) : ''
    if (cell.filters === hiddenLayers && cell.zone === signature && cell.backdrop === backdrop && (cell.raster === raster || entity) && cell.caption === text && cost === old.cost && light === old.light && old.label === target.label &&
        old.stack?.length === target.stack?.length &&
        mark?.shared === old.mark?.shared && mark?.text === old.mark?.text &&
        old.surface?.kind === surface?.kind && old.surface?.color === surface?.color &&
        old.entity?.id === entity?.id && old.entity?.hidden === entity?.hidden &&
        old.entity?.anonymous === entity?.anonymous && old.entity?.label === target.entity?.label &&
        old.entity?.portrait === entity?.portrait && old.entity?.icon === entity?.icon) {
      if (cell.raster !== raster && surface) {
        if (raster) tile.style.removeProperty('--rn-land')
        else tile.style.setProperty('--rn-land', surface.color)
      }
      cell.raster = raster
      return
    }
    cell.raster = raster
    cell.filters = hiddenLayers
    cell.backdrop = backdrop
    cell.zone = signature
    cell.caption = text
    cell.label = '(' + x + ', ' + y + ') · ' + target.label
    if (tile.firstChild) tile.replaceChildren()
    if (painted) {
      tile.dataset.zoneCount = painted
      if (!raster) tile.append(zoneSurface(layer.layers, size, map))
    } else delete tile.dataset.zoneCount
    if (override) {
      tile.dataset.visibility = override
      tile.append(span('rn-visibility', icon(override === 'hide' ? 'blind' : 'eye', 14)))
    } else delete tile.dataset.visibility
    if (target.stack) {
      tile.dataset.stackSize = target.stack.length
      tile.append(span('rn-stack-size', icon('group', 13), target.stack.length))
    } else delete tile.dataset.stackSize
    tile.classList.remove('rn-wall', 'rn-water', 'rn-piece', 'rn-moving', 'rn-blocked')
    if (mark) {
      tile.dataset.mark = mark.shared ? 'shared' : 'private'
      tile.append(span('rn-pin', icon('eye', 16)))
    } else delete tile.dataset.mark
    tile.classList.toggle('rn-unknown', !light)
    tile.classList.toggle('rn-memory', light === 1 && !hiddenLayers.has('fog'))
    if (map.fog) tile.dataset.sight = light
    else delete tile.dataset.sight
    if (surface) {
      tile.dataset.terrain = surface.kind
      tile.classList.toggle('rn-blocked', !cost)
      if (!raster) {
        tile.style.setProperty('--rn-land', surface.color)
        if (!entity && !backdrop && !painted) tile.append(icon('land-' + surface.kind, 32))
        if (!entity && painted && !cost) tile.append(icon('wall', 30))
      } else tile.style.removeProperty('--rn-land')
    } else {
      delete tile.dataset.terrain
      tile.style.removeProperty('--rn-land')
    }
    if (!light) return
    if (light === 2) controls.note?.(tile, target)
    if (entity) {
      tile.classList.add('rn-piece')
      if (entity.hidden) tile.append(span('rn-veil', icon('blind', 15)))
      if (entity.anonymous === true) tile.append(span('rn-portrait', span('rn-initial', '?')))
      else {
        const tag = span('rn-tag', entity.label)
        tile.append(portrait(status, entity), target.stack ? tag : nameTag(tag, entity))
      }
    } else if (raster) return
    else if (cost === 0 && !surface) {
      tile.classList.add('rn-wall')
      if (!backdrop || painted) tile.append(icon('wall', 30))
    } else if (!surface && cost && cost !== 1) {
      tile.classList.add('rn-water')
      if (!backdrop && !painted) tile.append(icon('waves', 26))
    }
    if (text) tile.append(span('rn-price', text))
  }

  function attach(x, y, parent) {
    const id = key(x, y)
    let cell = cells.get(id)
    if (!cell) {
      cell = tileAt(x, y, id)
      cells.set(id, cell)
      parent.append(cell.button)
    }
    if (cell.size !== size) {
      const box = cellBox(map, { x, y }, size)
      cell.button.style.left = box.x + 'px'
      cell.button.style.top = box.y + 'px'
      cell.size = size
    }
    if (cell.generation !== generation || cell.raster !== raster) {
      paint(cell, pieces.get(id))
      applyHint(cell)
    }
    return cell
  }

  function cancelFill() {
    clearTimeout(fillDelay)
    cancelAnimationFrame(fillFrame)
    resumeFill = null
    deferred = false
  }

  // Terrain, pieces and marks appear in the same frame. As the camera moves
  // there is no need to lay out every empty button it crosses. A pointer
  // gets its real cell immediately via locate(); a key or targeting mode
  // forces a complete window. Fill the rest in small batches when idle.
  function fillLater(x0, x1, y0, y1) {
    let x = x0, y = y0
    deferred = true
    function fill() {
      if (drag?.started && !drag.actor) return settleWindow()
      const fragment = document.createDocumentFragment()
      while (y < y1 && fragment.childElementCount < 36) {
        if (!cells.has(key(x, y))) attach(x, y, fragment)
        if (++x === x1) { x = x0; y++ }
      }
      if (fragment.firstChild) hits.append(fragment)
      if (y < y1) fillFrame = requestAnimationFrame(fill)
      else deferred = false
    }
    function settleWindow() {
      if (drag?.started && !drag.actor) {
        resumeFill = settleWindow
        return
      }
      resumeFill = null
      fillDelay = setTimeout(() => {
        fillFrame = requestAnimationFrame(() => {
          if (drag?.started && !drag.actor) return settleWindow()
          // The previous hit targets may have come back into view on the
          // return journey. Prune once, after the viewport has settled.
          for (const [id, cell] of cells) {
            const { x, y } = cell.target
            if (x >= x0 && x < x1 && y >= y0 && y < y1) continue
            cells.delete(id)
            if (hover === cell) inspectCell(null)
            cell.button.remove()
          }
          fill()
        })
      }, 85)
    }
    settleWindow()
  }

  function draw(scrolling = false) {
    if (!map || !size) return
    area = bounds()
    background.bounds(Math.max(margin.x, Math.floor((area.width - extent.width) / 2)),
      Math.max(margin.y, Math.floor((area.height - extent.height) / 2)))
    const rect = viewport(area, width, height, size, map)
    reference = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 }
    mini.frame(rect, area)
    const large = area.width < extent.width || area.height < extent.height
    controls.mapControls(large && mini.available(), mini.visible())
    const { x0, x1, y0, y1 } = cellWindow(rect, width, height, 2, map)
    const region = [generation, size, x0, x1, y0, y1, !rect.top, !rect.left].join('/')
    // The roving keyboard target can cross a cell before the overscan
    // rectangle changes, especially at the margins of the board.
    const center = cellAt(map, {
      x: area.width > extent.width + 2 * margin.x ? extent.width / 2 : area.left + area.width / 2 - margin.x,
      y: area.height > extent.height + 2 * margin.y ? extent.height / 2 : area.top + area.height / 2 - margin.y,
    }, size)
    // Only the keyboard fallback may snap to a board edge. Pointer clicks never do.
    center.x = clamp(center.x, 0, width - 1)
    center.y = clamp(center.y, 0, height - 1)
    if (range === region && (!deferred || (scrolling && cells.has(key(center.x, center.y))))) return
    cancelFill()
    range = region
    const focused = document.activeElement
    const active = board.contains(focused)
    raster = terrain.draw({ x0, x1, y0, y1 }, width, height, size, generation, map, legend, pieces,
      captions(), background.active(), hiddenLayers.has('zones') ? null : zones, hiddenLayers)
    const fragment = document.createDocumentFragment()
    const partial = scrolling && raster && !drag?.actor && !controls.choosing()
    // On a steady pan only the raster, figures and pins need to move into
    // view immediately. Keep one window of existing buttons, plus a bounded
    // number of direct hits, until idle. Never keep a former view or scale.
    const reuse = partial && generation === windowGeneration &&
      cells.size <= (x1 - x0) * (y1 - y0) + 128
    windowGeneration = generation
    if (!reuse) for (const [id, cell] of cells) {
      const { x, y } = cell.target
      if (x >= x0 && x < x1 && y >= y0 && y < y1) {
        if (!partial || cell.size === size) continue
        if (cell.button === focused || cell.target.entity) { attach(x, y, fragment); continue }
      }
      cells.delete(id)
      const tile = cell.button
      if (hover === cell) inspectCell(null)
      tile.remove()
    }
    const used = new Set()
    function axis(cls, pos, number, step = 1) {
      const id = cls + number
      used.add(id)
      let tick = axes.get(id)
      if (!tick) {
        tick = span(cls, number)
        axes.set(id, tick)
        fragment.append(tick)
      }
      const offset = number * step * size + 'px'
      if (tick.style[pos] !== offset) tick.style[pos] = offset
    }
    if (!rect.top) for (let x = x0; x < x1; x++) axis('rn-col', 'left', x)
    if (!rect.left) for (let y = y0; y < y1; y++) axis('rn-row', 'top', y, isHex(map) ? rowStep : 1)
    if (partial) {
      const add = ({ x, y }) => {
        if (x >= x0 && x < x1 && y >= y0 && y < y1) attach(x, y, fragment)
      }
      for (const entity of pieces.values()) add(entity.position)
      for (const mark of marks.values()) add(mark)
      add(cursor)
      add(center)
      if (reuse || cells.size < (x1 - x0) * (y1 - y0)) fillLater(x0, x1, y0, y1)
    } else {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) attach(x, y, fragment)
    }
    for (const [id, node] of axes) if (!used.has(id)) {
      node.remove()
      axes.delete(id)
    }
    if (fragment.firstChild) hits.append(fragment)
    if (prediction && !board.contains(prediction.face)) settle()
    const inRange = cursor.x >= x0 && cursor.x < x1 && cursor.y >= y0 && cursor.y < y1
    const current = (inRange && cells.get(key(cursor.x, cursor.y))) ||
      cells.get(key(center.x, center.y)) || cells.values().next().value
    focusStop(current?.button)
    if (active && (!board.contains(focused) || (reuse && !inRange)))
      current?.button.focus({ preventScroll: true })
    showArea()
  }

  function applyHint({ button, target, label }) {
    // Сброшенный обзор не должен оставлять на тумане цвет старой цели,
    // подсказку цены или участок ранее проверенного маршрута.
    const hint = target.light === 0 ? null : controls.hint(target)
    button.classList.toggle('rn-allowed', hint?.ok === true)
    button.classList.toggle('rn-target', !!hint?.chosen)
    button.classList.toggle('rn-trail', !!hint?.trail)
    const text = hint?.text ? label + ' · ' + hint.text : label
    if (button.dataset.npHint !== text) {
      button.dataset.npHint = text
      button.setAttribute('aria-label', text)
    }
  }

  function refresh() {
    const choosing = controls.choosing()
    board.classList.toggle('rn-choosing', choosing)
    if (deferred && choosing) draw()
    for (const cell of cells.values()) applyHint(cell)
    showArea()
  }

  function toggleOverview() {
    if (!map || !area || !mini.available() || (area.width >= extent.width && area.height >= extent.height)) return false
    mini.toggle()
    controls.mapControls(true, mini.visible())
    return true
  }

  return {
    surface: { board, scroller },
    point: event => map ? locate(event) : undefined,
    art(next) {
      status = next
      const before = background.active()
      if (hiddenLayers.has('image')) background.clear()
      else background.update(next)
      if (zones.update(next) || before !== background.active()) refreshTerrain()
    },
    layers(hidden, redraw = true) {
      hiddenLayers = new Set(hidden)
      stage.dataset.hiddenLayers = [...hidden].join(' ')
      // The hit map, costs, selection and camera stay unchanged. Discard
      // stamps as their visual content can differ for the same terrain ID.
      terrain.reset()
      if (hidden.has('image')) background.clear()
      else if (redraw && status) background.update(status)
      if (redraw && map) overview(status.view)
      generation++
      if (redraw) draw()
    },
    labels(mode, redraw = true) {
      if (!isLabelMode(mode) || mode === labelMode) return
      board.dataset.labels = labelMode = mode
      generation++
      if (redraw) draw()
    },
    render, refresh, focus, step, scale, cancelDrag, panKey, toggleOverview, predict, settle,
    cancelPiece: () => { if (drag?.actor) cancelDrag() },
    panning: () => !!drag?.started && !drag.actor,
    at: (x, y) => map && x >= 0 && x < width && y >= 0 && y < height
      ? infoAt(x, y, pieces.get(key(x, y))) : null,
    focusCursor: () => board.querySelector('.rn-cell[tabindex="0"]')?.focus({ preventScroll: true }),
    inspected: () => hover?.target,
    visible: () => Array.from(cells.values(), item => item.target),
    destroy() {
      density?.removeEventListener('change', updateDensity)
      background.clear()
      zones.clear()
      cancelFill()
      terrain.reset()
      settle()
      stopFollow()
      stage.removeEventListener('pointerdown', stopFollow, true)
      cancelDrag()
      observer.disconnect()
      mini.clear()
      window.removeEventListener('pointermove', pointerMove)
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', abort)
      window.removeEventListener('blur', blur)
      window.removeEventListener('keyup', releaseSpace)
      cancelAnimationFrame(previewFrame)
    },
  }
}
