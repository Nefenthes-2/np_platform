import { box, button, el, icon, mini, span } from './ui.js'
import { preview } from './portal-preview.js'
import { passageText } from './portal-panel.js'

const W = 228, H = 188, dx = W + 72, dy = H + 58, pad = 32
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const svg = (tag, props = {}) => {
  const shape = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(props)) shape.setAttribute(k, v)
  return shape
}

const gestures = new WeakMap()
export function cancelTrack(modal) {
  return gestures.get(modal)?.() ?? false
}

// Click, drag and keyboard activation share the same controls. Suppress only
// the synthetic click following a real drag, never the next keyboard click.
export function track(event, { move, finish, abort }) {
  const { currentTarget: handle, pointerId, clientX, clientY } = event
  const stop = new AbortController(), options = { signal: stop.signal }
  let moving = false, cancelled = false
  const modal = handle.closest('dialog')
  if (modal) {
    const cancel = () => {
      if (cancelled) return false
      cancelled = true
      if (moving) abort?.()
      return true
    }
    gestures.set(modal, cancel)
    stop.signal.onabort = () => { if (gestures.get(modal) === cancel) gestures.delete(modal) }
  }
  handle.setPointerCapture(pointerId)
  handle.addEventListener('pointermove', e => {
    if (e.pointerId !== pointerId || cancelled) return
    const x = e.clientX - clientX, y = e.clientY - clientY
    if (!moving && x * x + y * y < 16) return
    moving = true
    move(e, x, y)
  }, options)
  handle.addEventListener('lostpointercapture', e => {
    if (e.pointerId !== pointerId) return
    stop.abort()
    if (moving && !cancelled) abort?.()
  }, options)
  handle.addEventListener('pointerup', e => {
    if (e.pointerId !== pointerId) return
    stop.abort()
    if (!moving && !cancelled) return
    const cancel = click => {
      if (click.detail) {
        click.preventDefault()
        click.stopImmediatePropagation()
      }
    }
    handle.addEventListener('click', cancel, true)
    setTimeout(() => handle.removeEventListener('click', cancel, true), 0)
    if (!cancelled) finish?.(e)
  }, options)
}

export function linkLayout(boards, columns = 2, reset = false) {
  const points = new Map()
  // Keep old coordinates verbatim in the project. Limit preview extent for
  // imported outliers and leave an explicit re-layout action for the user.
  if (!reset) for (const b of boards.values()) {
    const { x, y } = b.layout ?? {}
    if (Number.isFinite(x) && Number.isFinite(y))
      points.set(b.id, { x: clamp(x, -12000, 12000), y: clamp(y, -12000, 12000) })
  }
  let index = 0
  for (const id of [...boards.keys(), null]) if (!points.has(id)) {
    let point
    do {
      point = { x: index % columns * dx, y: Math.floor(index / columns) * dy }
      index++
    } while ([...points.values()].some(p => Math.abs(point.x - p.x) < W + 25 && Math.abs(point.y - p.y) < H + 25))
    points.set(id, point)
  }
  return points
}

function curve(a, b, offset = 0) {
  const across = Math.abs(b.x - a.x) / W >= Math.abs(b.y - a.y) / H
  const sx = across ? Math.sign(b.x - a.x) : 0, sy = across ? 0 : Math.sign(b.y - a.y)
  const x = a.x + W * (1 + sx) / 2, y = a.y + H * (1 + sy) / 2
  const endX = b.x + W * (1 - sx) / 2, endY = b.y + H * (1 - sy) / 2
  const reach = Math.max(26, Math.hypot(endX - x, endY - y) * .45)
  const mx = sx * reach, my = sy * reach
  return 'M' + x + ' ' + y + ' C' + (x + mx + (across ? 0 : offset)) + ' ' +
    (y + my + (across ? offset : 0)) + ' ' + (endX - mx + (across ? 0 : offset)) + ' ' +
    (endY - my + (across ? offset : 0)) + ' ' + endX + ' ' + endY
}

