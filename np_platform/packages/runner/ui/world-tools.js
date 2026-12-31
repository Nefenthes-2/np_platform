// Command preparation for the GM palette. The engine is authoritative about
// permissions, references, terrain, occupancy and whether a whole edit is legal.
import { t } from '../locale.js'
import { changeNumber, numberRow } from './workshop-number.js'
import { matchesSource, searchTerms } from './widgets.js'

export const limits = Object.freeze({ paint: 1024, zone: 1024, stamp: 64, batch: 256 })

export function toolsOf(view) {
  return view?.role === 'gm' ? view.worldTools : undefined
}

export function materialsOf(view) {
  const tools = toolsOf(view)
  return tools && view.map ? tools.materials ?? view.map.landscape?.legend ?? {} : {}
}

export function filterObjects(view, query, filter, checked) {
  if (!toolsOf(view)) return []
  const terms = searchTerms(query)
  const created = new Set(view.worldTools.created)
  return Object.values(view.entities).filter(e => {
    if (filter === 'map' && !e.position || filter === 'outside' && e.position ||
        filter === 'hidden' && !e.hidden || filter === 'visible' && e.hidden ||
        filter === 'copies' && !created.has(e.id) || filter === 'selected' && !checked.has(e.id)) return false
    return matchesSource(terms, e)
  })
}

function supports(entity, field) {
  return entity.editable?.includes(field.name) && entity.fieldInfo?.[field.name]?.type === field.type
}

// A reserve or a piece on another board can have editable coordinates on
// its own sheet. Batch edits must use the atlas roster, not just position.
function protectedAxes(coordinates, ids) {
  if (!coordinates) return []
  const pieces = new Set(coordinates.pieces)
  return ids.some(id => pieces.has(id)) ? [coordinates.x, coordinates.y] : []
}

// List edits need an intersection. The map brush instead targets only pieces
// with the chosen writable field and type, even when several share one cell.
export function fieldsFor(entities, common = true, coordinates) {
  const axes = protectedAxes(coordinates, entities.map(e => e.id))
  const fields = new Map()
  for (const entity of common ? entities.slice(0, 1) : entities) {
    for (const name of entity.editable ?? []) {
      if (axes.includes(name)) continue
      const info = entity.fieldInfo?.[name]
      if (!info?.type) continue
      const key = JSON.stringify([name, info.type])
      if (fields.has(key)) continue
      const field = { key, name, type: info.type, label: info.label || name }
      if (!common || entities.every(e => supports(e, field))) fields.set(key, field)
    }
  }
  return [...fields.values()]
}

export function fieldValue(field, raw, clear = false) {
  if (!field) throw Error(t('Выберите поле.'))
  const type = field.type.replace(/\?$/, '')
  if (clear && type !== field.type) return null
  if (type === 'Number') {
    if (!raw.trim() || !Number.isFinite(Number(raw))) throw Error(t('Введите число.'))
    return Number(raw)
  }
  if (type === 'Boolean') {
    if (!['true', 'false'].includes(raw)) throw Error(t('Выберите значение.'))
    return raw === 'true'
  }
  if (/^(List|Map|Set)</.test(type) || field.structured) {
    try { return JSON.parse(raw) }
    catch { throw Error(t('Проверьте синтаксис JSON.')) }
  }
  if (!raw && type !== 'String') throw Error(t('Выберите значение.'))
  return raw
}

function requireTools(view) {
  const tools = toolsOf(view)
  if (!tools) throw Error(t('Инструменты ведущего недоступны.'))
  return tools
}

export function materialPrice(view, material) {
  const tools = toolsOf(view)
  if (tools?.canPaintCost && material !== undefined && Object.hasOwn(tools.materialCosts ?? {}, material))
    return tools.materialCosts[material]
}

const sightCodes = { auto: '0', hide: '1', show: '2' }

export function paintOptions(view, cost, material, visibility) {
  const tools = requireTools(view)
  const options = {}
  if (cost !== undefined) {
    if (!tools.canPaintCost) throw Error(t('Эта карта не поддерживает изменение цены.'))
    if (!Number.isFinite(cost) || cost < 0) throw Error(t('Цена должна быть числом от нуля.'))
    options.cost = cost
  }
  if (material !== undefined) {
    if (!Object.hasOwn(materialsOf(view), material)) throw Error(t('Покрытие недоступно на этой карте.'))
    options.material = material
  }
  if (visibility !== undefined) {
    if (!view.map || typeof visibility !== 'string' || !Object.hasOwn(sightCodes, visibility))
      throw Error(t('Ручная видимость клеток недоступна.'))
    options.visibility = visibility
  }
  if (!Object.keys(options).length) throw Error(t('Выберите покрытие или задайте цену.'))
  return options
}

export function stampOptions(view, source, visibility, count) {
  const tools = requireTools(view)
  if (!Object.hasOwn(view.entities, source)) throw Error(t('Выберите образец.'))
  const options = { source }
  if (visibility === 'hidden' || visibility === 'visible') options.hidden = visibility === 'hidden'
  if (count === undefined) {
    if (!view.map || !tools.stampable.includes(source))
      throw Error(t('Этот образец можно копировать только вне карты.'))
  } else {
    if (!Number.isInteger(count) || count < 1 || count > limits.stamp)
      throw Error(t('Можно создать от 1 до {limit} копий за раз.', { limit: limits.stamp }))
    options.count = count
  }
  return options
}

