// Give the active dialog, canvas or editor the first chance to consume Esc.
// Remember where the press began: a dialog may already be closed on bubble.
export function freeEscape(run) {
  const available = new WeakSet()
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
        event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return
    if (event.repeat) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const input = event.target
    const text = window.getSelection()
    if (input?.selectionStart != null && input.selectionStart !== input.selectionEnd) {
      input.setSelectionRange(input.selectionEnd, input.selectionEnd)
    } else if (text && !text.isCollapsed) {
      text.collapseToEnd()
    } else {
      if (!document.querySelector('dialog[open]')) available.add(event)
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }, true)
  window.addEventListener('keydown', event => {
    if (!available.delete(event) || event.defaultPrevented || document.querySelector('dialog[open]')) return
    event.preventDefault()
    run()
  })
}
