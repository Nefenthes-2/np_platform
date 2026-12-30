import { ensure, key, record, reference, scriptName, text } from './checks.js'
import { isLayer } from '../../shared/zone-layers.js'
import { passageIndex } from '../../shared/portal-network.js'

const base = new Map([['Travel', 'free'], ['Fight', 'turns']])
const aliases = new Map([['free', 'Travel'], ['turns', 'Fight']])
const modeKeys = [
  'label', 'flow', 'participants', 'actions', 'movement', 'turnStart', 'stepStart', 'stepEnd', 'to', 'enterWhen', 'exitWhen',
  'initiative', 'after', 'blockPieces', 'teams',
]

function event(value, path) {
  if (value === undefined || value === null) return
  scriptName(value, path, 'EVENT', 'нужно имя события NP Script')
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
  const movement = mode.movement === undefined ? undefined : list(mode.movement, path + '.movement', (id, at) => {
    ensure(params.has(id), 'MISSING_REF', at, 'не найдено действие «' + id + '» в правилах')
    ensure(allowed.has(id), 'MODE', at, 'добавьте «' + id + '» в список действий режима')
    // checkedUI уже сверил оба имени параметров и их типы во всех вариантах.
    ensure(Object.hasOwn(ui, id) && ui[id].input?.kind === 'cell', 'INPUT', at,
      'для «' + id + '» нужен выбор клетки в campaign.ui.actions.' + id + '.input')
  })
  return { allowed, movement }
}

function checkAfter(rules, path, { id, known, params, allowed, movement, entities, types }) {
  ensure(Array.isArray(rules), 'SHAPE', path, 'нужен список переходов после действия')
  ensure(rules.length <= 64, 'LIMIT', path, 'для одного режима разрешено не более 64 переходов после действий')
  // Одно действие может вести в разные режимы. Порядок условий задаёт автор.
  rules.forEach((rule, i) => {
    const at = path + '[' + i + ']'
    record(rule, at, ['action', 'to', 'when'])
    const action = at + '.action'
    key(rule.action, action)
    ensure(params.has(rule.action), 'MISSING_REF', action, 'не найдено действие «' + rule.action + '» в правилах')
    ensure(allowed.has(rule.action), 'MODE', action, 'добавьте «' + rule.action + '» в список действий режима')
    ensure(!movement?.has(rule.action), 'MODE', action, 'для перемещения используйте зоны карты')
    const target = modeRef(rule.to, at + '.to', known)
    ensure(target !== id, 'MODE', at + '.to', 'нужен переход в другой режим')
    condition(rule.when, at + '.when', entities, types)
  })
}

function checkTimers(timers, known, entities, types) {
  const root = 'campaign.scene.timers'
  ensure(Array.isArray(timers), 'SHAPE', root, 'нужен список таймеров')
  ensure(timers.length <= 64, 'LIMIT', root, 'разрешено не более 64 таймеров')
  timers.forEach((timer, i) => {
    const path = root + '[' + i + ']'
    record(timer, path, ['id', 'event', 'every', 'modes'])
    const entity = reference(entities, timer.id, path + '.id')
    scriptName(timer.event, path + '.event', 'EVENT', 'укажите имя события NP Script')
    const triggers = Object.values(types[entity.type].triggers)
    ensure(triggers.some(trigger => trigger.event === timer.event), 'EVENT', path + '.event',
      'у «' + timer.id + '» нет обработчика события «' + timer.event + '» в triggers')
    ensure(Number.isSafeInteger(timer.every) && timer.every > 0, 'INPUT', path + '.every',
      'укажите целый период от 1 до ' + Number.MAX_SAFE_INTEGER)
    if (timer.modes !== undefined) {
      const modes = list(timer.modes, path + '.modes', (id, at) => modeRef(id, at, known))
      ensure(modes.size, 'MODE', path + '.modes', 'выберите режим или уберите ограничение modes')
    }
  })
}

function initiativeField(id, field, path, entities, types) {
  const { fields } = types[entities[id].type]
  ensure(Object.hasOwn(fields, field) && fields[field].type === 'Number', 'INPUT', path,
    'для инициативы участнику «' + id + '» требуется поле «' + field + '» типа Number')
}

function checkInitiative(mode, path, roster, entities, types) {
  if (mode.initiative === undefined) return
  ensure(mode.flow === 'turns', 'MODE', path, 'инициатива доступна только в пошаговом режиме')
  record(mode.initiative, path, ['field', 'descending'])
  const { field, descending } = mode.initiative
  scriptName(field, path + '.field', 'INPUT', 'укажите имя числового поля инициативы')
  if (descending !== undefined) {
    ensure(typeof descending === 'boolean', 'INPUT', path + '.descending', 'ожидается true или false')
  }
  for (const id of mode.participants ?? roster) {
    initiativeField(id, field, path + '.field', entities, types)
  }
}

