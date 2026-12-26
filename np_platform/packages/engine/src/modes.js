import { requireThat, token, record, counter } from './protocol.js'
import { makeTurns } from './turns.js'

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
      turnStart = scene.turnStart, stepStart, actions, movement, to = [], enterWhen, exitWhen } = raw
    validateEvent(turnStart)
    validateEvent(stepStart)
    requireThat(token(label) && participants(members) && list(to) &&
      (actions === undefined || list(actions)) &&
      (movement === undefined || list(movement, name => token(name) && (!actions || actions.includes(name)) &&
        build.ui?.actions?.[name]?.input?.kind === 'cell')),
    'MODE', 'Проверьте состав, действия и переходы режима')
    for (const condition of [enterWhen, exitWhen]) {
      if (condition === undefined) continue
      requireThat(record(condition) && token(condition.id) && token(condition.field) &&
        Object.hasOwn(build.script.entities, condition.id) &&
        (condition.equals === undefined || typeof condition.equals === 'boolean'),
      'MODE', 'Для перехода нужна ссылка на логическое поле')
    }
    modes.set(id, { id, label, flow, participants: members, turnStart, stepStart, actions, movement,
      to: to.map(modeId), enterWhen, exitWhen })
  }
  for (const mode of modes.values()) {
    requireThat(list(mode.to, id => modes.has(id) && id !== mode.id), 'MODE', 'Неизвестный или повторный переход')
  }
  requireThat(modes.has(modeId(scene.mode)), 'MODE', 'Неизвестный стартовый режим')

  const cells = new Map()
  requireThat(scene.zones === undefined || Array.isArray(scene.zones), 'ZONE', 'Ожидался список зон')
  for (const [i, zone] of (scene.zones ?? []).entries()) {
    requireThat(scene.map && record(zone) && modes.has(modeId(zone.mode)) &&
      (zone.participants === undefined || participants(zone.participants)) &&
      Array.isArray(zone.cells) && zone.cells.length > 0, 'ZONE', 'Проверьте режим и состав зоны')
    for (const cell of zone.cells) {
      requireThat(record(cell) && counter(cell.x) && counter(cell.y), 'ZONE', 'Нужны целые координаты зоны')
      const key = cell.x + ',' + cell.y
      requireThat(!cells.has(key), 'ZONE', 'Зоны перехода пересекаются')
      cells.set(key, i)
    }
  }
  build.modes = modes
  build.zones = cells
}

export function membersOf(state, mode, selection) {
  const roster = new Set(state.roster)
  if (selection !== undefined) {
    requireThat(list(selection, id => roster.has(id)), 'MODE', 'Проверьте выбранных участников')
    return selection
  }
  return mode.participants.filter(id => roster.has(id))
}

export function initialFlow(build, world) {
  const mode = build.modes.get(modeId(build.scene.mode))
  return {
    mode: mode.id, roster: [...build.scene.participants], paused: false, modeAccess: true,
    turns: makeTurns(world, mode.flow, mode.participants),
  }
}

export function validateConditions(build, schema) {
  for (const mode of build.modes.values()) {
    for (const condition of [mode.enterWhen, mode.exitWhen]) {
      if (!condition) continue
      const { type } = build.script.entities[condition.id]
      requireThat(schema.types[type].fields[condition.field]?.type === 'Boolean',
        'MODE', 'Условие перехода должно ссылаться на логическое поле')
    }
  }
}

function matches(world, condition) {
  return !condition || world.get(condition.id, condition.field) === (condition.equals ?? true)
}

export function allowed(build, world, state, id) {
  const from = build.modes.get(state.mode)
  return matches(world, from.exitWhen) && matches(world, build.modes.get(id).enterWhen)
}

export function changeMode(build, world, state, target, selection, gm, { zone = false, replay = false } = {}) {
  const id = modeId(target)
  const from = build.modes.get(state.mode)
  requireThat(gm || (state.modeAccess && from.to.includes(id) && (zone || selection === undefined) &&
    (replay || allowed(build, world, state, id))),
    'FORBIDDEN', 'Переход недоступен')
  const mode = build.modes.get(id)
  requireThat(mode && id !== state.mode, 'MODE', 'Выберите другой режим')
  const members = membersOf(state, mode, selection)
  state.turns = makeTurns(world, mode.flow, members)
  state.mode = id
  return { start: true }
}

export function zoneAt(build, state, gm, from, to, world) {
  if (!from || !to || !build.zones.size) return
  const key = build.zones.get(to.x + ',' + to.y)
  if (key === undefined || key === build.zones.get(from.x + ',' + from.y)) return
  const target = modeId(build.scene.zones[key].mode)
  if (target !== state.mode && (gm || (state.modeAccess && build.modes.get(state.mode).to.includes(target))) &&
      (!world || allowed(build, world, state, target))) return key
}

export function describeMode({ id, label, flow }) {
  return { id, label, flow }
}
