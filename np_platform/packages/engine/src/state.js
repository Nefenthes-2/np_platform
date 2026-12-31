import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { compileProject } from '../../../script.js'
import { counter, envelope, record, requireThat, token } from './protocol.js'
import { argumentIds, describeCommand, includePrivateRefs, transition } from './actions.js'
import { turnEvents, validateZoneEvents } from './zone-events.js'
import { configurePortals, protectSpawns } from './portals.js'
import { updatePortal, verifyDecision, verifyOffer } from './zone-state.js'
import { absent, afterStep, configureMaps, configurePresence, indexMap, validateZones } from './map.js'
import { flagHistory } from './history.js'
import { admissions, admit } from './workshop.js'
import { GM } from './view.js'
import { configureModes, initialFlow, modeId, validateConditions } from './modes.js'
import { configureMovement } from './movement.js'
import { configureTimers } from './timers.js'
import { createFog, openFog, nextFog } from './fog.js'
import {
  boardFor, boardKey, configureAtlas, loadBoards, replayBoard, sameBoardForStep,
  saveBoards, validateSize, validateTerrain,
} from './atlas.js'
import { fieldIndex } from './fields.js'
import { level } from './access.js'
import { configureAudience, recordWitnesses, restrictedEntry } from './audience.js'
import { noteTravel } from './journal.js'
import { saveMemory, saveMaterials, loadMaterials } from './exploration.js'
import { markCell, validateMarks } from './marks.js'
import { verifyAdjustment } from './rulings.js'
import { verifyModifier } from './modifiers.js'
import { validateParameters } from './parameters.js'
import { replayStacks } from './stacks.js'
import { isStroke, replayStroke, verifyUndo } from './brushes.js'

// Сессия и проверка редакции работают с собственной копией. Изображения
// остаются у Runner, в движок попадают только ключи.
export function sessionBuild(source) {
  const { id, name, description, scene, script, ui } = source
  const build = structuredClone({ id, name, description, scene, script, ui })
  requireThat(token(build.id) && token(build.scene?.id), 'BUILD', 'Укажите сборку и сцену')
  // Device-local preferences follow the project across saves and releases.
  // Never publish the author's project key or use the display name for storage.
  const identity = token(source.projectId) ? ['project', source.projectId] : ['build', id]
  build.profileScope = createHash('sha256').update(JSON.stringify(identity)).digest('base64url')
  configureMaps(build.scene, source)
  configureModes(build)
  return build
}

