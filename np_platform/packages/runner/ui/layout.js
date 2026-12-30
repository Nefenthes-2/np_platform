import { t } from '../locale.js'
import { box, button, head, icon, span } from './widgets.js'
import { movePanels } from './panels.js'

const options = {
  party: [t('Отряд'), 'group', 216, 410, 145, 190],
  quick: [t('Быстрые действия'), 'sword', 465, 140, 132, 112],
  right: [t('Панель вкладок'), 'dock', 350, 488, 256, 200],
  toolbar: [t('Ход и карта'), 'compass', 590, 86, 290, 84],
  turn: [t('Передача хода'), 'flag', 228, 172, 168, 120],
  sheet: [t('Лист'), 'list', 332, 430, 240, 156],
  actions: [t('Действия'), 'aim', 338, 360, 248, 152],
}
const panels = Object.keys(options)
// Chat and journal own their frames. Opening either from the top bar is
// temporary. Detaching a tab or using the layout menu pins it to the profile.
const channels = { journal: [t('Журнал'), 'book'], chat: [t('Чат'), 'chat'] }
const choices = { ...options, ...channels }
const sizes = { party: [124, 340], quick: [76, 182], deck: [72, 196], right: [244, 640] }
const clamp = (x, a, b) => Math.round(Math.max(a, Math.min(x, b)))

// Store only UI preferences. Even a damaged or newer profile must leave a
// usable desktop with a permanently accessible reset button.
export function readLayout(raw) {
  let obj
  try { obj = JSON.parse(raw) } catch { /* Start with a clean layout. */ }
  const floating = Object.keys(choices).filter(id => Array.isArray(obj?.floating) && obj.floating.includes(id))
  const dimensions = {}
  for (const [k, limits] of Object.entries(sizes)) {
    if (Number.isFinite(obj?.dimensions?.[k])) dimensions[k] = clamp(obj.dimensions[k], ...limits)
  }
  return { classic: obj?.classic === true, flipped: obj?.flipped === true, floating, dimensions }
}

