import { t } from '../locale.js'
import { box, button, head, note } from './widgets.js'
import { journalRow } from './dialogs.js'
import { travelLog } from './travel-log.js'

// The side tab and the separate window share one list, including any
// expanded walks. Only the detached journal can switch to a short feed.
export function floatingJournal(windows, { status, tabs, menu, turns }) {
  const panel = box('rn-log')
  const entries = box('rn-entries')
  const caption = head(t('Журнал'))
  const opened = new Map()
  const expand = button(t('Все'), '', () => show(!full), 'rn-flat rn-expand', t('Полный журнал'))
  const frame = windows.create(panel, { name: 'journal', glyph: 'book', label: t('Журнал партии'),
    caption, tools: [expand], close, defaults, switchDock, min: { w: 228, h: 116 } })
  panel.insertBefore(entries, panel.lastElementChild)
  let full = true, dirty = true
  const trigger = () => menu.querySelector('[data-runner="journal"]')
  tabs.register('journal', { show: slot => show(true, slot), hide,
    floating: () => !panel.hidden && !frame.docked,
    float(focus) {
      show(true)
      if (focus) frame.handle.focus({ preventScroll: true })
    } })
  function defaults(area, mode) {
    if (mode === 'short') {
      const w = Math.min(364, area.width - 12), h = Math.min(228, area.height * .36)
      return { w, h, x: area.width - w - 10, y: area.height - h - 38 }
    }
    const w = Math.min(480, area.width - 12), h = Math.min(520, area.height * .76)
    return { x: area.width - w - 12, y: 8, w, h }
  }
  function render(reset = false) {
    dirty = true
    if (panel.hidden) {
      // A closed log must not retain an old role's private DOM.
      if (entries.childElementCount) entries.replaceChildren()
      return
    }
    const { view, members } = status()
    const rows = travelLog(view.journal)
    const top = entries.scrollTop
    const delta = entries.scrollHeight - top
    const active = entries.contains(document.activeElement) ? document.activeElement.dataset : {}
    const focus = active.travelStart, revision = active.revision
    const items = (full ? rows.reverse() : rows.slice(-35)).map(entry => journalRow(entry, view, full, members, opened, turns))
    entries.replaceChildren(...(items.length ? items : [note(t('Здесь появятся события партии.'))]))
    if (full) entries.scrollTop = reset || top < 2 ? 0 : entries.scrollHeight - delta
    else entries.scrollTop = !reset && delta - entries.clientHeight > 24 ? top : entries.scrollHeight
    if (focus) entries.querySelector('[data-travel-start="' + focus + '"]')?.focus({ preventScroll: true })
    if (revision) {
      const row = entries.querySelector('[data-revision="' + revision + '"]')
      if (row) {
        row.tabIndex = -1
        row.focus({ preventScroll: true })
      }
    }
    dirty = false
  }
  // Only an explicit request from the turn cue moves the reader to a row.
  // Ordinary updates preserve the reader's scroll position.
  turns?.onReview?.(revision => {
    if (panel.hidden || !Number.isSafeInteger(revision)) return
    const row = entries.querySelector('.rn-turn-highlight[data-revision="' + revision + '"]')
    if (!row) return
    row.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    row.focus({ preventScroll: true })
  })
  function sync() {
    trigger()?.setAttribute('aria-expanded', String(!panel.hidden))
  }
  function show(detail, slot) {
    const changed = detail !== full
    const position = entries.scrollTop
    full = detail
    panel.classList.toggle('rn-journal', full)
    caption.textContent = full ? t('Журнал партии') : t('Журнал')
    expand.hidden = !!slot
    expand.querySelector('.rn-caption').textContent = full ? t('Кратко') : t('Все')
    expand.dataset.npHint = full ? t('Последние события') : t('Полный журнал')
    frame.attach(slot)
    frame.show(full ? 'full' : 'short')
    if (dirty || changed) render(true)
    else entries.scrollTop = position
    sync()
  }
  function hide() {
    frame.hide()
    sync()
  }
  function close() {
    const focus = panel.contains(document.activeElement)
    tabs.leave('journal')
    hide()
    if (focus) trigger()?.focus({ preventScroll: true })
  }
  function switchDock(dock) {
    if (dock) tabs.select('journal')
    else tabs.showWindow('journal')
  }
  function toggle() {
    if (!panel.hidden) return close()
    tabs.showWindow('journal', { save: false })
  }
  function reset() {
    opened.clear()
    entries.replaceChildren()
    dirty = true
    hide()
  }
  return {
    toggle, reset, render, sync, visible: () => !panel.hidden,
    escape() {
      if (panel.hidden) return false
      close()
      return true
    },
  }
}
