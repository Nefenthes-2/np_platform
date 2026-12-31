// A display preference belongs to this editor, never to the project or a board.
import { lineIcon } from '../shared/game-symbols.js'
import { box, button, el, heading, hint, mini, toggle } from './ui.js'

const storageKey = 'np.maker.mapLayers.v1'
const opacityKey = 'np.maker.gridOpacity.v1'

export function readGridOpacity(storage) {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(opacityKey)
    if (typeof raw === 'string' && /^(?:[0-9]|[1-9][0-9]|100)$/.test(raw)) return Number(raw)
  } catch { /* Local preferences may be disabled. */ }
  return 100
}

export function saveGridOpacity(value, storage) {
  if (!Number.isInteger(value) || value < 0 || value > 100) return false
  try {
    const store = storage ?? globalThis.localStorage
    if (value === 100) store.removeItem(opacityKey)
    else store.setItem(opacityKey, String(value))
    return true
  } catch { return false }
}

const names = {
  image: ['Подложка карты', 'Map image'],
  terrain: ['Рельеф', 'Terrain'],
  zones: ['Оформление зон', 'Zone appearance'],
  grid: ['Сетка', 'Grid'],
  coordinates: ['Координаты', 'Coordinates'],
  labels: ['Обозначения', 'Labels and markers'],
  fog: ['Затемнение тумана', 'Fog shading'],
}
const keys = Object.keys(names)
const english = () => document.documentElement.lang.startsWith('en')
const title = () => english() ? 'Map layers' : 'Слои карты'
export const outOfSight = () => english() ? 'Out of sight' : 'Вне обзора'

export function readMapLayers(storage) {
  try {
    const raw = JSON.parse((storage ?? globalThis.localStorage).getItem(storageKey))
    if (Array.isArray(raw)) return new Set(keys.filter(key => raw.includes(key)))
  } catch { /* Missing or disabled storage starts with all layers visible. */ }
  return new Set()
}

export function saveMapLayers(hidden, storage) {
  try {
    const store = storage ?? globalThis.localStorage
    const list = keys.filter(key => hidden.has(key))
    if (list.length) store.setItem(storageKey, JSON.stringify(list))
    else store.removeItem(storageKey)
    return true
  } catch { return false }
}

export function mapDisplay(hidden) {
  return Object.fromEntries(keys.map(key => [key, !hidden?.has(key)]))
}

const opener = '[data-maker="map-layers"]'
const panel = 'dialog.mk-map-layers'

export function mapLayersButton(ctx, unitCost) {
  const hidden = ctx.state.hiddenMapLayers
  const b = mini('', '', () => openLayers(ctx), 'mk-layer-toggle')
  b.append(lineIcon('M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5', 19))
  b.dataset.maker = 'map-layers'
  b.setAttribute('translate', 'no')
  b.setAttribute('aria-haspopup', 'dialog')
  b.setAttribute('aria-expanded', !!ctx.root.querySelector(panel + '[open]'))
  if (hidden.size) b.dataset.hiddenCount = hidden.size
  unitCost.disabled = hidden.has('labels')
  function refresh() {
    const count = hidden.size ? (english() ? ' · hidden ' : ' · скрыто ') + hidden.size : ''
    b.dataset.npHint = title() + count
    b.setAttribute('aria-label', b.dataset.npHint)
    if (unitCost.disabled) unitCost.dataset.npHint = english() ?
      'Turn on labels in Map layers first.' : 'Сначала включите обозначения в слоях карты.'
  }
  refresh()
  const language = new MutationObserver(refresh)
  language.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  ctx.dispose.push(() => language.disconnect())
  return b
}

