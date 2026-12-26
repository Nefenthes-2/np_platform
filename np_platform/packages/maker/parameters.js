import {
  catalogue, check, entries, fieldsOf, group, list, own, record, sceneBoards,
} from './model.js'

export const parameterLimit = 64
export const parameterText = { label: 256, hint: 2048 }

// A reserve or a piece on another board is still positioned on its map.
// An ordinary entity may use the very same field names for unrelated data.
export function parameterFields(source, inspection) {
  const axes = new Map()
  for (const [, board] of sceneBoards(source.campaign.scene)) {
    const map = board?.map
    for (const id of list(map?.pieces)) {
      if (!axes.has(id)) axes.set(id, new Set())
      axes.get(id).add(map.x).add(map.y)
    }
  }
  const types = new Map(), available = new Map()
  for (const [id, { entity }] of catalogue(source)) {
    const type = entity?.type
    if (!type) continue
    if (!types.has(type)) {
      const fields = entries(fieldsOf(source, inspection, type)).filter(([, def]) =>
        def?.writable && !def.computed && !def.constant && !def.relation &&
        ['Number', 'Boolean', 'String'].includes(def.type))
      types.set(type, new Map(fields))
    }
    let fields = types.get(type)
    if (axes.has(id)) {
      fields = new Map(fields)
      for (const key of axes.get(id)) fields.delete(key)
    }
    if (fields.size) available.set(id, { entity, fields })
  }
  return available
}

// Keep the current row selectable when editing, including in a full list.
export function unusedParameters(available, rows, index) {
  const result = new Map(available)
  rows.forEach((row, i) => {
    const entry = result.get(row?.id)
    if (i === index || !entry?.fields.has(row.field)) return
    const fields = new Map(entry.fields)
    fields.delete(row.field)
    if (fields.size) result.set(row.id, { entity: entry.entity, fields })
    else result.delete(row.id)
  })
  return result
}

function checkParameter(row, available, rows, index) {
  check(record(row), 'Выберите сущность и поле для параметра партии.')
  const { id, field } = row
  check(available.has(id), 'Выберите существующую сущность с изменяемыми полями.')
  check(available.get(id).fields.has(field), 'Выберите изменяемое число, строку или логическое поле. Координаты фигур меняются на карте.')
  const previous = rows.findIndex((item, i) => i !== index && item?.id === id && item.field === field)
  check(previous < 0, 'Это поле уже выбрано в параметре № ' + (previous + 1) + '.')
  for (const [key, limit] of Object.entries(parameterText)) {
    const value = row[key]
    if (value === undefined) continue
    check(typeof value === 'string' && value.trim() && value.length <= limit && !value.includes('\0'),
      (key === 'label' ? 'Подпись' : 'Подсказка') + ' должна содержать от 1 до ' + limit + ' символов.')
  }
}

export function writeParameter(source, inspection, index, row, position) {
  const { parameters: rows = [] } = source.campaign.ui ?? {}
  check(Array.isArray(rows), 'Проверьте список параметров партии в исходнике.')
  if (index === undefined) check(rows.length < parameterLimit, 'Можно выбрать до 64 параметров партии.')
  else check(own(rows, index), 'Параметр уже удалён.')
  const target = position ?? index ?? rows.length
  const last = index === undefined ? rows.length : rows.length - 1
  check(Number.isInteger(target) && target >= 0 && target <= last, 'Укажите позицию от 1 до ' + (last + 1) + '.')
  checkParameter(row, parameterFields(source, inspection), rows, index)
  const ui = group(source.campaign, 'ui')
  if (!own(ui, 'parameters')) ui.parameters = rows
  if (index !== undefined) rows.splice(index, 1)
  rows.splice(target, 0, row)
}

export function removeParameter(source, index) {
  const ui = source.campaign.ui
  check(own(list(ui?.parameters), index), 'Параметр уже удалён.')
  ui.parameters.splice(index, 1)
  if (!ui.parameters.length) delete ui.parameters
}

export function parameterErrors(source, inspection) {
  const rows = source.campaign.ui?.parameters
  if (rows === undefined) return []
  const path = 'campaign.ui.parameters', code = 'PARAMETER'
  if (!Array.isArray(rows)) return [{ code, path, message: 'Нужен список параметров партии.' }]
  const errors = []
  if (rows.length > parameterLimit) errors.push({ code, path, message: 'Можно выбрать до 64 параметров партии.' })
  if (!rows.length) return []
  const available = parameterFields(source, inspection)
  rows.slice(0, parameterLimit).forEach((row, index) => {
    try { checkParameter(row, available, rows.slice(0, index)) }
    catch (error) {
      errors.push({ code, path: path + '[' + index + ']', message: 'Параметр № ' + (index + 1) + '. ' + error.message })
    }
  })
  return errors
}
