import { ensure, record, reference, text } from './checks.js'
import { checkModes } from './modes.js'

function references(ids, entities, path) {
  ensure(Array.isArray(ids), 'SHAPE', path, 'нужен список ID')
  const seen = new Set()
  ids.forEach((id, i) => {
    const at = path + '[' + i + ']'
    reference(entities, id, at)
    ensure(!seen.has(id), 'DUPLICATE', at, 'повтор ID «' + id + '»')
    seen.add(id)
  })
}

function checkMap(map, entities, world) {
  const path = 'campaign.scene.map'
  record(map, path, ['x', 'y', 'pieces', 'terrain'])
  const { x, y, pieces, terrain } = map
  text(x, path + '.x')
  text(y, path + '.y')
  ensure(x !== y, 'MAP', path, 'координатам нужны разные поля')
  references(pieces, entities, path + '.pieces')
  let rows = terrain
  if (!Array.isArray(terrain)) {
    record(terrain, path + '.terrain', ['id', 'field'])
    reference(entities, terrain.id, path + '.terrain.id')
    text(terrain.field, path + '.terrain.field')
    try {
      rows = world.get(terrain.id, terrain.field)
    } catch {
      ensure(false, 'MISSING_REF', path + '.terrain.field', 'у объекта карты нет поля «' + terrain.field + '»')
    }
  }
  ensure(Array.isArray(rows) && rows.length && Array.isArray(rows[0]) && rows[0].length,
    'MAP', path + '.terrain', 'ожидалась непустая сетка стоимости клеток')
  const width = rows[0].length
  rows.forEach((row, i) => {
    const rowPath = path + '.terrain[' + i + ']'
    ensure(Array.isArray(row) && row.length === width, 'MAP', rowPath, 'ширина строк должна совпадать')
    row.forEach((cost, j) => ensure(Number.isFinite(cost) && cost >= 0,
      'MAP', rowPath + '[' + j + ']', 'нужна неотрицательная стоимость клетки'))
  })
  const occupied = new Map()
  pieces.forEach((id, i) => {
    const at = path + '.pieces[' + i + ']'
    let px, py
    try {
      px = world.get(id, x)
      py = world.get(id, y)
    } catch {
      ensure(false, 'MISSING_REF', at, 'объекту «' + id + '» нужны поля «' + x + '» и «' + y + '»')
    }
    ensure(Number.isSafeInteger(px) && Number.isSafeInteger(py) && rows[py]?.[px] > 0,
      'MAP', at, 'объект «' + id + '» за пределами карты или на закрытой клетке')
    const pos = py * width + px
    ensure(!occupied.has(pos), 'MAP', at, 'объект «' + id + '» на клетке «' + occupied.get(pos) + '»')
    occupied.set(pos, id)
  })
  return rows
}

export function checkedCampaign({ scene: source, ui: display = {} }, entities, assets, world, types) {
  const path = 'campaign.scene'
  record(source, path, ['id', 'mode', 'participants', 'hidden', 'turnStart', 'map', 'modes', 'zones'])
  const scene = { hidden: [], turnStart: null, map: null, ...source }
  text(scene.id, path + '.id')
  references(scene.participants, entities, path + '.participants')
  references(scene.hidden, entities, path + '.hidden')
  const rows = scene.map === null ? null : checkMap(scene.map, entities, world)
  const params = actionParams(types)
  const ui = checkedUI(display, entities, assets, types, scene, params)
  checkModes(scene, { rows, params, actions: ui.actions, entities, types })
  return { scene, ui }
}

function presentation(meta, path, allowed) {
  record(meta, path, ['label', ...allowed])
  if (meta.label !== undefined) text(meta.label, path + '.label')
  if (meta.visibility !== undefined) {
    ensure(['public', 'owner', 'gm'].includes(meta.visibility), 'VISIBILITY', path + '.visibility',
      'доступ задаётся как public, owner или gm')
  }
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

function checkInput(input, path, params, types, map) {
  record(input, path)
  if (input.kind === 'cell') {
    record(input, path, ['kind', 'x', 'y'])
    ensure(map, 'INPUT', path, 'для выбора клетки нужна карта')
    ensure(input.x !== input.y, 'INPUT', path, 'нужны разные имена параметров')
    for (const k of ['x', 'y']) {
      const field = input[k]
      text(field, path + '.' + k)
      ensure(params.every(p => Object.hasOwn(p, field) && p[field] === 'Number'), 'INPUT', path + '.' + k,
        'действию нужен числовой параметр «' + field + '»')
    }
  } else {
    ensure(input.kind === 'entity', 'INPUT', path + '.kind', 'ожидается cell или entity')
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

function checkedUI(source, entities, assets, types, scene, params) {
  const root = 'campaign.ui'
  record(source, root, ['entities', 'fields', 'actions'])
  const ui = { entities: {}, fields: {}, actions: {}, ...source }
  for (const [id, meta] of Object.entries(record(ui.entities, root + '.entities'))) {
    const path = root + '.entities.' + id
    reference(entities, id, path)
    presentation(meta, path, ['portrait'])
    if (meta.portrait !== undefined) reference(assets, meta.portrait, path + '.portrait')
  }
  for (const [name, group] of Object.entries(record(ui.fields, root + '.fields'))) {
    const path = root + '.fields.' + name
    const { fields } = reference(types, name, path)
    for (const [field, meta] of Object.entries(record(group, path))) {
      const at = path + '.' + field
      const def = reference(fields, field, at)
      presentation(meta, at, ['visibility', 'maxField'])
      if (meta.maxField !== undefined) {
        const max = reference(fields, meta.maxField, at + '.maxField')
        ensure(def.type === 'Number' && max.type === 'Number' && meta.maxField !== field, 'INPUT',
          at + '.maxField', 'для шкалы нужны два разных числовых поля')
      }
    }
  }
  for (const [name, meta] of Object.entries(record(ui.actions, root + '.actions'))) {
    const path = root + '.actions.' + name
    ensure(params.has(name), 'MISSING_REF', path, 'не найдено действие «' + name + '»')
    presentation(meta, path, ['input', 'visibility'])
    if (meta.input != null) checkInput(meta.input, path + '.input', params.get(name), types, scene.map)
  }
  ui.fields = inheritedFields(ui.fields, types)
  return ui
}
