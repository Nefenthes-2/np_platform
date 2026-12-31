import { randomUUID } from 'node:crypto'
import { sketchBoard } from './sketches.js'

// These commands belong to the live table. Nothing here enters Engine, the
// project, the save file or the journal. Only the server chooses an audience.
export const presenceVersion = 1
export const presenceOp = op => op === 'room.ping' || op === 'room.away' || op === 'room.break'
export const intermissionDenial = () => ({
  ok: false, code: 'INTERMISSION', message: 'Идёт перерыв. Дождитесь продолжения игры.',
})
const lifetime = 4000
const refuse = (code, message) => { throw Object.assign(Error(message), { code, expose: true }) }
const invalid = () => refuse('INVALID', 'Проверьте параметры команды комнаты.')
const limited = () => refuse('LIMIT', 'Слишком часто. Повторите через секунду.')
const unavailable = () => refuse('UNAVAILABLE', 'Выберите видимую клетку текущей карты.')
const only = (data, keys) => Object.keys(data).every(key => keys.includes(key))

export function canPing(view) {
  return !!view?.map && (view.role === 'gm' ||
    Object.values(view.entities).some(e => e.position && e.assigned && !e.anonymous))
}

// A remembered tile (1) may be walkable, but is not in current sight (2).
// The room keeps immutable row strings rather than whole player views.
function projection(view, inkSlot) {
  const { map } = view
  return {
    sessionId: view.sessionId, revision: view.revision, role: view.role, inkSlot,
    board: map && sketchBoard(view), width: map?.tiles[0]?.length ?? 0, height: map?.tiles.length ?? 0,
    rows: map?.fog ? map.fog.rows.slice() : null, allowed: canPing(view),
  }
}

function visible(scope, { board, x, y }) {
  return !!scope && typeof board === 'string' && board === scope.board &&
    Number.isSafeInteger(x) && x >= 0 && x < scope.width &&
    Number.isSafeInteger(y) && y >= 0 && y < scope.height &&
    (!scope.rows || (scope.allowed && scope.rows[y]?.[x] === '2'))
}

