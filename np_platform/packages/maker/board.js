import {
  ancestry, catalogue, check, copy, entityLabel, entries, fieldsOf, get, group, identifier,
  inCampaign, list, own, record, same, set, updateList, valuesOf, writeAction,
} from './model.js'

export function terrainOf(source, inspection, map = source.campaign.scene?.map) {
  const ref = map?.terrain
  if (Array.isArray(ref)) return ref
  if (!record(ref)) return []
  const entity = catalogue(source).get(ref.id)?.entity
  return list(get(valuesOf(source, inspection, ref.id, entity), ref.field))
}

export function rectangular(tiles) {
  const width = tiles[0]?.length
  return !!width && tiles.every(row => Array.isArray(row) && row.length === width &&
    row.every(cost => Number.isFinite(cost) && cost >= 0))
}

export function positions(source, inspection, all = catalogue(source)) {
  const map = source.campaign.scene?.map
  const cells = new Map(), pieces = new Map()
  for (const id of list(map?.pieces)) {
    const entity = all.get(id)?.entity
    const values = valuesOf(source, inspection, id, entity)
    const x = get(values, map.x), y = get(values, map.y)
    pieces.set(id, { x, y })
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) continue
    const key = x + ',' + y
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(id)
  }
  return { cells, pieces }
}

export function mapErrors(source, inspection) {
  const map = source.campaign.scene?.map
  if (!map) return []
  const path = 'campaign.scene.map'
  const tiles = terrainOf(source, inspection)
  if (!rectangular(tiles)) return [{ code: 'MAP', path: path + '.terrain',
    message: 'Укажите прямоугольную сетку цен или проверьте ссылку на её источник.' }]
  const { cells, pieces } = positions(source, inspection)
  const errors = []
  list(map.pieces).forEach((id, index) => {
    const { x, y } = pieces.get(id)
    let reason
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y))
      reason = 'нужны целые координаты ' + map.x + ' и ' + map.y
    else if (tiles[y]?.[x] == null) reason = 'за пределами карты'
    else if (tiles[y][x] === 0) reason = 'закрытая клетка'
    else if (cells.get(x + ',' + y).length > 1) reason = 'несколько фигур в клетке'
    if (reason) errors.push({ code: 'MAP', path: path + '.pieces[' + index + ']', id, x, y,
      message: entityLabel(source, id) + ' (' + (x ?? '—') + ', ' + (y ?? '—') + ') — ' + reason })
  })
  return errors
}

export function grid(width, height, before = [], cost = 1) {
  check(Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 &&
    width * height <= 490000, 'Укажите целые размеры от 1. В сетке допустимо до 490 000 клеток.')
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => before[y]?.[x] ?? cost))
}

function writeTerrain(source, tiles, inspection) {
  const map = source.campaign.scene.map
  if (Array.isArray(map.terrain)) map.terrain = tiles
  else {
    const { id, field } = map.terrain
    const entity = inCampaign(source, id)
    const def = get(fieldsOf(source, inspection, entity.type), field)
    check(def?.writable && def.type === 'List<List<Number>>',
      'Для кисти нужен записываемый список строк чисел. Можно выбрать сетку в сцене.')
    set(group(entity, 'fields'), field, tiles)
  }
}

export function configureMap(source, inspection, { x, y, width, height, ref, keep = true }) {
  identifier(x)
  identifier(y)
  check(x !== y, 'Имена полей X и Y должны различаться.')
  const scene = group(source.campaign, 'scene')
  const map = scene.map
  const old = keep ? terrainOf(source, inspection) : []
  const tiles = grid(width, height, old)
  scene.map = { ...map, x, y, pieces: list(map?.pieces), terrain: ref ? copy(ref) : tiles }
  // Selecting an existing terrain with matching dimensions is just a reference
  // change. It must not shadow the package supplying the original entity.
  if (ref && !same(tiles, terrainOf(source, inspection))) writeTerrain(source, tiles, inspection)
}

export function paint(source, inspection, stroke, cost) {
  check(Number.isFinite(cost) && cost >= 0, 'Укажите неотрицательную цену.')
  const tiles = copy(terrainOf(source, inspection))
  for (const { x, y } of stroke) {
    check(Number.isSafeInteger(x) && Number.isSafeInteger(y) && tiles[y]?.[x] != null,
      'Эта клетка находится за пределами карты.')
    tiles[y][x] = cost
  }
  writeTerrain(source, tiles, inspection)
}

