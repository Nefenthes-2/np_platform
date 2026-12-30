import { requireThat, token, record, counter } from './protocol.js'
import { beginOrder } from './turns.js'
import { teamIndex } from './teams.js'

const defaults = {
  Travel: { flow: 'free', label: 'Путешествие' },
  Fight: { flow: 'turns', label: 'Бой' },
}

export function modeId(id) {
  return id === 'free' ? 'Travel' : id === 'turns' ? 'Fight' : id
}

function list(value, accepts = token) {
  return Array.isArray(value) && new Set(value).size === value.length && value.every(accepts)
}

function validateEvent(name) {
  requireThat(name == null || (token(name) && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) &&
    !['true', 'false', 'null', 'constructor', 'prototype', '__proto__'].includes(name)),
  'MODE', 'Некорректное имя события режима')
}

function validateCondition(build, condition) {
  if (condition === undefined) return
  requireThat(record(condition) && token(condition.id) && token(condition.field) &&
    Object.hasOwn(build.script.entities, condition.id) &&
    (condition.equals === undefined || typeof condition.equals === 'boolean'),
  'MODE', 'Для перехода нужна ссылка на логическое поле')
}

// Метаданные определений живут в сборке. В снимке остаются выбранный ID,
// общий состав и фактическая очередь сессии.
export function configureModes(build) {
  const { scene } = build
  const modes = new Map()
  const roster = new Set(scene.participants)
  const participants = value => list(value, id => roster.has(id))
  requireThat(scene.modes === undefined || record(scene.modes), 'MODE', 'Ожидался словарь режимов')
  for (const [id, raw] of Object.entries({ ...defaults, ...scene.modes })) {
    const base = Object.hasOwn(defaults, id) ? defaults[id] : null
    requireThat(token(id) && modeId(id) === id && id !== '__proto__' && record(raw) &&
      (base ? raw.flow === base.flow : ['free', 'turns'].includes(raw.flow)),
    'MODE', 'Проверьте ID и порядок ходов режима')
    const { label = base?.label ?? id, flow, participants: members = scene.participants,
      turnStart = scene.turnStart, stepStart, stepEnd, actions, movement, to = [], enterWhen, exitWhen } = raw
    validateEvent(turnStart)
    validateEvent(stepStart)
    requireThat(stepEnd === undefined || flow === 'free', 'MODE', 'Событие после шага доступно только в свободном режиме')
    validateEvent(stepEnd)
    requireThat(token(label) && participants(members) && list(to) &&
      (actions === undefined || list(actions)) &&
      (movement === undefined || list(movement, name => token(name) && (!actions || actions.includes(name)) &&
        build.ui?.actions?.[name]?.input?.kind === 'cell')),
    'MODE', 'Проверьте состав, действия и переходы режима')
    validateCondition(build, enterWhen)
    validateCondition(build, exitWhen)
    const { after = [] } = raw
    requireThat(Array.isArray(after) && after.length <= 64, 'MODE', 'Допустимо до 64 переходов после действия')
    for (const rule of after) {
      requireThat(record(rule) && token(rule.action) && token(rule.to) &&
        (!actions || actions.includes(rule.action)) && !movement?.includes(rule.action),
      'MODE', 'Выберите разрешённое действие без перемещения')
      validateCondition(build, rule.when)
    }
    const { initiative, blockPieces } = raw
    requireThat(blockPieces === undefined || (flow === 'free' && typeof blockPieces === 'boolean'),
      'MODE', 'Блокировку пути фигурами можно задать только для свободного режима')
    requireThat(initiative === undefined || (flow === 'turns' && record(initiative) && token(initiative.field) &&
      (initiative.descending === undefined || typeof initiative.descending === 'boolean')),
    'MODE', 'Укажите числовое поле инициативы для пошагового режима')
    const teams = teamIndex(raw.teams, flow, roster, members)
    modes.set(id, { id, label, flow, participants: members, turnStart, stepStart, stepEnd, actions, movement,
      initiative, blockPieces, teams,
      defaultLabel: !!base && (raw === base || raw.label === undefined),
      to: to.map(modeId), enterWhen, exitWhen, after: after.map(rule => ({ ...rule, to: modeId(rule.to) })) })
  }
  for (const mode of modes.values()) {
    requireThat(list(mode.to, id => modes.has(id) && id !== mode.id), 'MODE', 'Неизвестный или повторный переход')
    requireThat(mode.after.every(rule => modes.has(rule.to) && rule.to !== mode.id),
      'MODE', 'После действия нужен переход в другой существующий режим')
  }
  requireThat(modes.has(modeId(scene.mode)), 'MODE', 'Неизвестный стартовый режим')

  build.modes = modes
  build.hasAfter = [...modes.values()].some(mode => mode.after.length)
  build.zones = zoneIndex(scene, modes)
}

export function zoneIndex(scene, modes) {
  const roster = new Set(scene.participants)
  const participants = value => list(value, id => roster.has(id))
  const cells = new Map()
  requireThat(scene.zones === undefined || Array.isArray(scene.zones), 'ZONE', 'Ожидался список зон')
  for (const [i, zone] of (scene.zones ?? []).entries()) {
    // Слои проверяются отдельно. Индекс старой зоны в общем списке
    // остаётся тем же для журнала и перехода в другой режим.
    if (record(zone) && !Object.hasOwn(zone, 'mode') && token(zone.id) && scene.map) continue
    requireThat(scene.map && record(zone) && modes.has(modeId(zone.mode)) &&
      (zone.participants === undefined || participants(zone.participants)) &&
      Array.isArray(zone.cells) && zone.cells.length > 0, 'ZONE', 'Проверьте режим и состав зоны')
    const { teams } = modes.get(modeId(zone.mode))
    requireThat(!teams || !zone.participants || zone.participants.every(id => teams.has(id)),
      'ZONE', 'Распределите всех участников зоны по командам выбранного режима')
    for (const cell of zone.cells) {
      requireThat(record(cell) && counter(cell.x) && counter(cell.y), 'ZONE', 'Нужны целые координаты зоны')
      const key = cell.x + ',' + cell.y
      requireThat(!cells.has(key), 'ZONE', 'Зоны перехода пересекаются')
      cells.set(key, i)
    }
  }
  return cells
}