export function createPresence(notify) {
  const views = new Map(), signals = new Map(), away = new Set()
  const sent = new Map(), recent = []
  let intermission = null, timer

  function schedule() {
    clearTimeout(timer)
    if (!signals.size) return
    const next = Math.min(...Array.from(signals.values(), s => s.ping.expiresAt))
    timer = setTimeout(expire, Math.max(0, next - Date.now()))
    timer.unref()
  }

  function expire() {
    const changed = new Set(), now = Date.now()
    for (const [from, { ping, audience }] of signals) {
      if (ping.expiresAt > now) continue
      signals.delete(from)
      for (const id of audience) changed.add(id)
    }
    schedule()
    if (changed.size) notify(changed)
  }

  function observe(id, view, inkSlot) {
    const last = views.get(id)
    if (last && last.sessionId === view.sessionId && last.revision === view.revision && last.role === view.role) return
    const scope = projection(view, inkSlot)
    views.set(id, scope)
    // A grant, a fresh line of sight or a return to the same board never
    // restores an old signal. Remove access, never add it after creation.
    const revoked = last?.allowed && !scope.allowed
    for (const [from, { ping, audience }] of signals) {
      if (revoked || !visible(scope, ping)) {
        if (from === id) signals.delete(from)
        else audience.delete(id)
      }
    }
  }

  // Verify authors before publishing even the first recipient's new frame.
  // Recipient permissions are checked as their normal state frames are built.
  function committed(engine, seat, result) {
    for (const from of signals.keys()) {
      const scope = views.get(from)
      const view = from === seat.id ? result.view : engine.view(scope.role === 'gm' ? 'gm' : from)
      observe(from, view, scope.inkSlot)
    }
  }

  function signal(seat, data) {
    if (!only(data, ['board', 'x', 'y'])) invalid()
    const source = views.get(seat.id)
    if (source?.sessionId !== seat.sessionId || !source.allowed)
      refuse('FORBIDDEN', 'Для сигнала нужен свой персонаж на карте.')
    if (!visible(source, data)) unavailable()
    const now = Date.now()
    while (recent.length && recent[0] <= now - 1000) recent.shift()
    if (recent.length >= 12 || now - (sent.get(seat.id) ?? -Infinity) < 800) limited()
    recent.push(now)
    sent.set(seat.id, now)
    const audience = new Set()
    for (const [id, scope] of views) {
      if (scope.sessionId === seat.sessionId && visible(scope, data)) audience.add(id)
    }
    const ping = {
      id: randomUUID(), from: seat.id, name: seat.name, inkSlot: source.inkSlot,
      board: data.board, x: data.x, y: data.y, expiresAt: now + lifetime,
    }
    const prior = signals.get(seat.id)
    signals.set(seat.id, { ping, audience })
    schedule()
    notify(new Set([...(prior?.audience ?? []), ...audience]))
  }

  function exchange(seat, op, data) {
    if (op === 'room.ping') signal(seat, data)
    else if (op === 'room.away') {
      if (!only(data, ['away']) || typeof data.away !== 'boolean') invalid()
      if (away.has(seat.id) !== data.away) {
        if (data.away) away.add(seat.id)
        else away.delete(seat.id)
        notify()
      }
    } else if (op === 'room.break') {
      if (!seat.gm) refuse('FORBIDDEN', 'Перерывом управляет ведущий.')
      if (!only(data, ['active', 'text']) || typeof data.active !== 'boolean' ||
          (Object.hasOwn(data, 'text') && typeof data.text !== 'string')) invalid()
      const text = (data.text ?? '').trim()
      if (text.length > 240 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text))
        refuse('INVALID', 'Сообщение о перерыве должно быть одной строкой до 240 символов.')
      if (data.active ? intermission?.text !== text || intermission.from !== seat.id : intermission) {
        intermission = data.active ? { from: seat.id, name: seat.name, text, since: Date.now() } : null
        notify()
      }
    } else invalid()
    return { ok: true }
  }

  function frame(id, view, inkSlot = 0) {
    if (view) observe(id, view, inkSlot)
    const now = Date.now(), pings = []
    for (const { ping, audience } of signals.values())
      if (ping.expiresAt > now && audience.has(id)) pings.push({ ...ping })
    return { now, revision: views.get(id)?.revision, pings, intermission: intermission && { ...intermission }, away: [...away] }
  }

  function disconnect(id, leave) {
    views.delete(id)
    signals.delete(id)
    for (const { audience } of signals.values()) audience.delete(id)
    if (leave) {
      sent.delete(id)
      away.delete(id)
    }
    schedule()
  }

  function rotate(before, after) {
    clearTimeout(timer)
    signals.clear()
    views.clear()
    if (before && before !== after) {
      // The physical owner's initial 'gm' seat becomes a normal UUID.
      if (away.delete(before)) away.add(after)
      if (intermission?.from === before) intermission.from = after
      if (sent.has(before)) sent.set(after, sent.get(before))
      sent.delete(before)
    }
  }

  function reset() {
    rotate()
    intermission = null
    recent.length = 0
    away.clear()
    sent.clear()
  }

  return { frame, exchange, committed, rotate, disconnect, reset, get active() { return !!intermission } }
}

// Expiry is local to the display. A wall clock offset between two machines
// must not extend a four-second marker. Later packets never renew the same id.
export function receivePresence(frame, view, prior) {
  if (!frame || frame.revision !== view.revision || !Number.isSafeInteger(frame.now) ||
      !Array.isArray(frame.pings) || !Array.isArray(frame.away)) return null
  const pings = [], now = Date.now()
  if (frame.pings.length && frame.pings.length <= 25) {
    const scope = projection(view)
    for (const ping of frame.pings) {
      if (!ping || !visible(scope, ping) || typeof ping.id !== 'string' || typeof ping.from !== 'string' ||
          typeof ping.name !== 'string' || !Number.isSafeInteger(ping.expiresAt)) continue
      const old = prior?.pings.find(item => item.id === ping.id)
      const expiresAt = Math.min(old?.expiresAt ?? Infinity, now + Math.min(lifetime, ping.expiresAt - frame.now))
      if (expiresAt > now) pings.push({ ...ping, expiresAt })
    }
  }
  return { pings, intermission: frame.intermission ?? null, away: frame.away }
}

export function roomStatus(connection, view, members, presence, latencyMs = null) {
  const away = new Set(presence?.away), now = Date.now()
  return {
    members: members.map(p => ({ ...p, away: away.has(p.id) })),
    pings: presence?.pings.filter(p => p.expiresAt > now) ?? [],
    intermission: presence?.intermission ?? null,
    diagnostics: {
      connection, sessionId: view?.sessionId ?? null, revision: view?.revision ?? null, latencyMs,
      presence: !!presence, canPing: !!presence && canPing(view),
    },
  }
}
