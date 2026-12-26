import { counter, record, requireThat, token } from './protocol.js'
import { modeId } from './modes.js'

const maxEvents = 128

export function configureTimers(build, schema) {
  const timers = build.scene.timers
  if (timers === undefined) return []
  requireThat(Array.isArray(timers) && timers.length <= 64, 'TIME', 'Допустимо до 64 таймеров')
  return timers.map(timer => {
    requireThat(record(timer) && token(timer.id) && Object.hasOwn(build.script.entities, timer.id) &&
      token(timer.event) && counter(timer.every) && timer.every > 0, 'TIME', 'Проверьте цель, событие и интервал')
    const { id, event, every } = timer
    const type = schema.types[build.script.entities[id].type]
    requireThat(Object.values(type.triggers).some(t => t.event === event), 'TIME', 'У объекта нет обработчика события «' + event + '»')
    if (timer.modes === undefined) return { id, event, every }
    requireThat(Array.isArray(timer.modes) && timer.modes.length > 0 &&
      timer.modes.every(m => build.modes.has(modeId(m))), 'TIME', 'Укажите режимы таймера')
    const modes = timer.modes.map(modeId)
    requireThat(new Set(modes).size === modes.length, 'TIME', 'Режим таймера повторяется')
    return { id, event, every, modes }
  })
}

// Only boundaries in (previous, next] count. Sorting is stable, so simultaneous
// handlers run in the author's order. Runtime depends on firings, not elapsed time.
export function moveClock(timers, state, amount) {
  const previous = state.time
  const next = previous + amount
  requireThat(counter(amount) && amount > 0 && counter(next), 'TIME', 'Проверьте шаг времени')
  requireThat(!state.paused || !timers.length, 'PAUSED', 'Продолжите игру перед запуском часов')
  const due = []
  for (const { id, event, every, modes } of timers) {
    if (modes && !modes.includes(state.mode)) continue
    const delay = every - previous % every
    for (let at = previous + delay; at <= next; at += every) {
      requireThat(due.length < maxEvents, 'TIME', 'Больше 128 событий за раз. Уменьшите шаг времени.')
      due.push({ at, id, event })
    }
  }
  state.time = next
  return due.sort((a,b) => a.at - b.at)
}
