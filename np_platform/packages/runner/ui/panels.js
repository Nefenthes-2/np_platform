import { t } from '../locale.js'

// Dialogs keep their native focus handling and their usual centering. Only
// a user's explicit drag gives one an offset. Coordinates are fractions of
// the available space so an old wide-screen position also works on a laptop.
const header = '.rn-dialog-title,.np-sheet-heading,.np-question-section,.mk-heading,header,h2'
const limit = n => Math.min(1, Math.max(0, n))
const key = (kind, profile) => 'np.runner.dialog.v1.' + JSON.stringify([profile, kind])

export function panelPosition(area, rect, preference) {
  return {
    x: area.left + Math.max(0, area.width - rect.width) * limit(preference.x),
    y: area.top + Math.max(0, area.height - rect.height) * limit(preference.y),
  }
}

export function movePanels(screen) {
  const overlay = screen.querySelector('.rn-overlay')
  const panels = new Map()
  let profile = '', held
  function read(k) {
    try {
      const v = JSON.parse(localStorage.getItem(k))
      if (Number.isFinite(v?.x) && Number.isFinite(v?.y)) return v
    } catch { /* No stored position. */ }
  }
  function forget(item) {
    item.preference = null
    item.panel.style.removeProperty('translate')
    item.dx = item.dy = 0
  }
  function position(item, p = item.preference) {
    const { panel, area } = item
    const rect = panel.getBoundingClientRect()
    if (!rect.width || !p) return
    const { x, y } = panelPosition(area(), rect, p)
    item.dx = Math.round(x - rect.left + item.dx)
    item.dy = Math.round(y - rect.top + item.dy)
    panel.style.translate = item.dx + 'px ' + item.dy + 'px'
  }
  function move(item, x, y) {
    const area = item.area(), rect = item.panel.getBoundingClientRect()
    const p = {
      x: limit((x - area.left) / Math.max(1, area.width - rect.width)),
      y: limit((y - area.top) / Math.max(1, area.height - rect.height)),
    }
    position(item, p)
    return p
  }
  function save(item, preference) {
    item.preference = preference
    try {
      if (preference) localStorage.setItem(item.key, JSON.stringify(preference))
      else localStorage.removeItem(item.key)
    } catch { /* Keep it while open. */ }
  }
  function cancel() {
    if (!held) return
    const { item } = held
    held = null
    if (item.preference) position(item)
    else forget(item)
    item.handle.classList.remove('rn-panel-moving')
  }
  const sizes = new ResizeObserver(() => {
    for (const item of panels.values()) if (held?.item !== item) position(item)
  })
  sizes.observe(document.documentElement)
  sizes.observe(screen)
  function track(panel, handle, kind, container) {
    if (!handle || panels.has(panel)) return
    const listeners = new AbortController()
    const on = (name, f) => handle.addEventListener(name, f, { signal: listeners.signal })
    const item = { panel, handle, key: key(kind, profile), dx: 0, dy: 0, listeners,
      area: () => container?.getBoundingClientRect() ??
        { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight } }
    panels.set(panel, item)
    item.preference = read(item.key)
    handle.classList.add('rn-panel-handle')
    const hit = e => !e.target.closest('button,input,textarea,select,a,[contenteditable]')
    on('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary || held || !hit(e)) return
      const rect = panel.getBoundingClientRect()
      e.preventDefault()
      handle.setPointerCapture(e.pointerId)
      held = { item, id: e.pointerId, rect, x: e.clientX, y: e.clientY }
    })
    on('pointermove', e => {
      if (held?.item !== item || held.id !== e.pointerId) return
      const dx = e.clientX - held.x, dy = e.clientY - held.y
      if (!held.next && Math.abs(dx) + Math.abs(dy) < 3) return
      handle.classList.add('rn-panel-moving')
      held.next = move(item, held.rect.left + dx, held.rect.top + dy)
    })
    on('pointerup', e => {
      if (held?.item !== item || held.id !== e.pointerId) return
      if (held.next) save(item, held.next)
      held = null
      handle.classList.remove('rn-panel-moving')
    })
    on('lostpointercapture', () => { if (held?.item === item) cancel() })
    on('dblclick', e => {
      if (hit(e)) { forget(item); save(item, null) }
    })
    sizes.observe(panel)
    position(item)
  }
  function remove(panel) {
    const item = panels.get(panel)
    if (!item) return
    if (held?.item === item) cancel()
    item.listeners.abort()
    sizes.unobserve(panel)
    forget(item)
    item.handle.classList.remove('rn-panel-handle')
    panels.delete(panel)
  }
  function native(panel) {
    if (!panel.open || !panel.isConnected) return remove(panel)
    const name = panel.id || [...panel.classList].filter(c => /^(np-|mk-)/.test(c)).join('.')
    const handle = panel.querySelector(header)
    track(panel, handle, 'native.' + name)
  }
  function refresh() {
    for (const panel of panels.keys()) if (!panel.isConnected) remove(panel)
    const window = overlay?.firstElementChild
    if (window) track(window, window.querySelector('.rn-dialog-title'),
      'runner.' + window.classList[1], overlay)
  }
  const nativeWatch = new MutationObserver(changes => {
    for (const { target } of changes) if (target.tagName === 'DIALOG') native(target)
  })
  nativeWatch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] })
  const runnerWatch = new MutationObserver(refresh)
  runnerWatch.observe(overlay, { childList: true })
  document.querySelectorAll('dialog[open]').forEach(native)
  // Clock and sheet windows can be removed directly when the table ends.
  document.addEventListener('close', refresh, true)
  window.addEventListener('blur', cancel)
  const mini = screen.querySelector('.rn-overview')
  let grip, miniWatch
  if (mini) {
    grip = document.createElement('span')
    grip.className = 'rn-mini-grip'
    grip.dataset.npHint = t('Переместить мини-карту · двойной щелчок для сброса')
    mini.append(grip)
    sizes.observe(mini.parentElement)
    miniWatch = new MutationObserver(() => {
      const item = panels.get(mini)
      if (item && held?.item !== item) position(item)
    })
    miniWatch.observe(mini, { attributes: true, attributeFilter: ['data-corner','hidden'] })
  }
  return {
    profile(k) {
      profile = k
      if (mini) { remove(mini); track(mini, grip, 'minimap', mini.parentElement) }
    },
    reset() {
      try {
        for (const k of Object.keys(localStorage)) {
          if (k.startsWith('np.runner.dialog.v1.[' + JSON.stringify(profile) + ',')) localStorage.removeItem(k)
        }
      } catch { /* Current windows are still reset. */ }
      for (const item of panels.values()) forget(item)
    },
    destroy() {
      for (const panel of panels.keys()) remove(panel)
      sizes.disconnect()
      runnerWatch.disconnect()
      nativeWatch.disconnect()
      miniWatch?.disconnect()
      grip?.remove()
      window.removeEventListener('blur', cancel)
      document.removeEventListener('close', refresh, true)
    },
  }
}
