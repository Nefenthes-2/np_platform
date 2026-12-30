// The inspector and the thumbnails are redrawn together. Recover a control
// by identity, not its tab index, which changes as optional fields appear.
export function focusAfterPaint(modal, preferred) {
  const prior = document.activeElement
  const tag = preferred || prior?.dataset.portal
  const card = prior?.closest('.pg-card')?.dataset.board
  const door = prior?.dataset.door
  const fallback = () => modal.querySelector('.pg-inspector :is(input,button,select):enabled') ||
    modal.querySelector('[data-portal=close]')
  return () => {
    if (!modal.open || (!preferred && prior?.isConnected && !prior.disabled)) return
    const scope = !preferred && card ? [...modal.querySelectorAll('.pg-card')].find(n => n.dataset.board === card) : modal
    const next = !preferred && door ? [...scope?.querySelectorAll('[data-door]') ?? []].find(n => n.dataset.door === door)
      : tag && scope?.querySelector('[data-portal="' + tag + '"]:not(:disabled)')
    const node = next || fallback()
    node.focus({ preventScroll: true })
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}

// Native <dialog> makes the application inert but browsers can still move
// the focus to their address bar at either end of the sequence.
export function cycleFocus(event, modal) {
  const items = [...modal.querySelectorAll('button,input,select,textarea,[tabindex]')]
    .filter(node => node.tabIndex >= 0 && !node.disabled && !node.closest('[inert],[hidden]') && node.getClientRects().length)
  const first = items[0], last = items.at(-1)
  if (!first) return
  const here = document.activeElement
  if (!(event.shiftKey ? here === first : here === last) && items.includes(here)) return
  event.preventDefault()
  const next = event.shiftKey ? last : first
  next.focus()
}
