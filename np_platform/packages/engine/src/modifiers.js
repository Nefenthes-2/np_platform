import { isDeepStrictEqual } from 'node:util'
import { allowedFor, canControl, fieldAllowed, GM, referencesHidden } from './fields.js'
import { record, requireThat } from './protocol.js'
import { modifierPoint } from '../../shared/modifier-point.js'

// A binding belongs to the project. Its Number parameter is supplied by the
// host, never by a player. Do not silently bind a same-named granted action.
export function configureModifiers(build, schema) {
  for (const [action, meta] of Object.entries(build.ui?.actions ?? {})) {
    const point = meta.modifier
    if (point === undefined) continue
    const { error, types } = modifierPoint(action, meta, schema.types)
    requireThat(!error, 'MODIFIER', error)
    build.modifierPoints ??= new Map()
    build.modifierPoints.set(action, { ...point, types })
  }
}

function pending(state, actor, action) {
  return state.modifiers?.find(item => item.actor === actor && item.action === action)
}

function forget(state, item) {
  if (state.modifiers.length === 1) delete state.modifiers
  else state.modifiers = state.modifiers.filter(row => row !== item)
}

function numbers(field, base, item) {
  const by = item?.by ?? 0
  const result = { field, base, by, total: base + by }
  if (item) result.visibility = item.visibility
  if (item?.reason) result.reason = item.reason
  return result
}

function usable(base, by) {
  return Number.isFinite(base + by) && (!by || base + by !== base)
}

export function recordModifier(build, world, state, cmd, replay) {
  const { actor, action, by, reason, visibility = 'gm' } = cmd
  const point = build.modifierPoints?.get(action)
  requireThat(point?.types.has(build.script.entities[actor].type), 'MODIFIER',
    'Правила не разрешают поправку к этой проверке')
  const old = pending(state, actor, action)
  if (by === null) {
    requireThat(old && reason === undefined && cmd.visibility === undefined,
      'MODIFIER', 'Нет такой поправки для снятия')
    forget(state, old)
    return
  }
  requireThat(Number.isSafeInteger(by) && by !== 0 && Math.abs(by) <= 9999 &&
    ['gm', 'owner', 'public'].includes(visibility) &&
    (reason === undefined || (typeof reason === 'string' && reason.trim() === reason &&
      reason.length > 0 && reason.length <= 120 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(reason))),
  'MODIFIER', 'Проверьте видимость, причину и целую ненулевую поправку от −9999 до 9999')
  const { field, param } = point
  // Replay only reconstructs pending commands. The final world cannot
  // tell us the value of the stat at an earlier revision.
  requireThat(replay || usable(world.get(actor, field), by), 'MODIFIER', 'Поправка не меняет значение проверки')
  const item = { actor, action, field, param, by, visibility }
  if (reason) item.reason = reason
  if (old) forget(state, old)
  requireThat((state.modifiers?.length ?? 0) < 256, 'MODIFIER', 'Сначала снимите одну из 256 поправок')
  state.modifiers = [...(state.modifiers ?? []), item]
}

// The field, the action and the explanation are separate permissions.
// Explicit public visibility never promotes a private field or dependency.
function readable(build, state, user, actor, item) {
  if (user === GM) return true
  return (item.visibility === 'public' || (item.visibility === 'owner' && canControl(state, user, actor))) &&
    !referencesHidden(item.reason, state.hidden, state.mentions) &&
    fieldAllowed(build, state, user, actor, build.script.entities[actor].type, item.field)
}

export function prepareModifier(build, live, user, cmd) {
  const { actor, action } = cmd
  const point = build.modifierPoints?.get(action)
  if (!point) return
  const { param, field } = point
  const item = pending(live.state, actor, action)
  const base = live.world.get(actor, field)
  requireThat(usable(base, item?.by ?? 0), 'RULE', 'Проверьте доступность действия')
  const display = numbers(field, base, item)
  const hidden = !readable(build, live.state, user, actor, item ?? { field, visibility: 'public' })
  return { param, total: display.total, hidden, applied: item && display }
}

