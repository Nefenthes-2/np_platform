import { checkIcon, ensure, record, reference, references, text } from './checks.js'
import { checkAccess, entityAccessKeys } from './access.js'
import { catalogBoards, checkMaps, sceneMaps } from './maps.js'
import { checkModes } from './modes.js'
import { checkPanels } from './panels.js'
import { modifierPoint } from '../../shared/modifier-point.js'
import { checkPortals } from './portals.js'

function checkPractice({ practice, participants, hidden }, entities) {
  const path = 'campaign.scene.practice'
  references(practice, entities, path)
  ensure(practice.length, 'INPUT', path, 'выберите хотя бы одного героя для тренировки')
  const roster = new Set(participants)
  const privateIds = new Set(hidden)
  practice.forEach((id, i) => {
    const at = path + '[' + i + ']'
    ensure(roster.has(id), 'MISSING_REF', at, 'добавьте «' + id + '» в campaign.scene.participants')
    ensure(!privateIds.has(id), 'VISIBILITY', at, 'герой «' + id + '» скрыт в campaign.scene.hidden')
  })
}

export function checkedCampaign({ scene: source, ui: display = {} }, context) {
  const { entities, types } = context
  const path = 'campaign.scene'
  record(source, path, [
    'id', 'mode', 'participants', 'hidden', 'turnStart', 'map', 'modes', 'zones', 'practice', 'timers', 'atlas',
    'portals', 'boardLayout',
  ])
  const scene = { hidden: [], turnStart: null, map: null, ...source }
  text(scene.id, path + '.id')
  references(scene.participants, entities, path + '.participants')
  references(scene.hidden, entities, path + '.hidden')
  if (scene.practice !== undefined) checkPractice(scene, entities)
  const boards = checkMaps(scene, context).concat(catalogBoards(scene, context))
  checkPortals(scene, boards, context)
  const params = actionParams(types)
  const ui = checkedUI(display, { ...context, scene, params })
  checkModes(scene, { boards, params, actions: ui.actions, entities, types })
  return { scene, ui }
}

function presentation(meta, path, allowed) {
  record(meta, path, ['label', ...allowed])
  if (meta.label !== undefined) text(meta.label, path + '.label')
  for (const flag of ['compact', 'panelOnly', 'signed']) {
    if (meta[flag] !== undefined) {
      ensure(typeof meta[flag] === 'boolean', 'INPUT', path + '.' + flag, 'ожидается true или false')
    }
  }
  checkAccess(meta, path, allowed.includes('inventoryVisibility'))
}

function actionParams(types) {
  const params = new Map()
  for (const type of Object.values(types)) {
    const groups = [type.actions, type.grants, ...Object.values(type.statuses).map(status => status.grants)]
    for (const group of groups) {
      for (const [name, action] of Object.entries(group)) {
        if (!params.has(name)) params.set(name, [])
        params.get(name).push(action.params)
      }
    }
  }
  return params
}

function checkArea(area, path) {
  record(area, path, ['shape', 'radius'])
  ensure(['square', 'diamond', 'circle'].includes(area.shape), 'INPUT', path + '.shape',
    'выберите форму области square (квадрат), diamond (ромб) или circle (круг)')
  ensure(Number.isInteger(area.radius) && area.radius >= 1 && area.radius <= 32, 'INPUT', path + '.radius',
    'укажите целый радиус области от 1 до 32 клеток')
}

function checkInput(input, path, params, types, allowCells) {
  record(input, path)
  if (input.kind === 'cell') {
    record(input, path, ['kind', 'x', 'y', 'area'])
    ensure(allowCells, 'INPUT', path, 'для выбора клетки нужна карта')
    if (input.area !== undefined) checkArea(input.area, path + '.area')
    ensure(input.x !== input.y, 'INPUT', path, 'нужны разные имена параметров')
    for (const k of ['x', 'y']) {
      const field = input[k]
      text(field, path + '.' + k)
      ensure(params.every(p => Object.hasOwn(p, field) && p[field] === 'Number'), 'INPUT', path + '.' + k,
        'действию нужен числовой параметр «' + field + '»')
    }
  } else {
    ensure(input.kind === 'entity', 'INPUT', path + '.kind', 'ожидается cell или entity')
    ensure(input.area === undefined, 'INPUT', path + '.area', 'область доступна только при выборе клетки (kind: "cell")')
    record(input, path, ['kind', 'param'])
    text(input.param, path + '.param')
    const pointsToEntity = params.every(p => Object.hasOwn(p, input.param) && typeof p[input.param] === 'string' &&
      Object.hasOwn(types, p[input.param].replace(/\?$/, '')))
    ensure(pointsToEntity, 'INPUT', path + '.param', 'параметр «' + input.param + '» должен ссылаться на сущность')
  }
}

