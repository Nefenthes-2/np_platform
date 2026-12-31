import { t } from '../locale.js'
import { box, button, el, span } from './widgets.js'

// Map-only is a view of the same table. Do not dock windows, move their
// contents, change the selected actor or write temporary sizes to the profile.
export function focusMode({ screen, board, start }) {
  const { scroller, board: grid } = board.surface
  const center = screen.querySelector('.rn-center')
  const enter = button('', 'fit', () => toggle(), 'rn-flat rn-focus-switch', t('Только карта'))
  const leave = button(t('Вернуть панели'), 'layout', () => toggle(false), 'rn-flat')
  const key = el('kbd')
  const notice = span('rn-focus-notice')
  const strip = box('rn-focus-strip', notice, leave)
  enter.dataset.runner = 'focusMode'
  enter.hidden = strip.hidden = true
  enter.setAttribute('aria-pressed', 'false')
  notice.setAttribute('role', 'status')
  leave.dataset.focusReturn = ''
  leave.append(key)
  center.prepend(strip)

  let context, previous, camera, expanded, frame
  const active = () => !strip.hidden
  const position = () => ({
    x: scroller.scrollLeft, y: scroller.scrollTop,
    w: scroller.clientWidth, h: scroller.clientHeight,
    size: Number.parseFloat(grid.style.getPropertyValue('--rn-unit')),
  })
  // The board recentres its viewport on ResizeObserver. A point close to
  // an edge can be clamped on expansion and lose its previous scroll offset.
  // Wait for that layout on each side. Respect pans and zooms made in between.
  function settled(callback) {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(callback) })
  }
  function toggle(on = !active()) {
    if (on === active()) return on
    if (on) {
      if (!context || start?.() === false) return false
      previous = screen.contains(document.activeElement) ? document.activeElement : enter
      camera = position()
      expanded = null
      strip.hidden = false
      screen.classList.add('rn-map-only')
      enter.setAttribute('aria-pressed', 'true')
      leave.focus({ preventScroll: true })
      settled(() => { expanded = position() })
      return true
    }
    const now = position()
    const restore = !expanded || (now.x === expanded.x && now.y === expanded.y && now.size === expanded.size)
    const original = camera
    const target = previous
    reset()
    if (restore && original) settled(() => {
      if (original.w !== scroller.clientWidth || original.h !== scroller.clientHeight) return
      const { size } = position()
      if (size && original.size && size !== original.size) board.scale(original.size / size)
      scroller.scrollTo(original.x, original.y)
    })
    if (!screen.querySelector('dialog[open], .rn-overlay:not([hidden])')) {
      const back = target?.isConnected && !target.disabled && target.getClientRects().length ? target : enter
      back.focus({ preventScroll: true })
    }
    return false
  }
  function reset() {
    cancelAnimationFrame(frame)
    screen.classList.remove('rn-map-only')
    enter.setAttribute('aria-pressed', 'false')
    strip.hidden = true
    previous = camera = expanded = null
  }
  function update(status, shortcut = '') {
    const view = status?.view
    const next = view?.map ? JSON.stringify([view.sessionId, view.scene, view.map.board?.id,
      view.role, status.me, status.connectionId]) : null
    if (next !== context) reset()
    context = next
    enter.hidden = !context
    const label = t('Только карта') + (shortcut ? ' (' + shortcut + ')' : '')
    if (enter.dataset.npHint !== label) {
      enter.dataset.npHint = label
      enter.setAttribute('aria-label', label)
    }
    if (key.textContent !== shortcut) key.textContent = shortcut
    key.hidden = !shortcut
    const actor = view?.turns?.current
    const current = actor != null && view?.entities?.[actor]
    const message = status?.intermission ? t('Общая пауза') : view?.paused ? t('Пауза') :
      view?.turns?.mode === 'turns' && current && !current.anonymous
      ? t('Ходит {name}', { name: current.label }) : ''
    if (notice.textContent !== message) notice.textContent = message
  }
  function destroy() {
    reset()
    strip.remove()
    enter.remove()
  }
  return { button: enter, active, toggle, update, destroy }
}
