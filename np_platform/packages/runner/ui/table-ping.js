import { cellCenter } from '../../engine/grid.js'
import { sketchBoard } from '../src/sketches.js'
import { t } from '../locale.js'
import { box, icon, span } from './widgets.js'

function visible(view, cell) {
  const { x, y } = cell ?? {}, map = view?.map
  return !!map && Number.isSafeInteger(x) && Number.isSafeInteger(y) &&
    map.tiles[y]?.[x] != null && (!map.fog || map.fog.rows[y]?.[x] === '2')
}

// Only use signals already addressed to this seat. Expiry is independent of
// the next sync or redraw. A repeated frame cannot restart the pulse.
export function tablePings({ stage, board, status, api, report }) {
  const colors = ['#7df1e1', '#ffc069', '#b8ccff', '#ff99bb', '#b8ef86', '#ddb2ff']
  const plane = box('rn-ping-layer'), feed = box('rn-ping-feed')
  plane.setAttribute('aria-hidden', 'true')
  feed.setAttribute('role', 'status')
  feed.setAttribute('aria-relevant', 'additions')
  stage.append(feed)
  const showing = new Map()
  let disposed = false

  const can = cell => !!api.exchange && status().diagnostics?.canPing && visible(status().view, cell)
  async function send(cell) {
    const { view, me } = status()
    if (!can(cell)) return report(t(status().diagnostics?.canPing
      ? 'Выберите видимую клетку текущей карты.' : 'Для сигнала нужен свой персонаж на карте.'))
    const { x, y } = cell
    try {
      const result = await api.exchange('room.ping', { board: sketchBoard(view), x, y }, view.sessionId)
      if (!result?.ok) throw Error(result?.message || 'Не удалось показать клетку.')
    } catch (error) {
      if (!disposed && status().me === me && status().view?.sessionId === view.sessionId)
        report(t(error.message || 'Не удалось показать клетку.'), true)
    }
  }

  function remove(id) {
    const entry = showing.get(id)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.pin.remove()
    entry.label.remove()
    showing.delete(id)
    if (!showing.size) plane.remove()
  }

  function update({ view, pings = [] }) {
    const now = Date.now()
    const live = pings.filter(p => p.expiresAt > now && visible(view, p) && p.board === sketchBoard(view))
    for (const id of showing.keys()) if (!live.some(p => p.id === id)) remove(id)
    if (!live.length) return
    if (plane.parentNode !== board) board.append(plane)
    for (const { id, name, x, y, inkSlot, expiresAt } of live) {
      if (showing.has(id)) continue
      const center = cellCenter(view.map, { x, y })
      const pin = box('rn-ping-pin'), color = colors[inkSlot % colors.length] ?? colors[0]
      pin.dataset.ping = x + ',' + y
      pin.style.left = 'calc(var(--rn-unit) * ' + center.x + ')'
      pin.style.top = 'calc(var(--rn-unit) * ' + center.y + ')'
      pin.style.setProperty('--ping', color)
      const label = box('rn-ping-caption', icon('aim', 16), span('', name), span('', '(' + x + ', ' + y + ')'))
      label.style.setProperty('--ping', color)
      plane.append(pin)
      feed.append(label)
      const timer = setTimeout(() => remove(id), Math.min(4000, expiresAt - now))
      showing.set(id, { pin, label, timer })
    }
  }

  return { can, send, update, destroy() {
    disposed = true
    for (const id of showing.keys()) remove(id)
    feed.remove()
  } }
}
