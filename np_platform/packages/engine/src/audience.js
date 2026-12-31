import { requireThat, token } from './protocol.js'
import { allowedFor, fieldReader, GM } from './fields.js'
import { address, cards, level, privateNames } from './access.js'
import { knowledge } from './fog.js'
import { deltas } from './journal.js'
import { configureModifiers, modifierReaders } from './modifiers.js'

export function configureAudience(build, schema) {
  const { scene, ui } = build
  const restricted = meta => level(meta.visibility) !== 'public'
  configureModifiers(build, schema)
  build.access = !!build.modifierPoints || Object.values(ui?.entities ?? {}).some(e => restricted(e) || e.inventoryVisibility !== undefined) ||
    Object.values(ui?.fields ?? {}).some(group => Object.values(group).some(restricted)) ||
    Object.values(ui?.actions ?? {}).some(restricted)
  const owners = new Map()
  for (const [id, meta] of Object.entries(ui?.entities ?? {})) {
    if (meta.ownerField === undefined) continue
    requireThat(token(meta.ownerField) && Object.hasOwn(build.script.entities, id) &&
      !scene.participants.includes(id) && !scene.map?.pieces.includes(id) && scene.map?.terrain?.id !== id,
    'OWNER', 'Для личной вещи нужна отдельная сущность вне карты и состава')
    const def = schema.types[build.script.entities[id].type].fields[meta.ownerField]
    requireThat(def?.relation && Object.hasOwn(schema.types, def.type.replace(/\?$/, '')),
      'OWNER', 'Владельца указывает одиночная связь с персонажем')
    owners.set(id, meta.ownerField)
  }
  build.owners = owners
}

// Производное скрытие относится только к адресату. Его нельзя записывать
// в общую сессию, иначе игрок изменит и доступ остальных участников.
export function recipient(build, live, user, { visibilityOnly = false, sessionId, sight } = {}) {
  if (user === GM || !live.fields) return live
  const { state: original } = live
  const hidden = new Set(original.hidden)
  if (build.atlas) for (const id of build.excluded) hidden.add(id)
  if (live.index?.missing) for (const id of live.index.missing) hidden.add(id)
  // Ветвь прогноза может получить только исходный обзор, без новой разведки.
  if (live.fog) sight = knowledge(live.fog, user, visibilityOnly)
  if (sight) {
    for (const [id, { x, y }] of live.index.positions) {
      if (sight.visible[y * sight.width + x] !== 2) hidden.add(id)
    }
  }
  const { owned, allies, closed } = cards(build, live, user, hidden)
  const mentions = privateNames(build, hidden)
  const state = { ...original, hidden: [...hidden], sight, owned, allies, mentions }
  state.read = fieldReader(build, live, state, user)
  const { map } = build.scene
  if (sessionId && closed.size && map && !hidden.has(map.terrain.id)) {
    state.anonymous = new Map()
    state.targets = new Map()
    for (const id of closed) {
      if (!live.index.positions.has(id) || state.read(id, map.x, true) === undefined ||
          state.read(id, map.y, true) === undefined) continue
      const key = address(build, sessionId, user, id)
      state.anonymous.set(id, key)
      state.targets.set(key, id)
    }
  }
  return { ...live, state }
}

export function restrictedEntry(build, entry) {
  return !!entry.public && (!!build.atlas || !!build.scene.map?.fog ||
    !!build.scene.map?.visibility?.hidden || entry.refs.some(id => build.owners.has(id)))
}

function witnessed(state, player, entry, action) {
  if (entry.refs.some(id => state.hidden.includes(id))) return false
  if (!allowedFor(state, player, entry.command.actor, action?.visibility)) return false
  const input = action?.input
  if (!state.sight || input?.kind !== 'cell' || player === entry.user) return true
  const { args } = entry.command
  const cells = entry.motion?.path ?? [{ x: args[input.x], y: args[input.y] }]
  return cells.every(({ x, y }) => state.sight.rows[y]?.[x] === '2')
}

// Доступ к истории ограничен и в прошлом, и сейчас. Поздняя встреча
// с фигурой или получение вещи не открывают её старые действия.
export function recordWitnesses(build, before, live) {
  const entry = live.state.journal.at(-1)
  if (!entry?.public || !live.fields) return
  // Закрытая часть действия останется закрытой и после появления фигуры.
  if (entry.refs.some(id => before.index?.missing?.has(id) || live.index?.missing?.has(id))) {
    delete entry.public
    return
  }
  const action = build.ui?.actions?.[entry.command.action]
  const restricted = restrictedEntry(build, entry) || level(action?.visibility) !== 'public' ||
    entry.refs.some(id => level(build.ui?.entities?.[id]?.visibility) !== 'public')
  const changes = deltas(build, entry)
  const shared = entry.modifier && entry.modifier.visibility !== 'gm'
  if (!restricted && !changes.length && !shared) return
  const players = before.fog && !before.fog.manualOnly
    ? new Set([...before.fog.sources.values()].map(s => s.player))
    : new Set(Object.values(before.state.assignments))
  // Для обычной публичной записи проверяем также наблюдателя без фигур.
  if (!restricted) players.add(null)
  const viewers = []
  for (const player of players) {
    const start = recipient(build, before, player).state
    const end = recipient(live.build, live, player).state
    if (witnessed(start, player, entry, action) && witnessed(end, player, entry, action))
      viewers.push({ player, start, end })
  }
  if (restricted) entry.witnesses = viewers.map(t => t.player)
  if (shared) entry.modifierReaders = modifierReaders(build, entry, viewers)
  // Проверка текущего листа сама по себе раскрыла бы старое значение
  // формулы, если в тот момент её источник был за туманом.
  if (!changes.length) return
  entry.disclosed = []
  for (const { id, field } of changes) {
    const seen = viewers.filter(({ start, end }) =>
      Number.isFinite(start.read(id, field)) && Number.isFinite(end.read(id, field))).map(t => t.player)
    if (seen.length) entry.disclosed.push(seen.includes(null) ? { id, field } : { id, field, players: seen })
  }
}
