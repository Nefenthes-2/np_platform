import { isDeepStrictEqual } from 'node:util'
import { compileProject } from '../../../script.js'
import { counter, envelope, record, requireThat, token } from './protocol.js'
import { argumentIds, describeCommand, transition } from './actions.js'
import { startTurn } from './turns.js'
import { indexMap } from './map.js'
import { GM } from './view.js'
import { initialFlow, modeId, validateConditions } from './modes.js'
import { configureMovement } from './movement.js'

export function snapshot({ state, world }) {
  return structuredClone({ ...state, world: world.save() })
}

function validateWorld(build, world, saved) {
  const expected = build.script.entities ?? {}
  // Порядок обхода задаёт NP Script, в том числе через entityOrder, когда
  // целочисленные ID при сериализации оказываются раньше строковых.
  requireThat(world.ids.length === Object.keys(expected).length &&
    world.ids.every(id => Object.hasOwn(expected, id) && saved.entities[id].type === expected[id].type),
    'STATE', 'Состав мира не совпадает со сборкой')
  requireThat(isDeepStrictEqual(world.save(), saved), 'STATE', 'Снимок мира не воспроизводится без изменений')
}

function validEntry(build, ids, entry, revision) {
  const { command, refs, receipts, user, kind, text } = entry
  envelope(command)
  if (entry.revision !== revision || command.revision !== revision - 1 || command.kind !== kind ||
      !token(user) || !Array.isArray(receipts) || !Array.isArray(refs) || !refs.every(id => ids.has(id)) ||
      text !== describeCommand(build, command)) return false
  const { actor, action, args } = command
  if (actor && !refs.includes(actor)) return false
  if (kind === 'cells') return false
  if (kind === 'action' || kind === 'route') {
    if (!argumentIds(build.script.entities, args).every(id => refs.includes(id))) return false
    const terrain = build.scene.map?.terrain?.id
    if (terrain && build.ui?.actions?.[action]?.input?.kind === 'cell' && !refs.includes(terrain)) return false
  } else if (entry.motion !== undefined) return false
  if (entry.public === undefined) return true
  // Поля публичной записи не должны позволять подмешать произвольные данные из файла.
  const summary = { revision, text, kind, actor }
  if (['action', 'route'].includes(kind) && build.ui?.actions?.[action]?.visibility !== 'gm') summary.action = action
  else if (kind !== 'endTurn') return false
  return isDeepStrictEqual(entry.public, summary)
}

function validateState(build, world, state) {
  const { revision, time, turns, hidden, assignments, pending, journal } = state
  const ids = new Set(world.ids)
  requireThat(state.scene === build.scene.id && counter(revision) && counter(time),
    'STATE', 'Некорректная сцена, время или версия')
  requireThat(Array.isArray(hidden) && hidden.every(id => ids.has(id)) && new Set(hidden).size === hidden.length,
    'STATE', 'Проверьте участников и видимость')
  requireThat(Array.isArray(state.roster) && record(assignments) && Object.entries(assignments).every(([id, user]) =>
    state.roster.includes(id) && token(user) && user !== GM) &&
    Array.isArray(pending) && new Set(pending).size === pending.length && pending.every(id => Object.hasOwn(assignments, id)),
    'STATE', 'Некорректное назначение персонажа')
  requireThat(Array.isArray(journal) && journal.length === revision &&
    journal.every((entry, i) => validEntry(build, ids, entry, i + 1)),
    'STATE', 'Нарушена последовательность журнала')
  // Сверяем только управление сессией. Даже событие начала первого хода
  // при проверке снимка вызывать нельзя.
  const expected = {
    ...initialFlow(build, world),
    assignments: {}, hidden: [...build.scene.hidden], pending: [], time: 0,
  }
  for (const entry of journal) {
    transition(build, world, expected, entry.user, entry.command, entry.motion, true)
    requireThat(!entry.public || !entry.refs.some(id => expected.hidden.includes(id)),
      'STATE', 'Закрытая запись отмечена как общедоступная')
  }
  requireThat(expected.paused === state.paused && expected.modeAccess === state.modeAccess &&
    expected.mode === state.mode && isDeepStrictEqual(expected.roster, state.roster) &&
    isDeepStrictEqual(expected.turns, turns) && isDeepStrictEqual(expected.assignments, assignments) &&
    isDeepStrictEqual(expected.hidden, hidden) && expected.time === time,
    'STATE', 'Состояние сессии расходится с журналом')
}

export function open(build, saved, seed, limits) {
  let world, state
  if (saved === undefined) {
    world = compileProject(build.script, { ...limits, seed })
    const flow = initialFlow(build, world)
    startTurn(world, flow.turns, build.modes.get(flow.mode).turnStart)
    state = {
      version: 1, buildId: build.id, revision: 0, time: 0, scene: build.scene.id,
      ...flow, assignments: {}, pending: [], hidden: [...build.scene.hidden], journal: [],
    }
  } else {
    requireThat(saved?.version === 1 && saved.buildId === build.id && record(saved.world),
      'STATE', 'Версия снимка или сборка игры не совпадает')
    const { world: data, ...rest } = structuredClone(saved)
    world = compileProject(build.script, { ...limits, state: data })
    validateWorld(build, world, data)
    state = rest
    if (!Object.hasOwn(state, 'paused')) state.paused = false
    if (!Object.hasOwn(state, 'modeAccess')) state.modeAccess = true
    // В ранних снимках был один состав и только turns.mode.
    if (!Object.hasOwn(state, 'mode') && !Object.hasOwn(state, 'roster') && !build.scene.modes && !build.scene.zones) {
      state.mode = modeId(state.turns.mode)
      state.roster = [...state.turns.participants]
    }
  }
  validateState(build, world, state)
  if (saved !== undefined) state.pending = Object.keys(state.assignments)
  const index = indexMap(world, build.scene.map)
  if (saved === undefined) {
    for (const zone of build.scene.zones ?? []) {
      requireThat(zone.cells.every(({ x, y }) => index.tiles[y]?.[x] > 0),
        'ZONE', 'Клетка зоны должна быть проходимой и находиться на карте')
    }
  }
  const schema = world.schema()
  validateConditions(build, schema)
  if (!build.movement) configureMovement(build, world, schema)
  return { world, state, schema, index }
}

export function draft(live, kind, prepared, { preview = false } = {}) {
  const { journal, ...rest } = live.state
  const metadataOnly = ['assign', 'hide', 'time', 'pause', 'modeAccess'].includes(kind)
  const world = metadataOnly ? live.world : prepared ?? live.world.fork()
  return { ...live, world, state: { ...structuredClone(rest), journal: preview ? [] : [...journal] } }
}

export function finish(build, live) {
  live.index = indexMap(live.world, build.scene.map)
  requireThat(counter(live.state.revision) && counter(live.state.turns.round) && counter(live.state.time))
}
