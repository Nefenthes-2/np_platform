// Порядок при равных приоритетах совпадает с исходным списком участников.
export function makeTurns(world, mode, participants) {
  const ids = new Set(world.ids)
  if (!['free', 'turns'].includes(mode) || !Array.isArray(participants) ||
      new Set(participants).size !== participants.length || participants.some(id => !ids.has(id)))
    throw new Error('Некорректный режим или состав участников')
  const order = mode === 'free' ? [] : [...participants].sort((a, b) => world.priorityOf(a) - world.priorityOf(b))
  return { mode, participants: [...participants], order, current: order[0] ?? null, round: order.length ? 1 : 0 }
}

export function startTurn(world, turns, event) {
  if (turns.current !== null && event) return world.emit(turns.current, event)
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
