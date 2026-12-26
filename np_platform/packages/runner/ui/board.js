import { box, button, icon, portrait, span, meter, resources } from './widgets.js'

const clamp = (n, low, high) => Math.min(high, Math.max(low, n))
const key = (x, y) => x + ',' + y
const moved = (a, b) => !!a && !!b && (a.x !== b.x || a.y !== b.y)
const arrows = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

// Клетка сохраняет свой DOM-узел и фокус при изменениях мира. Для больших
// сцен поддерживаем лишь видимый прямоугольник с небольшим запасом.
export function createBoard(stage, controls) {
  const scroller = box('rn-scroll')
  const board = box('rn-grid')
  board.setAttribute('role', 'group')
  const frame = box('rn-frame', board)
  scroller.append(frame)
  stage.append(scroller)
  let status, selected, tiles, pieces, session, width, height, size, zoom = 1
  let cursor = { x: 0, y: 0 }, range = '', tick, free = false, focusPiece
  let drag, ignoreClick, hover, ghost
  const cells = new Map(), axes = new Map()
  const observer = new ResizeObserver(() => layout())
  observer.observe(stage)
  scroller.addEventListener('scroll', () => {
    cancelAnimationFrame(tick)
    tick = requestAnimationFrame(() => { if (!free && tiles) draw() })
  })
  board.addEventListener('keydown', event => {
    if (free || !arrows[event.key] || event.altKey || event.ctrlKey) return
    event.preventDefault()
    step(event.key)
  })

  function step(direction) {
    if (!tiles || !arrows[direction]) return
    const [dx, dy] = arrows[direction]
    focus({ x: clamp(cursor.x + dx, 0, width - 1), y: clamp(cursor.y + dy, 0, height - 1) })
  }

  function focus(point = status?.view.entities[selected]?.position ?? cursor) {
    if (!tiles) return
    reveal(point)
    draw()
    cells.get(key(point.x, point.y))?.button.focus({ preventScroll: true })
  }

  function locate(event) {
    const rect = board.getBoundingClientRect()
    const area = scroller.getBoundingClientRect()
    if (event.clientX < area.left || event.clientX >= area.right ||
        event.clientY < area.top || event.clientY >= area.bottom) return
    const x = Math.floor((event.clientX - rect.left) / size), y = Math.floor((event.clientY - rect.top) / size)
    return cells.get(key(x, y))?.target
  }

  function cancelDrag() {
    const gesture = drag
    drag = null
    if (!gesture) return false
    if (scroller.hasPointerCapture(gesture.id)) scroller.releasePointerCapture(gesture.id)
    scroller.classList.remove('rn-dragging')
    ghost?.remove()
    ghost = null
    return gesture.started && !!gesture.actor
  }

  function abort() {
    if (cancelDrag()) controls.cancel()
  }

  scroller.addEventListener('pointerdown', event => {
    if (free || drag || !event.isPrimary || event.button > 1 || !event.target.closest('.rn-grid')) return
    const target = locate(event)
    const actor = !event.button && target?.entity && controls.canDrag(target.entity) ? target.entity : null
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, actor,
      left: scroller.scrollLeft, top: scroller.scrollTop, started: false }
  })
  scroller.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return
    if (!event.buttons) return abort()
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y
    if (!drag.started) {
      if (Math.hypot(dx, dy) < 6) return
      drag.started = true
      scroller.setPointerCapture(event.pointerId)
      scroller.classList.add('rn-dragging')
      if (drag.actor) {
        const entity = drag.actor
        if (!controls.beginDrag(entity)) return abort()
        ghost = portrait(status, entity, 'rn-drag-ghost')
        stage.append(ghost)
      }
    }
    if (!drag.actor) {
      scroller.scrollTo(drag.left - dx, drag.top - dy)
      return
    }
    const rect = stage.getBoundingClientRect()
    ghost.style.transform = 'translate(' + (event.clientX - rect.left) + 'px,' + (event.clientY - rect.top) + 'px)'
    const target = locate(event)
    if (target) controls.preview(target)
  })
  scroller.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return
    const target = locate(event), started = drag.started, actor = drag.actor
    cancelDrag()
    if (!started) return
    ignoreClick = event.pointerId
    setTimeout(() => { ignoreClick = null }, 0)
    if (actor) {
      if (target) controls.drop(target)
      else controls.cancel()
    }
  })
  scroller.addEventListener('pointerleave', () => { if (drag && !drag.started) cancelDrag() })
  scroller.addEventListener('pointercancel', abort)
  scroller.addEventListener('lostpointercapture', event => {
    if (drag?.id === event.pointerId && !scroller.hasPointerCapture(event.pointerId)) abort()
  })
  scroller.addEventListener('click', event => {
    if (ignoreClick != null && event.detail) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)
  window.addEventListener('blur', abort)
  scroller.addEventListener('wheel', event => {
    if (!tiles || !event.ctrlKey || drag) return
    event.preventDefault()
    scale(event.deltaY > 0 ? 0.8 : 1.25, event)
  }, { passive: false })

  function render(next, id, path) {
    const before = status?.view
    status = next
    const { view } = next
    const changed = view.sessionId !== session
    const position = view.entities[id]?.position
    const prior = before?.entities[id]?.position
    const switching = changed || id !== selected
    if (changed || free !== !view.map) {
      cancelDrag()
      zoom = 1
      session = view.sessionId
      scroller.scrollTo(0, 0)
      range = ''
      hover = focusPiece = null
      cursor = { x: 0, y: 0 }
      cells.clear()
      axes.clear()
      board.replaceChildren()
    }
    if (position && (switching || moved(prior, position))) cursor = focusPiece = position
    selected = id
    tiles = view.map?.tiles
    free = !tiles
    scroller.classList.toggle('rn-free', free)
    if (free) {
      frame.removeAttribute('style')
      board.removeAttribute('style')
      board.setAttribute('aria-label', 'Объекты сцены')
      for (const [id, cell] of cells) {
        if (Object.hasOwn(view.entities, id)) continue
        cell.button.remove()
        cells.delete(id)
      }
      for (const entity of Object.values(view.entities)) {
        let cell = cells.get(entity.id)
        if (!cell) {
          const card = button('', '', () => controls.pick(cell.target), 'rn-object', entity.label)
          cell = { button: card, label: entity.label }
          cells.set(entity.id, cell)
          board.append(card)
        }
        cell.target = { entity }
        cell.button.replaceChildren(portrait(status, entity), box('', span('rn-type', entity.type), box('rn-name', entity.label),
          ...resources(entity).map((stat, i) => meter(entity, stat, i))))
        cell.button.classList.toggle('rn-mark', selected === entity.id)
      }
      refresh()
      return
    }
    board.setAttribute('aria-label', 'Карта. Выбор клетки стрелками, подтверждение Enter')
    width = tiles[0].length
    height = tiles.length
    pieces = new Map(Object.values(view.entities).filter(e => e.position).map(e => [key(e.position.x, e.position.y), e]))
    layout()
    if (!changed && before && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const e of pieces.values()) {
        const origin = before.entities[e.id]?.position
        if (moved(origin, e.position)) animate(e, origin, e.id === id ? path : null)
      }
    }
  }

  function animate(entity, origin, path) {
    const dest = entity.position
    const tile = cells.get(key(dest.x, dest.y))?.button
    const face = tile?.querySelector('.rn-portrait')
    if (!face) return
    const nearby = Math.max(Math.abs(dest.x - origin.x), Math.abs(dest.y - origin.y)) === 1
    // Никогда не строим вымышленную траекторию по скрытым клеткам.
    const steps = path?.length && !moved(path.at(-1), dest) ? path : nearby ? [dest] : []
    if (!steps.length) return
    const frames = [origin, ...steps].map(({ x, y }) => ({
      transform: 'translate(' + ((x - dest.x) * size) + 'px,' + ((y - dest.y) * size) + 'px)',
    }))
    tile.classList.add('rn-moving')
    const animation = face.animate(frames, { duration: Math.min(780, steps.length * 135), easing: 'ease-out' })
    animation.onfinish = animation.oncancel = () => tile.classList.remove('rn-moving')
  }

  function layout() {
    if (!tiles || !scroller.clientWidth || !scroller.clientHeight) return
    const fit = clamp(Math.floor(Math.min((stage.clientWidth - 78) / width, (stage.clientHeight - 70) / height)), 24, 190)
    // У границы масштаба следующий щелчок в обратную сторону должен
    // менять размер сразу, даже после серии нажатий в одном направлении.
    zoom = clamp(zoom, 24 / fit, Math.min(4, 262 / fit))
    size = clamp(Math.floor(fit * zoom), 24, 262)
    board.style.setProperty('--rn-unit', size + 'px')
    board.style.width = width * size + 'px'
    board.style.height = height * size + 'px'
    board.classList.toggle('rn-small', size < 84)
    board.classList.toggle('rn-tiny', size < 55)
    frame.style.width = width * size + 72 + 'px'
    frame.style.height = height * size + 64 + 'px'
    if (focusPiece) {
      reveal(focusPiece)
      focusPiece = null
    }
    range = ''
    draw()
  }

  function reveal({ x, y }) {
    const left = size * x + 36, top = size * y + 32
    if (left < scroller.scrollLeft || left + size > scroller.scrollLeft + scroller.clientWidth)
      scroller.scrollLeft = left - (scroller.clientWidth - size) / 2
    if (top < scroller.scrollTop || top + size > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTop = top - (scroller.clientHeight - size) / 2
  }

  function scale(factor, event) {
    if (!tiles || drag) return
    const rect = board.getBoundingClientRect()
    const anchorX = event && (event.clientX - rect.left) / size
    const anchorY = event && (event.clientY - rect.top) / size
    zoom = factor ? zoom * factor : 1
    if (!event) focusPiece = status.view.entities[selected]?.position ?? cursor
    layout()
    if (event) {
      const after = board.getBoundingClientRect()
      scroller.scrollBy(after.left + anchorX * size - event.clientX, after.top + anchorY * size - event.clientY)
      draw()
    }
  }

  function tileAt(x, y, id) {
    const tile = button('', '', () => controls.pick(cell.target), 'rn-cell')
    const cell = { button: tile, target: { x, y } }
    tile.tabIndex = -1
    tile.dataset.cell = id
    tile.addEventListener('focus', () => {
      const prior = cells.get(key(cursor.x, cursor.y))?.button
      if (prior) prior.tabIndex = -1
      tile.tabIndex = 0
      cursor = { x, y }
      hover = cell
      controls.inspect(cell.target)
    })
    tile.addEventListener('blur', () => {
      if (hover === cell && !tile.matches(':hover')) { hover = null; controls.inspect(null) }
    })
    tile.addEventListener('pointerenter', () => { hover = cell; controls.inspect(cell.target) })
    tile.addEventListener('pointerleave', () => { if (hover === cell) { hover = null; controls.inspect(null) } })
    return cell
  }

  function paint(cell, entity, cost) {
    const { button: tile, target } = cell
    const { x, y } = target
    const old = target.entity
    tile.style.left = x * size + 'px'
    tile.style.top = y * size + 'px'
    tile.tabIndex = cursor.x === x && cursor.y === y ? 0 : -1
    tile.classList.toggle('rn-mark', !!entity && entity.id === selected)
    tile.classList.toggle('rn-turn', !!entity && entity.id === status.view.turns.current)
    tile.classList.toggle('rn-draggable', !!entity && controls.canDrag(entity))
    tile.classList.toggle('rn-mine', !!entity?.controlled && status.view.role === 'player')
    const repaint = cost !== target.cost || old?.id !== entity?.id ||
      old?.hidden !== entity?.hidden || old?.portrait !== entity?.portrait || old?.label !== entity?.label
    cell.target = { x, y, entity, cost }
    if (!repaint) return
    cell.label = '(' + x + ', ' + y + ') · ' + (entity?.label ?? (cost ? 'Местность ×' + cost : 'Закрыто'))
    tile.replaceChildren()
    tile.classList.remove('rn-wall', 'rn-water', 'rn-piece', 'rn-moving')
    if (entity) {
      tile.classList.add('rn-piece')
      if (entity.hidden) tile.append(span('rn-veil', icon('blind', 15)))
      tile.append(portrait(status, entity), span('rn-tag', entity.label))
    } else if (cost === 0) {
      tile.classList.add('rn-wall')
      tile.append(icon('wall', 30))
    } else if (cost !== 1) {
      tile.classList.add('rn-water')
      tile.append(icon('waves', 26), span('rn-price', cost))
    }
  }

  function draw() {
    const x0 = Math.max(0, Math.floor(scroller.scrollLeft / size) - 3)
    const y0 = Math.max(0, Math.floor(scroller.scrollTop / size) - 3)
    const x1 = Math.min(width, Math.ceil((scroller.scrollLeft + scroller.clientWidth) / size) + 2)
    const y1 = Math.min(height, Math.ceil((scroller.scrollTop + scroller.clientHeight) / size) + 2)
    const bounds = [size, x0, x1, y0, y1].join('/')
    if (range === bounds) return
    range = bounds
    const fragment = document.createDocumentFragment()
    const active = board.contains(document.activeElement)
    const used = new Set()
    function axis(cls, pos, number) {
      const id = cls + number
      used.add(id)
      let tick = axes.get(id)
      if (!tick) {
        tick = span(cls, number)
        axes.set(id, tick)
        fragment.append(tick)
      }
      tick.style[pos] = number * size + 'px'
    }
    for (let x = x0; x < x1; x++) axis('rn-col', 'left', x)
    for (let y = y0; y < y1; y++) {
      axis('rn-row', 'top', y)
      for (let x = x0; x < x1; x++) {
        const id = key(x, y)
        used.add(id)
        let cell = cells.get(id)
        if (!cell) {
          cell = tileAt(x, y, id)
          cells.set(id, cell)
          fragment.append(cell.button)
        }
        paint(cell, pieces.get(id), tiles[y][x])
      }
    }
    for (const [id, cell] of cells) if (!used.has(id)) {
      if (hover === cell) hover = null
      cell.button.remove()
      cells.delete(id)
    }
    for (const [id, node] of axes) if (!used.has(id)) {
      node.remove()
      axes.delete(id)
    }
    board.append(fragment)
    const current = cells.get(key(cursor.x, cursor.y)) ?? cells.values().next().value
    if (current) {
      current.button.tabIndex = 0
      if (active && !board.contains(document.activeElement)) current.button.focus({ preventScroll: true })
    }
    refresh()
  }

  function refresh() {
    for (const { button, target, label } of cells.values()) {
      const hint = controls.hint(target)
      button.classList.toggle('rn-allowed', hint?.ok === true)
      button.classList.toggle('rn-target', !!hint?.chosen)
      button.classList.toggle('rn-trail', !!hint?.trail)
      const title = hint?.text ? label + ' · ' + hint.text : label
      if (button.title !== title) {
        button.title = title
        button.setAttribute('aria-label', title)
      }
    }
  }

  return {
    render, refresh, focus, step, scale, cancelDrag,
    inspected: () => hover?.target,
    visible: () => Array.from(cells.values(), item => item.target),
    destroy() {
      cancelDrag()
      observer.disconnect()
      window.removeEventListener('blur', abort)
      cancelAnimationFrame(tick)
    },
  }
}
