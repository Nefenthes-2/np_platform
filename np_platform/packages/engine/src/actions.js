import { requireThat, counter, token, record, routeStepLimit } from './protocol.js'
import { isHex, hexDistance } from '../grid.js'
import { afterStep, indexMap, place } from './map.js'
import { checkLanding, disperse } from './stacks.js'
import { beginTrail, recordStep } from './fog.js'
import { moveClock } from './timers.js'
import { boardFor, boardKey, validateSize, validateTerrain } from './atlas.js'
import { markCell, validateMarks } from './marks.js'
import { adjustment, recordRuling } from './rulings.js'
import { consumeModifier, recordModifier, ruleArgs } from './modifiers.js'
import { advance, removeParticipant } from './turns.js'
import { turnEvents } from './zone-events.js'
import { scriptMap } from './layers.js'
import { decision, entering, transport } from './portals.js'
import { GM, checkControl } from './view.js'
import { afterAction, changeMode, modeId, zoneAt } from './modes.js'
import { runStep } from './movement.js'
import { brushText, isBrush } from './brushes.js'
import { level } from './access.js'
import { editNumbers } from './number-edits.js'

function revoke(state, actor) {
  delete state.assignments[actor]
  state.pending = state.pending.filter(id => id !== actor)
}

export function transition(build, world, state, user, cmd,
  { motion, replay = false, scores, flags, beforeOrder, onAdvance } = {}) {
  const { turns } = state
  const { actor, player, hidden, mode, kind } = cmd
  const gm = user === GM
  // До появления вмешательства ведущего обычный шаг на паузе мог
  // активировать зону. При загрузке сверяем такой вход по прежним правам.
  const control = replay && gm && state.paused && motion?.zone !== undefined
    ? { ...state, paused: false } : state
  if (kind === 'endTeam') {
    const ended = checkControl(build, control, user, cmd)
    for (const id of ended) {
      const step = advance(turns)
      // При загрузке двигаем только очередь, без событий NP Script.
      onAdvance?.(step, id === ended.at(-1))
    }
    return { ended }
  }
  if (kind === 'action' || kind === 'route' || kind === 'endTurn' || (kind === 'mode' && !gm))
    checkControl(build, control, user, cmd)
  else requireThat(user === GM, 'FORBIDDEN', 'Только для ведущего')
  switch (kind) {
    case 'action':
    case 'route': {
      if (kind === 'action' && state.modifiers) consumeModifier(state, cmd)
      const { actions, movement } = build.modes.get(state.mode)
      requireThat(!actions || actions.includes(cmd.action), 'ACTION', 'Действие недоступно')
      const piece = build.scene.map?.pieces.includes(actor)
      if (motion === undefined) {
        requireThat(kind !== 'route' && !(piece && movement?.includes(cmd.action)), 'STATE', 'Отсутствует маршрут')
        // Раньше на паузе или при запрете переходов доска могла смениться
        // сама по себе. При загрузке оставляем такой журнал как есть.
        const locked = state.paused || (!gm && !state.modeAccess)
        if (locked && (replay || !build.atlas || boardKey(build, world) === build.board.id)) return {}
        const after = afterAction(build, flags ?? world, state, cmd.action)
        if (after === undefined) return {}
        requireThat(!locked, state.paused ? 'PAUSED' : 'FORBIDDEN', state.paused
          ? 'Снимите паузу, чтобы сменить карту вместе с режимом'
          : 'Для этого перехода нужно разрешение ведущего на смену режима')
        const { to } = build.modes.get(state.mode).after[after]
        return { ...changeMode(build, world, state, to, undefined, gm, { after, replay, scores, beforeOrder }), after }
      }
      requireThat(piece && (!movement || movement.includes(cmd.action)), 'STATE', 'Действие не является перемещением')
      const index = enteredZone(build, control, gm, cmd, motion)
      if (index === undefined) return {}
      const zone = build.scene.zones[index]
      return changeMode(build, world, state, zone.mode, zone.participants, gm, { zone: true, replay, scores, beforeOrder })
    }
    case 'endTurn':
    case 'skip':
      return advance(turns)
    case 'mode':
      return changeMode(build, world, state, mode, cmd.participants, gm, { replay, scores, beforeOrder })
    case 'portal':
      return { selected: decision(build, state, flags ?? world, cmd) }
    case 'pause':
      requireThat(typeof cmd.paused === 'boolean' && cmd.paused !== state.paused)
      state.paused = cmd.paused
      return {}
    case 'modeAccess':
      requireThat(typeof cmd.allowed === 'boolean' && cmd.allowed !== state.modeAccess)
      state.modeAccess = cmd.allowed
      return {}
    case 'remove':
      revoke(state, actor)
      state.roster = state.roster.filter(id => id !== actor)
      return removeParticipant(turns, actor)
    case 'assign':
      requireThat(state.roster.includes(actor) && (player === null || (token(player) && player !== GM)))
      revoke(state, actor)
      if (player !== null) state.assignments = { ...state.assignments, [actor]: player }
      return {}
    case 'hide':
      requireThat(typeof hidden === 'boolean' && hidden !== state.hidden.includes(actor))
      if (hidden) state.hidden.push(actor)
      else state.hidden = state.hidden.filter(id => id !== actor)
      return {}
    case 'modifier':
      recordModifier(build, world, state, cmd, replay)
      return {}
    case 'ruling':
      recordRuling(state, cmd)
      return {}
    case 'time':
      return { due: moveClock(build.timers, state, cmd.amount) }
    default:
      return {}
  }
}

