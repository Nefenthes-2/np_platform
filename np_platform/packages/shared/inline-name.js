import { checkedLabel } from './npc-names.js'

export const inlineEnglish = {
  'Новое имя': 'New name',
  'Изменить имя': 'Rename',
  'Имя · двойной щелчок или F2': 'Name · double-click or press F2',
  'Сохранить имя': 'Save name',
  'Отменить ввод': 'Cancel editing',
  'Проверяем имя…': 'Checking name…',
  'Сохраняем имя…': 'Saving name…',
}

export function hitsLabel(node, event) {
  if (!node) return false
  const { left, top, right, bottom } = node.getBoundingClientRect()
  return event.clientX >= left && event.clientX < right && event.clientY >= top && event.clientY < bottom
}

// The first click can redraw the entire list, so the two DOM nodes can
// differ. Require the same logical item, position and short time interval.
const last = new WeakMap()
export function nameGesture({ scope, key, label, control = label, open, translate: t, focus = control,
  enabled = () => true, remember }) {
  label.dataset.inlineLabel = ''
  label.setAttribute('translate', 'no')
  label.dataset.npHint = t('Имя · двойной щелчок или F2')
  focus.setAttribute('aria-keyshortcuts', 'F2')
  if (control === label && label.tabIndex < 0) label.tabIndex = 0
  function begin(event, before) {
    last.delete(scope)
    event.preventDefault()
    event.stopImmediatePropagation()
    open(label, before)
  }
  control.addEventListener('keydown', event => {
    if (event.isComposing || event.repeat || event.defaultPrevented || event.ctrlKey ||
        event.altKey || event.shiftKey || event.metaKey || !enabled()) return
    if (event.key === 'F2' || control === label && event.key === 'Enter') begin(event)
  }, true)
  control.addEventListener('click', event => {
    if (event.defaultPrevented || !event.detail || event.button || event.ctrlKey || event.altKey ||
        event.shiftKey || event.metaKey || !enabled() || !hitsLabel(label, event)) return
    const before = last.get(scope)
    if (before && before.key === key && event.timeStamp - before.time < 500 &&
        Math.hypot(event.clientX - before.x, event.clientY - before.y) < 6) return begin(event, before.state)
    last.set(scope, { key, time: event.timeStamp, x: event.clientX, y: event.clientY, state: remember?.() })
  }, true)
}

// A small modal over the label keeps map gestures and global shortcuts out
// of the edit, even inside another native dialog. The input never lives
// inside a list button. Esc can still interrupt an asynchronous preview.
export function inlineName({ root, anchor, label, translate: t, save, focus }) {
  const panel = document.createElement('dialog')
  panel.dataset.inlineRename = ''
  panel.setAttribute('aria-label', t('Изменить имя'))
  panel.setAttribute('translate', 'no')
  const input = document.createElement('input')
  input.type = 'text'
  input.value = label
  input.autocomplete = 'off'
  input.spellcheck = false
  input.dataset.inlineName = ''
  input.setAttribute('aria-label', t('Новое имя'))
  const error = document.createElement('span')
  error.dataset.inlineError = ''
  error.setAttribute('role', 'alert')
  function button(action, title, path, click) {
    const node = document.createElement('button')
    node.type = 'button'
    node.dataset[action] = ''
    node.dataset.npHint = title
    node.setAttribute('aria-label', title)
    const ns = 'http://www.w3.org/2000/svg'
    const icon = document.createElementNS(ns, 'svg')
    const line = document.createElementNS(ns, 'path')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('aria-hidden', 'true')
    line.setAttribute('d', path)
    icon.append(line)
    node.append(icon)
    node.onclick = click
    return node
  }
  const accept = button('inlineSave', t('Сохранить имя') + ' · Enter', 'M4 13l5 5L20 6', submit)
  const cancel = button('inlineCancel', t('Отменить ввод') + ' · Esc', 'M5 5l14 14M19 5L5 19', dismiss)
  panel.append(input, accept, cancel, error)
  let settled = false, waiting = false, committed = false, resolve
  const done = new Promise(finish => { resolve = finish })
  const start = anchor.getBoundingClientRect()
  const back = focus ?? anchor.closest('button, [tabindex]') ?? document.activeElement
  function position() {
    const rect = anchor.getClientRects().length ? anchor.getBoundingClientRect() : start
    const width = Math.min(innerWidth - 16, Math.max(292, Math.min(440, rect.width + 90)))
    panel.style.width = width + 'px'
    const fit = (value, limit) => Math.round(Math.max(8, Math.min(value, limit - 8))) + 'px'
    panel.style.left = fit(rect.left - 10, innerWidth - width)
    panel.style.top = fit(rect.top + rect.height / 2 - 20, innerHeight - panel.offsetHeight)
  }
  function close(ok = false) {
    if (settled) return
    settled = true
    window.removeEventListener('resize', position)
    if (panel.open) panel.close()
    panel.remove()
    if (back?.isConnected && !back.closest('[hidden],[inert]')) back.focus({ preventScroll: true })
    resolve(ok)
  }
  function dismiss() { if (!committed) close() }
  const token = {
    get active() { return !settled && panel.open && panel.isConnected },
    commit() {
      if (!token.active || committed) return false
      committed = cancel.disabled = true
      error.textContent = t('Сохраняем имя…')
      return true
    },
  }
  async function submit() {
    if (waiting || !token.active) return
    waiting = true
    try {
      const next = checkedLabel(input.value, t)
      if (next === label) return close()
      input.readOnly = accept.disabled = true
      panel.setAttribute('aria-busy', 'true')
      error.textContent = t('Проверяем имя…')
      position()
      const ok = await save(next, token)
      close(ok !== false)
    } catch (reason) {
      if (!token.active) return close()
      waiting = committed = input.readOnly = accept.disabled = cancel.disabled = false
      panel.removeAttribute('aria-busy')
      error.textContent = reason.message
      input.setAttribute('aria-invalid', 'true')
      input.focus()
      position()
    }
  }
  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid')
    error.textContent = ''
    position()
  })
  panel.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); dismiss() }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!event.repeat) event.target === cancel ? dismiss() : submit()
    }
  })
  panel.addEventListener('cancel', event => { event.preventDefault(); dismiss() })
  panel.addEventListener('close', () => close(), { once: true })
  panel.addEventListener('click', event => {
    if (event.target === panel && !hitsLabel(panel, event)) dismiss()
  })
  root.append(panel)
  panel.showModal()
  position()
  window.addEventListener('resize', position)
  input.focus({ preventScroll: true })
  input.select()
  return { close, done, get committed() { return committed } }
}
