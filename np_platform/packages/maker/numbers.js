// An optional painting tool over the author's existing NP Script data.
// A layer has no representation in scene.map: it is a field of the entity
// serving the prices. Resolve from the full world so a field used for prices
// on a different board can never become available as a drawing surface.
import {
  catalogue, check, entries, fieldsOf, get, group, inCampaign, own, record, sceneBoards, set, valuesOf,
} from './model.js'
import { grid, rectangular, terrainOf } from './board.js'

export function numberLayer(source, inspection, key, requested) {
  const { scene } = source.campaign
  const map = (key == null ? scene : get(scene?.atlas?.boards, key))?.map
  const ref = map?.terrain
  const layer = { ready: false, fields: [], shared: [] }
  const problem = reason => ({ ...layer, reason })
  if (!record(ref)) return problem('Для слоя правил выберите источником цен поле сущности в разделе «Сетка».')
  const { id } = ref
  const entity = catalogue(source).get(id)?.entity
  if (!entity) return problem('Не найден объект, у которого хранятся цены карты.')
  layer.id = id
  layer.type = entity.type
  const prices = new Set([ref.field])
  for (const [other, board] of sceneBoards(scene)) {
    if (board?.map?.terrain?.id !== id) continue
    prices.add(board.map.terrain.field)
    if (other !== (key ?? null)) layer.shared.push(board.label || other || scene.id)
  }
  layer.fields = entries(fieldsOf(source, inspection, entity.type))
    .filter(([name, def]) => def?.type === 'List<List<Number>>' && def.writable &&
      !def.relation && !def.computed && !def.constant && !prices.has(name)).map(([name]) => name)
  if (!layer.fields.length) return problem('У типа «' + entity.type +
    '» добавьте изменяемое поле List<List<Number>>. Поля цен всех карт исключены.')
  const field = requested ?? (layer.fields.length === 1 ? layer.fields[0] : null)
  if (!layer.fields.includes(field)) return problem('Выберите поле правил. Поля цен всех карт исключены.')
  layer.field = field
  const tiles = terrainOf(source, inspection, map)
  if (!rectangular(tiles)) return problem('Сначала проверьте размеры и источник цен этой карты.')
  const width = layer.width = tiles[0].length, height = layer.height = tiles.length
  const size = width + ' × ' + height
  const values = own(entity.fields, field) ? entity.fields[field] :
    get(valuesOf(source, inspection, id, entity), field)
  if (values === undefined || Array.isArray(values) && !values.length) {
    layer.init = 'empty'
    return problem('Поле пока пустое. Для рисования нужна сетка ' + size + '.')
  }
  if (!Array.isArray(values) || !values.every(row => Array.isArray(row) && row.every(Number.isFinite)))
    return problem('В поле есть данные, которые нельзя представить сеткой чисел. Проверьте значение у сущности.')
  layer.values = values
  if (values.length !== height || !values.every(row => row.length === width)) {
    const current = values.every(row => row.length === values[0].length) ?
      'Сетка поля ' + values[0].length + ' × ' + values.length : 'У строк разная длина'
    const expand = values.length <= height && values.every(row => row.length <= width)
    if (expand) layer.init = 'extend'
    return problem(current + ', карта ' + size + '. ' + (expand ?
      'Можно дополнить недостающие клетки нулями.' : 'Лишние данные не обрезаются. Проверьте поле у сущности.'))
  }
  let scale = 0, filled = 0
  for (const row of values) for (const value of row) if (value !== 0) {
    scale = Math.max(scale, Math.abs(value))
    filled++
  }
  return { ...layer, ready: true, filled, scale }
}

function write(source, layer, rows) {
  set(group(inCampaign(source, layer.id), 'fields'), layer.field, rows)
}

function current(source, inspection, key, expected) {
  const layer = numberLayer(source, inspection, key, expected.field)
  check(layer.id === expected.id && !!layer.field && layer.field === expected.field,
    'Источник изменился. Выберите поле правил ещё раз.')
  return layer
}

export function prepareNumbers(source, inspection, key, expected) {
  const layer = current(source, inspection, key, expected)
  check(layer.init && layer.init === expected.init && layer.width === expected.width && layer.height === expected.height,
    'Размер или содержимое поля изменилось. Проверьте выбранное поле.')
  write(source, layer, grid(layer.width, layer.height, layer.values, 0))
}

export function paintNumbers(source, inspection, key, expected, points, value) {
  check(Number.isFinite(value), 'Укажите конечное число для кисти.')
  const layer = current(source, inspection, key, expected)
  check(layer.ready, layer.reason)
  const rows = layer.values.slice()
  let changed = false
  for (const { x, y } of points) {
    check(Number.isSafeInteger(x) && Number.isSafeInteger(y) && x >= 0 && y >= 0 &&
      x < layer.width && y < layer.height, 'Клетка находится за пределами поля.')
    if (rows[y][x] === value) continue
    if (rows[y] === layer.values[y]) rows[y] = rows[y].slice()
    rows[y][x] = value
    changed = true
  }
  // An unchanged stroke must not shadow a value from a pack.
  if (changed) write(source, layer, rows)
}