// Движок читает готовое описание по конкретному типу. Вычисляем наследование
// один раз, иначе скрытая у родителя характеристика станет публичной у потомка.
function inheritedFields(fields, types) {
  const inherited = new Map()
  function resolve(name) {
    if (inherited.has(name)) return inherited.get(name)
    const parent = types[name].extends
    const values = parent ? { ...resolve(parent) } : {}
    if (Object.hasOwn(fields, name)) {
      for (const [k, meta] of Object.entries(fields[name])) {
        values[k] = { ...values[k], ...meta }
      }
    }
    inherited.set(name, values)
    return values
  }
  for (const type of Object.keys(types)) resolve(type)
  return Object.fromEntries([...inherited].filter(([, group]) => Object.keys(group).length))
}

function checkOwners(meta, scene, world) {
  const participants = new Set(scene.participants)
  const onMap = new Set()
  for (const map of sceneMaps(scene)) {
    for (const id of map.pieces) onMap.add(id)
    if (map.terrain.id !== undefined) onMap.add(map.terrain.id)
  }
  for (const [id, info] of Object.entries(meta)) {
    if (info.ownerField === undefined) continue
    const path = 'campaign.ui.entities.' + id + '.ownerField'
    ensure(!participants.has(id), 'INPUT', path, 'участник сцены не может быть личным предметом')
    ensure(!onMap.has(id), 'INPUT', path,
      'личный предмет должен находиться вне карты и не может задавать её клетки')
    const owner = world.get(id, info.ownerField)
    if (owner === null) continue
    ensure(!Object.hasOwn(meta, owner) || meta[owner].ownerField === undefined,
      'INPUT', path, 'укажите участника напрямую. Цепочки личных предметов не поддерживаются')
    ensure(participants.has(owner), 'MISSING_REF', path, 'владелец «' + owner + '» должен входить в campaign.scene.participants')
  }
}

function checkGreeting(greeting, path, fields) {
  record(greeting, path, ['field', 'range'])
  const field = reference(fields, greeting.field, path + '.field')
  ensure(field.type === 'String' || field.type === 'String?', 'INPUT', path + '.field',
    'для реплики нужно текстовое поле String или String?')
  if (greeting.range !== undefined) {
    const distance = greeting.range
    ensure(Number.isInteger(distance) && distance >= 1 && distance <= 64,
      'INPUT', path + '.range', 'дальность реплики должна быть целым числом от 1 до 64 клеток')
  }
}

function checkParameters(parameters, entities, types, scene) {
  const root = 'campaign.ui.parameters'
  ensure(Array.isArray(parameters), 'SHAPE', root, 'нужен список параметров партии')
  ensure(parameters.length <= 64, 'LIMIT', root, 'разрешено не более 64 параметров партии')
  const maps = sceneMaps(scene)
  const seen = new Map()
  parameters.forEach((parameter, i) => {
    const path = root + '[' + i + ']'
    record(parameter, path, ['id', 'field', 'label', 'hint'])
    const { id, field, label, hint } = parameter
    const { type } = reference(entities, id, path + '.id')
    const at = path + '.field'
    const def = reference(types[type].fields, field, at)
    const editable = def.writable && !def.computed && !def.constant && !def.relation
    ensure(editable && ['Number', 'Boolean', 'String'].includes(def.type), 'INPUT', at,
      'выберите изменяемое поле типа Number, Boolean или String у объекта «' + id + '»')
    // Учитываем и другие доски, и временно отсутствующие фигуры.
    ensure(!maps.some(map => (field === map.x || field === map.y) && map.pieces.includes(id)),
      'MAP', at, 'координату фигуры «' + id + '» меняйте на карте')
    const pair = JSON.stringify([id, field])
    ensure(!seen.has(pair), 'DUPLICATE', at, 'поле уже выбрано в ' + seen.get(pair))
    seen.set(pair, path)
    if (label !== undefined) text(label, path + '.label')
    if (hint !== undefined) text(hint, path + '.hint', 2048)
  })
}

