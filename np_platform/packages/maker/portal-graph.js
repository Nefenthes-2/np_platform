import { isPortalZone } from '../shared/zone-layers.js'
import { Draft, check, get, names, set } from './model.js'
import { labelBoard } from './atlas.js'
import { active, box, button, el, icon, mini, select, spacer, span } from './ui.js'
import { cancelTrack, graphSurface, linkLayout, track } from './portal-links.js'
import { linkProblems, passageText, portalPanel } from './portal-panel.js'
import { cycleFocus, focusAfterPaint } from './portal-focus.js'
import { portalWords } from './portal-words.js'
import {
  applyGraph, connect, createMap, doorAt, endpoint, graphOf, mapDefaults, moveDoor, openCell, reveal, setLayout,
} from './portal-model.js'

function moveWindow(modal, header) {
  function place(x, y) {
    modal.style.left = Math.max(0, Math.min(innerWidth - modal.offsetWidth, x)) + 'px'
    modal.style.top = Math.max(0, Math.min(innerHeight - modal.offsetHeight, y)) + 'px'
  }
  const center = () => place((innerWidth - modal.offsetWidth) / 2, (innerHeight - modal.offsetHeight) / 2)
  const fit = () => place(modal.offsetLeft, modal.offsetTop)
  header.onpointerdown = event => {
    if (event.button !== 0 || event.target.closest('button')) return
    const { left, top } = modal.getBoundingClientRect()
    track(event, { move: (_, x, y) => place(left + x, top + y), abort: () => place(left, top) })
  }
  header.ondblclick = center
  window.addEventListener('resize', fit)
  modal.addEventListener('close', () => window.removeEventListener('resize', fit), { once: true })
  center()
}

function doorWarning(graph, selection, t) {
  const board = graph.boards.get(selection?.board)
  if (!board || selection.create) return ''
  const door = board.doors.find(z => z.id === selection.zone) ||
    (selection.cell ? doorAt(board, selection.cell) : board.doors[0])
  return door?.hidden ? t('hiddenDoor', board.label, door.label) : ''
}

function initialState(graph, board, zone) {
  const id = board ?? graph.scene.id
  const chosen = graph.boards.get(id) ?? graph.boards.get(graph.scene.id)
  const raw = chosen?.key == null ? graph.scene : get(graph.scene.atlas?.boards, chosen.key)
  const door = typeof zone === 'number' ? raw?.zones?.[zone] : chosen?.doors.find(z => z.id === zone)
  const origin = isPortalZone(door) && door.cells?.length ? { board: chosen.id, zone: door.id } : undefined
  return { board: chosen?.id, origin, armed: !!origin, preselected: !!origin,
    destination: origin && defaultTarget(graph, chosen.id) }
}

function defaultTarget(graph, from) {
  const choices = [...graph.boards.values()].filter(b => b.id !== from)
  if (choices.length === 1) return { board: choices[0].id, zone: choices[0].doors[0]?.id }
}