export function placeable(source, inspection, type) {
  const fields = fieldsOf(source, inspection, type)
  const map = source.campaign.scene?.map
  return map && [map.x, map.y].every(key => {
    const field = get(fields, key)
    return field?.writable && field.type === 'Number'
  })
}

export function place(source, inspection, id, x, y) {
  const map = source.campaign.scene.map
  const tiles = terrainOf(source, inspection)
  check(Number.isSafeInteger(x) && Number.isSafeInteger(y) && tiles[y]?.[x] != null,
    'За пределами карты.')
  check(tiles[y][x] > 0, 'Клетка закрыта. Нарисуйте проход или выберите другое место.')
  const occupants = positions(source, inspection).cells.get(x + ',' + y) ?? []
  const blocker = occupants.find(other => other !== id)
  check(!blocker, 'Клетка занята · ' + entityLabel(source, blocker) + '. Выберите свободное место.')
  const entity = inCampaign(source, id)
  check(placeable(source, inspection, entity.type),
    'Типу нужны изменяемые числовые поля ' + map.x + ' и ' + map.y + '.')
  const fields = group(entity, 'fields')
  set(fields, map.x, x)
  set(fields, map.y, y)
  map.pieces = updateList(map.pieces, id, true)
}

// A cell binding selects the destination. NP Engine checks occupancy. NP Script
// checks adjacency and reads the cost from the very same array as the brush.
export function stepRecipe(source, inspection, type, name, resource) {
  const map = source.campaign.scene.map
  check(placeable(source, inspection, type), 'Создайте карту и добавьте типу числовые координаты.')
  const def = source.rules.types[type]
  const fields = fieldsOf(source, inspection, type)
  const x = identifier(map.x), y = identifier(map.y)
  const step = {
    params: { x: 'Number', y: 'Number' },
    when: 'abs(self.' + x + ' - x) + abs(self.' + y + ' - y) == 1',
    do: ['self.' + x + ' = x', 'self.' + y + ' = y'],
  }
  if (resource) {
    check(get(fields, resource)?.writable && fields[resource].type === 'Number' &&
      resource !== x && resource !== y, 'Укажите изменяемый числовой ресурс.')
    if (Array.isArray(map.terrain)) {
      let i = 1
      while (own(source.rules.types, 'Сетка' + i) || catalogue(source).has('terrain' + i)) i++
      const id = 'terrain' + i, board = 'Сетка' + i
      set(source.rules.types, board, { fields: { цены: { type: 'List<List<Number>>' } } })
      set(group(source.campaign, 'entities'), id, { type: board, fields: { цены: map.terrain } })
      set(group(source.campaign, 'ui', 'fields', board), 'цены', { visibility: 'gm' })
      map.terrain = { id, field: 'цены' }
    }
    const { id, field } = map.terrain
    const all = catalogue(source)
    const board = all.get(id)?.entity?.type
    check(board && get(fieldsOf(source, inspection, board), field)?.type === 'List<List<Number>>',
      'Проверьте поле стоимости карты.')
    let binding = entries(fields).find(([, f]) => f.relation && f.type === board)?.[0]
    if (!binding) {
      binding = 'местность'
      while (own(fields, binding)) binding += '_'
      set(group(def, 'relations'), binding, board)
      set(group(source.campaign, 'ui', 'fields', type), binding, { visibility: 'gm' })
    }
    for (const [piece, { entity }] of all) {
      if (!ancestry(source, entity.type).includes(type)) continue
      const linked = get(entity.relations, binding)
      check(!linked || linked === id, 'Связь «' + binding + '» ведёт на другую карту у ' + piece + '.')
      if (!linked) set(group(inCampaign(source, piece), 'relations'), binding, id)
    }
    const rows = 'self.' + binding + '.' + field
    const price = 'get(' + rows + '[y], x, 0)'
    step.when += ' && x == floor(x) && y == floor(y) && y >= 0 && y < count(' + rows + ') && ' + price + ' > 0'
    step.cost = { [resource]: price }
  }
  writeAction(source, type, 'actions', null, name, step,
    { label: name, input: { kind: 'cell', x: 'x', y: 'y' } })
}