// Templates share all presentation fields with live objects. Only live
// objects can be checked against the current map and assigned owners.
export function checkEntityUI(meta, path, type, types, assets) {
  presentation(meta, path, ['portrait', 'ownerField', 'icon', 'greeting', ...entityAccessKeys])
  checkIcon(meta.icon, path + '.icon')
  if (meta.greeting !== undefined) checkGreeting(meta.greeting, path + '.greeting', type.fields)
  if (meta.portrait !== undefined) reference(assets, meta.portrait, path + '.portrait')
  if (meta.ownerField !== undefined) {
    const at = path + '.ownerField'
    const field = reference(type.fields, meta.ownerField, at)
    ensure(field.relation && Object.hasOwn(types, field.type.replace(/\?$/, '')), 'INPUT', at,
      'для владельца нужна одиночная связь типа T или T?')
  }
}

function checkedUI(source, { entities, assets, types, scene, params, world }) {
  const root = 'campaign.ui'
  record(source, root, ['entities', 'fields', 'actions', 'panels', 'parameters'])
  const ui = { entities: {}, fields: {}, actions: {}, ...source }
  if (ui.parameters !== undefined) checkParameters(ui.parameters, entities, types, scene)
  for (const [id, meta] of Object.entries(record(ui.entities, root + '.entities'))) {
    const path = root + '.entities.' + id
    const { type } = reference(entities, id, path)
    checkEntityUI(meta, path, types[type], types, assets)
  }
  checkOwners(ui.entities, scene, world)
  for (const [name, group] of Object.entries(record(ui.fields, root + '.fields'))) {
    const path = root + '.fields.' + name
    const { fields } = reference(types, name, path)
    for (const [field, meta] of Object.entries(record(group, path))) {
      const at = path + '.' + field
      const def = reference(fields, field, at)
      presentation(meta, at, ['visibility', 'maxField', 'compact', 'signed'])
      if (meta.signed) {
        ensure(def.type === 'Number' || def.type === 'Number?', 'INPUT', at + '.signed',
          'для показа знака нужно числовое поле Number или Number?')
      }
      if (meta.maxField !== undefined) {
        const max = reference(fields, meta.maxField, at + '.maxField')
        ensure(def.type === 'Number' && max.type === 'Number' && meta.maxField !== field, 'INPUT',
          at + '.maxField', 'для шкалы нужны два разных числовых поля')
      }
    }
  }
  // Keep cell targeting available while drawing the first map. Parameter
  // and area declarations still need checking, even on a vacant table.
  const allowCells = scene.map !== null || !scene.participants.length
  for (const [name, meta] of Object.entries(record(ui.actions, root + '.actions'))) {
    const path = root + '.actions.' + name
    ensure(params.has(name), 'MISSING_REF', path, 'не найдено действие «' + name + '»')
    presentation(meta, path, ['input', 'visibility', 'panelOnly', 'hint', 'icon', 'modifier'])
    checkIcon(meta.icon, path + '.icon')
    if (meta.hint !== undefined) text(meta.hint, path + '.hint', 2048)
    if (meta.input != null) checkInput(meta.input, path + '.input', params.get(name), types, allowCells)
    if (meta.modifier !== undefined) {
      const { error, key } = modifierPoint(name, meta, types)
      ensure(!error, 'INPUT', path + '.modifier' + (key ? '.' + key : ''), error)
    }
  }
  if (ui.panels !== undefined) checkPanels(ui.panels, types, params)
  ui.fields = inheritedFields(ui.fields, types)
  return ui
}
