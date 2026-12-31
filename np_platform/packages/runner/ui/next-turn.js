import { t } from '../locale.js'
import { box, icon, span } from './widgets.js'

const preference = profile => 'np.runner.nearTurn.v1.' + profile
const seen = 'np.runner.turnCue.v1'

// Never infer a successor from turns.order, which can be a filtered list.
// Updates to chat, dice, the map and the current character do not make a new turn.
export function approach(status) {
  const view = status?.view
  if (view?.role !== 'player' || view.turns.mode !== 'turns' || status.practiceResult) return
  const next = view.nextTurn && view.entities[view.nextTurn]
  const current = view.turns.current && view.entities[view.turns.current]
  if (!current || current.anonymous || current.controlled || !next?.controlled || next.anonymous) return
  return {
    actor: next,
    ticket: JSON.stringify([view.sessionId, view.scene, view.mode?.id, view.turns.round, current.id, next.id]),
  }
}

export function turnPreference(profile, store) {
  try { return (store ?? localStorage).getItem(preference(profile)) !== 'off' }
  catch { return true }
}

// Session-only receipt for the public turn, so refreshing the same tab cannot
// replay the notification. No invitation, address or game data is persisted.
export function cueHistory(store) {
  let last
  try { last = (store ?? sessionStorage).getItem(seen) } catch { /* memory only */ }
  return ticket => {
    if (last === ticket) return false
    last = ticket
    try {
      if (ticket === null) (store ?? sessionStorage).removeItem(seen)
      else (store ?? sessionStorage).setItem(seen, ticket)
    } catch { /* memory only */ }
    return true
  }
}

export function nextTurn(stage, report) {
  const message = span(''), notice = box('rn-next-turn', icon('next', 16), message)
  notice.setAttribute('role', 'status')
  notice.hidden = true
  stage.append(notice)
  const fresh = cueHistory()
  const preferences = new Map()
  let profile, status, active, timer

  function clear() {
    clearTimeout(timer)
    message.textContent = ''
    notice.hidden = true
    active = undefined
  }

  const enabled = () => preferences.get(profile) ?? true
  function update(next, key) {
    status = next
    if (profile !== key) {
      clear()
      profile = key
      if (key && !preferences.has(key)) preferences.set(key, turnPreference(key))
    }
    // A subsequent battle may begin with the same actors and round number.
    // A missing hint during a break, a reconnect or a fog change is not a reset.
    if (next.view?.turns.mode === 'free') fresh(null)
    const turn = approach(next)
    if (!turn || !enabled() || next.view.paused || next.intermission || document.hidden) return clear()
    if (turn.ticket !== active) clear()
    if (!fresh(turn.ticket)) return
    active = turn.ticket
    notice.hidden = false
    message.textContent = t('Вы следующие · {hero}', { hero: turn.actor.label })
    timer = setTimeout(clear, 5000)
  }

  function enable(on) {
    preferences.set(profile, on)
    try {
      if (on) localStorage.removeItem(preference(profile))
      else localStorage.setItem(preference(profile), 'off')
    } catch { report(t('Уведомления настроены только до закрытия окна.')) }
    update(status, profile)
  }
  const refresh = () => { if (status) update(status, profile) }
  document.addEventListener('visibilitychange', refresh)
  return { update, enabled, enable, destroy() {
    document.removeEventListener('visibilitychange', refresh)
    clear()
    notice.remove()
  } }
}
