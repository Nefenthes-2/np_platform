import { t } from '../locale.js'
import { box, button, el, head, meter, portrait, readable, resources, span } from './widgets.js'

const selector = '.rn-cell[data-cell], .rn-object[data-object-id], .rn-hero[data-actor]'

// Use the same card on the map, in the unplaced list and in the party strip.
// Resolve every lookup from the recipient's latest view, never from a cached
// GM entity, the project, a caption or a data payload attached to the tile.
export function entityPreview({ screen, peek, board, status, blocked, open }) {
  const events = new AbortController()
  const { signal } = events
  let anchor, shown, timer, linger, pending
  peek.setAttribute('role', 'group')

  function lookup(node) {
    if (!node?.isConnected || !screen.contains(node) || blocked()) return
    const { actor, objectId, cell } = node.dataset
    const id = cell ? board.at(...cell.split(',').map(Number))?.entity?.id : actor || objectId
    const entry = id && status().view?.entities[id]
    if (entry && !entry.anonymous) return entry
  }

  function cancelPending() {
    clearTimeout(timer)
    pending?.removeAttribute('data-np-card')
    pending = null
  }

  function close() {
    clearTimeout(linger)
    cancelPending()
    dismiss()
  }

  function dismiss() {
    anchor?.removeAttribute('data-np-card')
    anchor = shown = null
    peek.hidden = true
    peek.removeAttribute('aria-label')
    peek.replaceChildren()
  }

  function place() {
    const a = anchor.getBoundingClientRect(), main = screen.getBoundingClientRect()
    const w = peek.offsetWidth, h = peek.offsetHeight
    const right = a.right + 6, left = a.left - w - 6, top = a.top - h - 6
    const vertical = anchor.closest('[data-slot=deck]') || (right + w > main.right && left < main.left)
    // Prefer the outside of the board and keep the action bar clear. On a
    // narrow screen fall back to the side that actually fits the preview.
    const map = anchor.closest('.rn-sea')?.getBoundingClientRect()
    const outsideLeft = map && a.left + a.right < map.left + map.right && left >= main.left + 4
    let x = vertical ? a.left : outsideLeft || right + w > main.right - 4 ? left : right
    // At the edge a tall card can cover the entire remaining strip of cells.
    // Use the nearby dock when the card fits there, without moving a preview
    // in the middle of the map too far away to reach its full-sheet button.
    if (map && !vertical) {
      const gap = Math.min(120, w / 2)
      if (map.right - a.right <= gap && map.right + w + 8 <= main.right) x = Math.max(right, map.right + 4)
      else if (a.left - map.left <= gap && map.left - w - 8 >= main.left) x = Math.min(left, map.left - w - 4)
    }
    let y = vertical ? (top >= main.top || a.top - main.top > main.bottom - a.bottom ? top : a.bottom + 6) : a.top
    if (map && !vertical) {
      const highest = Math.max(main.top + 4, Math.min(map.top + 4, map.bottom - h - 4))
      y = Math.max(highest, Math.min((a.top + a.bottom - h) / 2, map.bottom - h - 4))
    }
    // A map preview may be open before the first click after starting a
    // session. Keep the roster accessible when the opposite side is free.
    if (map && !vertical) {
      const strip = screen.querySelector('.rn-party')?.getBoundingClientRect()
      const across = x < a.left ? right : left
      const overlaps = at => strip && strip.width && at < strip.right && at + w > strip.left &&
        y < strip.bottom && y + h > strip.top
      if (overlaps(x) && across >= main.left + 4 && across + w <= main.right - 4 && !overlaps(across)) x = across
    }
    peek.style.left = Math.max(4, Math.min(x - main.left, main.width - w - 4)) + 'px'
    peek.style.top = Math.max(4, Math.min(y - main.top, main.height - h - 4)) + 'px'
  }

  function refresh() {
    if (!anchor) return
    const entity = lookup(anchor)
    if (!entity || entity.id !== shown || !anchor.getClientRects().length) return close()
    const state = status(), scroll = peek.scrollTop
    const stats = resources(entity).slice(0, 2)
    const listed = new Set(stats.flatMap(([k, meta]) => [k, meta.maxField]))
    const focus = peek.contains(document.activeElement)
    peek.setAttribute('aria-label', entity.label)
    peek.replaceChildren(box('rn-line', portrait(state, entity), box('rn-identity', head(entity.label),
      span('rn-type', entity.type))))
    if (entity.description) peek.append(el('p', 'rn-bio', entity.description))
    stats.forEach((stat, index) => peek.append(meter(entity, stat, index)))
    for (const [field, value] of Object.entries(entity.fields)) {
      const meta = entity.fieldInfo[field]
      if (!meta || listed.has(field) || meta.compact === false) continue
      const text = Array.isArray(value) && value.length > 30 ? t('Значений · ') + value.length : readable(state.view, value)
      peek.append(box('rn-detail', span('', meta.label), span('', text || '—')))
    }
    const more = button(t('Полный лист'), 'list', () => {
      const live = lookup(anchor), id = shown
      close()
      if (live && live.id === id) open(live)
    }, 'rn-flat', null)
    peek.append(more)
    peek.hidden = false
    place()
    if (focus) more.focus({ preventScroll: true })
    peek.scrollTop = scroll
  }

  function enter(event) {
    if (peek.contains(event.target)) {
      clearTimeout(linger)
      cancelPending()
      return
    }
    if (event.buttons || event.pointerType === 'touch') return
    const node = event.target.closest?.(selector)
    const key = event.type === 'focusin'
    if (!node || (key && !node.matches(':focus-visible'))) return
    if (node === anchor) {
      clearTimeout(linger)
      cancelPending()
      return
    }
    if (node === pending) return
    const e = lookup(node)
    if (!e) return
    close()
    pending = node
    node.dataset.npCard = ''
    const id = e.id
    timer = setTimeout(() => {
      if (node !== pending || lookup(node)?.id !== id ||
          !(key ? node.matches(':focus-visible') : node.matches(':hover'))) return cancelPending()
      close()
      node.dataset.npCard = ''
      anchor = node
      shown = id
      refresh()
    }, key ? 120 : 300)
  }

  function leave(event) {
    const next = event.relatedTarget
    if (next && (next === window || !next.nodeType)) return close()
    if (pending && !pending.contains(next)) cancelPending()
    if (!anchor || peek.contains(next) || anchor.contains(next)) return
    if (event.type === 'focusout' && anchor.matches(':hover')) return
    clearTimeout(linger)
    linger = setTimeout(dismiss, 175)
  }

  // Replacing a cell after walking (or opening a table under the mouse)
  // fires pointerover even if the player hasn't moved the pointer. Only
  // deliberate motion or keyboard focus should start the preview delay.
  for (const key of ['pointermove', 'focusin']) screen.addEventListener(key, enter, { signal })
  for (const key of ['pointerout', 'focusout']) screen.addEventListener(key, leave, { signal })
  for (const key of ['pointerdown', 'scroll']) screen.addEventListener(key, e => {
    if ((anchor || pending) && !peek.contains(e.target)) close()
  }, { capture: true, signal })
  for (const key of ['resize', 'blur']) window.addEventListener(key, close, { signal })
  return { close, refresh, visible: () => !!anchor, destroy() { events.abort(); close() } }
}