let serial = 0
function wires(canvas, graph, points, selected, pick, t) {
  const id = 'pg-arrow-' + (++serial)
  const arrow = svg('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, orient: 'auto-start-reverse',
    markerWidth: 5, markerHeight: 5 })
  arrow.append(svg('path', { d: 'M0 0L10 5 0 10Z', class: 'pg-arrow' }))
  const defs = svg('defs')
  defs.append(arrow)
  canvas.replaceChildren(defs)
  const groups = new Map()
  for (const edge of graph.edges) {
    if (!points.has(edge.from) || !points.has(edge.to) || edge.from === edge.to) continue
    const key = JSON.stringify([edge.from, edge.to].sort())
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(edge)
  }
  let picked
  for (const edges of groups.values()) edges.forEach((edge, i) => {
    const { from, to, index } = edge
    const a = points.get(from), b = points.get(to)
    const closed = edge.hiddenFrom || edge.hiddenTo || edge.blockedFrom || (edge.twoWay && edge.blockedTo)
    const entry = graph.scene.portals[index]
    const path = curve(a, b, (i - (edges.length - 1) / 2) * 36)
    const line = svg('g', { class: 'pg-route', 'data-link': index })
    if (!edge.valid || closed) line.classList.add('pg-closed')
    if (entry?.when) line.classList.add('pg-conditional')
    if (selected === index) {
      line.classList.add('pg-selected')
      picked = line
    }
    const hit = svg('path', { class: 'pg-hit', d: path })
    line.dataset.npHint = t('inspectLink', entry?.label || edge.id) + ' · ' + passageText(graph, index, t)
    line.append(hit, svg('path', { class: 'pg-line', d: path, 'marker-end': 'url(#' + id + ')',
      'marker-start': edge.twoWay ? 'url(#' + id + ')' : 'none' }))
    line.onclick = () => pick(index)
    canvas.append(line)
  })
  if (picked) canvas.append(picked)
}