// A graph is a transaction inside Maker. Do not retain references to an
// inspector result in the document. Discard the transaction on Esc or close.
export function openPortalGraph(context, { board, zone } = {}) {
  const ctx = context.world || context
  const source = ctx.source, draft = new Draft(source)
  const t = portalWords(document.documentElement.lang)
  const marker = (node, key) => { node.dataset.portal = key; return node }
  const close = () => modal.close()
  const summary = span('pg-summary')
  const head = box('pg-title', icon('link', 22), el('h2', '', t('title')), summary, spacer(),
    marker(mini(t('close'), 'close', close, 'mk-subtle'), 'close'))
  head.dataset.npHint = t('dragWindow')
  const status = marker(box('pg-status'), 'status')
  status.setAttribute('role', 'status')
  const side = marker(el('aside', 'pg-inspector'), 'panel')
  side.setAttribute('aria-label', t('panel'))
  const undo = marker(mini(t('undo'), 'undo', () => travel(false)), 'undo')
  const redo = marker(mini(t('redo'), 'redo', () => travel(true)), 'redo')
  const save = marker(button(t('apply'), 'check', apply, 'mk-primary'), 'apply')
  const cancel = marker(button(t('cancel'), null, close), 'cancel')
  const foot = box('pg-foot', undo, redo, status, spacer(), cancel, save)
  const issueBtn = marker(button('', 'route', diagnostics, 'pg-checks'), 'checks')
  const count = span('')
  issueBtn.append(count)
  const maps = marker(select([]), 'find')
  maps.setAttribute('aria-label', t('where'))
  maps.onchange = () => actions.focus(maps.value)
  const scale = marker(button('', null, () => surface.zoom(0), 'mk-subtle', t('reset')), 'scale')
  const fit = marker(mini(t('center'), 'fit', () => surface.fit()), 'fit')
  const auto = marker(mini(t('resetLayout'), 'grid', arrange), 'arrange')
  const toolbar = box('pg-toolbar', maps,
    marker(button(t('next'), 'plus', add, 'pg-add'), 'add'), spacer(),
    marker(mini(t('farther'), 'minus', () => surface.zoom(1 / 1.2)), 'zoom-out'), scale,
    marker(mini(t('closer'), 'plus', () => surface.zoom(1.2)), 'zoom-in'), fit, auto, issueBtn)
  let graph, state, catalog, waiting = true
  const selections = new WeakMap()
  const surface = graphSurface(source, t, {
    scale: n => { scale.textContent = n + '%' }, pick, connect: drop, hit, board: chooseBoard,
    move: moveBoard, relocate, arm, clear: () => selectBoard(state.board),
    add: () => state.armed ? drop(state.origin, null) : add(),
    hover: (from, to) => notice(from && (doorWarning(graph, from, t) || doorWarning(graph, to, t))),
  })
  const body = box('pg-main', surface.area, side)
  const modal = el('dialog', 'mk-dialog mk-portal-graph', head, toolbar, body, foot)
  modal.setAttribute('aria-label', t('title'))
  modal.dataset.maker = 'portal-window'
  const originalFocus = document.activeElement
  const actions = {
    board: selectBoard, add, arm, pick, create, end, show, spawn, patch, reverse, confirm, remove,
    destination, connect: drop, relocate, back, look: surface.focus,
    focus(id) { chooseBoard(id); surface.focus(id) },
    group(id, field, value) {
      change(project => {
        const { scene } = project.campaign
        const current = get(scene.boardLayout, id)
        const point = Number.isFinite(current?.x) && Number.isFinite(current?.y) ? current : surface.position(id)
        setLayout(scene, id, point, { [field]: value })
      }, null, true)
    },
    label(id, value) {
      change(project => {
        check(value.trim(), t('nameError'))
        labelBoard(project.campaign.scene, id, value)
      }, null, true)
    },
    prune(id) {
      change(project => {
        const { scene } = project.campaign
        delete scene.boardLayout[id]
        if (!names(scene.boardLayout).length) delete scene.boardLayout
      })
    },
    when(condition) {
      patch({ when: condition ? { id: condition.id, field: condition.field } : undefined })
    },
    equals(value) { patch({ when: { ...graph.scene.portals[state.index].when, equals: value } }) },
    aim(side, moving = false) {
      state.target = state.target === side && !!state.moving === moving ? null : side
      state.moving = !!state.target && moving
      paint(false, side + (state.moving ? '-move-x' : moving ? '-move' : '-aim'))
      surface.focus(graph.scene.portals[state.index][side].board)
    },
  }

  function notice(text, error = false) {
    const link = graph?.scene.portals?.[state?.index]
    const hidden = link ? doorWarning(graph, link.from, t) || doorWarning(graph, link.to, t) :
      state?.origin && (doorWarning(graph, state.origin, t) || doorWarning(graph, state.destination, t))
    const board = graph?.boards.get(link?.[state?.target]?.board)
    status.classList.toggle('pg-warning', error || !!hidden || !!text && !waiting)
    const door = board?.doors.find(z => z.id === link?.[state?.target]?.zone)
    const aim = state?.moving ? t('moveHint', board?.label, door?.label) : t('pickHint', board?.label)
    const message = text || (state?.target ? aim : hidden || (state?.tab === 'new' ? t('newMapHint')
      : link ? passageText(graph, state.index, t)
        : state?.armed ? (graph.boards.size === 1 ? t('sourceOnly') : t('pickDest', graph.boards.get(state.board)?.label)) : t('tip')))
    if (status.textContent !== message) {
      status.textContent = message
      status.scrollTop = 0
    }
  }

  function paint(quiet = false, focus) {
    if (!graph || !state) return
    const restore = focusAfterPaint(modal, focus)
    const creating = state.tab === 'new'
    const n = graph.issues.length + graph.unreachable.length +
      graph.edges.filter(e => e.valid && (e.hiddenFrom || e.hiddenTo || e.blockedFrom || e.twoWay && e.blockedTo)).length
    summary.textContent = t('summary', graph.boards.size, graph.edges.length)
    count.textContent = n ? t('notes', n) : t('diagnostics')
    issueBtn.classList.toggle('pg-attention', n > 0)
    active(issueBtn, state.tab === 'issues')
    undo.disabled = creating || !draft.past.length
    redo.disabled = creating || !draft.future.length
    auto.disabled = creating || graph.boards.size < 2
    save.disabled = waiting || creating || !!state.target || !!state.confirm
    issueBtn.disabled = surface.area.inert = creating
    toolbar.querySelector('[data-portal=add]').disabled = creating
    maps.replaceChildren(...Array.from(graph.boards, ([id, b]) =>
      new Option([b.layout?.region, b.layout?.location, b.layout?.floor, b.label].filter(Boolean).join(' · '), id)))
    maps.disabled = creating || !graph.boards.size
    maps.value = state.board ?? ''
    if (!quiet) {
      const old = side.scrollTop
      side.replaceChildren(...portalPanel(graph, state, t, actions).flat(Infinity).filter(Boolean))
      side.scrollTop = state.index == null || state.confirm ? 0 : old
    } else side.querySelector('.pg-faults')?.replaceChildren(...linkProblems(graph, state.index, t))
    surface.render(graph, state)
    notice()
    restore()
  }

  function remember() {
    // History contains immutable draft snapshots. Store only selection IDs,
    // never DOM or authoring data that would leak into the saved project.
    selections.set(draft.value, { board: state.board, index: state.index })
  }
  function change(mutate, after, quiet = false, focus) {
    try {
      remember()
      draft.edit(t('edit'), mutate)
      graph = graphOf(draft.value, ctx.inspection, catalog)
      after?.()
      remember()
      paint(quiet, focus)
      return true
    } catch (error) {
      // Draft.edit is atomic. Keep the failed add form and its input intact.
      notice(error.message || t('cannot'), true)
      return false
    }
  }

  function travel(redo) {
    if (state.tab === 'new' || !draft.travel(redo)) return
    graph = graphOf(draft.value, ctx.inspection, catalog)
    state = { ...(selections.get(draft.value) ?? initialState(graph, state.board)) }
    paint()
    if (state.index != null) surface.showLink(graph.edges[state.index])
  }

  function selectBoard(id) {
    state = initialState(graph, id)
    paint(false, 'start')
  }
  function chooseBoard(id) {
    if (state.armed && !state.tab) {
      if (state.board !== id) destination(id)
      else paint(false, 'origin')
    } else selectBoard(id)
  }
  function destination(id, zone) {
    const board = graph.boards.get(id)
    if (!state.armed || id === state.board) return
    state.destination = board && { board: id, zone: zone ?? board.doors[0]?.id, create: zone === '' }
    state.preselected = false
    paint(false, zone === undefined ? 'target-map' : 'target-zone')
    if (board) surface.showLink({ from: state.board, to: id })
  }
  function arm(selection) {
    if (graph.readOnly) return notice(t('readOnly'), true)
    const dest = state.board === selection.board && state.destination || defaultTarget(graph, selection.board)
    state = { board: selection.board, origin: selection, armed: true, destination: dest }
    const editing = document.activeElement?.dataset.portal === 'origin'
    paint(false, editing ? 'origin' : graph.boards.size > 1 ? 'target-map' : 'add-linked')
  }
  function hit(selection) {
    const { board, cell } = selection
    if (state.target) {
      const end = graph.scene.portals[state.index][state.target]
      if (state.moving && end.board === board && cell) return relocate(end, cell)
      if (end.board !== board || !openCell(graph.boards.get(board), cell))
        return notice(t('blockedLanding', graph.boards.get(end.board)?.label), true)
      return spawn(state.target, cell, true)
    }
    if (state.armed && board !== state.board) return drop(state.origin, selection)
    if (!selection.zone && cell) selection.zone = doorAt(graph.boards.get(board), cell)?.id
    arm(selection)
  }
  function pick(index) {
    const edge = graph.edges[index]
    state = { board: graph.boards.has(edge?.from) ? edge.from : state.board, index }
    side.scrollTop = 0
    paint(false, 'link-name')
    surface.showLink(edge)
  }
  function add() {
    if (state.tab === 'new') return
    state = { board: state.board, origin: state.origin, armed: state.armed, tab: 'new', previous: state }
    paint(false, graph.boards.size ? 'new-name' : 'new-width')
    side.querySelector('input')?.select()
  }
  function back() {
    state = state.previous ?? initialState(graph, state.board)
    paint(false, state.index != null ? 'link-name' : state.armed ? 'start' : 'origin')
  }
  function drop(from, to) {
    if (!to) {
      const values = mapDefaults(graph, from.board)
      values.label = t('boardName', values.number)
      create(values, true, from)
      return
    }
    let index
    if (change(project => { index = connect(project, graph, from, to, t) },
      () => { state = { board: from.board, index }; side.scrollTop = 0 }, false, 'link-name'))
      surface.showLink(graph.edges[index])
  }
  function create(values, linked, from = state.origin ?? { board: state.board }) {
    let board, index
    const ok = change(project => {
      board = createMap(project, ctx.inspection, graph, from.board, values, t)
      if (linked) index = connect(project, graphOf(project, ctx.inspection, catalog), from, { board }, t)
    }, () => {
      state = { board: linked ? from.board : board, index }
      side.scrollTop = 0
    }, false, linked ? 'link-name' : 'origin')
    if (ok) linked ? surface.showLink(graph.edges[index]) : surface.focus(board)
  }
  function moveBoard(id, point) {
    change(project => {
      const { scene } = project.campaign
      for (const other of graph.boards.keys()) if (other !== id && !get(scene.boardLayout, other))
        setLayout(scene, other, surface.position(other))
      setLayout(scene, id, { x: Math.round(point.x), y: Math.round(point.y) })
    })
  }
  function relocate({ board, zone }, cell) {
    const side = state.target
    change(project => moveDoor(project, graph.boards.get(board), zone, cell, t), () => {
      state.target = null
      state.moving = false
      if (state.origin?.board === board && state.origin.zone === zone) state.origin = { board, zone }
    }, false, side && side + '-move')
  }
  function arrange() {
    const columns = Math.max(2, Math.ceil(Math.sqrt(graph.boards.size)))
    const grid = linkLayout(graph.boards, columns, true)
    change(project => {
      for (const id of graph.boards.keys()) setLayout(project.campaign.scene, id, grid.get(id))
    })
    surface.fit()
  }
  function diagnostics() {
    if (state.tab === 'issues') return back()
    state = { board: state.board, tab: 'issues', previous: state }
    paint(false, 'checks')
  }

  function editLink(update, quiet = false) {
    change(project => update(project.campaign.scene.portals[state.index], project),
      () => { state.target = null; state.moving = state.confirm = false }, quiet)
  }
  function patch(data, quiet) {
    editLink(link => {
      for (const [key, value] of Object.entries(data)) set(link, key, value)
    }, quiet)
  }
  function reverse() {
    editLink(link => { [link.from, link.to] = [link.to, link.from] })
  }
  function end(side, selection) {
    const other = side === 'to' ? 'from' : 'to'
    editLink((link, project) => {
      check(selection.board !== link[other]?.board, t('sameBoard'))
      link[side] = endpoint(project, graph, selection, t)
    })
  }
  function show(board, zone) {
    change(project => reveal(project, graph.boards.get(board), zone, t))
  }
  function spawn(side, point, picked = false) {
    editLink(link => { link[side].spawn = point }, !picked)
  }
  function confirm() {
    state.confirm = !state.confirm
    paint(false, state.confirm ? 'keep' : 'remove')
  }
  function remove() {
    change(project => {
      const { scene } = project.campaign
      scene.portals.splice(state.index, 1)
      if (!scene.portals.length && source.campaign.scene.portals === undefined) delete scene.portals
    }, () => { state = initialState(graph, state.board) })
  }
  function apply() {
    if (save.disabled || !modal.open) return
    if (modal.contains(document.activeElement)) document.activeElement.blur()
    if (ctx.source !== source) return notice(t('changed'), true)
    const issue = graph.issues[0]
    if (issue) {
      if (issue.index != null) pick(issue.index)
      else {
        state = { board: state.board, tab: 'issues' }
        paint()
      }
      return notice(t.issue(issue) + ' · ' + issue.path, true)
    }
    try {
      if (draft.dirty) ctx.edit(t('edit'), project => applyGraph(project, draft.value))
      close()
    } catch (error) {
      notice(error.message || t('cannot'), true)
    }
  }

  async function prepare() {
    if (source.pack_format === 2 && names(source.campaign.map_bindings).length && ctx.api?.inspectPacks) {
      notice(t('working'))
      try {
        // Unfinished links should not hide the pack catalogue needed for
        // repair. Keep their draft intact and resolve only board definitions.
        const inspect = { ...source, campaign: { ...source.campaign, scene: { ...source.campaign.scene } } }
        delete inspect.campaign.scene.portals
        delete inspect.campaign.scene.boardLayout
        catalog = (await ctx.api.inspectPacks(inspect, {}))?.maps
      } catch {
        // graphOf records a blocking issue on each unavailable binding.
      }
    }
    if (!modal.open) return
    graph = graphOf(draft.value, ctx.inspection, catalog)
    state = initialState(graph, board ?? ctx.state?.boardKey, zone)
    waiting = false
    toolbar.inert = body.inert = false
    paint()
    if (graph.boards.size <= 2) surface.fit()
    else surface.focus(state.board)
    focusAfterPaint(modal, state.armed ? (graph.boards.size > 1 ? 'target-map' : 'add-linked') :
      graph.boards.size ? 'origin' : 'first')()
    modal.dataset.ready = 'true'
  }

  modal.oncancel = event => {
    if (cancelTrack(modal)) event.preventDefault()
    else if (state?.tab) { event.preventDefault(); back() }
    else if (state?.confirm) { event.preventDefault(); confirm() }
    else if (state?.target) { event.preventDefault(); actions.aim(state.target, state.moving) }
    else if (state?.armed && !state.preselected) { event.preventDefault(); selectBoard(state.board) }
  }
  modal.onkeydown = event => {
    event.stopPropagation()
    if (event.key === 'Tab') return cycleFocus(event, modal)
    if (event.repeat && (['Enter', 'Escape'].includes(event.key) || event.key === ' ' && !event.target.matches('input[type=text]'))) {
      event.preventDefault()
      return
    }
    if (event.isComposing || !(event.ctrlKey || event.metaKey)) return
    if (event.key === 'Enter') {
      event.preventDefault()
      apply()
    } else if (!waiting && !event.target.matches('input,textarea') && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault()
      travel(event.shiftKey || event.key.toLowerCase() === 'y')
    }
  }
  modal.addEventListener('close', () => {
    modal.remove()
    const parent = originalFocus?.isConnected && originalFocus !== document.body ? originalFocus :
      ctx.root.querySelector('[data-maker=portal-graph], [data-tool=zone]')
    parent?.focus({ preventScroll: true })
  }, { once: true })
  save.disabled = undo.disabled = redo.disabled = toolbar.inert = body.inert = true
  ctx.root.append(modal)
  modal.showModal()
  moveWindow(modal, head)
  prepare().catch(error => notice(error.message || t('cannot'), true))
  return modal
}
