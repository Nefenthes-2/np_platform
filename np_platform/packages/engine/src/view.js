import { requireThat } from './protocol.js'
import { allowed, describeMode, membersOf } from './modes.js'
import { isMovement } from './movement.js'
import { mapView } from './fog.js'
import { recipient } from './audience.js'
import { attachPanels } from './panels.js'
import { gmEntry, publicEntry } from './journal.js'
import { mapMarks } from './marks.js'
import { attachZones } from './zone-view.js'
import { attachRulings } from './rulings.js'
import { parameterView } from './parameters.js'
import { worldTools } from './brushes.js'
import { absent } from './map.js'
import { canEndTeam, currentTeam, teamView } from './teams.js'
import { GM, allowedFor, canControl, visible, fieldMeta, fieldAllowed, referencesHidden } from './fields.js'
export { GM, canControl, visible, fieldAllowed, referencesHidden } from './fields.js'

function intervening(build, state, user, id) {
  return user === GM && state.paused && build.scene.map?.pieces.includes(id)
}

export function offers(build, state, world, user, id) {
  if (state.paused && (user !== GM || build.excluded?.has(id))) return []
  if (absent(build.scene.map, world, id)) return []
  if (!intervening(build, state, user, id) &&
      (!canControl(state, user, id) || !state.turns.participants.includes(id))) return []
  const mode = build.modes.get(state.mode)
  return world.actions(id).flatMap(({ name, params, via }) => {
    if (mode.actions && !mode.actions.includes(name)) return []
    if (via?.source && absent(build.scene.map, world, via.source)) return []
    const ui = build.ui?.actions?.[name]
    if (user !== GM && (!allowedFor(state, user, id, ui?.visibility) || !visible(state, user, via?.source) ||
        (ui?.input?.kind === 'cell' && !visible(state, user, build.scene.map?.terrain?.id)))) return []
    const binding = ui?.input
    let input = null
    if (binding?.kind === 'cell') {
      input = { kind: 'cell', x: binding.x, y: binding.y }
      if (isMovement(build, mode, id, name, via)) {
        input.movement = true
        if (mode.flow === 'free' && !mode.blockPieces) {
          input.passThrough = true
          if (state.roster.includes(id)) input.stackable = true
        }
      }
    }
    if (binding?.kind === 'entity') input = { kind: 'entity', param: binding.param }
    return [{ name, params, via, label: ui?.label ?? name, input }]
  })
}

export function checkControl(build, state, user, { actor, kind }) {
  requireThat(user === GM || !state.paused, 'PAUSED', 'Ведущий поставил игру на паузу')
  if (['action', 'route', 'cells'].includes(kind)) {
    if (intervening(build, state, user, actor)) return
    requireThat(!state.paused || !build.excluded?.has(actor), 'CONTROL', 'Фигура на другой карте')
  }
  requireThat(state.turns.participants.includes(actor) && canControl(state, user, actor),
    'CONTROL', 'Нет управления персонажем')
  requireThat((state.turns.mode === 'free' && kind !== 'endTurn' && kind !== 'endTeam') || state.turns.current === actor,
    'TURN', 'Сейчас чужой ход')
  if (kind === 'endTeam') {
    const team = currentTeam(build.modes.get(state.mode), state.turns)
    requireThat(team, 'MODE', 'В этом режиме нет командной очереди')
    requireThat(canEndTeam(state, user, team.remaining), 'CONTROL', 'Нужно управление всеми оставшимися в команде')
    return team.remaining
  }
}