function administer(build, live, cmd, effects) {
  const { world, state, index, schema } = live
  const { actor, field, value } = cmd
  const { map } = build.scene
  const { turnStart } = build.modes.get(state.mode)
  switch (cmd.kind) {
    case 'portal':
      return effects.selected ? transport(build, live, effects.selected) : []
    case 'set': {
      requireThat(token(field))
      const def = schema.types[build.script.entities[actor].type].fields[field]
      requireThat(def?.writable && !def.constant && !(index?.positions.has(actor) && [map.x, map.y].includes(field)))
      if (cmd.expression !== undefined) return [editNumbers(world, [actor], field, cmd.expression, def.type)]
      return [world.set(actor, field, value)]
    }
    case 'ruling':
      return adjustment(world, build, schema, cmd)
    case 'place':
      return [place(world, map, index, actor, cmd.x, cmd.y)]
    case 'apply':
      requireThat(token(cmd.status))
      return [world.apply(actor, cmd.status)]
    case 'clear': {
      // В NP Script снятие неактивного статуса допускается как пустая
      // операция. В партии для неё не создаём ревизию и запись журнала.
      const active = world.save().entities[actor].statuses
      requireThat(active && Object.hasOwn(active, cmd.status), 'STATUS', 'У объекта нет такого активного статуса')
      return [world.clear(actor, cmd.status)]
    }
    case 'tick':
      return [world.tick(actor)]
    case 'time':
      return effects.due.map(({ id, event, at }) => {
        const area = build.atlas ? boardFor(build, boardKey(build, world)) : build
        return { ...world.emit(id, event, null, scriptMap(area.scene.map, world, id)), at }
      })
    default:
      return [
        effects.tick && world.tick(effects.tick),
        ...(effects.start ? turnEvents(build, world, state.turns, turnStart) : []),
      ].filter(Boolean)
  }
}

export function describeCommand(build, cmd) {
  if (isBrush(cmd.kind)) return brushText(cmd)
  const label = build.ui?.entities?.[cmd.actor]?.label ?? cmd.actor
  switch (cmd.kind) {
    case 'action':
    case 'route': return label + ' — ' + (build.ui?.actions?.[cmd.action]?.label ?? cmd.action)
    case 'endTurn': return label + ' завершает ход'
    case 'endTeam': return label + ' завершает ход команды'
    case 'skip': return 'Ведущий пропускает ход'
    case 'portal': return cmd.accept ? 'Ведущий подтвердил переход' : 'Ведущий закрыл предложение перехода'
    case 'pause': return cmd.paused ? 'Ведущий поставил игру на паузу' : 'Ведущий продолжил игру'
    case 'modeAccess': return cmd.allowed ? 'Переходы по правилам доступны игрокам' : 'Режим меняет только ведущий'
    case 'mode':
      if (cmd.mode === 'free') return 'Свободный режим'
      if (cmd.mode === 'turns') return 'Пошаговый режим'
      return 'Режим — ' + build.modes.get(modeId(cmd.mode))?.label
    case 'remove': return label + ' покидает очередь'
    case 'assign': return label + (cmd.player === null ? ' — управление отозвано' : ' — управляет ' + cmd.player)
    case 'hide': return label + (cmd.hidden ? ' скрыт' : ' открыт')
    case 'set': return label + ' — изменено поле ' + cmd.field
    case 'place': return label + ' — позиция (' + cmd.x + ', ' + cmd.y + ')'
    case 'mark': return (cmd.text ? 'Отметка' : 'Отметка снята') + ' (' + cmd.x + ', ' + cmd.y + ')'
    case 'modifier': return label + (cmd.by === null ? ' — поправка снята · ' : ' — поправка · ') +
      (build.ui?.actions?.[cmd.action]?.label ?? cmd.action)
    case 'ruling': return label + (cmd.card ? ' — запись · ' + cmd.card.title : ' — запись снята')
    case 'apply': return label + ' — статус ' + cmd.status
    case 'clear': return label + ' — снят статус ' + cmd.status
    case 'tick': return label + ' — тик статусов'
    case 'time': return 'Прошло времени — ' + cmd.amount
  }
}