export function tableLayout({ screen, game, center, toolbar, party, quick, sidebar, handover, windows, tabs, begin, report }) {
  screen.classList.add('rn-tabletop')
  const nodes = { party, quick, right: sidebar, toolbar, turn: handover,
    sheet: tabs.pages.sheet, actions: tabs.pages.actions }
  const locations = {}, floats = {}, toggles = {}
  const trigger = button(t('Окна'), 'layout', toggle, 'rn-flat rn-layout-trigger', t('Расположение окон'))
  trigger.dataset.runner = 'layout'
  const menu = box('rn-layout-menu')
  menu.setAttribute('role', 'group')
  menu.setAttribute('aria-label', t('Расположение окон'))
  trigger.setAttribute('aria-expanded', 'false')
  menu.hidden = true
  screen.append(menu)
  const dialogs = movePanels(screen)
  let current = readLayout(), profile, resize, detaching
  const floating = id => current.floating.includes(id)
  const storage = () => 'np.runner.layout.v1.' + profile
  const list = box('rn-layout-list')

  function save() {
    try { localStorage.setItem(storage(), JSON.stringify(current)) }
    catch { report(t('Расположение сохранится только до закрытия окна.')) }
  }
  function change(label, id, callback) {
    const b = button(label, '', callback, 'rn-layout-setting')
    b.dataset.layout = id
    return b
  }
  const classic = change(t('Поменять отряд и действия местами'), 'swap', () => {
    dock('party')
    dock('quick')
    current.classic = !current.classic
    apply()
  })
  const flip = change(t('Вкладки слева'), 'mirror', () => {
    dock('right')
    current.flipped = !current.flipped
    apply()
  })
  const reset = change(t('Сбросить'), 'reset', () => {
    for (const id of panels) dock(id)
    current = readLayout()
    for (const id of Object.keys(channels)) if (tabs.isWindow(id)) tabs.select(id, { focus: false })
    windows.reset()
    dialogs.reset()
    tabs.reset()
    apply()
    close()
    report(t('Восстановлено исходное расположение окон.'))
  })
  const done = button(t('Готово'), 'check', close, 'rn-primary')
  done.dataset.layout = 'done'
  const hint = span('rn-muted', t('Тяните за точки у края панели или откройте её в отдельном окне. Двойной щелчок по разделителю вернёт исходный размер.'))
  menu.append(box('rn-line', icon('layout'), head(t('Расположение окон')),
    button('', 'close', close, 'rn-flat rn-push', t('Закрыть'))), hint, list, classic, flip,
    box('rn-line', reset, span('rn-push'), done))

  function close() {
    if (menu.hidden) return
    const focused = menu.contains(document.activeElement)
    menu.hidden = true
    trigger.setAttribute('aria-expanded', 'false')
    if (focused && trigger.isConnected) trigger.focus({ preventScroll: true })
  }
  function positionMenu() {
    if (menu.hidden) return
    const anchor = trigger.getBoundingClientRect(), main = screen.getBoundingClientRect()
    menu.style.left = clamp(anchor.right - main.left - menu.offsetWidth, 3, main.width - menu.offsetWidth - 3) + 'px'
  }
  function toggle() {
    if (!menu.hidden) return close()
    if (!begin()) return
    layout()
    menu.hidden = false
    positionMenu()
    trigger.setAttribute('aria-expanded', 'true')
    menu.querySelector('button').focus({ preventScroll: true })
  }
  function outside(e) {
    if (!menu.hidden && !menu.contains(e.target) && !trigger.contains(e.target)) close()
  }
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside)
  window.addEventListener('resize', positionMenu)

  function setSlot(id, name) {
    const slot = locations[id]
    slot.dataset.slot = name
    slot.hidden = floating(id)
    const key = name === 'rail' ? id : name === 'panel' ? 'right' : 'deck'
    const split = slot.querySelector('.rn-split')
    if (!split) return
    split.setAttribute('aria-orientation', name === 'deck' ? 'horizontal' : 'vertical')
    split.setAttribute('aria-valuemin', sizes[key][0])
    split.setAttribute('aria-valuemax', sizes[key][1])
    split.setAttribute('aria-valuenow', current.dimensions[key] ?? (name === 'deck' ? 100 : id === 'party' ? 176 : id === 'quick' ? 92 : 320))
  }
  function layout() {
    const { classic, flipped, dimensions } = current
    const rail = classic ? 'quick' : 'party'
    const deck = classic ? 'party' : 'quick'
    setSlot(rail, 'rail')
    setSlot(deck, 'deck')
    setSlot('right', 'panel')
    setSlot('toolbar', 'north')
    game.classList.toggle('rn-classic', classic)
    game.classList.toggle('rn-mirror', flipped)
    game.classList.toggle('rn-no-rail', floating(rail))
    game.classList.toggle('rn-no-deck', floating(deck))
    game.classList.toggle('rn-no-side', floating('right'))
    center.classList.toggle('rn-no-tools', floating('toolbar'))
    for (const k of Object.keys(sizes)) {
      if (dimensions[k]) game.style.setProperty('--layout-' + k, dimensions[k] + 'px')
      else game.style.removeProperty('--layout-' + k)
    }
    for (const id of Object.keys(choices)) {
      const row = toggles[id]
      const loose = Object.hasOwn(channels, id) ? tabs.isWindow(id) : floating(id)
      const text = loose ? t('Вернуть') : t('Вынести')
      row.setAttribute('aria-label', text + ' · ' + choices[id][0])
      row.classList.toggle('rn-loose', loose)
      row.lastElementChild.textContent = text
    }
    flip.setAttribute('aria-pressed', String(flipped))
    positionMenu()
  }
  function apply() { layout(); save() }

  function dock(id, select = false) {
    if (!floating(id)) return
    current.floating = current.floating.filter(key => key !== id)
    floats[id].hide()
    if (id === 'turn') party.append(handover)
    else if (locations[id]) locations[id].append(nodes[id])
    else {
      tabs.separate(id)
      if (select) tabs.select(id)
    }
  }
  function float(id, event) {
    if (!floating(id)) current.floating.push(id)
    const frame = floats[id]
    if (!locations[id] && id !== 'turn' && !tabs.detached(id)) tabs.separate(id, frame.raise)
    if (nodes[id].parentNode !== frame.node) frame.node.insertBefore(nodes[id], frame.node.lastElementChild)
    frame.show()
    if (event) frame.grab(event)
  }
  function togglePanel(id, event) {
    if (floating(id)) dock(id, true)
    else float(id, event)
    apply()
  }
  function onDrop(id, event) {
    // Drop on a narrow edge only. A window positioned close to the map
    // border stays exactly where the player released it.
    const rect = screen.getBoundingClientRect()
    const left = event.clientX - rect.left < 13, right = rect.right - event.clientX < 13
    const top = event.clientY - rect.top < 50, bottom = rect.bottom - event.clientY < 13
    if (id === 'right' && (left || right)) current.flipped = left
    else if ((id === 'party' || id === 'quick') && (bottom || (current.flipped ? right : left)))
      current.classic = bottom ? id === 'party' : id === 'quick'
    else if (id === 'toolbar' && top) { /* dock over the map */ }
    else if (id === 'turn' || id === 'actions' || id === 'sheet') {
      const parent = id === 'turn' ? party : sidebar
      const slot = parent.getBoundingClientRect()
      if (event.clientX < slot.left || event.clientX >= slot.right ||
          event.clientY < slot.top || event.clientY >= Math.min(slot.bottom, slot.top + 55)) return
    } else return
    togglePanel(id)
  }

  function makeHandle(id) {
    const label = options[id][0]
    const handle = button('', 'grip', null, 'rn-grab rn-flat', t('Переместить · {label}. Нажмите, чтобы вынести в окно.', { label }))
    handle.dataset.grab = id
    handle.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || !begin() || resize || detaching || windows.moving()) return
      e.preventDefault()
      detaching = { pointerId: e.pointerId, x: e.clientX, y: e.clientY }
      handle.setPointerCapture(e.pointerId)
    })
    handle.addEventListener('pointermove', e => {
      if (detaching?.pointerId !== e.pointerId || !e.buttons || floating(id)) return
      if (Math.hypot(e.clientX - detaching.x, e.clientY - detaching.y) < 5) return
      detaching = null
      togglePanel(id, e)
    })
    handle.addEventListener('lostpointercapture', e => {
      if (detaching?.pointerId === e.pointerId) detaching = null
    })
    handle.addEventListener('click', () => { if (!floating(id) && begin()) togglePanel(id) })
    return handle
  }

  function splitter(id, slot) {
    const grip = box('rn-split')
    grip.dataset.resize = id
    grip.tabIndex = 0
    grip.setAttribute('role', 'separator')
    grip.setAttribute('aria-label', t('Изменить размер · {label}', { label: options[id][0] }))
    const key = () => slot.dataset.slot === 'deck' ? 'deck' : id
    const reverse = () => (id === 'right') !== current.flipped ? -1 : 1
    function commit(value) {
      current.dimensions[key()] = clamp(value, ...sizes[key()])
      layout()
    }
    function cancel() {
      if (!resize || resize.grip !== grip) return
      const { initial } = resize
      resize = null
      current.dimensions = initial
      layout()
      grip.classList.remove('rn-splitting')
    }
    grip.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary || resize || detaching || !begin()) return
      e.preventDefault()
      grip.setPointerCapture(e.pointerId)
      grip.classList.add('rn-splitting')
      resize = { grip, cancel, id: e.pointerId, x: e.clientX, y: e.clientY,
        initial: { ...current.dimensions }, w: slot.offsetWidth, h: slot.offsetHeight }
    })
    function drag(e) {
      if (resize?.grip !== grip || e.pointerId !== resize.id) return
      commit(key() === 'deck' ? resize.h + resize.y - e.clientY : resize.w + reverse() * (e.clientX - resize.x))
    }
    grip.addEventListener('pointermove', drag)
    grip.addEventListener('pointerup', e => {
      if (resize?.grip !== grip || resize.id !== e.pointerId) return
      drag(e)
      resize = null
      grip.classList.remove('rn-splitting')
      save()
    })
    grip.addEventListener('lostpointercapture', cancel)
    function resetSize() {
      delete current.dimensions[key()]
      apply()
    }
    grip.addEventListener('dblclick', resetSize)
    grip.addEventListener('keydown', e => {
      if (e.key === 'Home') resetSize()
      else if (key() === 'deck' && ['ArrowDown','ArrowUp'].includes(e.key))
        commit(slot.offsetHeight + (e.key === 'ArrowUp' ? 12 : -12))
      else if (key() !== 'deck' && ['ArrowRight','ArrowLeft'].includes(e.key))
        commit(slot.offsetWidth + reverse() * (e.key === 'ArrowRight' ? 12 : -12))
      else return
      e.preventDefault()
      e.stopPropagation()
      save()
    })
    return grip
  }

  tabs.onWindow((id, pin) => {
    if (!profile || !Object.hasOwn(channels, id) || floating(id) === pin) return
    if (pin) current.floating.push(id)
    else current.floating = current.floating.filter(key => key !== id)
    save()
  })
  for (const [i, id] of Object.keys(choices).entries()) {
    const [label, glyph, w, h, minW, minH] = choices[id]
    const auxiliary = Object.hasOwn(channels, id)
    const row = button(label, glyph, () => {
      if (!auxiliary) return togglePanel(id)
      if (tabs.isWindow(id)) tabs.select(id, { focus: false })
      else tabs.showWindow(id, { focus: false })
      layout()
    }, 'rn-flat')
    row.dataset.layoutPanel = id
    row.append(span('rn-push'))
    list.append(row)
    toggles[id] = row
    if (auxiliary) continue
    if (['quick', 'party', 'right', 'toolbar'].includes(id)) {
      const slot = locations[id] = box('rn-slot')
      slot.dataset.rack = id
      nodes[id].replaceWith(slot)
      slot.append(makeHandle(id), nodes[id])
      if (id !== 'toolbar') slot.append(splitter(id, slot))
    } else if (id !== 'turn') {
      const detach = button('', 'detach', () => togglePanel(id), 'rn-page-pop rn-flat', t('Вынести в отдельное окно · {label}', { label }))
      detach.dataset.detach = id
      nodes[id].prepend(detach)
    }
    const wrap = box('rn-rack rn-rack-' + id)
    floats[id] = windows.create(wrap, {
      name: id, label, caption: head(label), glyph, min: { w: minW, h: minH },
      close: () => togglePanel(id), switchDock: () => togglePanel(id), dockLabel: t('Вернуть на панель'),
      onDrop: e => onDrop(id, e),
      defaults: area => ({
        x: id === 'right' || id === 'sheet' ? area.width - w - 24 : id === 'turn' ? 28 : 18 + i * 18,
        y: id === 'quick' || id === 'turn' ? area.height - h - 24 : 10 + i * 12,
        w, h,
      }),
    })
  }
  function clear() {
    resize?.cancel()
    detaching = null
    close()
    profile = null
    for (const id of panels) dock(id)
    current = readLayout()
    layout()
  }
  function load(key) {
    if (profile !== key) {
      clear()
      profile = key
      dialogs.profile(key)
      try { current = readLayout(localStorage.getItem(storage())) } catch { /* private browsing */ }
    }
    for (const id of current.floating) {
      if (Object.hasOwn(channels, id)) tabs.showWindow(id, { focus: false, save: false })
      else float(id)
    }
    layout()
  }

  return { button: trigger, active: () => !menu.hidden || !!resize, floating,
    close() { resize?.cancel(); close() }, profile: load, clear,
    destroy() {
      clear()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('resize', positionMenu)
      dialogs.destroy()
    } }
}
