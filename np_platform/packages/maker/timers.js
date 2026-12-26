import {
  ancestry, catalogue, check, entries, get, group, identifier, list, own, record,
} from './model.js'
import { canonical, modeIds } from './modes.js'

export const timerLimit = 64

// Include inherited trigger events. The recipient may be a hidden clock or
// weather object, not necessarily a hero or a piece on the current map.
export function timerEvents(source, inspection) {
  const events = new Map(), types = new Map()
  for (const [id, { entity }] of catalogue(source)) {
    const type = entity?.type
    if (!types.has(type)) {
      let triggers = get(inspection?.schema?.types, type)?.triggers
      if (!triggers) {
        triggers = Object.assign(Object.create(null),
          ...ancestry(source, type).reverse().map(key => source.rules.types[key]?.triggers))
      }
      const names = entries(triggers).map(([, t]) => t?.event).filter(event => typeof event === 'string' && event)
      types.set(type, [...new Set(names)])
    }
    if (types.get(type).length) events.set(id, types.get(type))
  }
  return events
}

function checkTimer(timer, events, modes) {
  check(record(timer), 'Нужны получатель, событие и интервал таймера.')
  check(events.has(timer.id), 'Выберите сущность с триггером события.')
  check(typeof timer.event === 'string' && timer.event.length <= 256, 'Проверьте имя события таймера.')
  identifier(timer.event)
  check(events.get(timer.id).includes(timer.event), 'Для получателя нет триггера события «' + timer.event + '».')
  check(Number.isSafeInteger(timer.every) && timer.every > 0, 'Интервал должен быть положительным целым числом.')
  if (!own(timer, 'modes')) return
  check(Array.isArray(timer.modes) && timer.modes.length, 'Выберите режимы таймера или используйте все режимы.')
  const seen = new Set()
  for (const id of timer.modes) {
    const key = canonical(id)
    check(modes.has(key), 'В таймере выбран неизвестный режим «' + id + '».')
    check(!seen.has(key), 'В таймере повторяется режим «' + id + '».')
    seen.add(key)
  }
}

export function writeTimer(source, inspection, index, timer) {
  const scene = group(source.campaign, 'scene')
  check(scene.timers === undefined || Array.isArray(scene.timers), 'Таймеры должны быть списком.')
  checkTimer(timer, timerEvents(source, inspection), new Set(modeIds(scene)))
  if (index == null) {
    check(list(scene.timers).length < timerLimit, 'В сцене уже 64 таймера.')
    ;(scene.timers ??= []).push(timer)
  } else {
    check(own(scene.timers, index), 'Таймер не найден.')
    scene.timers[index] = timer
  }
}

export function removeTimer(scene, index) {
  check(Number.isInteger(index) && own(list(scene.timers), index), 'Таймер не найден.')
  scene.timers.splice(index, 1)
  if (!scene.timers.length) delete scene.timers
}

export function timerErrors(source, inspection) {
  const scene = source.campaign.scene
  if (!own(scene, 'timers')) return []
  const errors = []
  const path = 'campaign.scene.timers'
  if (!Array.isArray(scene.timers) || scene.timers.length > timerLimit)
    errors.push({ code: 'TIMER', path, message: 'Укажите список не более чем из 64 таймеров.' })
  const events = timerEvents(source, inspection), modes = new Set(modeIds(scene))
  list(scene.timers).forEach((timer, index) => {
    try { checkTimer(timer, events, modes) }
    catch (e) { errors.push({ code: 'TIMER', path: path + '[' + index + ']', message: e.message }) }
  })
  return errors
}

// Example from time zero at a fixed mode. Equal boundaries follow source order.
export function upcoming(scene, mode, count = 6) {
  const schedule = list(scene?.timers).flatMap((t, index) =>
    Number.isSafeInteger(t?.every) && t.every > 0 &&
      (t.modes === undefined || list(t.modes).map(canonical).includes(canonical(mode)))
      ? [{ index, every: t.every, time: t.every }] : [])
  const result = []
  while (schedule.length && result.length < count) {
    let next = 0
    for (let i = 1; i < schedule.length; i++) if (schedule[i].time < schedule[next].time) next = i
    const event = schedule[next]
    result.push({ index: event.index, time: event.time })
    event.time += event.every
    if (!Number.isSafeInteger(event.time)) schedule.splice(next, 1)
  }
  return result
}
