// Shared by Maker and Project. Paths are relative to one authored layer.
// Do not fill defaults here. Omitting a property matters for overlapping layers.
const own = Object.hasOwn
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const issue = (code, path, message) => ({ code, path, message })

export function isLayer(zone) {
  return record(zone) && (own(zone, 'id') || own(zone, 'logic') || own(zone, 'visual'))
}

export function isPortalZone(zone) {
  return isLayer(zone) && zone.logic?.portal === true
}

export function zoneAt(zones, x, y) {
  return (Array.isArray(zones) ? zones : []).filter(zone => isLayer(zone) &&
    Array.isArray(zone.cells) && zone.cells.some(cell => cell?.x === x && cell.y === y))
}

export const zoneKey = value => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= 256 && value !== '__proto__' && !/[\u0000-\u001f]/u.test(value)

export const zoneLabel = value => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= 120 && !value.includes('\0')

export function objectIssue(input, path, allowed) {
  if (!record(input)) return issue('SHAPE', path, 'ожидался объект')
  if (allowed) {
    for (const name of Object.keys(input)) {
      if (!allowed.includes(name)) return issue('KEY', path ? path + '.' + name : name, 'неизвестное поле')
    }
  }
  return null
}

export function cellIssue(cell, path, rows) {
  const shape = objectIssue(cell, path, ['x', 'y'])
  if (shape) return shape
  const { x, y } = cell
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0 ||
      (rows !== undefined && rows?.[y]?.[x] === undefined))
    return issue('MAP', path, 'укажите целые координаты клетки внутри карты')
  return null
}

function visualIssue(visual, assets) {
  const shape = objectIssue(visual, 'visual', ['color', 'opacity', 'texture'])
  if (shape) return shape
  const { color, opacity, texture } = visual
  if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color))
    return issue('MAP', 'visual.color', 'нужен цвет в формате #RRGGBB')
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)
    return issue('INPUT', 'visual.opacity', 'укажите непрозрачность от 0 до 1')
  if (texture === undefined) return null
  if (!zoneKey(texture)) return issue('ID', 'visual.texture', 'укажите ID изображения')
  if (assets !== undefined && !(assets instanceof Map || assets instanceof Set ? assets.has(texture) : own(assets, texture)))
    return issue('MISSING_REF', 'visual.texture', 'не найдено изображение «' + texture + '»')
  return null
}

const eventKeys = ['enter', 'leave', 'stay', 'turn']
const reserved = new Set(['true', 'false', 'null', 'constructor', 'prototype', '__proto__'])

function logicIssue(logic) {
  const shape = objectIssue(logic, 'logic', ['passable', 'cost', 'visibility', 'events', 'properties', 'portal'])
  if (shape) return shape
  const { passable, cost, visibility, events, properties, portal } = logic
  if (passable !== undefined && typeof passable !== 'boolean')
    return issue('INPUT', 'logic.passable', 'ожидается true или false')
  if (cost !== undefined && (!Number.isSafeInteger(cost) || cost <= 0))
    return issue('INPUT', 'logic.cost', 'стоимость должна быть положительным целым числом')
  if (visibility !== undefined && !['auto', 'show', 'hide'].includes(visibility))
    return issue('INPUT', 'logic.visibility', 'выберите auto, show или hide')
  if (portal !== undefined && portal !== true)
    return issue('INPUT', 'logic.portal', 'укажите true или уберите признак портала')
  if (events !== undefined) {
    const invalid = objectIssue(events, 'logic.events', eventKeys)
    if (invalid) return invalid
    for (const [phase, event] of Object.entries(events)) {
      if (!zoneKey(event) || reserved.has(event) || !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(event))
        return issue('EVENT', 'logic.events.' + phase, 'нужно имя события NP Script')
    }
  }
  if (properties !== undefined) {
    const invalid = objectIssue(properties, 'logic.properties')
    if (invalid) return invalid
    for (const [name, value] of Object.entries(properties)) {
      const path = 'logic.properties.' + name
      if (!zoneKey(name)) return issue('ID', path, 'нужно имя свойства зоны')
      if (!(Number.isFinite(value) || typeof value === 'string' || typeof value === 'boolean'))
        return issue('TYPE', path, 'ожидается число, строка или логическое значение')
    }
  }
  return null
}

// A standalone pack can refer to an external asset or linked terrain.
// Validate unresolved references again when all layers are assembled.
export function layerIssue(zone, { rows, assets } = {}) {
  const shape = objectIssue(zone, '', ['id', 'label', 'cells', 'hidden', 'visual', 'logic'])
  if (shape) return shape
  if (!zoneKey(zone.id)) return issue('ID', 'id', 'укажите ID зоны')
  if (!zoneLabel(zone.label)) return issue('TEXT', 'label', 'нужно название зоны до 120 символов')
  if (zone.hidden !== undefined && typeof zone.hidden !== 'boolean')
    return issue('INPUT', 'hidden', 'ожидается true или false')
  if (zone.visual === undefined && zone.logic === undefined)
    return issue('INPUT', '', 'добавьте оформление или логику зоны')
  const invalid = (zone.visual !== undefined && visualIssue(zone.visual, assets)) ||
    (zone.logic !== undefined && logicIssue(zone.logic))
  if (invalid) return invalid
  if (rows === null) return issue('MAP', '', 'для зон нужна карта')
  if (!Array.isArray(zone.cells) || !zone.cells.length)
    return issue('SHAPE', 'cells', 'отметьте клетки зоны')
  const seen = new Set()
  for (const [i, cell] of zone.cells.entries()) {
    const path = 'cells[' + i + ']'
    const problem = cellIssue(cell, path, rows)
    if (problem) return problem
    const id = cell.x + ',' + cell.y
    if (seen.has(id)) return issue('DUPLICATE', path, 'клетка повторяется в этой зоне')
    seen.add(id)
  }
  return null
}
