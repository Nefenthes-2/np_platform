import { check } from './model.js'
import { cellKey } from './modes.js'
import { clearSelection } from './selection.js'
import { boxSelection, captureFragment, layerKeys, numberKey, ruleLayers, selectedArea, selectionPatch,
  translatedAnchor } from './fragment-selection.js'
import { captureTransfer, layerNames, rememberLayers, selectedLayers, transferPlan } from './fragment-layers.js'
import { fragmentActions } from './fragment-actions.js'
import { fragmentSummary } from './fragment-dialog.js'
import { paintSelection, previewIssue } from './fragment-preview.js'
import { box, button, el, heading, hint, mini, row, span, stack, toggle } from './ui.js'
import { word as w } from './map-words.js'

const same = (a, b) => a && b && a.x === b.x && a.y === b.y
const at = point => point ? '(' + point.x + ', ' + point.y + ')' : '—'
const idle = () => w('Выделите фигуру, зону или область карты.', 'Select a piece, zone or area of the board.')

export function fragmentPanel(ctx) {
  const { state, inspection } = ctx
  const world = ctx.world || ctx
  const shape = state.fragment
  const { layers, cells, ids, anchor } = shape
  const numeric = ruleLayers(world.source, inspection, state.boardKey).map(layer => numberKey(layer.field))
  const keys = [...layerKeys, ...numeric]
  const update = (value, focus) => {
    ctx.go(selectionPatch({ ...shape, layers: value }))
    if (focus) {
      const field = [...ctx.root.querySelectorAll('[data-fragment-layer]')].find(n => n.dataset.fragmentLayer === focus)
      field?.focus({ preventScroll: true })
    }
  }
  const options = keys.map(key => {
    const field = toggle(key.startsWith('number:') ? key.slice(7) : w(...layerNames[key]), layers.has(key))
    field.control.dataset.fragmentLayer = key
    field.control.onchange = () => {
      const next = new Set(layers)
      if (field.value) next.add(key)
      else next.delete(key)
      update(next, key)
    }
    return field.node
  })
  const close = () => {
    ctx.go(clearSelection())
    ctx.board?.restoreFocus()
  }
  const cmd = (name, label, glyph) => {
    const node = button(label, glyph, () => ctx.board?.fragments.command(name), 'mk-subtle')
    node.dataset.fragmentAction = name
    node.disabled = !layers.size
    return node
  }
  const panel = stack(heading(w('Фрагмент карты', 'Map selection'), mini(w('Снять выбор · Esc', 'Clear selection · Esc'), 'close', close)),
    row(span('mk-muted', at(anchor) + ' – ' + at(cells.at(-1))),
      span('mk-muted', w('Клеток', 'Cells') + ' ' + cells.length + ' · ' + w('Фигур', 'Pieces') + ' ' +
        (layers.has('pieces') ? ids.length : 0))),
    row(el('strong', '', w('Слои', 'Layers')),
      button(w('Все', 'All'), '', () => update(new Set(keys)), 'mk-subtle'),
      button(w('Снять все', 'None'), '', () => update(new Set()), 'mk-subtle')),
    box('mk-frag-layers', options),
    box('mk-frag-actions', cmd('move', w('Перенести', 'Move'), 'move'),
      cmd('duplicate', w('Дублировать', 'Duplicate'), 'copy'),
      cmd('copy', w('Копировать', 'Copy'), 'copy'), cmd('delete', w('Убрать', 'Clear'), 'erase')),
    hint(w('Тяните за выделение для переноса или с Shift для копии. Ctrl + щелчок меняет выбор фигур.',
      'Drag to move or Shift-drag to duplicate. Ctrl-click to toggle a piece.')))
  panel.classList.add('mk-frag-panel')
  panel.dataset.inspector = 'fragment'
  panel.setAttribute('translate', 'no')
  return panel
}

