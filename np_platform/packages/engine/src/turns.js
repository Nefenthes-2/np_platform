import { requireThat } from './protocol.js'
import { teamOrder } from './teams.js'

// Порядок при равных приоритетах совпадает с исходным списком участников.
export function makeTurns(world, mode, participants, { teams, scores, descending = true } = {}) {
  const ids = new Set(world.ids)
  if (!['free', 'turns'].includes(mode) || !Array.isArray(participants) ||
      new Set(participants).size !== participants.length || participants.some(id => !ids.has(id)))
    throw new Error('Некорректный режим или состав участников')
  let order = []
  if (teams) order = teamOrder(teams, participants, scores, descending)
  else if (scores) {
    const rows = participants.map((id, i) => ({ id, score: scores[i] }))
    rows.sort((a, b) => descending ? b.score - a.score : a.score - b.score)
    order = rows.map(row => row.id)
  } else if (mode === 'turns') order = [...participants].sort((a, b) => world.priorityOf(a) - world.priorityOf(b))
  return { mode, participants: [...participants], order, current: order[0] ?? null, round: order.length ? 1 : 0 }
}

// Freeze scores before the first turn. A later buff or wound must not
// reorder this encounter on restore. Dynamic values stay in the host snapshot.
export function beginOrder(world, mode, participants, replay = false, saved) {
  const { flow, teams, initiative } = mode
  let scores
  if (initiative) {
    scores = replay ? saved : participants.map(id => world.get(id, initiative.field))
    requireThat(Array.isArray(scores) && scores.length === participants.length &&
      scores.every(Number.isFinite), 'STATE', 'Для очереди нужны значения инициативы всех участников')
  }
  const turns = makeTurns(world, flow, participants, { teams, scores, descending: initiative?.descending })
  return scores ? { turns, scores } : { turns }
}

export function startTurn(world, turns, event, map) {
  if (turns.current !== null && event) return world.emit(turns.current, event, null, map)
}

// Переходы очереди проверяются и при загрузке. Игровые эффекты выполняет
// только обработчик новой команды.
export function advance(turns, remove = false) {
  const { current, order, participants } = turns
  if (current === null) throw new Error('Нет текущего хода')
  const next = order[order.indexOf(current) + 1]
  if (remove) {
    order.splice(order.indexOf(current), 1)
    participants.splice(participants.indexOf(current), 1)
  }
  if (!order.length) turns.round = 0
  else if (!next) turns.round++
  turns.current = next ?? order[0] ?? null
  return { tick: current, start: true }
}

export function removeParticipant(turns, id) {
  if (!turns.participants.includes(id)) throw new Error('Нет такого участника')
  if (turns.current === id) return advance(turns, true)
  turns.participants = turns.participants.filter(member => member !== id)
  turns.order = turns.order.filter(member => member !== id)
  return {}
}