export function projectView(build, live, sessionId, user) {
  const { world, state, index, schema } = recipient(build, live, user, { sessionId })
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
      const value = state.read ? state.read(id, field) : world.get(id, field)
      if (!gm && !state.read && referencesHidden(value, state.hidden)) continue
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
    const actions = offers(build, state, world, user, id)
    // The guest cannot infer the kind of a set from the characters in view.
    // Send only names of already offered parameters, never possible targets.
    for (const action of actions) {
      for (const [param, type] of Object.entries(action.params)) {
        const element = /^Set<([^<>?]+)>\??$/u.exec(type)?.[1]
        if (element && Object.hasOwn(schema.types, element)) (action.groupParams ??= []).push(param)
        // The player can target an unnamed visible piece even when there is
        // no public example of the expected type. Never identify its type.
        if (state.anonymous?.size && Object.hasOwn(schema.types, type.replace(/\?$/, '')))
          (action.referenceParams ??= []).push(param)
      }
    }
    const controlled = canControl(state, user, id) && turns.participants.includes(id) &&
      !(gm && state.paused && build.excluded?.has(id))
    const entity = {
      id, type, label: meta?.label ?? id, fields, fieldInfo, ancestors,
      actions, controlled: controlled || !!(actions.length && intervening(build, state, user, id)),
    }
    // Ссылка на попутно использованный портрет тоже открывает байты фона.
    if (meta?.portrait && (!state.sight || meta.portrait !== build.scene.map.background))
      entity.portrait = meta.portrait
    if (typeof meta?.description === 'string' && !state.mentions?.(meta.description)) entity.description = meta.description
    if (!gm) entity.assigned = canControl(state, user, id)
    if (index?.positions.has(id) && Object.hasOwn(fields, build.scene.map.x) && Object.hasOwn(fields, build.scene.map.y))
      entity.position = index.positions.get(id)
    if (gm) {
      Object.assign(entity, { hidden: state.hidden.includes(id), editable, statuses })
      const available = Object.keys(schema.types[type].statuses)
      if (available.length) entity.availableStatuses = available
    } else if (!referencesHidden(statuses, state.hidden, state.mentions)) entity.statuses = statuses
    return [id, entity]
  }))
  const mode = build.modes.get(state.mode)
  const canSwitch = state.modeAccess && !state.paused && turns.participants.some(id => canControl(state, user, id) &&
    (turns.mode === 'free' || turns.current === id))
  const modes = gm
    ? [...build.modes.values()].map(item => ({ ...describeMode(item), participants: membersOf(state, item) }))
    : canSwitch ? mode.to.filter(id => allowed(build, world, state, id)).map(id => describeMode(build.modes.get(id))) : []
  const view = {
    sessionId, projectId: build.profileScope, name: build.name, revision, time, scene: state.scene, role: gm ? 'gm' : 'player',
    mode: describeMode(mode), modes, roster: state.roster.filter(show), paused: state.paused,
    turns: { mode: turns.mode, round: turns.round, participants: turns.participants.filter(show), order: turns.order.filter(show),
      current: show(turns.current) ? turns.current : null },
    entities, map: index && show(build.scene.map.terrain.id) ? mapView(index, build.scene.map, state.sight) : null,
    journal: gm ? journal.map(gmEntry) : journal.flatMap(entry => {
      if (build.board && entry.board !== build.board.id) return []
      if (!entry.public || !entry.refs.every(id => Object.hasOwn(entities, id))) return []
      if (state.mentions?.(entry.public.text)) return []
      if (entry.witnesses && !entry.witnesses.includes(user)) return []
      if (['action', 'route'].includes(entry.kind) &&
          !allowedFor(state, user, entry.command.actor, build.ui?.actions?.[entry.command.action]?.visibility)) return []
      const filtered = entry.disclosed !== undefined || build.atlas || state.sight || build.owners.size ||
        build.conditionalPieces || (build.filterBrush && entry.revision >= build.filterBrush)
      return [publicEntry(build, entities, entry, user, filtered, state)]
    }),
  }
  if (mode.teams && view.turns.current !== null) view.turns.team = teamView(mode, state, user)
  attachPanels(build.ui, entities, state.mentions)
  attachRulings(entities, state, gm, build, user)
  if (view.map) {
    if (build.board) view.map.board = build.board
    attachZones(view, build, state, gm)
    // Добавляем после отбора ссылок, журнала, записей ГМа и панелей.
    // Адрес на карте не является исполнителем или доступом к листу.
    for (const [source, id] of state.anonymous ?? []) {
      entities[id] = { id, anonymous: true, label: '', position: index.positions.get(source),
        fields: {}, actions: [], fieldInfo: {}, ancestors: [], type: '' }
    }
    for (const { x, y, ids } of index.stacks ?? []) {
      const seen = ids.map(id => state.anonymous?.get(id) ?? id).filter(id => entities[id]?.position)
      if (seen.length >= 2) (view.map.stacks ??= []).push({ x, y, ids: seen })
    }
    const marks = mapMarks(build, state, gm).filter(mark => !state.mentions?.(mark.text))
    if (marks.length) view.map.marks = marks
  }
  if (typeof build.description === 'string' && !state.mentions?.(build.description)) view.description = build.description
  if (gm) Object.assign(view, { assignments: state.assignments, pending: state.pending, modeAccess: state.modeAccess,
    worldTools: worldTools(build, live) })
  // A filtered queue can skip the real next actor. Give only that actor's
  // player a positive hint, and only while both ends of the handover are visible.
  if (!gm && view.turns.current !== null && turns.mode === 'turns' && turns.order.length > 1) {
    const next = turns.order[(turns.order.indexOf(turns.current) + 1) % turns.order.length]
    if (entities[next]?.controlled && !entities[turns.current]?.controlled) view.nextTurn = next
  }
  if (gm && build.timers.length) view.timers = build.timers
  if (gm && build.ui?.parameters?.length) view.parameters = parameterView(build.ui.parameters, world, entities)
  return structuredClone(view)
}