// Тип собственного действия известен и при загрузке. Для grants источник
// к этому времени мог смениться, поэтому сохраняем строгую проверку.
export function argumentIds(entities, args, action) {
  const params = action?.via ? undefined : action?.params
  const ids = new Set()
  function visit(value) {
    if (typeof value === 'string' && Object.hasOwn(entities, value)) ids.add(value)
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (Object.hasOwn(entities, key)) ids.add(key)
        visit(child)
      }
    }
  }
  for (const [name, value] of Object.entries(args ?? {})) {
    const type = params?.[name]
    if (typeof value === 'string' && (type === 'String' || type === 'String?')) continue
    visit(value)
  }
  return [...ids]
}

function enteredZone(build, state, gm, cmd, motion) {
  requireThat(record(motion) && Object.keys(motion).every(k => ['from', 'path', 'zone', 'portals'].includes(k)),
    'STATE', 'Неверное описание движения')
  const { from, path } = motion
  const input = build.ui?.actions?.[cmd.action]?.input
  const point = p => record(p) && Object.keys(p).length === 2 && counter(p.x) && counter(p.y)
  requireThat(input?.kind === 'cell' && counter(cmd.args?.[input.x]) && counter(cmd.args?.[input.y]) &&
    point(from) && Array.isArray(path) && path.length > 0 && path.length <= routeStepLimit &&
    (cmd.kind === 'route' || path.length === 1), 'STATE', 'Неверный путь в журнале')
  let previous = from, zone
  for (const cell of path) {
    requireThat(point(cell) && zone === undefined && (isHex(build.scene.map)
      ? hexDistance(previous, cell) === 1
      : cmd.kind !== 'route' || Math.max(Math.abs(previous.x - cell.x), Math.abs(previous.y - cell.y)) === 1),
    'STATE', 'Разрыв пути')
    const candidate = zoneAt(build, state, gm, previous, cell)
    if (candidate !== undefined) {
      const target = modeId(build.scene.zones[candidate].mode)
      const guarded = build.modes.get(state.mode).exitWhen || build.modes.get(target).enterWhen
      // Текущее значение поля в конце партии уже могло измениться. В журнале
      // сохраняем результат условия на том шаге, но не закрытое значение.
      if (!guarded || (motion.zone === candidate && cell === path.at(-1))) zone = candidate
    }
    previous = cell
  }
  requireThat(motion.zone === zone, 'STATE', 'Не совпадает зона перехода')
  requireThat((cmd.kind === 'route' && (zone !== undefined || motion.portals !== undefined)) ||
    (previous.x === cmd.args[input.x] && previous.y === cmd.args[input.y]), 'STATE', 'Не совпадает цель маршрута')
  return zone
}

// Личная вещь или резерв могут измениться по правилу, даже если игрок
// не указывал их в параметрах. Эти ссылки нужны и при сверке снимка.
export function includePrivateRefs(build, refs, receipts) {
  if (build.owners.size || build.conditionalPieces) {
    const presence = build.scene.map?.presence
    for (const receipt of receipts) for (const { id } of receipt.changes ?? []) {
      if ((build.owners.has(id) || (presence && Object.hasOwn(presence, id))) && !refs.includes(id))
        refs.push(id)
    }
  }
  return refs
}

