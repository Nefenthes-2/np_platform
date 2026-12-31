import { t } from '../locale.js'
import { box, button, head, input, el, note, span } from './widgets.js'

const names = {
  image: 'Подложка карты', terrain: 'Рельеф', zones: 'Оформление зон',
  grid: 'Сетка', labels: 'Подписи и отметки', fog: 'Затемнение тумана', ink: 'Рисунки', notes: 'Мои заметки',
}
const storageKey = profile => 'np.runner.mapLayers.v1.' + profile
const options = Object.keys(names)

// Only explicit opt-outs are stored. New display layers start visible.
// This preference must never transform an Engine view or any game command.
export function readLayers(profile, storage) {
  try {
    const source = JSON.parse((storage ?? window.localStorage).getItem(storageKey(profile)))
    if (Array.isArray(source)) return new Set(options.filter(key => source.includes(key)))
  } catch { /* use the default on storage failure */ }
  return new Set()
}

export function saveLayers(profile, hidden, storage) {
  try {
    const store = storage ?? window.localStorage
    const list = options.filter(key => hidden.has(key))
    if (list.length) store.setItem(storageKey(profile), JSON.stringify(list))
    else store.removeItem(storageKey(profile))
    return true
  } catch { return false }
}

export function mapLayers({ screen, anchor, board, start, beforeHide, report }) {
  const title = t('Слои карты')
  const profiles = new Map(), checks = new Map()
  const handlers = new AbortController()
  let profile, sessionId, hidden
  const restore = button(t('Показать все слои'), 'undo', () => {
    hidden.clear()
    apply(true)
  }, 'rn-flat')
  const pop = box('rn-layer-picker',
    box('rn-line', head(title), button('', 'close', () => close(true), 'rn-push rn-flat', t('Закрыть (Esc)'))))
  pop.hidden = true
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', title)
  anchor.setAttribute('aria-haspopup', 'dialog')
  anchor.setAttribute('aria-expanded', 'false')
  for (const key of options) {
    const check = input('', 'checkbox')
    checks.set(key, check)
    check.dataset.mapLayer = key
    check.addEventListener('change', () => {
      if (check.checked) hidden.delete(key)
      else {
        beforeHide(key)
        hidden.add(key)
      }
      apply(true)
    })
    pop.append(el('label', 'rn-layer-option', check, span('', t(names[key]))))
  }
  restore.dataset.layersReset = ''
  pop.append(note(t('Только на этом устройстве. Неизведанные клетки останутся закрыты.')), restore)
  screen.append(pop)

  function apply(save) {
    profiles.set(profile, hidden)
    for (const [key, box] of checks) box.checked = !hidden.has(key)
    anchor.classList.toggle('rn-layers-changed', !!hidden.size)
    const hint = hidden.size ? t('Слои карты · скрыто {n}', { n: hidden.size }) : title
    anchor.setAttribute('aria-label', hint)
    anchor.dataset.npHint = hint
    board.layers(hidden, save)
    if (save && !saveLayers(profile, hidden))
      report(t('Настройка действует до закрытия окна. Сохранить её на устройстве не удалось.'))
  }

  function place() {
    if (pop.hidden) return
    const frame = screen.getBoundingClientRect(), pos = anchor.getBoundingClientRect()
    if (!pos.width || !frame.width) return close()
    const scale = screen.offsetWidth / frame.width
    const x = (pos.right - frame.left) * scale - pop.offsetWidth
    const y = (pos.top - frame.top) * scale - pop.offsetHeight - 5
    pop.style.left = Math.max(6, Math.min(x, screen.offsetWidth - pop.offsetWidth - 6)) + 'px'
    pop.style.top = Math.max(6, y) + 'px'
  }

  function close(focus = false) {
    if (pop.hidden) return
    pop.hidden = true
    anchor.setAttribute('aria-expanded', 'false')
    if (focus && !anchor.hidden) anchor.focus({ preventScroll: true })
  }

  function toggle() {
    if (!pop.hidden) return close(true)
    if (!hidden || !start()) return
    pop.hidden = false
    anchor.setAttribute('aria-expanded', 'true')
    place()
    checks.get('image').focus({ preventScroll: true })
  }

  const outside = event => {
    if (!pop.hidden && !pop.contains(event.target) && !anchor.contains(event.target)) close()
  }
  const opts = { capture: true, signal: handlers.signal }
  document.addEventListener('pointerdown', outside, opts)
  document.addEventListener('focusin', outside, opts)
  window.addEventListener('resize', place, opts)
  const size = new ResizeObserver(place)
  size.observe(screen)
  anchor.addEventListener('click', toggle, { signal: handlers.signal })
  return {
    active: () => !pop.hidden, close,
    update(key, view) {
      if (!view?.map || profile !== key || sessionId !== view.sessionId) close()
      anchor.hidden = !view?.map
      sessionId = view?.sessionId
      if (key == null || profile === key) return
      profile = key
      hidden = profiles.get(key) ?? readLayers(key)
      apply(false)
    },
    reveal(key) {
      if (hidden?.delete(key)) apply(true)
    },
    destroy() { size.disconnect(); handlers.abort(); pop.remove() },
  }
}
