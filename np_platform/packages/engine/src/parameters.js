import { record, requireThat, token } from './protocol.js'

function optionalText(value, limit) {
  return value === undefined || (typeof value === 'string' && value.trim().length > 0 &&
    value.length <= limit && !value.includes('\0'))
}

export function validateParameters(build, schema) {
  const parameters = build.ui?.parameters
  if (parameters === undefined) return
  requireThat(Array.isArray(parameters) && parameters.length <= 64,
    'PARAMETER', 'Допустимо до 64 параметров партии')
  const seen = new Set()
  const map = build.scene.map
  for (const item of parameters) {
    requireThat(record(item) && Object.keys(item).every(key => ['id', 'field', 'label', 'hint'].includes(key)) &&
      token(item.id) && token(item.field) && optionalText(item.label, 256) && optionalText(item.hint, 2048),
    'PARAMETER', 'Проверьте объект, поле, подпись и подсказку параметра')
    const { id, field } = item
    const key = JSON.stringify([id, field])
    requireThat(!seen.has(key), 'PARAMETER', 'Поле уже есть в параметрах партии')
    seen.add(key)
    const entity = Object.hasOwn(build.script.entities, id) && build.script.entities[id]
    const def = entity && schema.types[entity.type].fields[field]
    // В атласе поля координат общие. Фигура на другой доске или вне
    // карты по условию появления всё равно управляется расстановкой.
    const piece = build.atlas?.pieces.has(id) ?? map?.pieces.includes(id)
    requireThat(def?.writable && !def.constant && !def.computed && !def.relation &&
      ['Number', 'Boolean', 'String'].includes(def.type) && !(piece && (field === map.x || field === map.y)),
    'PARAMETER', 'Выберите изменяемое число, логическое поле или строку вне координат фигуры')
  }
}

// Границы зависят от состояния мира, в том числе от статусов и связей.
// Сами значения и подписи полей уже есть в листах ведущего.
export function parameterView(parameters, world, entities) {
  return parameters.map(item => {
    const { id, field } = item
    if (entities[id].fieldInfo[field].type !== 'Number') return item
    const view = { ...item }
    const { min, max } = world.describe(id, field)
    if (Number.isFinite(min)) view.min = min
    if (Number.isFinite(max)) view.max = max
    return view
  })
}