export function graphSurface(source, t, actions) {
  const routes = svg('svg', { class: 'pg-routes', 'aria-hidden': 'true' })
  const plane = box('pg-plane', routes)
  const bounds = box('pg-bounds', plane)
  const area = box('pg-stage', bounds)
  area.dataset.portal = 'stage'
  area.setAttribute('aria-label', t('stage'))
  area.setAttribute('role', 'group')
  area.tabIndex = 0
  let scale = 1, width = 0, height = 0, shift, points, graph, state
  const cards = new Map()

  function extent() {
    plane.style.width = width + 'px'
    plane.style.height = height + 'px'
    bounds.style.width = Math.ceil(width * scale) + 'px'
    bounds.style.height = Math.ceil(height * scale) + 'px'
    plane.style.transform = 'scale(' + scale + ')'
    actions.scale(Math.round(100 * scale))
  }
  function zoom(factor, event) {
    const rect = area.getBoundingClientRect()
    const cx = event ? event.clientX - rect.left : area.clientWidth / 2
    const cy = event ? event.clientY - rect.top : area.clientHeight / 2
    const before = scale
    scale = clamp(factor ? scale * factor : 1, .2, 2)
    extent()
    area.scrollLeft = (cx + area.scrollLeft) * scale / before - cx
    area.scrollTop = (cy + area.scrollTop) * scale / before - cy
  }
  function fit() {
    scale = clamp(Math.min(area.clientWidth / width, area.clientHeight / height), .2, 1)
    extent()
    area.scrollLeft = area.scrollTop = 0
  }
  function focus(id) {
    const p = points?.get(id)
    if (!p) return
    area.scrollLeft = (p.x + W / 2) * scale - area.clientWidth / 2
    area.scrollTop = (p.y + H / 2) * scale - area.clientHeight / 2
  }
  // Keep the author's zoom when both ends already fit. Otherwise bring
  // the selected passage into view, including after Undo and Redo.
  function showLink(edge) {
    const a = points?.get(edge?.from), b = points?.get(edge?.to)
    if (!a || !b) return focus(a ? edge.from : edge?.to)
    const x = Math.min(a.x, b.x) - 8, y = Math.min(a.y, b.y) - 8
    const w = Math.abs(b.x - a.x) + W + 16, h = Math.abs(b.y - a.y) + H + 16
    const next = clamp(Math.min((area.clientWidth - 10) / w, (area.clientHeight - 10) / h), .2, scale)
    if (next < scale) { scale = next; extent() }
    if (x * scale < area.scrollLeft || (x + w) * scale > area.scrollLeft + area.clientWidth)
      area.scrollLeft = (x + w / 2) * scale - area.clientWidth / 2
    if (y * scale < area.scrollTop || (y + h) * scale > area.scrollTop + area.clientHeight)
      area.scrollTop = (y + h / 2) * scale - area.clientHeight / 2
  }
  area.onwheel = e => {
    if (e.ctrlKey && e.deltaY) {
      e.preventDefault()
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e)
    } else if (e.deltaY && !e.deltaX && (e.shiftKey || area.scrollHeight <= area.clientHeight)) {
      e.preventDefault()
      area.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? area.clientWidth : 1)
    }
  }
  area.onauxclick = e => { if (e.button === 1) e.preventDefault() }
  area.onclick = e => {
    if (![area, bounds, plane].includes(e.target)) return
    if (state.index != null || state.armed || state.tab) actions.clear()
  }
  area.onpointerdown = e => {
    if (e.button !== 1 && (e.button !== 0 || ![area, bounds, plane].includes(e.target))) return
    e.preventDefault()
    const { scrollLeft, scrollTop } = area
    track(e, { move: (_, x, y) => {
      area.scrollLeft = scrollLeft - x
      area.scrollTop = scrollTop - y
    }, abort: () => { area.scrollLeft = scrollLeft; area.scrollTop = scrollTop } })
  }

  const drawLinks = () => wires(routes, graph, points, state.index, actions.pick, t)
  const locate = (card, p) => {
    card.style.left = p.x + 'px'
    card.style.top = p.y + 'px'
  }

  function reposition(e, id, card) {
    if (e.button !== 0) return
    const p = points.get(id)
    const left = area.scrollLeft, top = area.scrollTop
    track(e, {
      move(event, x, y) {
        card.classList.add('pg-moving')
        panEdge(event)
        const dest = { x: Math.max(4, p.x + (x + area.scrollLeft - left) / scale),
          y: Math.max(4, p.y + (y + area.scrollTop - top) / scale) }
        points.set(id, dest)
        locate(card, dest)
        width = Math.max(width, dest.x + W + pad)
        height = Math.max(height, dest.y + H + pad)
        extent()
        drawLinks()
      },
      abort: () => render(graph, state),
      finish: () => actions.move(id, position(id)),
    })
  }

  function panEdge(event) {
    const rect = area.getBoundingClientRect()
    const offset = (v, min, max) => v < min + 22 ? -18 : v > max - 22 ? 18 : 0
    area.scrollBy(offset(event.clientX, rect.left, rect.right), offset(event.clientY, rect.top, rect.bottom))
  }
  function position(id) {
    const p = points?.get(id)
    return p ? { x: p.x - shift.x, y: p.y - shift.y } : { x: 0, y: 0 }
  }
  function target(event, from, relocating) {
    const element = document.elementFromPoint(event.clientX, event.clientY)
    if (element && element.closest('.pg-new') === cards.get(null)?.card) return { card: cards.get(null).card, end: null }
    const card = element?.closest('.pg-card')
    if (!card || !relocating && card.dataset.board === from.board) return
    const board = card.dataset.board, zone = element.closest('[data-door]')?.dataset.door
    const cell = cards.get(board)?.miniature.at(event)
    if (board === from.board && !cell) return
    return { card, end: { board, zone, cell } }
  }
  function link(e, from, relocating = false) {
    if (e.button !== 0 || !from) return
    const rect = plane.getBoundingClientRect()
    const x0 = (e.clientX - rect.left) / scale, y0 = (e.clientY - rect.top) / scale
    const wire = svg('path', { class: 'pg-drawing' })
    let last
    function clear() {
      last?.card.classList.remove('pg-over')
      wire.remove()
      area.classList.remove('pg-dragging')
      actions.hover()
    }
    track(e, {
      move(event) {
        if (!wire.isConnected) {
          area.classList.add('pg-dragging')
          routes.append(wire)
        }
        panEdge(event)
        const now = plane.getBoundingClientRect()
        const x = (event.clientX - now.left) / scale, y = (event.clientY - now.top) / scale
        wire.setAttribute('d', 'M' + x0 + ' ' + y0 + ' Q' + x + ' ' + y0 + ' ' + x + ' ' + y)
        last?.card.classList.remove('pg-over')
        last = target(event, from, relocating)
        last?.card.classList.add('pg-over')
        actions.hover(from, last?.end)
      },
      abort: clear,
      finish(event) {
        const match = target(event, from, relocating)
        clear()
        if (match?.end?.board === from.board) actions.relocate(from, match.end.cell)
        else if (match) actions.connect(from, match.end)
      },
    })
  }

  function cardFor(board, reachable) {
    const { id, label, doors, layout } = board
    const here = state.board === id
    const heading = button(label, id === graph.scene.id ? 'flag' : 'map', () => actions.board(id),
      'pg-card-heading', t('dragCard', label))
    const tag = [layout?.region, layout?.location, layout?.floor].filter(Boolean).join(' · ')
    const detail = span('pg-tag', tag || (id === graph.scene.id ? t('home') : id))
    detail.dataset.npHint = tag || id
    const miniature = preview(board, source, t)
    const destination = state.armed && !here
    const port = mini(t(destination ? 'targetHandle' : 'handle', label), 'link', () => {
      if (!destination) return actions.arm(origin())
      actions.hit(state.destination?.board === id ? state.destination : { board: id })
    }, 'pg-handle')
    port.disabled = graph.readOnly || (board.locked && !doors.length)
    const footer = box('pg-card-foot', detail, span('pg-size', board.width + '×' + board.height), port)
    const card = box('pg-card', heading, miniature.node, footer)
    card.dataset.board = id
    heading.dataset.portal = 'select-map'
    port.dataset.portal = 'connect'
    heading.onpointerdown = e => reposition(e, id, card)
    heading.onkeydown = e => {
      if (!e.shiftKey || !['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
      e.preventDefault()
      const { x, y } = position(id)
      actions.move(id, { x: x + (e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0),
        y: y + (e.key === 'ArrowDown' ? 16 : e.key === 'ArrowUp' ? -16 : 0) })
    }
    if (here) card.classList.add('pg-current')
    if (!reachable) {
      card.classList.add('pg-unreachable')
      heading.append(icon('alert', 15))
      heading.dataset.npHint = t('noPath') + ' · ' + label
    }
    const selected = graph.scene.portals?.[state.index]
    const end = selected && [selected.from, selected.to].find(p => p?.board === id)
    if (end) card.classList.add('pg-linked')
    if (state.armed && (here || state.destination?.board === id)) {
      const mark = here ? t('startHere') : t('endHere')
      card.classList.add(here ? 'pg-source' : 'pg-destination-card')
      heading.append(span('pg-badge', mark))
    }
    const origin = () => here && state.origin ? state.origin : { board: id, zone: doors[0]?.id }
    port.onpointerdown = e => link(e, origin())
    function at(event) {
      const zone = event.target.closest('[data-door]')?.dataset.door
      if (zone) return { board: id, zone, cell: state.target ? doors.find(d => d.id === zone)?.cells?.[0] : undefined }
      const cell = miniature.at(event)
      return zone || cell ? { board: id, zone, cell } : undefined
    }
    miniature.node.onpointerdown = e => { if (!state.target) link(e, at(e)) }
    miniature.node.onclick = e => {
      const selection = at(e)
      if (selection) actions.hit(selection)
      else if (!state.target) actions.board(id)
    }
    card.onclick = event => {
      if (!event.target.closest('button,.pg-preview')) actions.board(id)
    }
    for (const door of doors) {
      const marker = el('button', 'pg-door', icon(door.hidden ? 'lock' : 'stairs', 13))
      marker.type = 'button'
      marker.dataset.door = door.id
      marker.dataset.npHint = label + ' · ' + door.label + (door.hidden ? ' · ' + t('hidden') : '')
      marker.setAttribute('aria-label', marker.dataset.npHint)
      marker.onpointerdown = e => {
        if (e.button !== 0) return
        e.stopPropagation()
        if (!state.target) link(e, { board: id, zone: door.id }, true)
      }
      if (door.hidden) marker.classList.add('pg-hidden')
      const selectedDoor = end?.zone === door.id || here && state.origin?.zone === door.id ||
        state.destination?.board === id && state.destination.zone === door.id
      if (selectedDoor) marker.classList.add('pg-on')
      marker.setAttribute('aria-pressed', String(!!selectedDoor))
      miniature.mark(marker, door.cells?.[0])
    }
    if (end) miniature.mark(span('pg-spawn'), end.spawn)
    else if (here && state.origin?.cell) miniature.mark(span('pg-spawn'), state.origin.cell)
    if (state.target && selected?.[state.target]?.board === id) card.classList.add('pg-aim')
    return { card, miniature }
  }

  function render(next, selection) {
    graph = next
    state = selection
    const places = linkLayout(graph.boards)
    shift = { x: pad - Math.min(0, ...[...places.values()].map(p => p.x)),
      y: pad - Math.min(0, ...[...places.values()].map(p => p.y)) }
    width = height = 0
    points = new Map()
    cards.clear()
    plane.replaceChildren(routes)
    for (const [id, point] of places) {
      const p = { x: point.x + shift.x, y: point.y + shift.y }
      points.set(id, p)
      const board = graph.boards.get(id)
      let item
      if (board) item = cardFor(board, !graph.unreachable.includes(id))
      else {
        const card = button(graph.boards.size ? t('drop') : t('first'), 'plus', actions.add, 'pg-new')
        card.dataset.portal = 'new-map'
        card.append(el('small', '', graph.boards.size ? t('dropHint') : t('noMap')))
        item = { card }
      }
      cards.set(id, item)
      locate(item.card, p)
      plane.append(item.card)
      width = Math.max(width, p.x + W + pad)
      height = Math.max(height, p.y + H + pad)
    }
    area.classList.toggle('pg-armed', !!(state.armed || state.target))
    extent()
    drawLinks()
  }
  return { area, render, position, zoom, fit, focus, showLink }
}
