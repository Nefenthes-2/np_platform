import { entityLabel } from './model.js'
import { isPortalZone } from '../shared/zone-layers.js'
import { modeName } from './modes.js'
import { active, badge, box, button, el, mini, row, spacer, span } from './ui.js'
import { addingToSelection, cellLayers, pointSelection, selected, toggleId } from './selection.js'

export function inspectorUI(node) {
  node.dataset.inspectorUi = ''
  return node
}

export function literal(text, tag = 'span') {
  const part = el(tag, '', text)
  part.setAttribute('translate', 'no')
  return part
}

export const xy = point => '(' + point.x + ', ' + point.y + ')'

export function targetsAt(ctx, placement, point) {
  const scene = ctx.source.campaign.scene
  const key = point.x + ',' + point.y
  const ids = placement.markers.get(key) || []
  const preview = !!ctx.state.visionId
  const visible = ctx.board?.canSee(point.x, point.y) ?? true
  const layers = cellLayers(scene, placement.areas, point, placement.modeZones?.get(key), preview, visible)
  return { ...layers, ids, point, visible, preview }
}

export function zoneLabel(scene, zone) {
  return zone?.label || zone?.id || modeName(scene, zone?.mode)
}

export function zoneKind(zone) {
  return isPortalZone(zone) ? 'Портал' : zone?.id ? 'Зона' : 'Переход в режим'
}

export function multipleButton(ctx) {
  const { state } = ctx
  const b = inspectorUI(active(mini('Выбирать несколько · Ctrl + щелчок', 'people',
    () => ctx.go({ tool: 'select', multiple: !state.multiple })), state.multiple))
  b.dataset.maker = 'multiple'
  return b
}

function targetButton(kind, id, label, title, action, on, reserve = false) {
  const btn = active(button('', kind === 'piece' ? 'people' : kind === 'cell' ? 'grid' :
    title === 'Портал' ? 'link' : 'zone', action, 'mk-pick-target'), on)
  btn.dataset.pick = kind
  btn.dataset.pickId = id
  btn.append(literal(label), badge(reserve ? 'Резерв' : title))
  return btn
}

export function targetButtons(ctx, placement, targets, { includeCell = true, includeLayers = true, close, multiple = false } = {}) {
  const { state, source } = ctx
  const { point, ids, rows } = targets
  const pick = (id, index, event) => {
    close?.()
    const target = id && (multiple || addingToSelection(state, event)) ?
      { ...toggleId(state, id), mapFocus: point } : pointSelection(point, id, index)
    ctx.go({ ...target, tool: 'select', visionId: state.visionId })
    ctx.board?.restoreFocus()
  }
  return [
    ...ids.map(id => targetButton('piece', id, entityLabel(source, id), 'Фигура',
      event => pick(id, null, event), selected(state, id), placement.reserve.has(id))),
    ...(includeLayers ? [...rows].reverse().map(({ zone, index }) => targetButton('zone', zone.id ?? index,
      zoneLabel(source.campaign.scene, zone), zoneKind(zone), () => pick(null, index), state.inspectedZone === index)) : []),
    includeCell && targetButton('cell', point.x + ',' + point.y, xy(point), 'Клетка', () => pick(null, null),
      !state.id && state.inspectedZone == null),
  ].filter(Boolean)
}

// A compact non-modal choice leaves the origin and the rest of the map live
// for cycling, subsequent taps, drags and panning. It owns exactly one Escape.
export function chooseTarget(ctx, placement, point, anchor, keyboard = false, multiple = false) {
  const targets = targetsAt(ctx, placement, point)
  if (targets.ids.length + targets.rows.length < 2) return
  const { root, board } = ctx
  if (!board) return
  const events = new AbortController()
  const { signal } = events
  const popup = inspectorUI(box('mk-target-picker'))
  popup.dataset.maker = 'cell-targets'
  popup.setAttribute('role', 'group')
  popup.setAttribute('aria-label', 'Цели клетки')
  const dispose = () => close()
  function close(restore = false) {
    const index = ctx.dispose.indexOf(dispose)
    if (index >= 0) ctx.dispose.splice(index, 1)
    events.abort()
    popup.remove()
    if (restore && ctx.board === board) board.restoreFocus()
  }
  const buttons = targetButtons(ctx, placement, targets, { close, multiple })
  popup.append(row(span('mk-muted', multiple ? 'Изменить выбор' : 'Выбрать цель'), spacer(), mini('Закрыть', 'close', () => close(true))), ...buttons)
  root.append(popup)
  const bounds = board.wrap.getBoundingClientRect()
  const tile = board.wrap.querySelector('[data-cell="' + point.x + ',' + point.y + '"]')?.getBoundingClientRect()
  const left = keyboard && tile ? tile.x + tile.width / 2 : anchor.clientX
  const top = keyboard && tile ? tile.y + tile.height / 2 : anchor.clientY
  const gap = Math.max(12, (tile?.width ?? 0) / 2 + 5)
  const width = popup.offsetWidth
  const x = left + gap + width < bounds.right ? left + gap : left - gap - width
  popup.style.left = Math.max(5, Math.min(innerWidth - width - 5, x)) + 'px'
  popup.style.top = Math.max(5, Math.min(top - 20, innerHeight - popup.offsetHeight - 5)) + 'px'
  const outside = e => { if (!popup.contains(e.target)) close() }
  document.addEventListener('pointerdown', outside, { capture: true, signal })
  document.addEventListener('wheel', outside, { capture: true, passive: true, signal })
  document.addEventListener('focusin', outside, { signal })
  window.addEventListener('resize', () => close(), { signal })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close(true)
    } else if (popup.contains(e.target) && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      const delta = e.key === 'ArrowDown' ? 1 : -1
      buttons[(buttons.indexOf(e.target) + delta + buttons.length) % buttons.length].focus()
    } else if (!popup.contains(e.target)) close()
  }, { capture: true, signal })
  ctx.dispose.push(dispose)
  if (keyboard) buttons[0].focus()
}