function openLayers(ctx) {
  if (ctx.root.querySelector('dialog[open]')) return
  const hidden = new Set(ctx.state.hiddenMapLayers)
  const modal = el('dialog', 'mk-dialog mk-map-layers')
  modal.setAttribute('translate', 'no')
  const anchor = () => ctx.root.querySelector(opener)
  const close = mini('', 'close', () => modal.close())
  const header = heading('', close)
  const note = hint(''), alert = hint('')
  alert.setAttribute('role', 'status')
  const range = el('input')
  range.type = 'range'
  range.min = 0
  range.max = 100
  range.value = ctx.state.gridOpacity
  range.dataset.gridOpacity = ''
  const caption = el('span'), percent = el('output'), opacity = el('label', 'mk-grid-opacity')
  opacity.append(caption, percent, range)
  range.oninput = () => {
    ctx.state.gridOpacity = range.valueAsNumber
    ctx.board?.setGridOpacity(ctx.state.gridOpacity)
    updateOpacity()
  }
  range.onchange = () => {
    stored = saveGridOpacity(ctx.state.gridOpacity) && stored
    words()
    place()
  }
  const reset = button('', 'undo', () => {
    hidden.clear()
    range.value = ctx.state.gridOpacity = 100
    apply()
  }, 'mk-subtle')
  function updateOpacity() {
    range.disabled = hidden.has('grid')
    range.setAttribute('aria-valuetext', range.value + '%')
    percent.value = range.value + '%'
  }
  const checks = new Map()
  for (const key of keys) {
    const { node, control } = toggle(' ', !hidden.has(key))
    control.dataset.mapLayer = key
    control.onchange = () => {
      if (control.checked) hidden.delete(key)
      else hidden.add(key)
      apply()
    }
    checks.set(key, node)
  }
  const label = el('span')
  reset.append(label)
  reset.dataset.layersReset = ''
  modal.append(header, box('mk-layer-options', ...checks.values()), note, alert, reset)
  checks.get('grid').after(opacity)
  let stored = true
  function words() {
    const en = english()
    header.querySelector('h2').textContent = title()
    caption.textContent = en ? 'Grid opacity' : 'Непрозрачность сетки'
    range.setAttribute('aria-label', caption.textContent)
    updateOpacity()
    modal.setAttribute('aria-label', title())
    close.dataset.npHint = en ? 'Close (Esc)' : 'Закрыть (Esc)'
    close.setAttribute('aria-label', close.dataset.npHint)
    for (const [key, node] of checks) node.lastChild.data = names[key][en ? 1 : 0]
    note.textContent = en ? 'Only on this device. Hidden cells stay hidden in sight preview.' :
      'Только на этом устройстве. В обзоре от фигуры закрытые клетки останутся скрыты.'
    alert.textContent = stored ? '' : en ? 'Changes will only last for this session.' :
      'Настройки действуют только до закрытия проекта.'
    label.textContent = en ? 'Show all layers' : 'Показать все слои'
  }
  function place() {
    const b = anchor()
    if (!b) return modal.close()
    const { left, bottom } = b.getBoundingClientRect()
    modal.style.left = Math.max(8, Math.min(left, innerWidth - modal.offsetWidth - 8)) + 'px'
    modal.style.top = Math.max(8, Math.min(bottom + 5, innerHeight - modal.offsetHeight - 8)) + 'px'
  }
  function apply() {
    for (const [key, node] of checks) node.querySelector('input').checked = !hidden.has(key)
    stored = saveMapLayers(hidden) && saveGridOpacity(ctx.state.gridOpacity)
    words()
    // Like the mini-map switch, update only view state. Keep the dialog,
    // keyboard focus, active tool, selection and camera across a redraw.
    ctx.go({ hiddenMapLayers: new Set(hidden) })
    place()
  }
  const observer = new MutationObserver(() => { words(); place() })
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  window.addEventListener('resize', place)
  modal.onclick = event => {
    if (event.target !== modal) return
    const { left, right, top, bottom } = modal.getBoundingClientRect()
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) modal.close()
  }
  modal.onclose = () => {
    window.removeEventListener('resize', place)
    observer.disconnect()
    modal.remove()
    const b = anchor()
    b?.setAttribute('aria-expanded', 'false')
    b?.focus({ preventScroll: true })
  }
  words()
  anchor().setAttribute('aria-expanded', 'true')
  ctx.root.append(modal)
  modal.showModal()
  place()
  modal.querySelector('input').focus({ preventScroll: true })
}