export function execute(build, live, user, cmd, prepared) {
  const { state, world, index } = live
  if (cmd.args && prepared?.args) cmd = { ...cmd, args: prepared.args }
  const { kind, actor, action, args = {} } = cmd
  const receipts = []
  let summary, motion, scores, after, plan
  // В одной ветви последовательно выполняем обычные окончания хода.
  // Поздний обработчик не может исправить недопустимую позицию на
  // промежуточном ходу. Последнее состояние проверит общий finish.
  let area = build, trail
  function onAdvance(step, last) {
    const part = administer(build, live, cmd, step)
    receipts.push(...part)
    if (last || !build.scene.map) return
    const next = build.atlas ? boardFor(area, boardKey(build, world)) : build
    live.index = next === area ? afterStep(world, area.scene.map, live.index, part)
      : indexMap(world, next.scene.map)
    area = next
    validateMarks(area, state, live.index)
    // Как на маршруте, видимые промежуточные клетки запоминаем только
    // в черновой ветви. Память доски принадлежит её опубликованной ревизии.
    if (live.fog && area.board?.id === build.board?.id) {
      trail ??= beginTrail(live.fog)
      recordStep(trail, area, live, world, live.index)
      if (trail) live.fog = trail
    }
    if (build.atlas) {
      validateSize(area, live.index)
      validateTerrain(area, world, { receipts: part })
      requireThat(user === GM || !area.excluded.has(state.turns.current),
        'CONTROL', 'Нет управления персонажем')
    }
  }
  // Общая точка для команды ведущего, перехода игрока, зоны и after.
  // Загружая снимок, transition сверяет очередь без повторных записей.
  function beforeOrder() {
    if (!live.index?.stacks) return
    const area = build.atlas ? boardFor(build, boardKey(build, world)) : build
    const map = area.scene.map
    if (!motion && kind === 'action') live.index = indexMap(world, map, live.index.stacks)
    if (kind === 'action' && prepared.landing) {
      // Как на последнем шаге route, герой уже побывал в зоне.
      // В память попадёт и этот обзор, и новая позиция после расстановки.
      prepared.trail = beginTrail(live.fog)
      recordStep(prepared.trail, build, live, world, live.index)
    }
    if (live.index.stacks) live.index = disperse(world, map, live.index, receipts, plan)
  }
  const refs = actor ? [actor] : []
  if (kind === 'action' || kind === 'route') {
    const { offer } = prepared
    receipts.push(...prepared.receipts)
    if (kind === 'action' && !offer.input?.movement)
      receipts.push(world.run(actor, action, ruleArgs(prepared.point, args), scriptMap(build.scene.map, world, actor)))
    if (offer.input?.movement) {
      if (kind === 'route') live.index = prepared.index
      else {
        const step = runStep(build, world, prepared, actor, args, prepared.landing)
        receipts.push(...step.receipts)
        live.index = step.index
      }
      const { x, y } = build.scene.map
      const end = { x: world.get(actor, x), y: world.get(actor, y) }
      motion = { from: index.positions.get(actor), path: prepared.path ?? [end] }
      if (prepared.landing) plan = checkLanding(live.index, prepared.landing)
      const previous = motion.path.at(-2) ?? motion.from
      const zone = zoneAt(build, state, user === GM, previous, end, world)
      if (zone !== undefined) motion.zone = zone
      else if (build.network) {
        const ids = kind === 'route' ? prepared.portals : entering(build, state, world, actor, previous, end)
        if (ids) motion.portals = ids
      }
    }
    const effects = transition(build, world, state, user, cmd, { motion, beforeOrder })
    scores = effects.scores
    after = effects.after
    if (effects.start) {
      // Начало хода может снова убрать фигуру. Оно не должно исправлять
      // недопустимое появление на занятой клетке в самом действии.
      if (kind === 'action' && build.conditionalPieces) {
        const area = build.atlas ? boardFor(build, boardKey(build, world)) : build
        if (area !== build) indexMap(world, area.scene.map, live.index?.stacks)
        else afterStep(world, build.scene.map, live.index, receipts)
      }
      receipts.push(...administer(build, live, cmd, effects))
    }
    if (offer.via?.source) refs.push(offer.via.source)
    if (offer.input?.kind === 'cell' && build.scene.map?.terrain?.id) refs.push(build.scene.map.terrain.id)
    refs.push(...argumentIds(build.script.entities, args, offer))
    if (level(build.ui?.actions?.[action]?.visibility) !== 'private') summary = { kind, actor, action }
  } else {
    if (user === GM && actor !== undefined) requireThat(Object.hasOwn(build.script.entities, actor))
    const effects = transition(build, world, state, user, cmd, { beforeOrder, onAdvance })
    if (kind === 'mark') cmd = markCell(build, state, cmd, index)
    scores = effects.scores
    if (kind === 'remove' && index?.stacks?.some(group => group.ids.includes(actor)))
      live.index = disperse(world, build.scene.map, index, receipts, undefined, actor)
    if (effects.ended) refs.push(...effects.ended.slice(1))
    else receipts.push(...administer(build, live, cmd, effects))
    if (kind === 'endTurn' || kind === 'endTeam') summary = { kind, actor }
  }
  const revision = ++state.revision
  const text = describeCommand(build, cmd)
  if (summary) includePrivateRefs(build, refs, receipts)
  const entry = { revision, kind, text, user, command: structuredClone(cmd), receipts, refs }
  if (build.board) entry.board = build.board.id
  if (prepared?.point?.applied) entry.modifier = prepared.point.applied
  if (motion) entry.motion = motion
  if (prepared?.landing) entry.stackedOn = prepared.landing.others.at(-1)
  if (after !== undefined) entry.after = after
  if (scores) entry.initiative = scores
  if (summary && !refs.some(id => state.hidden.includes(id))) entry.public = { revision, text, ...summary }
  state.journal.push(entry)
  return entry
}