export function ruleArgs(point, args) {
  return point ? { ...args, [point.param]: point.total } : args
}

export function consumeModifier(state, cmd) {
  const item = pending(state, cmd.actor, cmd.action)
  if (item) forget(state, item)
}

// Check the closed entry against the preceding GM command, without rolling
// again, applying effects or replacing the current value of the field.
export function verifyModifier(state, entry) {
  const { kind, command, modifier, modifierReaders } = entry
  const item = kind === 'action' && pending(state, command.actor, command.action)
  const verify = ok => requireThat(ok, 'STATE', 'Ситуационная поправка расходится с журналом')
  if (kind === 'modifier') verify(entry.receipts.length === 0)
  if (!item) return verify(modifier === undefined && modifierReaders === undefined)
  verify(record(modifier) && !Object.hasOwn(command.args ?? {}, item.param) &&
    Number.isFinite(modifier.base) && usable(modifier.base, item.by) &&
    isDeepStrictEqual(modifier, numbers(item.field, modifier.base, item)))
  if (modifierReaders === undefined) return
  verify(entry.witnesses === undefined || Array.isArray(entry.witnesses))
  const players = new Set(entry.witnesses ?? Object.values(state.assignments))
  verify(entry.public && item.visibility !== 'gm' && Array.isArray(modifierReaders) &&
    modifierReaders.length === new Set(modifierReaders).size &&
    modifierReaders.every(id => id === null ? !entry.witnesses && item.visibility === 'public' :
      players.has(id) && (item.visibility === 'public' || canControl(state, id, item.actor))))
}

export function modifierReaders(build, entry, viewers) {
  const { actor } = entry.command
  const { modifier } = entry
  return viewers.filter(({ player, start, end }) =>
    readable(build, start, player, actor, modifier) && readable(build, end, player, actor, modifier))
    .map(row => row.player)
}

export function publicModifier(entry, entities, user, state) {
  const { modifier: item, modifierReaders: readers, command: { actor } } = entry
  const entity = entities[actor]
  if (!item || !readers || !(readers.includes(user) || readers.includes(null)) ||
      !(item.visibility === 'public' || (item.visibility === 'owner' && entity?.assigned)) ||
      !Number.isFinite(entity?.fields[item.field]) ||
      referencesHidden(item.reason, state.hidden, state.mentions)) return
  return item
}

export function attachModifiers(build, state, entities, user) {
  if (!build.modifierPoints) return
  const gm = user === GM
  const mode = build.modes.get(state.mode)
  for (const entity of Object.values(entities)) {
    for (const offer of entity.actions) {
      const point = build.modifierPoints.get(offer.name)
      if (!point) continue
      offer.params = { ...offer.params }
      delete offer.params[point.param]
      if (gm) offer.modifier = numbers(point.field, entity.fields[point.field])
    }
  }
  for (const item of state.modifiers ?? []) {
    const { actor, action, field } = item
    const entity = entities[actor]
    const meta = build.ui.actions[action]
    if (!gm && (state.paused || !state.turns.participants.includes(actor) ||
        (mode.actions && !mode.actions.includes(action)) || state.mentions?.(meta.label))) continue
    if (!entity || !allowedFor(state, user, actor, meta.visibility) ||
        !readable(build, state, user, actor, item) || !Number.isFinite(entity.fields[field])) continue
    const modifier = numbers(field, entity.fields[field], item)
    const offer = entity.actions.find(row => row.name === action)
    if (offer) offer.modifier = modifier
    // A GM can cancel a pending check even outside its mode. Observers
    // may see public adjustments, but never receive an extra action.
    else (entity.modifiers ??= []).push({ name: action, label: meta.label ?? action, modifier })
  }
}
