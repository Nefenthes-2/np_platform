import { ensure, key, record, reference, text } from './checks.js'

const base = new Map([['Travel', 'free'], ['Fight', 'turns']])
const aliases = new Map([['free', 'Travel'], ['turns', 'Fight']])
const modeKeys = [
  'label', 'flow', 'participants', 'actions', 'movement', 'turnStart', 'stepStart', 'to', 'enterWhen', 'exitWhen',
]

function event(value, path) {
  if (value === undefined || value === null) return
  text(value, path)
  ensure(/^[\p{L}_][\p{L}\p{N}_]*$/u.test(value) &&
    !['true', 'false', 'null', 'constructor', 'prototype', '__proto__'].includes(value),
    'EVENT', path, 'нужно имя события NP Script')
}

function condition(value, path, entities, types) {
  if (value === undefined) return
  record(value, path, ['id', 'field', 'equals'])
  const { type } = reference(entities, value.id, path + '.id')
  // Смотрим тип поля после всех замен объекта. Текущее значение может
  // измениться в ходе партии, в том числе у вычисляемого или скрытого поля.
  const field = reference(types[type].fields, value.field, path + '.field')
  ensure(field.type === 'Boolean', 'INPUT', path + '.field', 'для условия перехода нужно поле Boolean')
  if (value.equals !== undefined) {
    ensure(typeof value.equals === 'boolean', 'INPUT', path + '.equals', 'ожидается true или false')
  }
}

function modeRef(id, path, known) {
  key(id, path)
  const name = aliases.get(id) ?? id
  ensure(known.has(name), 'MODE', path, 'режим «' + id + '» не объявлен в campaign.scene.modes')
  return name
}

function list(values, path, check) {
  ensure(Array.isArray(values), 'SHAPE', path, 'нужен список ID')
  const seen = new Set()
  values.forEach((value, i) => {
    const at = path + '[' + i + ']'
    key(value, at)
    const id = check(value, at) ?? value
    ensure(!seen.has(id), 'DUPLICATE', at, 'повтор ID «' + value + '»')
    seen.add(id)
  })
  return seen
}

function participants(values, path, roster) {
  if (values === undefined) return
  list(values, path, (id, at) => {
    ensure(roster.has(id), 'MISSING_REF', at, 'добавьте «' + id + '» в campaign.scene.participants')
  })
}

function checkActions(mode, path, params, ui) {
  // Используем объявления из схемы, включая выдачу предметом или статусом.
  // В начале партии владелец и временные действия ещё могут отсутствовать.
  const allowed = mode.actions === undefined ? params : list(mode.actions, path + '.actions', (id, at) => {
    ensure(params.has(id), 'MISSING_REF', at, 'не найдено действие «' + id + '» в правилах')
  })
  if (mode.movement === undefined) return
  list(mode.movement, path + '.movement', (id, at) => {
    ensure(params.has(id), 'MISSING_REF', at, 'не найдено действие «' + id + '» в правилах')
    ensure(allowed.has(id), 'MODE', at, 'добавьте «' + id + '» в список действий режима')
    // checkedUI уже сверил оба имени параметров и их типы во всех вариантах.
    ensure(Object.hasOwn(ui, id) && ui[id].input?.kind === 'cell', 'INPUT', at,
      'для «' + id + '» нужен выбор клетки в campaign.ui.actions.' + id + '.input')
  })
}

function checkZones(zones, rows, known, roster) {
  const root = 'campaign.scene.zones'
  ensure(Array.isArray(zones), 'SHAPE', root, 'нужен список зон')
  const occupied = new Map()
  zones.forEach((zone, i) => {
    const path = root + '[' + i + ']'
    record(zone, path, ['mode', 'cells', 'participants'])
    modeRef(zone.mode, path + '.mode', known)
    participants(zone.participants, path + '.participants', roster)
    ensure(rows, 'MAP', path, 'для зон нужна карта')
    ensure(Array.isArray(zone.cells) && zone.cells.length > 0, 'SHAPE', path + '.cells', 'отметьте клетки зоны')
    zone.cells.forEach((cell, j) => {
      const at = path + '.cells[' + j + ']'
      record(cell, at, ['x', 'y'])
      const { x, y } = cell
      ensure(Number.isSafeInteger(x) && Number.isSafeInteger(y) && rows[y]?.[x] > 0,
        'MAP', at, 'клетка зоны должна быть проходимой и находиться на карте')
      const pos = y * rows[0].length + x
      ensure(!occupied.has(pos), 'DUPLICATE', at, 'клетка уже отмечена в ' + occupied.get(pos))
      occupied.set(pos, at)
    })
  })
}

export function checkModes(scene, { rows, params, actions, entities, types }) {
  // Псевдонимы разворачиваются только при проверке ссылок. У старых сборок
  // должны остаться прежние ключи, порядок и метка для чтения сохранений.
  const { modes = {}, zones = [] } = scene
  record(modes, 'campaign.scene.modes')
  const known = new Set([...base.keys(), ...Object.keys(modes)])
  const roster = new Set(scene.participants)
  modeRef(scene.mode, 'campaign.scene.mode', known)
  event(scene.turnStart, 'campaign.scene.turnStart')
  for (const [id, mode] of Object.entries(modes)) {
    const path = 'campaign.scene.modes.' + id
    key(id, path)
    ensure(!aliases.has(id), 'MODE', path, 'вместо «' + id + '» укажите «' + aliases.get(id) + '»')
    record(mode, path, modeKeys)
    if (mode.label !== undefined) text(mode.label, path + '.label')
    ensure(mode.flow === 'free' || mode.flow === 'turns', 'MODE', path + '.flow', 'ожидается free или turns')
    if (base.has(id)) ensure(mode.flow === base.get(id), 'MODE', path + '.flow', 'для ' + id + ' нужен ' + base.get(id))
    participants(mode.participants, path + '.participants', roster)
    checkActions(mode, path, params, actions)
    condition(mode.enterWhen, path + '.enterWhen', entities, types)
    condition(mode.exitWhen, path + '.exitWhen', entities, types)
    event(mode.turnStart, path + '.turnStart')
    event(mode.stepStart, path + '.stepStart')
    if (mode.to !== undefined) list(mode.to, path + '.to', (target, at) => {
      const name = modeRef(target, at, known)
      ensure(name !== id, 'MODE', at, 'нужен переход в другой режим')
      return name
    })
  }
  checkZones(zones, rows, known, roster)
}
