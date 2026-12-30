import { fitFloating, measureLayout, readLayout, saveLayout, slots } from './maker-docks.js'

const paths = {
  panes: 'M3 4H21V20H3ZM3 9H21M9 9V20M15 9V20',
  float: 'M9 4H4V20H20V15 M12 4H20V12M20 4L11 13',
  pin: 'M8 3H16M9 3V10L6 14H18L15 10V3M12 14V21',
  hide: 'M5 12H19',
  reset: 'M3 5V11H9M3 11A9 9 0 1 1 5 18',
  close: 'M5 5L19 19M19 5L5 19',
}
const px = n => Math.round(n) + 'px'
function node(tag, name, ...children) {
  const item = document.createElement(tag)
  item.className = name
  item.append(...children)
  return item
}
function hint(button, label) {
  button.setAttribute('aria-label', label)
  button.dataset.npHint = label
}
function tool(key, label, action) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', paths[key])
  const svg = document.createElementNS(path.namespaceURI, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.append(path)
  const button = node('button', 'np-dock-tool', svg)
  button.type = 'button'
  button.dataset.dock = key
  button.onclick = action
  hint(button, label)
  return button
}

export function layoutMaker({ ctx, panel, left, side, right, toolbar, party }) {
  const isMap = ctx.state.page === 'map'
  const page = isMap ? 'map' : 'edit'
  let layout = readLayout(page)
  const titles = { left: isMap ? 'Инструменты' : 'Навигация', inspector: 'Свойства', log: 'История и проверка', party: 'Персонажи' }
  const panes = new Map()
  const abort = new AbortController()
  const { signal } = abort
  const space = () => ({ width: panel.clientWidth, height: panel.clientHeight, top: toolbar.offsetHeight })
  let gesture
  panel.classList.add('mk-workspace')

  function raise(slot) {
    for (const { box } of panes.values()) box.classList.toggle('is-front', slot === box)
  }
  function paint() {
    const { width, height, top } = space()
    if (!width || height <= top) return
    const grid = measureLayout(layout, isMap, width, height, top)
    for (const [k, n] of Object.entries(grid)) panel.style.setProperty('--dock-' + k, px(n))
    right.hidden = grid.right === 0 && !['log', 'inspector'].some(id => !layout[id].hidden)
    for (const [id, { box, pin, size, move }] of panes) {
      const row = layout[id]
      box.hidden = row.hidden
      if (row.hidden) continue
      box.classList.toggle('is-floating', row.floating)
      if (row.floating) {
        const { x, y, w, h } = fitFloating(row, id, isMap, width, height, top)
        Object.assign(box.style, { left: px(x), top: px(y), width: px(w), height: px(h) })
      } else {
        for (const k of ['left', 'top', 'width', 'height']) box.style[k] = ''
      }
      const label = row.floating ? 'Закрепить у края' : 'Открепить панель'
      if (pin.dataset.floating !== String(row.floating)) {
        pin.dataset.floating = String(row.floating)
        hint(pin, label)
        move.setAttribute('aria-pressed', String(row.floating))
        move.dataset.npHint = row.floating
          ? 'Тяните за заголовок или нажимайте стрелки. Shift со стрелками меняет размер. Enter или двойной щелчок вернёт панель к краю.'
          : 'Перетащите заголовок, нажмите Enter или дважды щёлкните, чтобы открепить панель. Shift со стрелками сдвигает разделитель.'
        move.setAttribute('aria-keyshortcuts', (row.floating ? 'ArrowLeft ArrowRight ArrowUp ArrowDown ' : '') +
          'Enter Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown')
        pin.querySelector('path').setAttribute('d', paths[row.floating ? 'pin' : 'float'])
      }
      size.hidden = id === 'log' && !row.floating && grid.log === height - top
    }
  }

  function apply() {
    paint()
    if (!saveLayout(page, layout)) ctx.message('Раскладка окон не сохранена на этом устройстве.', true)
  }
  function toggle(id) {
    const row = layout[id]
    row.floating = !row.floating
    row.hidden = false
    raise(panes.get(id).box)
    apply()
  }

  function adjust(event, id) {
    if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return
    if (event.repeat && (event.key === 'Enter' || event.code === 'Space')) {
      event.preventDefault()
      return
    }
    const offset = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key]
    if (!offset) return
    event.preventDefault()
    event.stopPropagation()
    if (gesture) return
    const row = layout[id]
    const [dx, dy] = offset
    const { width, height, top } = space()
    if (row.floating) {
      // Work from the clamped rectangle, even after a change of monitor.
      const rect = fitFloating(row, id, isMap, width, height, top)
      if (event.shiftKey) {
        rect.w = Math.min(rect.w + dx, width - rect.x - 4)
        rect.h = Math.min(rect.h + dy, height - rect.y - 4)
      } else {
        rect.x += dx
        rect.y += dy
      }
      Object.assign(row, fitFloating(rect, id, isMap, width, height, top))
    } else {
      // A dock has one movable edge. Move it in the same direction as a drag.
      if (!event.shiftKey || panes.get(id).size.hidden) return
      const diff = id === 'left' ? dx : id === 'inspector' ? -dx : -dy
      if (!diff) return
      const axis = { left: 'left', inspector: 'right', party: 'bottom', log: 'log' }[id]
      const extent = () => measureLayout(layout, isMap, width, height, top)[axis]
      row.size = extent() + diff
      row.size = extent()
    }
    apply()
  }

  function start(event, id, what) {
    if (gesture || event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    const { box } = panes.get(id)
    const source = event.currentTarget
    const rect = box.getBoundingClientRect(), bounds = panel.getBoundingClientRect()
    const { width, height, top } = space()
    const before = structuredClone(layout)
    const x = event.clientX, y = event.clientY
    const left = rect.left - bounds.left, upper = rect.top - bounds.top
    const w = rect.width, h = rect.height
    const row = layout[id]
    const moving = what === 'move'
    let dragged = false, dock = false
    raise(box)
    source.setPointerCapture(event.pointerId)
    function drag(e) {
      if (e.pointerId !== event.pointerId) return
      const dx = e.clientX - x, dy = e.clientY - y
      if (!dragged && Math.hypot(dx, dy) < 4) return
      dragged = true
      if (moving) {
        if (!row.floating) {
          const preset = fitFloating(row, id, isMap, width, height, top)
          row.w = row.w ?? (id === 'party' ? preset.w : w)
          row.h = row.h ?? Math.min(h, height - top - 48)
          row.floating = true
        }
        row.x = left + dx + Math.max(0, x - rect.left - row.w + 50)
        row.y = upper + dy
        dock = id === 'left' ? e.clientX < bounds.left + 18 :
          id === 'party' ? e.clientY > bounds.bottom - 18 : e.clientX > bounds.right - 18
        box.classList.toggle('will-dock', dock)
      } else if (row.floating) {
        row.w = Math.min(w + dx, width - left - 4)
        row.h = Math.min(h + dy, height - upper - 4)
      } else row.size = id === 'left' ? w + dx : id === 'inspector' ? w - dx : h - dy
      paint()
    }
    function finish(cancel) {
      if (!gesture) return
      gesture = null
      source.onpointermove = source.onpointerup = source.onlostpointercapture = null
      if (source.hasPointerCapture(event.pointerId)) source.releasePointerCapture(event.pointerId)
      box.classList.remove('will-dock')
      if (!dragged) return
      if (cancel) {
        layout = before
        paint()
        return
      }
      if (dock) row.floating = false
      if (row.floating) Object.assign(row, fitFloating(row, id, isMap, width, height, top))
      if (moving) source.blur()
      apply()
    }
    gesture = { cancel: () => finish(true) }
    source.onpointermove = drag
    source.onpointerup = e => { if (e.pointerId === event.pointerId) finish(false) }
    source.onlostpointercapture = gesture.cancel
  }
  function create(id, content) {
    const label = node('span', 'np-dock-text', titles[id])
    const move = node('button', 'np-dock-move', node('i', 'np-dock-dots'), label)
    move.type = 'button'
    move.dataset.dock = 'move'
    move.onkeydown = event => adjust(event, id)
    move.setAttribute('aria-label', titles[id])
    move.onpointerdown = e => start(e, id, 'move')
    move.ondblclick = () => toggle(id)
    move.onclick = e => { if (e.detail === 0) toggle(id) }
    const pin = tool('float', 'Открепить панель', () => toggle(id))
    const hide = tool('hide', 'Скрыть панель', () => {
      layout[id].hidden = true
      apply()
      menu.focus()
    })
    const bar = node('div', 'np-dock-bar', move, pin, hide)
    const size = node('div', 'np-dock-size')
    size.dataset.npHint = 'Потяните, чтобы изменить размер'
    size.onpointerdown = e => start(e, id, 'resize')
    const box = node('section', 'np-dock-slot')
    box.dataset.pane = id
    box.setAttribute('aria-label', titles[id])
    box.addEventListener('pointerdown', () => raise(box), true)
    box.addEventListener('focusin', () => raise(box))
    content.replaceWith(box)
    box.append(bar, content, size)
    panes.set(id, { box, pin, size, move })
  }
  create('left', left)
  create('log', right.querySelector('.mk-log'))
  create('inspector', side)
  create('party', party)

  const menu = tool('panes', 'Панели редактора', () => {
    const rect = menu.getBoundingClientRect()
    const close = tool('close', 'Закрыть', () => popup.close())
    const heading = node('header', 'np-dock-row', node('strong', 'np-dock-text', 'Панели редактора'), close)
    const popup = node('dialog', 'np-dock-menu', heading)
    popup.setAttribute('aria-label', 'Панели редактора')
    popup.setAttribute('closedby', 'any')
    // Visibility and docking affect presentation only. Keep the actual editor
    // controls mounted so text selection and partially entered values survive.
    for (const id of slots) {
      const row = layout[id]
      const visible = node('input', '')
      visible.type = 'checkbox'
      visible.checked = !row.hidden
      visible.dataset.showPane = id
      const title = node('span', 'np-dock-text', titles[id])
      const dock = tool(row.floating ? 'pin' : 'float', row.floating ? 'Закрепить у края' : 'Открепить панель',
        () => { toggle(id); popup.close() })
      dock.dataset.pane = id
      visible.onchange = () => { row.hidden = !visible.checked; if (visible.checked) raise(panes.get(id).box); apply() }
      popup.append(node('div', 'np-dock-row', node('label', '', visible, title), dock))
    }
    const reset = tool('reset', 'Вернуть исходную раскладку', () => {
      for (const id of slots) layout[id] = { hidden: false, floating: false }
      apply()
      popup.close()
    })
    reset.append(node('span', 'np-dock-text', 'Вернуть исходную раскладку'))
    popup.append(reset)
    panel.append(popup)
    popup.onclose = () => popup.remove()
    popup.showModal()
    popup.style.left = px(Math.max(6, Math.min(rect.right - popup.offsetWidth, innerWidth - popup.offsetWidth - 6)))
    popup.style.top = px(Math.min(rect.bottom + 5, innerHeight - popup.offsetHeight - 6))
  })
  menu.setAttribute('aria-haspopup', 'dialog')
  toolbar.lastElementChild.before(menu)
  document.addEventListener('keydown', event => {
    if (!gesture || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    gesture.cancel()
  }, { capture: true, signal })
  const observer = new ResizeObserver(paint)
  observer.observe(panel)
  observer.observe(toolbar)
  paint()

  return () => {
    gesture?.cancel()
    abort.abort()
    observer.disconnect()
    panel.querySelector('dialog.np-dock-menu[open]')?.close()
  }
}

// Native forms retain their submit, focus trap and dismissal behavior.
// Only the unoccupied part of the title bar starts a drag.
export function movableForms(root) {
  const resize = new ResizeObserver(items => {
    for (const { target } of items) {
      if (!target.isConnected || !target.open) resize.unobserve(target)
      else if (target.dataset.moved) {
        const { left, top } = target.getBoundingClientRect()
        place(target, left, top)
      }
    }
  })
  function place(dialog, x, y) {
    const w = dialog.offsetWidth, h = dialog.offsetHeight
    const left = Math.max(0, Math.min(innerWidth - w, x))
    const top = Math.max(0, Math.min(innerHeight - h, y))
    Object.assign(dialog.style, { position: 'fixed', inset: 'auto', margin: '0', left: px(left), top: px(top) })
    if (!dialog.dataset.moved) resize.observe(dialog)
    dialog.dataset.moved = 'true'
  }
  function recenter(dialog) {
    for (const k of ['position', 'inset', 'margin', 'left', 'top']) dialog.style[k] = ''
    resize.unobserve(dialog)
    delete dialog.dataset.moved
    if (dialog.dataset.sized) {
      dialog.style.width = dialog.style.height = ''
      delete dialog.dataset.sized
    }
  }
  const header = e => !e.target.closest('button,input,textarea,select,a') &&
    e.target.closest('dialog.mk-dialog > .mk-form > .mk-heading')
  root.addEventListener('dblclick', e => {
    const bar = header(e)
    if (bar) recenter(bar.closest('dialog'))
  })
  root.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) return
    const bar = header(e)
    const dialog = bar ? bar.closest('dialog') : e.target.closest('dialog.mk-dialog')
    if (!dialog) return
    const bounds = dialog.getBoundingClientRect()
    if (!bar) {
      // Only a form's corner is a grip. Don't capture clicks on the
      // backdrop, a scroll bar or an embedded control.
      const x = bounds.right - e.clientX, y = bounds.bottom - e.clientY
      if (e.target !== dialog || x < 0 || y < 0 || x > 18 || y > 18 ||
          !dialog.querySelector(':scope > .mk-form > .mk-modal-foot')) return
      e.preventDefault()
    }
    const handle = bar || dialog
    handle.setPointerCapture(e.pointerId)
    const release = new AbortController()
    handle.addEventListener('pointermove', next => {
      if (next.pointerId !== e.pointerId) return
      const dx = next.clientX - e.clientX, dy = next.clientY - e.clientY
      if (bar) return place(dialog, bounds.left + dx, bounds.top + dy)
      const w = Math.max(Math.min(460, bounds.width), Math.min(innerWidth - bounds.left, bounds.width + dx))
      const h = Math.max(Math.min(270, bounds.height), Math.min(innerHeight - bounds.top, bounds.height + dy))
      dialog.style.width = px(w)
      dialog.style.height = px(h)
      dialog.dataset.sized = 'true'
      place(dialog, bounds.left, bounds.top)
    }, { signal: release.signal })
    handle.addEventListener('lostpointercapture', () => release.abort(), { once: true })
  })
  window.addEventListener('resize', () => {
    for (const dialog of root.querySelectorAll('dialog[open][data-moved]')) {
      const { left, top } = dialog.getBoundingClientRect()
      place(dialog, left, top)
    }
  })
}
