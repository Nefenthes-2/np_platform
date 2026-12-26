import { requireThat } from './protocol.js'
import { allowed, describeMode, membersOf } from './modes.js'
import { isMovement } from './movement.js'

export const GM = 'gm'

export function canControl(state, user, id) {
  return user === GM || (state.assignments[id] === user && !state.pending.includes(id) && !state.hidden.includes(id))
}

export function visible(state, user, id) {
  return user === GM || !state.hidden.includes(id)
}

// В случае вложенной коллекции скрываем всё значение, чтобы размер списка,
// ключи словаря и ссылки внутри записи тоже не раскрыли объект.
export function referencesHidden(value, hidden) {
  if (!hidden.length) return false
  if (typeof value === 'string') return hidden.includes(value)
  if (value && typeof value === 'object')
    return Object.entries(value).some(([key, child]) => hidden.includes(key) || referencesHidden(child, hidden))
  return false
}

function fieldMeta(build, type, field) {
  for (let cursor = type; cursor; cursor = build.script.types[cursor].extends) {
    const meta = build.ui?.fields?.[cursor]?.[field]
    if (meta) return meta
  }
}

export function fieldAllowed(build, state, user, id, type, field) {
  if (user === GM) return true
  const access = fieldMeta(build, type, field)?.visibility ?? 'public'
  return access === 'public' || (access === 'owner' && canControl(state, user, id))
}

export function offers(build, state, world, user, id) {
  if (!canControl(state, user, id) || !state.turns.participants.includes(id)) return []
  const mode = build.modes.get(state.mode)
  return world.actions(id).flatMap(({ name, params, via }) => {
    if (mode.actions && !mode.actions.includes(name)) return []
    const ui = build.ui?.actions?.[name]
    if (user !== GM && (ui?.visibility === 'gm' || !visible(state, user, via?.source) ||
        (ui?.input?.kind === 'cell' && !visible(state, user, build.scene.map?.terrain?.id)))) return []
    const binding = ui?.input
    let input = null
    if (binding?.kind === 'cell') {
      input = { kind: 'cell', x: binding.x, y: binding.y }
      if (isMovement(build, mode, id, name, via)) input.movement = true
    }
    if (binding?.kind === 'entity') input = { kind: 'entity', param: binding.param }
    return [{ name, params, via, label: ui?.label ?? name, input }]
  })
}

export function checkControl(state, user, actor) {
  requireThat(user === GM || !state.paused, 'PAUSED', 'Ведущий поставил игру на паузу')
  requireThat(state.turns.participants.includes(actor) && canControl(state, user, actor),
    'CONTROL', 'Нет управления персонажем')
  requireThat(state.turns.mode === 'free' || state.turns.current === actor, 'TURN', 'Сейчас чужой ход')
}

// Промежуточные расчёты (например, пополнение и списание на каждом шаге)
// не являются отдельными изменениями для игрока. Оставляем значения границ
// ревизии для открытых числовых полей исполнителя и выбранной цели.
function publicEntry(build, entities, entry) {
  const { actor, action, args } = entry.command
  const input = build.ui?.actions?.[action]?.input
  const target = input?.kind === 'entity' && args?.[input.param]
  const byField = new Map()
  for (const receipt of entry.receipts) {
    if (!Array.isArray(receipt?.changes)) continue
    for (const change of receipt.changes) {
      if (!change || (change.id !== actor && change.id !== target)) continue
      const { id, field, before, after } = change
      if (!entry.refs.includes(id) || typeof field !== 'string' || !Object.hasOwn(entities, id) ||
          !Number.isFinite(before) || !Number.isFinite(after)) continue
      const entity = entities[id]
      if (entity.fieldInfo[field]?.type !== 'Number' ||
          (fieldMeta(build, entity.type, field)?.visibility ?? 'public') !== 'public' ||
          (build.scene.map?.pieces.includes(id) && [build.scene.map.x, build.scene.map.y].includes(field))) continue
      const key = JSON.stringify([id, field])
      byField.set(key, { id, field, before: byField.get(key)?.before ?? before, after })
    }
  }
  const changes = [...byField.values()].filter(item => item.before !== item.after)
  return changes.length ? { ...entry.public, changes } : entry.public
}