export function snapshot(live) {
  const { state, world, fog, index } = live
  const memory = live.memories ? saveBoards(live) : saveMemory(fog?.memory, index)
  return structuredClone({ ...state, ...memory, ...saveMaterials(live), world: world.save() })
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

function journalTargets(build, schema, { actor, action, args }) {
  const type = build.script.entities[actor]?.type
  return argumentIds(build.script.entities, args, schema.types[type]?.actions?.[action])
}

function validEntry(build, schema, entry, revision) {
  const { command, refs, receipts, user, kind, text } = entry
  envelope(command)
  if (entry.revision !== revision || command.revision !== revision - 1 || command.kind !== kind ||
      !token(user) || !Array.isArray(receipts) || !Array.isArray(refs) ||
      !refs.every(id => token(id) && Object.hasOwn(build.script.entities, id)) ||
      text !== describeCommand(build, command)) return false
  const { actor, action } = command
  if (actor && !refs.includes(actor)) return false
  if (kind === 'cells') return false
  if (kind === 'action' || kind === 'route') {
    if (!journalTargets(build, schema, command).every(id => refs.includes(id))) return false
    const terrain = build.scene.map?.terrain?.id
    if (terrain && build.ui?.actions?.[action]?.input?.kind === 'cell' && !refs.includes(terrain)) return false
  } else if (entry.motion !== undefined) return false
  if (entry.public === undefined) return true
  // Поля публичной записи не должны позволять подмешать произвольные данные из файла.
  const summary = { revision, text, kind, actor }
  if (['action', 'route'].includes(kind) && level(build.ui?.actions?.[action]?.visibility) !== 'private') summary.action = action
  else if (kind !== 'endTurn' && kind !== 'endTeam') return false
  return isDeepStrictEqual(entry.public, summary)
}

function validateTeamEnd(build, entry, ended, current, event) {
  const { refs } = entry
  const receipts = entry.receipts.filter(r => r?.zoneEvent?.phase !== 'turn')
  const stride = event ? 2 : 1
  const valid = ok => requireThat(ok, 'STATE', 'Окончание хода команды расходится с журналом')
  valid(receipts.length === ended.length * stride && receipts.every(r => Array.isArray(r?.changes)))
  // Нельзя открыть скрытый пропуск, просто удалив ID из закрытых ссылок.
  valid(isDeepStrictEqual(refs, includePrivateRefs(build, [...ended], entry.receipts)))
  for (const [i, id] of ended.entries()) {
    valid(entry.user === GM || !build.excluded?.has(id))
    if (event) {
      const start = receipts[i * stride + 1].events?.[0]
      valid(start?.name === event && start.id === (ended[i + 1] ?? current))
    }
  }
}

function validateState(build, world, state, schema) {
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
  requireThat(Array.isArray(journal) && journal.length === revision,
    'STATE', 'Нарушена последовательность журнала')
  // Сверяем только управление сессией. Даже событие начала первого хода
  // при проверке снимка вызывать нельзя.
  const arrivals = admissions(build, state)
  const expected = {
    ...initialFlow(build, world, true, state.opening, arrivals?.initial),
    assignments: {}, hidden: [...build.scene.hidden], pending: [], time: 0,
  }
  requireThat(isDeepStrictEqual(expected.opening, state.opening), 'STATE', 'Лишняя начальная инициатива')
  if (build.atlas && state.initialBoard !== undefined) {
    requireThat(expected.turns.current && (build.modes.get(expected.mode).turnStart || build.scene.map.layers?.turn) &&
      state.initialBoard !== build.atlas.home && build.atlas.areas.has(state.initialBoard),
    'STATE', 'Недопустимая начальная карта')
  }
  let active = boardFor(build, state.initialBoard ?? build.atlas?.home)
  // Отменённый штрих сохраняется в закрытом журнале, но в исходном
  // состоянии, с которого продолжается партия, его эффектов уже нет.
  const cancelled = new Set()
  for (const [i, entry] of journal.entries()) if (entry?.kind === 'undoBrush') {
    const previous = journal[i - 1]
    requireThat(isStroke(previous?.kind) && entry.command?.sessionId === previous.command?.sessionId &&
      entry.command?.requestId !== previous.command?.requestId, 'STATE', 'Отмена без предшествующего штриха')
    cancelled.add(i - 1)
  }
  const flags = flagHistory(build, world, cancelled.size ? journal.filter((_, i) => !cancelled.has(i)) : journal)
  let undone
  for (const [i, entry] of journal.entries()) {
    if (arrivals) admit(active, expected, arrivals.at.get(i))
    requireThat(validEntry(active, schema, entry, i + 1), 'STATE', 'Нарушена последовательность журнала')
    verifyModifier(expected, entry)
    if (entry.kind === 'undoBrush') {
      verifyUndo(entry, undone)
      undone = undefined
      continue
    }
    if (isStroke(entry.kind)) {
      const next = replayStroke(active, expected, schema, entry, cancelled.has(i), flags, world)
      if (cancelled.has(i)) {
        undone = replayBoard(next, entry)
        continue
      }
      active = next
    }
    validateZoneEvents(active, entry)
    noteTravel(entry, expected)
    if (flags && active.scene.map?.presence) {
      const missing = id => absent(active.scene.map, flags, id)
      if (entry.kind === 'action' || entry.kind === 'route') {
        requireThat(!missing(entry.command.actor) && (entry.user === GM ||
          !journalTargets(active, schema, entry.command).some(missing)),
        'STATE', 'Действие с отсутствующей фигурой')
      }
      requireThat(!entry.public || !entry.refs.some(missing), 'STATE', 'Запись об отсутствующей фигуре')
    }
    // У обычного действия первый отчёт относится к самому действию,
    // последующий — к началу хода уже в новом режиме.
    const plain = entry.kind === 'action' && !entry.motion
    if (flags && plain) {
      requireThat(entry.receipts.length > 0, 'STATE', 'Отсутствует результат действия')
      flags.advance(entry.receipts[0])
    }
    const from = active.modes.get(expected.mode)
    const { scores, after, ended } = transition(active, world, expected, entry.user, entry.command,
      { motion: entry.motion, replay: true, scores: entry.initiative, flags })
    if (ended) validateTeamEnd(active, entry, ended, expected.turns.current, from.turnStart)
    requireThat(after === entry.after, 'STATE', 'Неверное правило перехода после действия')
    if (flags) for (let j = plain ? 1 : 0; j < entry.receipts.length; j++) flags.advance(entry.receipts[j])
    if (entry.kind === 'ruling')
      requireThat(verifyAdjustment(entry), 'STATE', 'Поправка расходится с решением ведущего')
    if (entry.kind === 'clear') {
      const { actor, status } = entry.command
      const { type } = active.script.entities[actor]
      // Статуса в итоговом мире уже может не быть. Обработчик снятия
      // не запускаем повторно при сверке закрытого журнала.
      requireThat(Object.hasOwn(schema.types[type].statuses, status) && entry.receipts.length === 1 &&
        Array.isArray(entry.receipts[0]?.changes), 'STATE', 'Неверная запись о снятии статуса')
    }
    if (entry.kind === 'mark') {
      requireThat(!entry.receipts.length && !entry.refs.length &&
        isDeepStrictEqual(markCell(active, expected, entry.command), entry.command),
      'STATE', 'Неверная запись об отметке')
    }
    requireThat(scores === entry.initiative, 'STATE', 'Лишние значения инициативы')
    // После правки мастерской ограничения в момент действия могут быть
    // строже текущих. Прежних свидетелей проверяем и сохраняем как есть.
    if (restrictedEntry(active, entry) || (entry.public && entry.witnesses !== undefined)) {
      const { witnesses } = entry
      const assigned = new Set(Object.values(expected.assignments))
      requireThat(Array.isArray(witnesses) && witnesses.length === new Set(witnesses).size &&
        witnesses.every(id => assigned.has(id)), 'STATE', 'Неверный список свидетелей')
    } else requireThat(entry.witnesses === undefined, 'STATE', 'Лишний список свидетелей')
    if (entry.disclosed !== undefined) {
      const users = new Set(entry.witnesses ?? Object.values(expected.assignments))
      requireThat(entry.public &&
        Array.isArray(entry.disclosed) && entry.disclosed.every(item =>
          record(item) && entry.refs.includes(item.id) && token(item.field) &&
          (item.players === undefined ? !entry.witnesses : Array.isArray(item.players) &&
            item.players.every(user => users.has(user)))),
      'STATE', 'Неверный доступ к значениям журнала')
    }
    requireThat(!entry.public || !entry.refs.some(id => expected.hidden.includes(id)),
      'STATE', 'Закрытая запись отмечена как общедоступная')
    const start = active
    active = replayBoard(active, entry)
    verifyDecision(start, active, entry)
    updatePortal(active, expected, flags ?? world, entry)
    replayStacks(active, expected, entry, from)
    if (flags && entry.public) requireThat(!entry.refs.some(id => absent(active.scene.map, flags, id)),
      'STATE', 'Запись об исчезнувшей фигуре')
  }
  if (arrivals) admit(active, expected, arrivals.at.get(revision))
  if (build.atlas) requireThat(active.board.id === state.board && boardKey(build, world) === state.board,
    'STATE', 'Текущая карта не совпадает с миром или журналом')
  requireThat(isDeepStrictEqual(expected.portal, state.portal), 'STATE', 'Предложение перехода расходится с журналом')
  requireThat(isDeepStrictEqual(expected.modifiers, state.modifiers), 'STATE', 'Ситуационные поправки расходятся с журналом')
  requireThat(isDeepStrictEqual(expected.rulings, state.rulings), 'STATE', 'Записи на листах расходятся с журналом')
  requireThat(isDeepStrictEqual(expected.marks, state.marks), 'STATE', 'Отметки расходятся с журналом')
  requireThat(isDeepStrictEqual(expected.stacks, state.stacks), 'STATE', 'Группы расходятся с журналом')
  requireThat(expected.paused === state.paused && expected.modeAccess === state.modeAccess &&
    expected.mode === state.mode && isDeepStrictEqual(expected.roster, state.roster) &&
    isDeepStrictEqual(expected.turns, turns) && isDeepStrictEqual(expected.assignments, assignments) &&
    isDeepStrictEqual(expected.hidden, hidden) && expected.time === time,
    'STATE', 'Состояние сессии расходится с журналом')
  return active
}

export function open(build, saved, seed, limits) {
  const restored = saved !== undefined
  if (restored) requireThat(saved?.version === 1 && saved.buildId === build.id && record(saved.world),
    'STATE', 'Версия снимка или сборка игры не совпадает')
  const { world: data, ...rest } = restored ? structuredClone(saved) : {}
  const world = compileProject(build.script, { ...limits, ...(restored ? { state: data } : { seed }) })
  const schema = world.schema()
  if (!build.owners) configureAudience(build, schema)
  configureAtlas(build, world, schema, restored)
  configurePresence(build, schema)
  configurePortals(build, world, schema, restored)
  validateParameters(build, schema)
  let state
  if (!restored) {
    const flow = initialFlow(build, world)
    turnEvents(build, world, flow.turns, build.modes.get(flow.mode).turnStart)
    state = {
      version: 1, buildId: build.id, revision: 0, time: 0, scene: build.scene.id,
      ...flow, assignments: {}, pending: [], hidden: [...build.scene.hidden], journal: [],
    }
    if (build.atlas) {
      state.board = boardKey(build, world)
      // Начальное событие хода, как и дальнейшие события, может выбрать доску.
      if (state.board !== build.atlas.home) state.initialBoard = state.board
    }
  } else {
    state = rest
    if (!Object.hasOwn(state, 'paused')) state.paused = false
    if (!Object.hasOwn(state, 'modeAccess')) state.modeAccess = true
    // В ранних снимках был один состав и только turns.mode.
    if (!Object.hasOwn(state, 'mode') && !Object.hasOwn(state, 'roster') && !build.scene.modes && !build.scene.zones) {
      state.mode = modeId(state.turns.mode)
      state.roster = [...state.turns.participants]
    }
  }
  build.timers = configureTimers(build, schema)
  validateConditions(build, schema)
  const active = validateState(build, world, state, schema)
  if (restored) validateWorld(active, world, data)
  if (restored) state.pending = Object.keys(state.assignments)
  if (!active.movement || active.created) configureMovement(active, world, schema)
  const index = indexMap(world, active.scene.map, state.stacks)
  requireThat(isDeepStrictEqual(state.stacks, index?.stacks), 'STATE', 'Группы расходятся с позициями на карте')
  validateMarks(active, state, index)
  if (!restored && !build.atlas) validateZones(build.scene, index)
  const live = { build: active, world, state, schema, index, timed: build.timers.length > 0 }
  verifyOffer(live)
  if (active.atlas) loadBoards(active, live, restored)
  else live.fog = openFog(active, live, restored)
  loadMaterials(live)
  if (active.access || active.atlas || live.fog || active.owners.size || active.conditionalPieces || active.created || active.filterBrush)
    live.fields = fieldIndex(active, schema)
  return live
}

export function draft(live, kind, prepared, { preview = false } = {}) {
  const { journal, marks, rulings, ...rest } = live.state
  const metadataOnly = ['assign', 'hide', 'mark', 'pause', 'modeAccess', 'modifier'].includes(kind) || (kind === 'time' && !live.timed)
  const world = metadataOnly ? live.world : prepared ?? live.world.fork()
  const state = { ...structuredClone(rest), journal: preview ? [] : [...journal] }
  if (marks) state.marks = marks
  if (rulings) state.rulings = rulings
  return { ...live, world, state, undo: undefined }
}

export function finish(build, live, before, trail) {
  requireThat(counter(live.state.revision) && counter(live.state.turns.round) && counter(live.state.time))
  const entry = live.state.journal.at(-1)
  if (entry?.kind === 'mark') return
  // В endTeam ветвь уже могла запомнить обзор на промежуточных ходах.
  let previousFog = live.fog
  if (build.atlas) {
    if (entry.motion || entry.kind === 'route') sameBoardForStep(build, live.world)
    live.state.board = boardKey(build, live.world)
    live.build = boardFor(build, live.state.board)
    validateTerrain(live.build, live.world, entry)
    verifyDecision(build, live.build, entry)
  }
  if (!before && live.build === build)
    live.index = afterStep(live.world, build.scene.map, live.index, entry.receipts)
  else if (live.world !== before?.world || live.build.scene.map !== before?.build.scene.map)
    live.index = indexMap(live.world, live.build.scene.map, live.index?.stacks)
  if (live.index?.stacks) live.state.stacks = live.index.stacks
  else delete live.state.stacks
  if (live.index !== before?.index) validateMarks(live.build, live.state, live.index)
  if (build.atlas) validateSize(live.build, live.index)
  if (entry.kind === 'zonePaint' || (entry.kind === 'paint' && entry.command.cost !== undefined)) {
    if (live.build.scene.map.layers) validateZones(live.build.scene, live.index)
    protectSpawns(live.build, live.index)
  }
  updatePortal(live.build, live.state, live.world, entry)
  verifyOffer(live)
  if (!before) return
  if (live.build === build) noteTravel(entry, before.state)
  if (live.build !== build)
    previousFog = createFog(live.build.scene.map, live.index, live.memories.get(live.state.board))
  refreshSight(live, previousFog, { trail })
  recordWitnesses(build, before, live)
}

// При живой смене сборки права владельцев остаются за теми же местами.
// Источники обзора нужно вычислить по новому миру даже без нового хода.
export function refreshSight(live, previousFog, options) {
  live.fog = previousFog ? nextFog(live.build, live, previousFog, options)
    : createFog(live.build.scene.map, live.index, null)
  if (live.memories && live.fog?.memory) {
    live.memories = new Map(live.memories)
    live.memories.set(live.state.board, live.fog.memory)
  }
}