export function membersOf(state, mode, selection, zone = false) {
  const roster = new Set(state.roster)
  if (selection !== undefined) {
    // Зона содержит авторский список. Удалённых за время партии в нём
    // пропускаем. Ручной выбор ведущего должен целиком входить в состав.
    if (zone && mode.teams) return selection.filter(id => roster.has(id))
    requireThat(list(selection, id => roster.has(id) && (!mode.teams || mode.teams.has(id)) &&
      (!mode.initiativeMembers || mode.initiativeMembers.has(id))), 'MODE', 'Проверьте выбранных участников')
    return selection
  }
  return mode.participants.filter(id => roster.has(id))
}

export function initialFlow(build, world, replay = false, opening, initialRoster) {
  const mode = build.modes.get(modeId(build.scene.mode))
  const roster = initialRoster ?? [...build.scene.participants]
  const members = initialRoster ? membersOf({ roster }, mode) : mode.participants
  const { turns, scores } = beginOrder(world, mode, members, replay, opening)
  return {
    mode: mode.id, roster, paused: false, modeAccess: true,
    turns, ...(scores && { opening: scores }),
  }
}

export function validateConditions(build, schema) {
  let names
  for (const mode of build.modes.values()) {
    if (mode.teams && mode.initiative) {
      mode.initiativeMembers = new Set([...mode.teams.keys()].filter(id => {
        const type = build.script.entities[id]?.type
        return schema.types[type]?.fields[mode.initiative.field]?.type === 'Number'
      }))
      for (const { scene } of build.atlas?.areas.values() ?? [build]) {
        for (const zone of scene.zones ?? []) if (modeId(zone.mode) === mode.id && zone.participants)
          requireThat(zone.participants.every(id => mode.initiativeMembers.has(id)),
            'MODE', 'Для инициативы нужно числовое поле у всех участников зоны')
      }
    }
    if (mode.initiative) for (const id of mode.participants) {
      const { type } = build.script.entities[id]
      requireThat(schema.types[type].fields[mode.initiative.field]?.type === 'Number',
        'MODE', 'Для инициативы нужно числовое поле у всех участников')
    }
    if (mode.after.length && !names) {
      names = new Set()
      for (const type of Object.values(schema.types)) {
        const groups = [type.actions, type.grants, ...Object.values(type.statuses).map(status => status.grants)]
        for (const group of groups) for (const name of Object.keys(group ?? {})) names.add(name)
      }
    }
    for (const rule of mode.after)
      requireThat(names.has(rule.action), 'MODE', 'Действие перехода отсутствует в правилах')
    for (const condition of [mode.enterWhen, mode.exitWhen, ...mode.after.map(rule => rule.when)]) {
      if (!condition) continue
      const { type } = build.script.entities[condition.id]
      requireThat(schema.types[type].fields[condition.field]?.type === 'Boolean',
        'MODE', 'Условие перехода должно ссылаться на логическое поле')
    }
  }
}

export function matches(world, condition) {
  return !condition || world.get(condition.id, condition.field) === (condition.equals ?? true)
}

export function allowed(build, world, state, id) {
  const from = build.modes.get(state.mode)
  return matches(world, from.exitWhen) && matches(world, build.modes.get(id).enterWhen)
}

export function afterAction(build, world, state, action) {
  const { after } = build.modes.get(state.mode)
  const index = after.findIndex(rule => rule.action === action && matches(world, rule.when))
  // Закрытый вход у первой подходящей строки не даёт перейти по следующей.
  if (index >= 0 && allowed(build, world, state, after[index].to)) return index
}

export function changeMode(build, world, state, target, selection, gm,
  { zone = false, replay = false, scores, after, beforeOrder } = {}) {
  const id = modeId(target)
  const from = build.modes.get(state.mode)
  const linked = after === undefined ? from.to.includes(id) : from.after[after]?.to === id
  requireThat(gm || (state.modeAccess && linked && (zone || selection === undefined) &&
    (replay || allowed(build, world, state, id))),
    'FORBIDDEN', 'Переход недоступен')
  const mode = build.modes.get(id)
  requireThat(mode && id !== state.mode, 'MODE', 'Выберите другой режим')
  const members = membersOf(state, mode, selection, zone)
  if (mode.flow === 'turns' || mode.blockPieces) beforeOrder?.()
  const order = beginOrder(world, mode, members, replay, scores)
  state.turns = order.turns
  state.mode = id
  return { start: true, scores: order.scores }
}

export function zoneAt(build, state, gm, from, to, world) {
  if ((gm && state.paused) || !from || !to || !build.zones.size) return
  const key = build.zones.get(to.x + ',' + to.y)
  if (key === undefined || key === build.zones.get(from.x + ',' + from.y)) return
  const target = modeId(build.scene.zones[key].mode)
  if (target !== state.mode && (gm || (state.modeAccess && build.modes.get(state.mode).to.includes(target))) &&
      (!world || allowed(build, world, state, target))) return key
}

export function describeMode({ id, label, flow, defaultLabel }) {
  return { id, label, flow, ...(defaultLabel && { defaultLabel: true }) }
}