export function fragmentTools(ctx, wrap, tiles, placement, schedule, focusPoint) {
  const world = ctx.world || ctx
  const { state, source, inspection } = world
  const hex = wrap.dataset.grid === 'hex'
  const editing = state.tool === 'select' && !state.visionId
  const shape = editing && selectedArea(ctx, placement)
  const selected = shape && (state.fragment || shape.kind === 'zone') ? shape : undefined
  const selectedCells = new Set(selected?.cells.map(cellKey))
  const actions = fragmentActions(ctx, wrap)
  const bar = box('mk-frag-bar')
  bar.setAttribute('translate', 'no')
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', w('Фрагмент карты', 'Map selection'))
  const note = span('mk-frag-note')
  note.setAttribute('role', 'status')
  const offer = mini(w('Подтвердить · Enter', 'Confirm · Enter'), 'check', () => confirm(preview?.point))
  offer.dataset.fragment = 'apply'
  const cancelButton = mini(w('Отменить · Esc', 'Cancel · Esc'), 'close', () => {
    cancel()
    world.board?.restoreFocus()
  })
  cancelButton.dataset.fragment = 'cancel'
  let preview, reviewing, failure
  const find = (point = focusPoint()) => point || shape?.anchor || { x: 0, y: 0 }
  function report(error) { ctx.message(error.message || String(error), true) }
  function controls() {
    bar.replaceChildren()
    const add = (name, text, glyph, available = true) => {
      const b = mini(text, glyph, () => command(name))
      b.dataset.fragment = name
      b.disabled = !available
      bar.append(b)
    }
    if (!editing) return
    if (preview) {
      bar.append(note, offer, cancelButton)
      return
    }
    const available = !!shape?.layers.size
    add('box', w('Выделить рамкой · Shift + ЛКМ или укажите два угла',
      'Box select · Shift-drag or pick two corners'), 'frame')
    if (shape) {
      add('move', w('Перенести выделение', 'Move selection'), 'move', available)
      add('copy', w('Копировать · Ctrl+C', 'Copy · Ctrl+C'), 'copy', available)
      add('duplicate', w('Дублировать · Ctrl+D', 'Duplicate · Ctrl+D'), 'duplicate', available)
      add('delete', w('Убрать с карты · Delete', 'Remove from board · Delete'), 'trash', available)
    }
    if (state.clipboard) add('paste', w('Вставить', 'Paste') + ' · Ctrl+V · ' + fragmentSummary(state.clipboard), 'paste')
  }
  controls()
  function refresh() {
    if (!preview) {
      delete wrap.dataset.fragment
      delete wrap.dataset.fragmentInvalid
      bar.classList.remove('mk-frag-placing')
    } else {
      const { mode, clip, point, from, issue, plan } = preview
      wrap.dataset.fragment = mode
      bar.classList.add('mk-frag-placing')
      wrap.toggleAttribute('data-fragment-invalid', !!issue)
      const action = mode === 'box' ? from ? w('Второй угол', 'Second corner') : w('Первый угол', 'First corner') :
        mode === 'move' ? w('Перенос', 'Move') : w('Вставка', 'Paste')
      const detail = clip ? fragmentSummary(clip) : at(from)
      const next = plan?.review ? w('Выбрать слои · Enter', 'Choose layers · Enter') : 'Enter / Esc'
      const text = issue ? issue + (plan?.review ? ' · ' + next : '') :
        action + ' ' + at(point) + ' · ' + (from || clip ? detail + ' · ' : '') + next
      if (text !== note.textContent) {
        note.textContent = text
        note.dataset.npHint = text
      }
      note.classList.toggle('mk-frag-invalid', !!issue)
      offer.disabled = !point || !!issue && !plan?.review
    }
    schedule()
  }

  function cancel() {
    if (actions.cancel()) return true
    if (!preview && !failure) return false
    preview = failure = undefined
    controls()
    refresh()
    return true
  }
  function aim(point) {
    if (!preview) return
    const { drag, clip, mode } = preview
    if (clip && drag && point) point = translatedAnchor(clip, drag, point)
    if (same(preview.point, point) || !point && !preview.point) return
    preview.point = point
    preview.issue = clip && previewIssue(tiles, placement, clip, point, mode === 'move')
    refresh()
  }
  function take(mode) {
    actions.ready()
    check(shape, idle())
    if (mode === 'delete') return captureFragment(source, inspection, state.boardKey, shape)
    return captureTransfer(source, inspection, state.boardKey, shape, mode === 'drag')
  }
  function begin(mode, clip, point, drag) {
    actions.ready()
    check(mode === 'box' || clip, w('Сначала скопируйте фрагмент карты.', 'Copy a map selection first.'))
    check(!clip || hex === clip.hex, w('Выберите карту с той же сеткой.', 'Choose a board with the same grid.'))
    delete state.mapTap
    // Ordinary piece drags have no layer decision and never consume a saved choice.
    const direct = drag && mode === 'move' && clip.kind === 'pieces'
    const plan = clip && !direct ? transferPlan(state, clip) : null
    if (plan) clip = selectedLayers(plan)
    preview = { mode, clip, plan, drag, from: mode === 'box' ? drag : undefined, hex }
    controls()
    aim(point)
    refresh()
  }
  function confirm(point, released = false) {
    if (failure) { cancel(); return }
    if (!preview) return
    try {
      if (!released) aim(point)
      const { mode, from, clip, issue, point: target, plan } = preview
      if (!target || issue && !plan?.review) {
        if (issue && target) ctx.message(issue, true)
        if (released) cancel()
        return
      }
      if (mode === 'box') {
        if (!from) {
          preview.from = target
          refresh()
          return
        }
        const area = boxSelection(source, inspection, state.boardKey, from, target)
        cancel()
        ctx.go(selectionPatch(area))
        world.board?.restoreFocus()
        return
      }
      cancel()
      if (mode === 'move' && same(clip.anchor, target)) return
      actions.run(clip, mode, target, plan, active => {
        const problem = active && previewIssue(tiles, placement, active, target, mode === 'move')
        reviewing = active && { mode, clip: active, point: target, issue: problem }
        if (wrap.isConnected) schedule()
        return problem
      })
    } catch (error) {
      cancel()
      report(error)
    }
  }
  function command(name, point) {
    if (!editing || actions.busy) return
    try {
      if (preview) cancel()
      if (name === 'copy') {
        state.clipboard = take()
        const plan = transferPlan(state, state.clipboard)
        rememberLayers(state, plan)
        const detail = plan.review ? w('Слоёв', 'Layers') + ' · ' + plan.entries.length : fragmentSummary(state.clipboard)
        ctx.message(w('Скопировано', 'Copied') + ' · ' + detail + ' · Ctrl+V')
        controls()
      } else if (name === 'delete') {
        actions.run(take('delete'), 'delete')
        return
      } else if (name === 'box') begin('box', null, find(point))
      else if (name === 'paste') begin('copy', state.clipboard, find(point))
      else {
        const clip = take()
        const initial = { ...clip.anchor }
        if (name === 'duplicate') initial.x += 1
        begin(name === 'move' ? 'move' : 'copy', clip, point || initial)
      }
      world.board?.restoreFocus()
    } catch (error) { report(error) }
  }
  function key(event) {
    if (!editing || event.altKey || event.shiftKey) return false
    const ctrl = event.ctrlKey || event.metaKey
    if (preview && !ctrl) {
      if (event.key === 'Escape') return cancel()
      if (event.key === 'Enter') { confirm(preview.point); return true }
    }
    const name = ctrl ? { KeyC: 'copy', KeyV: 'paste', KeyD: 'duplicate' }[event.code] :
      event.key === 'Delete' ? 'delete' : null
    if (!name || name === 'paste' && !state.clipboard || name !== 'paste' && !shape) return false
    if (name === 'copy' && !document.getSelection()?.isCollapsed) return false
    command(name)
    return true
  }
  function contains(p) {
    if (!editing || !shape || !p) return false
    if (selectedCells.has(cellKey(p))) return true
    if (shape.layers.has('pieces')) return placement.markers.get(cellKey(p))?.some(id => shape.ids.includes(id))
    return false
  }
  function gesture(point, event) {
    if (!editing || !point) return
    if (preview) return 'target'
    if (event.ctrlKey || event.metaKey) return
    if (event.shiftKey) {
      if (shape?.kind === 'zone' && state.zoneFromBrush) return 'box'
      return contains(point) ? 'copy' : 'box'
    }
    // A zone may cover the whole board. Pick up its visible occupant first.
    // The zone can still be moved from free ground or via the Move command.
    if (shape?.kind === 'zone' && placement.markers.get(cellKey(point))?.length) return
    if (contains(point) && (selected || shape.ids.length > 1)) return 'move'
  }
  function drag(mode, from, point) {
    if (failure) return
    try {
      if (!preview) begin(mode, mode === 'box' ? null : take(mode === 'move' ? 'drag' : 'copy'), point, from)
      else aim(point)
    } catch (error) { failure = error; report(error) }
  }
  function paint(g, frame) {
    paintSelection(g, frame, selected, reviewing || preview)
  }
  return { bar: editing ? bar : null, command, key, gesture, drag, aim, cancel, confirm, paint, contains,
    get busy() { return actions.busy }, get active() { return !!preview }, get target() { return preview?.point }, get selected() { return shape } }
}