export function projectView(build, live, sessionId, user) {
  const { world, state, index, schema } = live
  const { revision, turns, time, journal } = state
  const gm = user === GM
  const show = id => visible(state, user, id)
  const rows = world.save().entities
  const entities = Object.fromEntries(world.ids.filter(show).map(id => {
    const { type, statuses = {} } = rows[id]
    const defs = schema.types[type].fields
    const fields = {}
    const editable = []
    const fieldInfo = {}
    for (const [field, def] of Object.entries(defs)) {
      if (!fieldAllowed(build, state, user, id, type, field)) continue
      const value = world.get(id, field)
      if (!gm && referencesHidden(value, state.hidden)) continue
      fields[field] = value
      const meta = fieldMeta(build, type, field)
      fieldInfo[field] = { type: def.type, label: meta?.label ?? field }
      if (gm && def.writable && !def.constant && !(index?.positions.has(id) &&
          [build.scene.map.x, build.scene.map.y].includes(field))) editable.push(field)
    }
    for (const [field, info] of Object.entries(fieldInfo)) {
      const max = fieldMeta(build, type, field)?.maxField
      if (max && Object.hasOwn(fields, max)) info.maxField = max
    }
    const ancestors = []
    for (let parent = schema.types[type].extends; parent; parent = schema.types[parent].extends)
      ancestors.push(parent)
    const meta = build.ui?.entities?.[id]
    const entity = {
      id, type, label: meta?.label ?? id, fields, fieldInfo, ancestors,
      actions: offers(build, state, world, user, id),
      controlled: canControl(state, user, id) && turns.participants.includes(id),
    }
    if (meta?.portrait) entity.portrait = meta.portrait
    if (!gm) entity.assigned = canControl(state, user, id)
    if (index?.positions.has(id) && Object.hasOwn(fields, build.scene.map.x) && Object.hasOwn(fields, build.scene.map.y))
      entity.position = index.positions.get(id)
    if (gm) Object.assign(entity, { hidden: state.hidden.includes(id), editable, statuses })
    else if (!referencesHidden(statuses, state.hidden)) entity.statuses = statuses
    return [id, entity]
  }))
  const mode = build.modes.get(state.mode)
  const canSwitch = state.modeAccess && !state.paused && turns.participants.some(id => canControl(state, user, id) &&
    (turns.mode === 'free' || turns.current === id))
  const modes = gm
    ? [...build.modes.values()].map(item => ({ ...describeMode(item), participants: membersOf(state, item) }))
    : canSwitch ? mode.to.filter(id => allowed(build, world, state, id)).map(id => describeMode(build.modes.get(id))) : []
  const view = {
    sessionId, name: build.name, revision, time, scene: state.scene, role: gm ? 'gm' : 'player',
    mode: describeMode(mode), modes, roster: state.roster.filter(show), paused: state.paused,
    turns: { mode: turns.mode, round: turns.round, participants: turns.participants.filter(show), order: turns.order.filter(show),
      current: show(turns.current) ? turns.current : null },
    entities, map: index && show(build.scene.map.terrain.id) ? { tiles: index.tiles } : null,
    journal: gm ? journal : journal.flatMap(entry => {
      if (!entry.public || !entry.refs.every(show)) return []
      if (['action', 'route'].includes(entry.kind) && build.ui?.actions?.[entry.command.action]?.visibility === 'owner' &&
          !canControl(state, user, entry.command.actor)) return []
      return [publicEntry(build, entities, entry)]
    }),
  }
  if (typeof build.description === 'string') view.description = build.description
  if (gm) Object.assign(view, { assignments: state.assignments, pending: state.pending, modeAccess: state.modeAccess })
  return structuredClone(view)
}
