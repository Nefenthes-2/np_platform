import { box, button, head, note } from './widgets.js'
import { journalRow } from './dialogs.js'
import { travelLog } from './travel-log.js'

// One window, with separate positions for the short feed and the detailed log.
// The feed initially clears space above the footer. Moving it frees that space.
export function floatingJournal(windows, { status, sidebar, menu }) {
  const panel = box('rn-log')
  const entries = box('rn-entries')
  const caption = head('Журнал')
  const opened = new Map()
  const expand = button('Все', '', toggle, 'rn-flat rn-expand', 'Полный журнал')
  const frame = windows.create(panel, { name: 'journal', glyph: 'book', label: 'Журнал партии',
    caption, tools: [expand], close: () => close(true), defaults, onLayout: reserve, min: { w: 226, h: 92 } })
  panel.insertBefore(entries, panel.lastElementChild)
  let full, previous, profile
  const trigger = () => menu.querySelector('[data-runner="journal"]')
  const side = sidebar.querySelector('.rn-side')
  const watch = new ResizeObserver(() => {
    if (!full && panel.classList.contains('rn-feed-default')) frame.layout()
  })
  for (const section of side.children) watch.observe(section)

  function defaults(area, mode) {
    if (mode === 'short' && area.width > 820) {
      const w = sidebar.clientWidth - 12
      const bottom = sidebar.lastElementChild.getBoundingClientRect().top
      const last = side.querySelector('.rn-actions:not([hidden]), .rn-picker-panel:not([hidden])')
      const room = last ? bottom - last.getBoundingClientRect().bottom - side.scrollTop - 20 : 232
      const h = Math.max(92, Math.floor(Math.min(232, area.height * .23, room)))
      return { w, h, x: area.width - w - 6, y: bottom - area.top - h - 6 }
    }
    const w = Math.min(510, area.width - 12), h = Math.min(500, area.height * .68)
    return { x: area.width - w - 12, y: 8, w, h }
  }
  function reserve(rect, initial, mode) {
    const auto = !!rect && initial && mode === 'short'
    panel.classList.toggle('rn-feed-default', auto)
    sidebar.style.setProperty('--feed-space', auto ? rect.h + 12 + 'px' : '0px')
  }
  function render(reset = false) {
    if (panel.hidden) return
    const { view, members } = status()
    const rows = travelLog(view.journal)
    const top = entries.scrollTop
    const delta = entries.scrollHeight - top
    const focus = entries.contains(document.activeElement) && document.activeElement.dataset.travelStart
    const items = (full ? rows.reverse() : rows.slice(-35)).map(entry => journalRow(entry, view, full, members, opened))
    entries.replaceChildren(...(items.length ? items : [note('Здесь появятся события партии.')]))
    if (full) entries.scrollTop = reset || top < 2 ? 0 : entries.scrollHeight - delta
    else entries.scrollTop = !reset && delta - entries.clientHeight > 24 ? top : entries.scrollHeight
    if (focus) entries.querySelector('[data-travel-start="' + focus + '"]')?.focus({ preventScroll: true })
  }
  function sync() {
    trigger()?.setAttribute('aria-expanded', String(!!full && !panel.hidden))
  }
  function show(detail) {
    full = detail
    panel.classList.toggle('rn-journal', full)
    caption.textContent = full ? 'Журнал партии' : 'Журнал'
    expand.querySelector('.rn-caption').textContent = full ? 'Кратко' : 'Все'
    expand.title = full ? 'Последние события' : 'Полный журнал'
    frame.show(full ? 'full' : 'short')
    render(true)
    sync()
  }
  function close(remember) {
    const restore = panel.contains(document.activeElement)
    frame.hide()
    full = previous = false
    if (remember) {
      try { localStorage.setItem(profile, 'hidden') } catch { /* Optional. */ }
    }
    sync()
    if (restore) trigger()?.focus({ preventScroll: true })
  }
  function toggle(event) {
    if (!full || panel.hidden) {
      previous = !!panel.getClientRects().length
      show(true)
      frame.handle.focus({ preventScroll: true })
    } else if (!previous && event?.currentTarget !== expand) {
      close(false)
    } else {
      try { localStorage.removeItem(profile) } catch { /* Optional. */ }
      show(false)
      if (!panel.getClientRects().length) close(false)
      else trigger()?.focus({ preventScroll: true })
    }
  }
  function reset(key) {
    profile = 'np.runner.feed.v1.' + key
    opened.clear()
    entries.replaceChildren()
    close(false)
    if (!key) return
    try { if (localStorage.getItem(profile) === 'hidden') return } catch { /* Optional. */ }
    show(false)
  }
  return {
    toggle, reset, render, sync, destroy: () => watch.disconnect(),
    escape() {
      if (panel.hidden) return false
      if (full && previous) toggle()
      else if (full || panel.contains(document.activeElement)) close(false)
      else return false
      return true
    },
  }
}
