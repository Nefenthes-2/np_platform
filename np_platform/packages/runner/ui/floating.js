import { t } from '../locale.js'
import { box, button, icon } from './widgets.js'

const clamp = (n, low, high) => Math.min(high, Math.max(low, Math.round(n)))

// Fit the visible rectangle, without replacing the user's preferred desktop
// size when the window is temporarily small or the phone changes orientation.
export function fitWindow({ width, height }, rect, minimum) {
  const w = clamp(rect.w, minimum.w, width)
  const h = clamp(rect.h, minimum.h, height)
  return { w, h, x: clamp(rect.x, 0, width - w), y: clamp(rect.y, 0, height - h) }
}

function preference(key) {
  try {
    const rect = JSON.parse(localStorage.getItem(key))
    if (rect && ['x', 'y', 'w', 'h'].every(k => Number.isFinite(rect[k]))) return rect
  } catch { /* A private browser may block storage. */ }
}

export function floatingWindows(body) {
  const layer = box('rn-floats')
  body.append(layer)
  const frames = []
  let profile, gesture

  function resize() {
    for (const f of frames) f.layout()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(layer)

  function create(node, { name, glyph, caption, label, tools = [], close, defaults, switchDock,
    min = { w: 246, h: 128 }, onLayout, onDrag, dockLabel = t('В правую панель'), onDrop }) {
    const handle = box('rn-window-handle', icon(glyph, 17), caption)
    handle.tabIndex = 0
    handle.setAttribute('role', 'group')
    handle.setAttribute('aria-label', t('{label}. Стрелки перемещают окно, Shift со стрелками меняет размер. Двойной щелчок возвращает на место.', { label }))
    const reset = button('', 'fit', restore, 'rn-flat', t('Вернуть исходное положение и размер'))
    reset.dataset.windowReset = name
    const dock = switchDock && button('', 'dock', () => switchDock(!attached), 'rn-flat', dockLabel)
    if (dock) dock.dataset.windowDock = name
    const dismiss = button('', 'close', close, 'rn-flat', t('Закрыть · {label}', { label }))
    dismiss.dataset.windowClose = name
    const bar = box('rn-window-bar rn-' + name + '-head', handle, ...tools, reset, dock, dismiss)
    const grip = box('rn-window-grip')
    grip.setAttribute('aria-hidden', 'true')
    node.prepend(bar)
    node.append(grip)
    node.classList.add('rn-window')
    node.setAttribute('role', 'dialog')
    node.setAttribute('aria-modal', 'false')
    node.setAttribute('aria-label', label)
    node.dataset.window = name
    node.hidden = true
    layer.append(node)
    let variant, preferred, current, attached
    const handleHelp = handle.getAttribute('aria-label')
    const key = () => 'np.runner.window.v1.' + name + '.' + variant + '.' + profile
    const frame = {
      node, handle, layout, raise,
      get docked() { return !!attached },
      attach(slot) {
        if (!dock || attached === slot) return
        cancel()
        attached = slot
        const fixed = !!attached
        node.classList.toggle('rn-docked', fixed)
        node.setAttribute('role', fixed ? 'region' : 'dialog')
        if (fixed) node.removeAttribute('aria-modal')
        else node.setAttribute('aria-modal', 'false')
        reset.hidden = grip.hidden = fixed
        handle.tabIndex = fixed ? -1 : 0
        handle.setAttribute('aria-label', fixed ? label : handleHelp)
        dock.replaceChildren(icon(fixed ? 'detach' : 'dock'))
        dock.dataset.npHint = fixed ? t('Вынести в отдельное окно') : dockLabel
        dock.setAttribute('aria-label', dock.dataset.npHint)
        ;(slot ?? layer).append(node)
        if (fixed) for (const prop of ['left', 'top', 'width', 'height', 'z-index']) node.style.removeProperty(prop)
        else node.style.zIndex = frames.indexOf(frame) + 1
      },
      show(mode = 'open') {
        if (variant !== mode) {
          cancel()
          variant = mode
          preferred = preference(key())
        }
        node.hidden = false
        layout()
        raise()
      },
      hide() {
        cancel()
        node.hidden = true
        onLayout?.(null)
      },
      // Start directly from a dock handle, already under the pointer. The
      // floating window owns the remainder of this drag, even off the grid.
      grab(event) {
        if (attached || node.hidden || gesture || !current) return
        const area = layer.getBoundingClientRect()
        const anchored = { ...current, x: event.clientX - area.left - current.w / 2, y: event.clientY - area.top - 17 }
        layout(anchored)
        begin(event, handle)
        if (gesture?.frame === frame) {
          gesture.rect = anchored
          gesture.moved = true
          node.classList.add('rn-moving-window')
        }
      },
      restore,
      forget() {
        preferred = current = null
        layout()
      },
      clear() {
        frame.hide()
        frame.attach()
        variant = preferred = current = null
      },
    }
    frames.push(frame)

    function raise() {
      if (attached || frames.at(-1) === frame) return
      frames.splice(frames.indexOf(frame), 1)
      frames.push(frame)
      frames.forEach((f, index) => { if (!f.docked) f.node.style.zIndex = index + 1 })
    }
    node.style.zIndex = frames.length
    node.addEventListener('pointerdown', raise, true)
    node.addEventListener('focusin', raise)

    function layout(rect = preferred) {
      if (attached || node.hidden || !layer.clientWidth || !layer.clientHeight || (gesture?.frame === frame && !rect)) return
      const area = layer.getBoundingClientRect()
      current = fitWindow(area, rect ?? defaults(area, variant), min)
      const { x, y, w, h } = current
      Object.assign(node.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' })
      onLayout?.(current, !rect, variant)
    }
    function commit() {
      preferred = current
      try {
        if (preferred) localStorage.setItem(key(), JSON.stringify(preferred))
        else localStorage.removeItem(key())
      } catch { /* Retain the position in this session. */ }
    }
    function restore() {
      if (attached) return switchDock(false)
      cancel()
      current = undefined
      commit()
      layout()
    }
    function cancel() {
      if (gesture?.frame !== frame) return
      const { pointerId, target } = gesture
      gesture = null
      node.classList.remove('rn-moving-window')
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
      layout()
    }
    function begin(event, target = event.currentTarget) {
      const pressed = event.type === 'pointermove' ? event.buttons & 1 : event.button === 0
      if (attached || !pressed || !event.isPrimary || gesture || !current) return
      event.preventDefault()
      handle.focus({ preventScroll: true })
      const { pointerId, clientX, clientY } = event
      gesture = { frame, target, pointerId, clientX, clientY, rect: current, cancel }
      target.setPointerCapture(pointerId)
    }
    function move(event) {
      if (gesture?.frame !== frame || event.pointerId !== gesture.pointerId) return
      const dx = event.clientX - gesture.clientX, dy = event.clientY - gesture.clientY
      if (!gesture.moved) {
        if (Math.abs(dx) + Math.abs(dy) < 3) return
        gesture.moved = true
        node.classList.add('rn-moving-window')
        onDrag?.()
      }
      const { x, y, w, h } = gesture.rect
      layout(gesture.target === grip
        ? { x, y, w: Math.min(layer.clientWidth - x, w + dx), h: Math.min(layer.clientHeight - y, h + dy) }
        : { x: x + dx, y: y + dy, w, h })
    }
    for (const target of [handle, grip]) {
      target.addEventListener('pointerdown', begin)
      target.addEventListener('pointermove', move)
      target.addEventListener('pointerup', event => {
        if (gesture?.frame !== frame || gesture.pointerId !== event.pointerId) return
        move(event)
        const drop = gesture.moved && target === handle
        if (gesture.moved) {
          commit()
          // После перетаскивания мышью стрелки снова управляют картой.
          // Фокус через Tab по-прежнему позволяет двигать окно клавишами.
          handle.blur()
        }
        cancel()
        if (drop) onDrop?.(event)
      })
      target.addEventListener('lostpointercapture', event => {
        if (gesture?.pointerId === event.pointerId) cancel()
      })
    }
    handle.addEventListener('dblclick', restore)
    handle.addEventListener('keydown', event => {
      if (attached || !current || gesture || event.ctrlKey || event.altKey || event.metaKey) return
      const delta = { ArrowRight: [16, 0], ArrowDown: [0, 16], ArrowLeft: [-16, 0], ArrowUp: [0, -16] }[event.key]
      if (!delta) return
      event.preventDefault()
      event.stopPropagation()
      onDrag?.()
      const [dx, dy] = delta, { x, y, w, h } = current
      layout(event.shiftKey ? { x, y, w: w + dx, h: h + dy } : { x: x + dx, y: y + dy, w, h })
      commit()
    })
    return frame
  }

  const cancelDrag = () => gesture?.cancel()
  window.addEventListener('blur', cancelDrag)
  return {
    create, cancelDrag, moving: () => !!gesture,
    reset() {
      cancelDrag()
      try {
        const saved = new Set(frames.map(f => f.node.dataset.window))
        for (const key of Object.keys(localStorage)) {
          if (!key.startsWith('np.runner.window.v1.') || !key.endsWith('.' + profile)) continue
          if (saved.has(key.split('.')[4])) localStorage.removeItem(key)
        }
      } catch { /* The current session can still be reset. */ }
      for (const f of frames) f.forget()
    },
    profile(key) {
      if (key === profile) return false
      for (const f of frames) f.clear()
      profile = key
      return true
    },
    destroy() {
      cancelDrag()
      observer.disconnect()
      window.removeEventListener('blur', cancelDrag)
      layer.remove()
    },
  }
}