function checkTeams(mode, path, roster) {
  const { teams } = mode
  ensure(mode.flow === 'turns', 'MODE', path, 'команды доступны только в пошаговом режиме')
  ensure(Array.isArray(teams), 'SHAPE', path, 'нужен список команд')
  ensure(teams.length >= 2 && teams.length <= 64, 'LIMIT', path, 'укажите от 2 до 64 команд')
  const labels = new Set(), members = new Map()
  teams.forEach((team, i) => {
    const at = path + '[' + i + ']'
    record(team, at, ['label', 'members'])
    const label = typeof team.label === 'string' ? team.label.trim() : team.label
    text(label, at + '.label', 80)
    ensure(!labels.has(label), 'DUPLICATE', at + '.label', 'команда «' + label + '» уже есть')
    labels.add(label)
    list(team.members, at + '.members', (id, location) => {
      ensure(roster.has(id), 'MISSING_REF', location, 'добавьте «' + id + '» в campaign.scene.participants')
      ensure(!members.has(id), 'DUPLICATE', location, '«' + id + '» уже входит в команду «' + members.get(id) + '»')
      members.set(id, label)
    })
    ensure(team.members.length, 'INPUT', at + '.members', 'включите в команду хотя бы одного участника')
  })
  for (const id of mode.participants ?? roster) {
    ensure(members.has(id), 'MISSING_REF', path, 'назначьте участника режима «' + id + '» в команду')
  }
  return members
}

function checkZones({ zones = [], rows, path: root }, { known, roster, modes, entities, types, teams }) {
  ensure(Array.isArray(zones), 'SHAPE', root, 'нужен список зон')
  const occupied = new Map(), passable = passageIndex(zones)
  zones.forEach((zone, i) => {
    if (isLayer(zone)) return
    const path = root + '[' + i + ']'
    record(zone, path, ['mode', 'cells', 'participants'])
    const modeId = modeRef(zone.mode, path + '.mode', known)
    participants(zone.participants, path + '.participants', roster)
    const members = teams.get(modeId)
    if (members) zone.participants?.forEach((id, j) => {
      ensure(members.has(id), 'MISSING_REF', path + '.participants[' + j + ']',
        'назначьте «' + id + '» в команду режима «' + modeId + '» или уберите из состава зоны')
    })
    // Зона может заменить объявленный состав режима своим списком.
    const initiative = Object.hasOwn(modes, modeId) && modes[modeId].initiative
    if (initiative && zone.participants) {
      zone.participants.forEach((id, j) =>
        initiativeField(id, initiative.field, path + '.participants[' + j + ']', entities, types))
    }
    ensure(rows, 'MAP', path, 'для зон нужна карта')
    ensure(Array.isArray(zone.cells) && zone.cells.length > 0, 'SHAPE', path + '.cells', 'отметьте клетки зоны')
    zone.cells.forEach((cell, j) => {
      const at = path + '.cells[' + j + ']'
      record(cell, at, ['x', 'y'])
      const { x, y } = cell
      ensure(Number.isSafeInteger(x) && Number.isSafeInteger(y) && passable(rows, x, y),
        'MAP', at, 'клетка зоны должна быть проходимой и находиться на карте')
      const pos = y * rows[0].length + x
      ensure(!occupied.has(pos), 'DUPLICATE', at, 'клетка уже отмечена в ' + occupied.get(pos))
      occupied.set(pos, at)
    })
  })
}

export function checkModes(scene, { boards, params, actions, entities, types }) {
  // Псевдонимы разворачиваются только при проверке ссылок. У старых сборок
  // должны остаться прежние ключи, порядок и метка для чтения сохранений.
  const { modes = {}, timers = [] } = scene
  record(modes, 'campaign.scene.modes')
  const known = new Set([...base.keys(), ...Object.keys(modes)])
  const roster = new Set(scene.participants)
  const teams = new Map()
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
    if (mode.blockPieces !== undefined) {
      ensure(mode.flow === 'free', 'MODE', path + '.blockPieces',
        'уберите blockPieces из пошагового режима, в нём фигуры всегда преграждают путь')
      ensure(typeof mode.blockPieces === 'boolean', 'INPUT', path + '.blockPieces', 'ожидается true или false')
    }
    participants(mode.participants, path + '.participants', roster)
    if (mode.teams !== undefined) teams.set(id, checkTeams(mode, path + '.teams', roster))
    checkInitiative(mode, path + '.initiative', roster, entities, types)
    const { allowed, movement } = checkActions(mode, path, params, actions)
    if (mode.after !== undefined) {
      checkAfter(mode.after, path + '.after', { id, known, params, allowed, movement, entities, types })
    }
    condition(mode.enterWhen, path + '.enterWhen', entities, types)
    condition(mode.exitWhen, path + '.exitWhen', entities, types)
    event(mode.turnStart, path + '.turnStart')
    event(mode.stepStart, path + '.stepStart')
    if (mode.stepEnd !== undefined) {
      ensure(mode.flow === 'free', 'MODE', path + '.stepEnd', 'событие после шага доступно только в свободном режиме')
      event(mode.stepEnd, path + '.stepEnd')
    }
    if (mode.to !== undefined) list(mode.to, path + '.to', (target, at) => {
      const name = modeRef(target, at, known)
      ensure(name !== id, 'MODE', at, 'нужен переход в другой режим')
      return name
    })
  }
  checkTimers(timers, known, entities, types)
  for (const board of boards) checkZones(board, { known, roster, modes, entities, types, teams })
}
