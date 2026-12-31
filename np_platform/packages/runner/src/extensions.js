import { exchangeSummary, unavailable, paused } from './exchange.js'
import { intermissionDenial, presenceOp } from './presence.js'

// Только процесс стола создаёт контекст. Владелец и ведущий могут быть
// разными даже тогда, когда команда пришла от локального интерфейса.
export function seatOf({ id, name }, host, gm, sessionId) {
  return Object.freeze({ id, name, host, gm, sessionId })
}

export function observers(extensions, warn, music, presence) {
  let depth = 0, generation = 0
  function observe(call, fallback) {
    depth++
    try { return call() }
    catch {
      warn()
      return fallback
    }
    finally { depth-- }
  }

  return {
    // Например, reset() может вызвать clear(), а тот — refreshExtras().
    // Новый вид будет опубликован после смены роли, без промежуточного кадра.
    get busy() { return depth > 0 },
    get generation() { return generation },
    get hasSummary() { return typeof extensions.summary === 'function' || !!music?.active },
    canHost: () => observe(() => extensions.canHost?.() === true, false),
    frozen: () => observe(() => extensions.frozen?.() === true, true),
    reset() {
      generation++
      music?.reset()
      observe(() => extensions.reset?.())
    },
    disconnect(id) {
      music?.disconnect(id)
      observe(() => extensions.disconnect?.(id))
    },
    summary(seat, view) {
      if (!this.hasSummary || depth) return null
      return observe(() => {
        const extra = extensions.summary?.(seat, view)
        const mix = music?.summary(seat, view)
        return exchangeSummary(mix ? { ...extra, music: mix } : extra)
      }, null)
    },
    exchange(seat, op, payload) {
      if (presenceOp(op)) {
        if (this.frozen()) throw Object.assign(Error(paused().message), { code: 'PAUSED', expose: true })
        return presence.exchange(seat, op, payload)
      }
      if (music && /^(?:upload|music)\./.test(op)) return music.exchange(seat, op, payload)
      if (typeof extensions.exchange !== 'function') throw unavailable()
      return extensions.exchange(seat, op, payload)
    },
    dispatch(engine, seat, cmd) {
      if (presence?.active) return intermissionDenial()
      const notify = typeof extensions.accepted === 'function'
      const before = notify && seat.gm && cmd.kind === 'set' ? engine.view('gm') : undefined
      const result = engine.dispatch(seat.gm ? 'gm' : seat.id, cmd)
      if (result.ok && !result.duplicate) {
        presence?.committed(engine, seat, result)
        music?.invalidate()
      }
      if (notify && result.ok && !result.duplicate)
        observe(() => extensions.accepted(seat, cmd, result, before))
      return result
    },
  }
}
