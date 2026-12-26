import { fieldMeta } from './fields.js'

// После публикации запись неизменна. Для следующих получателей не нужно
// обходить отчёты каждого шага ещё раз. В кэше нет пользовательских прав.
const cache = new WeakMap()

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

export function publicEntry(build, entities, entry, user, filtered) {
  const changes = deltas(build, entry).filter(({ id, field }) => {
    if (entities[id]?.fieldInfo[field]?.type !== 'Number') return false
    if (!filtered) return true
    return entry.disclosed?.some(item => item.id === id && item.field === field &&
      (!item.players || item.players.includes(user)))
  })
  return changes.length ? { ...entry.public, changes } : entry.public
}
