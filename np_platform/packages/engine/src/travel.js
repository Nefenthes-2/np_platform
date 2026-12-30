import { isDeepStrictEqual as same } from 'node:util'
import { NPScriptError } from '../../../script.js'
import { Refusal, requireThat } from './protocol.js'
import { checkControl, fieldAllowed, offers } from './view.js'
import { recipient } from './audience.js'
import { guardOccupied, knownPieces, preview } from './steps.js'
import { route } from './routes.js'
import { execute } from './actions.js'
import { draft, finish } from './state.js'
import { packMemory, unpackMemory } from './exploration.js'

const windowSize = 16
const stale = () => new Refusal('STALE', 'Состояние изменилось')

// Изменения публикуются заменой мира. Оставляем ссылки на предыдущие
// неизменяемые ветви, без журналов и кэшей представлений игроков.
export function rememberTravel(history, before, after, prepared) {
  const { state, fog, build } = before
  const entry = after.state.journal.at(-1)
  if (!prepared?.offer.input?.movement || !entry.motion || entry.motion.zone !== undefined || entry.motion.portals ||
      state.paused ||
      state.turns.mode !== 'free' || after.state.mode !== state.mode || after.build !== build) {
    history.clear()
    return
  }
  const moved = new Set([entry.command.actor])
  const map = build.scene.map
  for (const receipt of entry.receipts) {
    for (const { id, field } of receipt.changes) {
      // Обработчик шага мог переставить другую фигуру и тут же вернуть её.
      if (field === map.x || field === map.y || map.presence?.[id] === field) moved.add(id)
    }
  }
  const frame = {
    ...before, undo: undefined, state: { ...state, journal: [] }, memories: null,
    fog: fog && { ...fog, cache: null, memory: null },
  }
  const packed = packMemory(fog?.memory, before.index)
  if (history.size >= windowSize) history.delete(history.keys().next().value)
  history.set(state.revision, { moved, frame, packed })
}

function originalFrame({ frame, packed }) {
  if (!frame.fog) return frame
  const fog = { ...frame.fog, memory: unpackMemory(packed, frame.index), cache: new Map() }
  return { ...frame, fog }
}

// Ошибки пробного исполнения, включая отказ из-за неизвестного препятствия,
// не сообщают ни старого состояния, ни причины изменения доступности.
function verify(run, conflict) {
  try {
    return run()
  } catch (error) {
    if (conflict && error instanceof Refusal) {
      if (error.code === 'OCCUPIED') throw error
      if (error.blockedStep) conflict([error.blockedStep])
    }
    if (error instanceof Refusal || error instanceof NPScriptError) throw stale()
    throw error
  }
}

function intent(frame, user, cmd, visibilityOnly = false) {
  const { build, world, index } = frame
  const observed = recipient(build, frame, user, { visibilityOnly, sessionId: cmd.sessionId })
  const { state } = observed
  const { actor, action } = cmd
  checkControl(build, state, user, cmd)
  const offer = offers(build, state, world, user, actor).find(a => a.name === action)
  const type = build.script.entities[actor]?.type
  const position = index?.positions.get(actor)
  requireThat(offer?.input?.movement === true && position &&
    ['x', 'y'].every(axis => fieldAllowed(build, state, user, actor, type, build.scene.map[axis])))
  return { observed, identity: { type, position, offer } }
}

// Пересчёт расстояния до соседа сам по себе не меняет смысл движения.
// Производные координаты, видимость и настил значимы. Реакции на любые
// формулы сверяются по фактическим записям, событиям, броскам и состояниям.
function consequences(frame, candidate, entry) {
  const { build, schema } = frame
  const { map } = build.scene
  function significant({ id, field }) {
    const type = build.script.entities[id]?.type
    return !schema.types[type]?.fields[field]?.computed ||
      field === map.x || field === map.y || field === map.fog?.field ||
      (map.terrain.id === id && map.terrain.field === field) ||
      map.presence?.[id] === field || build.owners.get(id) === field
  }
  const receipts = entry.receipts.map(({ changes, events, recomputed, ...other }) => ({
    ...other, changes: changes.filter(significant),
    events: events.filter(event => event.name !== 'change' || significant(event)),
  }))
  // Запас ресурса под модификатором и статус без on_apply могут измениться
  // без видимой разницы в changes. Сверяем также изменённые строки NP Script.
  const before = frame.world.save(), after = candidate.world.save()
  const rows = []
  for (const [id, row] of Object.entries(after.entities)) {
    const prior = before.entities[id]
    if (!same(prior, row)) rows.push([id, prior, row])
  }
  const seed = before.seed === after.seed ? null : [before.seed, after.seed]
  const { mode, turns, board } = candidate.state
  return { rows, seed, receipts, motion: entry.motion, initiative: entry.initiative, mode, turns, board }
}

function simulate(frame, observed, user, cmd) {
  const { build } = frame
  const charges = []
  const prepared = cmd.kind === 'route'
    ? route(build, observed, user, cmd, { remember: true, charges })
    : preview(build, observed, user, cmd, charges)
  const world = prepared.world === frame.world ? undefined : prepared.world
  const candidate = draft(frame, cmd.kind, world, { preview: true })
  // Фактическая база записи журнала v1. Сам запрос и его отпечаток не меняются.
  const applied = { ...cmd, revision: frame.state.revision }
  const entry = execute(build, candidate, user, applied, prepared)
  finish(build, candidate, frame, prepared.trail)
  const effects = consequences(frame, candidate, entry)
  return { candidate, prepared, outcome: { charges, costs: prepared.costs, landing: prepared.landing?.others, effects } }
}

export function revalidateTravel(history, live, user, cmd) {
  const from = history.get(cmd.revision)
  if ((cmd.kind !== 'action' && cmd.kind !== 'route') || !from || from.moved.has(cmd.actor)) throw stale()
  const { observed, original, initial } = verify(() => {
    const current = intent(live, user, cmd)
    for (let revision = cmd.revision + 1; revision < live.state.revision; revision++) {
      const row = history.get(revision)
      requireThat(row && !row.moved.has(cmd.actor))
      const previous = intent(row.frame, user, cmd, true)
      requireThat(same(previous.identity, current.identity))
    }
    const first = originalFrame(from)
    const start = intent(first, user, cmd)
    requireThat(same(start.identity, current.identity))
    return { observed: current.observed, original: simulate(first, start.observed, user, cmd), initial: start.observed }
  })
  const { path } = original.outcome.effects.motion
  const through = cmd.kind === 'route' && original.prepared.offer.input.passThrough
  // Запрос на свободную клетку никогда не означает согласие присоединиться
  // к появившейся на ней группе. Исходная группа тоже не может подмениться.
  const { landing } = original.outcome
  const prior = landing && knownPieces(initial.build, initial, user)
  guardOccupied(live.build, observed, user, cmd.actor, through ? [path.at(-1)] : path, prior)
  if (landing) {
    for (let revision = cmd.revision; revision < live.state.revision; revision++) {
      const row = history.get(revision)
      if (!row || landing.some(id => row.moved.has(id))) throw stale()
    }
  }
  // Встречная фигура на промежуточной клетке допустима лишь при точном
  // совпадении пути и результата. Не выбираем за игрока новый обход.
  function conflict(cells) {
    if (through) guardOccupied(live.build, observed, user, cmd.actor, cells, knownPieces(initial.build, initial, user))
  }
  const current = verify(() => simulate(live, observed, user, cmd), conflict)
  if (!same(original.outcome, current.outcome)) {
    if (!same(path, current.outcome.effects.motion.path)) conflict(path)
    throw stale()
  }
  return current
}
