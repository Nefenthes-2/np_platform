// The one label shared by the shell, editor and game. Rich previews opt out
// on their own anchor. Read text lazily, after translations and action checks.
const target = '[data-np-hint],[data-np-card],button[aria-label],button:disabled[aria-description]'

function message(el) {
  if (el.hasAttribute('data-np-card')) return ''
  const hint = el.dataset.npHint?.trim()
  const reason = el.matches(':disabled,[aria-disabled=true]') && el.getAttribute('aria-description')
  if (reason && !hint) return reason
  if (hint !== undefined) return hint
  return el.textContent.trim() ? '' : el.getAttribute('aria-label') || ''
}

export function installHints() {
  const box = document.createElement('div')
  box.className = 'np-hint'
  box.id = 'np-hint'
  box.setAttribute('role', 'tooltip')
  // A manual popover also works above showModal without dismissing it.
  box.setAttribute('popover', 'manual')
  let anchor, keyboard, timeout, frame, px, py
  const owner = el => el?.closest?.(target)
  function hide() {
    clearTimeout(timeout)
    cancelAnimationFrame(frame)
    if (box.isConnected) {
      const ids = (anchor.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== box.id)
      if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' '))
      else anchor.removeAttribute('aria-describedby')
      box.remove()
      box.textContent = ''
    }
    anchor = null
  }
  function show() {
    if (!anchor?.isConnected || anchor.closest('[hidden],[inert]')) return hide()
    if (!keyboard && !anchor.matches(':hover')) return hide()
    if (keyboard && !anchor.contains(document.activeElement)) return hide()
    const label = message(anchor)
    if (!label || !anchor.getClientRects().length) return hide()
    if (box.textContent !== label || !box.isConnected) {
      box.textContent = label
      if (!box.isConnected) {
        const parent = anchor.closest('dialog[open]') || document.body
        parent.append(box)
        box.showPopover?.()
        anchor.setAttribute('aria-describedby', [anchor.getAttribute('aria-describedby'), box.id].filter(Boolean).join(' '))
      }
      const rect = anchor.getBoundingClientRect()
      const x = keyboard ? (rect.left + rect.right - box.offsetWidth) / 2 : px + 12
      const below = keyboard ? rect.bottom + 8 : py + 18
      const above = (keyboard ? rect.top : py) - box.offsetHeight - 10
      const bottom = innerHeight - box.offsetHeight - 8
      box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, x)) + 'px'
      box.style.top = Math.max(8, Math.min(bottom, below <= bottom ? below : above)) + 'px'
    }
    // A replacement may withdraw access or detach the old element without
    // sending pointerout. Never leave a stale label over the next view.
    frame = requestAnimationFrame(show)
  }
  function visit(event) {
    const next = owner(event.target)
    if (anchor && next === anchor && keyboard === (event.type === 'focusin')) return
    hide()
    if (!next || event.pointerType === 'touch' || event.buttons) return
    keyboard = event.type === 'focusin'
    if (keyboard && !event.target.matches(':focus-visible')) return
    anchor = next
    px = event.clientX
    py = event.clientY
    timeout = setTimeout(show, keyboard ? 220 : 380)
  }
  function leave(event) {
    if (anchor && (event.type === 'focusout') === keyboard && owner(event.relatedTarget) !== anchor) hide()
  }
  function move(event) {
    if (!anchor || keyboard || box.isConnected) return
    px = event.clientX
    py = event.clientY
  }
  // Pointer events still arrive over disabled native buttons.
  document.addEventListener('pointerover', visit, true)
  document.addEventListener('pointermove', move, true)
  document.addEventListener('pointerout', leave, true)
  document.addEventListener('focusin', visit, true)
  document.addEventListener('focusout', leave, true)
  for (const name of ['keydown', 'pointerdown', 'pointercancel', 'scroll', 'close', 'visibilitychange'])
    document.addEventListener(name, hide, true)
  for (const name of ['resize', 'blur', 'pagehide']) window.addEventListener(name, hide)
}
