import { requireThat, token } from './protocol.js'
import { fieldReader, GM } from './fields.js'
import { knowledge } from './fog.js'
import { deltas } from './journal.js'

export function configureAudience(build, schema) {
  const { scene, ui } = build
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
export function recipient(build, live, user, { visibilityOnly = false } = {}) {
  if (user === GM || !live.fields) return live
  const { world, state: original } = live
  const hidden = new Set(original.hidden)
  if (build.atlas) for (const id of build.excluded) hidden.add(id)
  if (live.index?.missing) for (const id of live.index.missing) hidden.add(id)
  let sight
  if (live.fog) {
    sight = knowledge(live.fog, user, visibilityOnly)
    for (const [id, { x, y }] of live.index.positions) {
      if (sight.visible[y * sight.width + x] !== 2) hidden.add(id)
    }
  }
  const owned = new Set()
  for (const [id, field] of build.owners) {
    const owner = world.get(id, field)
    if (typeof owner === 'string' && !hidden.has(id) && !hidden.has(owner) &&
        original.turns.participants.includes(owner) && original.assignments[owner] === user &&
        !original.pending.includes(owner)) owned.add(id)
    else hidden.add(id)
  }
  const state = { ...original, hidden: [...hidden], sight, owned }
  state.read = fieldReader(build, live, state, user)
  return { ...live, state }
}

export function restrictedEntry(build, entry) {
  return !!entry.public && (!!build.atlas || !!build.scene.map?.fog || entry.refs.some(id => build.owners.has(id)))
}

function witnessed(state, player, entry, input) {
  if (entry.refs.some(id => state.hidden.includes(id))) return false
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
  const restricted = restrictedEntry(build, entry)
  const changes = deltas(build, entry)
  if (!restricted && !changes.length) return
  const input = build.ui?.actions?.[entry.command.action]?.input
  const players = before.fog
    ? new Set([...before.fog.sources.values()].map(s => s.player))
    : new Set(Object.values(before.state.assignments))
  // Для обычной публичной записи проверяем также наблюдателя без фигур.
  if (!restricted) players.add(null)
  const viewers = []
  for (const player of players) {
    const start = recipient(build, before, player).state
    const end = recipient(live.build, live, player).state
    if (witnessed(start, player, entry, input) && witnessed(end, player, entry, input))
      viewers.push({ player, start, end })
  }
  if (restricted) entry.witnesses = viewers.map(t => t.player)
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
