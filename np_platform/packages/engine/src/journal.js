import { fieldMeta } from './fields.js'
import { publicModifier } from './modifiers.js'

// После публикации запись неизменна. Для следующих получателей не нужно
// обходить отчёты каждого шага ещё раз. В кэше нет пользовательских прав.
const cache = new WeakMap()

// Признак для группировки принадлежит представлению. При загрузке он
// восстанавливается из потока команд, не меняя журнал и формат снимка.
// Не связываем видимую метку со скрытыми бросками или событиями.
const travel = new WeakSet()

export function noteTravel(entry, state) {
  if (entry.motion && entry.motion.zone === undefined && !entry.motion.portals && !state.paused && state.turns.mode === 'free')
    travel.add(entry)
}

export function gmEntry(entry) {
  return travel.has(entry) ? { ...entry, motion: { ...entry.motion, free: true } } : entry
}

// Промежуточные расчёты (например, пополнение и списание на каждом шаге)
// не являются отдельными изменениями для игрока. Оставляем значения границ
// ревизии для открытых числовых полей исполнителя и выбранной цели.
export function deltas(build, entry) {
  const previous = cache.get(entry)
  if (previous) return previous
  const { actor, action, args } = entry.command
  const input = build.ui?.actions?.[action]?.input
  const target = input?.kind === 'entity' && args?.[input.param]
  const byField = new Map()
  for (const receipt of entry.receipts) {
    if (!Array.isArray(receipt?.changes)) continue
    for (const change of receipt.changes) {
      if (!change || (change.id !== actor && change.id !== target)) continue
      const { id, field, before, after } = change
      if (!entry.refs.includes(id) || typeof field !== 'string' || !Object.hasOwn(build.script.entities, id) ||
          !Number.isFinite(before) || !Number.isFinite(after)) continue
      const entity = build.script.entities[id]
      if ((fieldMeta(build, entity.type, field)?.visibility ?? 'public') !== 'public' ||
          (build.scene.map?.pieces.includes(id) && [build.scene.map.x, build.scene.map.y].includes(field))) continue
      const key = JSON.stringify([id, field])
      byField.set(key, { id, field, before: byField.get(key)?.before ?? before, after })
    }
  }
  const changes = [...byField.values()].filter(item => item.before !== item.after)
  cache.set(entry, changes)
  return changes
}

export function publicEntry(build, entities, entry, user, filtered, state) {
  const changes = deltas(build, entry).filter(({ id, field }) => {
    if (entities[id]?.fieldInfo[field]?.type !== 'Number') return false
    if (!filtered) return true
    return entry.disclosed?.some(item => item.id === id && item.field === field &&
      (!item.players || item.players.includes(user)))
  })
  const summary = travel.has(entry) ? { ...entry.public, travel: true } : entry.public
  const modifier = entry.modifier && publicModifier(entry, entities, user, state)
  if (modifier) return changes.length ? { ...summary, changes, modifier } : { ...summary, modifier }
  return changes.length ? { ...summary, changes } : summary
}
