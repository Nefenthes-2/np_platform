import { t } from '../locale.js'
import { box, button, el, head, icon, span } from './widgets.js'

function targetKind(action) {
  if (action.input?.kind === 'entity') return t('Выберите цель')
  if (action.input?.movement) return t('Выберите клетку или перетащите фишку')
  if (action.input?.kind === 'cell') return action.input.area ? t('Укажите центр области') : t('Выберите клетку')
  const params = Object.values(action.params)
  if (params.some(type => /^Set</u.test(type))) return t('Выберите несколько целей')
  if (params.length) return t('Укажите параметры')
}

// The description is composed only from the same public offer as the button.
// In particular we don't check a speculative action just to show a price.
export function actionDescriptions(windows, blocked) {
  const panel = box('rn-description')
  const caption = head('')
  const content = box('rn-description-content')
  const pin = button('', 'pin', () => pinned ? hide(true) : keep(), 'rn-flat', t('Закрепить описание'))
  const frame = windows.create(panel, { name: 'description', glyph: 'book', label: t('Описание действия'),
    caption, tools: [pin], close: () => hide(true), min: { w: 226, h: 116 }, defaults: near,
    onDrag: () => keep(false) })
  panel.insertBefore(content, panel.lastElementChild)
  let anchor, pinned, timer, pending, shown, returningFocus
  const offers = new Map()

  function near(area) {
    const rect = anchor.getBoundingClientRect()
    const w = Math.min(318, area.width - 12)
    panel.style.width = w + 'px'
    const h = Math.min(382, Math.ceil(content.scrollHeight + 48))
    const right = rect.right - area.left + 6
    const left = rect.left - area.left - w - 6
    let x = right + w <= area.width ? right : left
    let y = rect.top - area.top - 5
    if (x < 0) {
      x = (area.width - w) / 2
      y += rect.top - area.top > area.height / 2 ? -h : rect.height + 10
    }
    return { x, y, w, h }
  }
  function stop() {
    clearTimeout(timer)
    pending = null
  }
  function hide(focus = false) {
    stop()
    const source = anchor
    pinned = shown = anchor = null
    frame.hide()
    if (focus && source?.isConnected && !source.disabled) {
      returningFocus = true
      try { source.focus({ preventScroll: true }) } finally { returningFocus = false }
    }
  }
  function keep(focus = true) {
    stop()
    pinned = true
    frame.raise()
    pin.setAttribute('aria-pressed', 'true')
    pin.title = t('Открепить и закрыть')
    pin.setAttribute('aria-label', pin.title)
    panel.classList.add('rn-pinned')
    if (focus) frame.handle.focus({ preventScroll: true })
  }
  function defer() {
    stop()
    if (!pinned) timer = setTimeout(() => hide(), 190)
  }
  function paint({ action, actor, glyph, names, source, reason }) {
    const target = targetKind(action)
    const scroll = content.scrollTop
    caption.replaceChildren(icon(glyph, 20), span('', action.label))
    content.replaceChildren(
      box('rn-description-who', span('', actor.label), source && span('rn-muted', ' · ' + source),
        names && el('kbd', '', names)),
      ...(action.hint ? [el('p', '', action.hint)] : []),
      ...(target ? [box('rn-description-target', icon('aim', 15), target)] : []),
      ...(reason ? [el('p', 'rn-negative', reason)] : []))
    content.scrollTop = scroll
  }
  function show(offer, b, fixed) {
    stop()
    if (blocked() || !b.isConnected || (pinned && !fixed)) return
    const changed = shown !== offer.key
    shown = offer.key
    anchor = b
    panel.classList.remove('rn-pinned')
    pin.setAttribute('aria-pressed', 'false')
    pin.title = t('Закрепить описание')
    pin.setAttribute('aria-label', pin.title)
    paint(offer)
    frame.show()
    if (changed) content.scrollTop = 0
    if (fixed) keep()
  }
  function bind(offer, ...buttons) {
    offer.key = JSON.stringify([offer.actor.id, offer.action.name, offer.action.via?.source])
    offers.set(offer.key, { offer, buttons })
    for (const b of buttons) {
      const preview = delay => {
        if (pinned) return
        stop()
        pending = b
        timer = setTimeout(() => { if (pending === b) show(offer, b, false) }, delay)
      }
      b.setAttribute('aria-label', offer.action.label)
      b.setAttribute('aria-description', [offer.actor.label, offer.names, offer.source, offer.action.hint, offer.reason].filter(Boolean).join(' · '))
      b.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') preview(230) })
      b.addEventListener('pointerleave', defer)
      b.addEventListener('focus', () => { if (!returningFocus && b.matches(':focus-visible') && anchor !== b) preview(100) })
      b.addEventListener('blur', defer)
      b.addEventListener('contextmenu', event => {
        event.preventDefault()
        show(offer, b, true)
      })
    }
    const info = button('', 'info', () => show(offer, info, true), 'rn-flat rn-info', null)
    info.setAttribute('aria-label', t('Описание · {action}', { action: offer.action.label }))
    info.setAttribute('aria-haspopup', 'dialog')
    info.dataset.describe = offer.action.name
    buttons.push(info)
    return info
  }

  panel.addEventListener('pointerenter', stop)
  panel.addEventListener('pointerleave', defer)
  panel.addEventListener('focusin', stop)
  return {
    bind, hide, visible: () => !panel.hidden,
    begin() { offers.clear(); stop() },
    refresh() {
      if (panel.hidden) return
      const next = offers.get(shown)
      if (!next) return hide()
      if (blocked() && !pinned) return hide()
      const index = anchor?.classList.contains('rn-info') ? 2 : anchor?.classList.contains('rn-shortcut') ? 0 : 1
      anchor = next.buttons[index]
      if (!pinned && !anchor.matches(':hover,:focus-visible') && !panel.matches(':hover')) return hide()
      paint(next.offer)
      frame.layout()
    },
    dismiss: () => { if (!pinned) hide() },
  }
}