export function batchCommand(view, ids, { op, field, value, expression }) {
  const tools = requireTools(view)
  if (!['hide', 'show', 'set', 'erase'].includes(op)) throw Error(t('Выберите действие.'))
  const actors = [...new Set(ids)]
  if (!actors.length) throw Error(t('Выберите объекты.'))
  if (actors.length > limits.batch) throw Error(t('За раз можно изменить до {limit} объектов.', { limit: limits.batch }))
  if (actors.some(id => !Object.hasOwn(view.entities, id))) throw Error(t('Объект больше недоступен.'))
  const created = new Set(tools.created)
  if (op === 'erase' && !actors.every(id => created.has(id)))
    throw Error(t('Удалять можно только копии, созданные в партии.'))
  const command = { kind: 'batch', actors, op }
  if (op === 'set') {
    if (!field || (value === undefined && expression === undefined)) throw Error(t('Выберите поле.'))
    if (protectedAxes(tools.coordinates, actors).includes(field.name) ||
        !actors.every(id => supports(view.entities[id], field)))
      throw Error(t('Не у всех объектов доступно это поле.'))
    command.field = field.name
    if (expression !== undefined) {
      if (value !== undefined || typeof expression !== 'string' || !/^Number\??$/.test(field.type))
        throw Error(t('Не у всех объектов доступно это поле.'))
      for (const id of actors) changeNumber(expression, numberRow(view, view.entities[id], field.name))
      command.expression = expression.trim()
    } else command.value = value
  }
  return command
}

export function chosenCell(view, point) {
  if (!view.map || !point) throw Error(t('Выберите клетки на карте.'))
  const { x, y } = point
  if (!Number.isInteger(x) || !Number.isInteger(y) || view.map.tiles[y]?.[x] == null)
    throw Error(t('Клетка за границей карты.'))
  return { x, y }
}

export function brushCommand(view, brush, input) {
  const tools = requireTools(view)
  if (!view.map || !input?.length) throw Error(t('Выберите клетки на карте.'))
  const keys = new Set(), cells = []
  for (const point of input) {
    const { x, y } = chosenCell(view, point)
    const key = x + ',' + y
    if (keys.has(key)) continue
    keys.add(key)
    cells.push({ x, y })
  }
  if (brush.mode === 'zone') {
    const layer = view.map.zones?.find(zone => zone.id === brush.id)
    if (!layer || typeof brush.erase !== 'boolean') throw Error(t('Снова выберите зону на этой карте.'))
    if (cells.length > limits.zone) throw Error(t('За раз можно изменить до {limit} клеток.', { limit: limits.zone }))
    const existing = new Set(layer.cells.map(({ x, y }) => x + ',' + y))
    const changed = cells.filter(({ x, y }) => existing.has(x + ',' + y) === brush.erase)
    if (!changed.length) throw Error(t('Эти клетки не меняют форму зоны.'))
    if (brush.erase && changed.length === existing.size) throw Error(t('Оставьте в зоне хотя бы одну клетку.'))
    return { kind: 'zonePaint', id: brush.id, cells: changed, erase: brush.erase }
  }
  if (brush.mode === 'paint') {
    if (cells.length > limits.paint) throw Error(t('За раз можно изменить до {limit} клеток.', { limit: limits.paint }))
    const options = paintOptions(view, brush.cost, brush.material, brush.visibility)
    const { material, visibility } = options
    // A standard tile can reset a manually overridden price even if its
    // symbol is unchanged. The engine supplies the default, not the client.
    const cost = options.cost ?? materialPrice(view, material)
    if (cells.every(({ x, y }) => (cost === undefined || view.map.tiles[y][x] === cost) &&
        (material === undefined || view.map.landscape?.rows?.[y]?.[x] === material) &&
        (visibility === undefined || (tools.visibility?.[y]?.[x] ?? '0') === sightCodes[visibility])))
      throw Error(t('Такие значения уже заданы.'))
    return { kind: 'paint', cells, ...options }
  }
  if (brush.mode === 'stamp') {
    if (cells.length > limits.stamp)
      throw Error(t('Можно создать от 1 до {limit} копий за раз.', { limit: limits.stamp }))
    return { kind: 'stamp', cells, ...stampOptions(view, brush.source, brush.visibility) }
  }
  const created = new Set(tools.created)
  const actors = []
  for (const entity of Object.values(view.entities)) {
    const p = entity.position
    if (!p || !keys.has(p.x + ',' + p.y)) continue
    if (brush.mode === 'erase' && !created.has(entity.id)) continue
    if (brush.mode === 'set' && (!brush.field || !supports(entity, brush.field))) continue
    actors.push(entity.id)
  }
  if (!actors.length) throw Error(t('Под кистью нет подходящих фигур.'))
  return batchCommand(view, actors, { op: brush.mode, field: brush.field, value: brush.value, expression: brush.expression })
}
