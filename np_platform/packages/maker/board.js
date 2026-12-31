import {
  ancestry, catalogue, check, clearPresence, copy, entityInfo, entityLabel, entries, fieldsOf, get, group, identifier,
  inCampaign, list, names, own, record, same, sceneBoards, set, updateList, valuesOf, writeAction,
} from './model.js'
import { layerErrors, resizeLandscape } from './landscape.js'
import { mapSettingsErrors } from './grid-settings.js'
import { gridKind } from '../engine/grid.js'
import { layerPreview } from './zone-paint.js'
import { word as w } from './map-words.js'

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

export function presenceFields(source, inspection, type) {
  return entries(fieldsOf(source, inspection, type)).filter(([, def]) =>
    def?.type === 'Boolean' && !def.relation)
}

function checkPresence(source, inspection, all, id, field) {
  check(!list(source.campaign.scene?.participants).includes(id),
    'Участникам сцены нельзя задавать условие появления.')
  check(all.has(id) && presenceFields(source, inspection, all.get(id).entity?.type).some(([name]) => name === field),
    'Для появления выберите логическое поле этой фигуры, в том числе вычисляемое.')
}

export function setPresence(source, inspection, id, field) {
  const map = source.campaign.scene.map
  if (field == null) return clearPresence(map, id)
  check(list(map?.pieces).includes(id), 'Условие появления задаётся для фигуры на этой карте.')
  checkPresence(source, inspection, catalogue(source), id, field)
  set(group(map, 'presence'), id, field)
}

// Keep all authored coordinates for selection and the obstacle generator.
// Only an actual false value releases a cell. Never guess a calculation
// while the schema/inspection is unavailable.
export function positions(source, inspection, all = catalogue(source), map = source.campaign.scene?.map) {
  const cells = new Map(), pieces = new Map()
  const reserve = new Set(), waiting = new Map()
  for (const id of list(map?.pieces)) {
    const entity = all.get(id)?.entity
    const values = valuesOf(source, inspection, id, entity)
    const x = get(values, map.x), y = get(values, map.y)
    pieces.set(id, { x, y })
    if (own(map.presence, id) && get(values, map.presence[id]) === false) reserve.add(id)
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) continue
    const key = x + ',' + y
    const group = reserve.has(id) ? waiting : cells
    if (!group.has(key)) group.set(key, [])
    group.get(key).push(id)
  }
  const markers = waiting.size ? new Map(cells) : cells
  for (const [key, ids] of waiting) markers.set(key, [...(cells.get(key) || []), ...ids])
  return { cells, pieces, reserve, markers }
}

// The same member of a shared cell must be painted and picked up. A click
// cycles through the stack, a drag never advances it.
export function markerPiece(ids, selected) {
  return ids?.includes(selected) ? selected : ids?.[0]
}

export function mapErrors(source, inspection, preview) {
  const map = source.campaign.scene?.map
  if (!map) return []
  const path = 'campaign.scene.map'
  const tiles = terrainOf(source, inspection)
  if (!rectangular(tiles)) return [{ code: 'MAP', path: path + '.terrain',
    message: 'Укажите прямоугольную сетку цен или проверьте ссылку на её источник.' }]
  const all = catalogue(source)
  const { cells, pieces, reserve } = positions(source, inspection, all)
  const effective = (preview ?? layerPreview(source.campaign.scene, tiles)).tiles
  const errors = [...mapSettingsErrors(source, map), ...layerErrors(map, tiles)]
  if (own(map, 'presence') && !record(map.presence))
    errors.push({ code: 'MAP', path: path + '.presence', message: 'Условия появления должны быть словарём фигур и полей.' })
  for (const [id, field] of entries(map.presence)) {
    try {
      check(pieces.has(id), 'Этой фигуры нет в списке карты. Уберите условие появления или разместите её.')
      checkPresence(source, inspection, all, id, field)
    } catch (e) {
      errors.push({ code: 'MAP', path: path + '.presence.' + id, id,
        message: entityLabel(source, id) + ' · ' + e.message })
    }
  }
  list(map.pieces).forEach((id, index) => {
    const { x, y } = pieces.get(id)
    let reason
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y))
      reason = 'нужны целые координаты ' + map.x + ' и ' + map.y
    else if (tiles[y]?.[x] == null) reason = 'за пределами карты'
    else if (!reserve.has(id) && effective[y][x] === 0) reason = 'закрытая клетка'
    else if (!reserve.has(id) && cells.get(x + ',' + y).length > 1) reason = 'несколько фигур в клетке'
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

export function writeTerrain(source, tiles, inspection) {
  const map = source.campaign.scene.map
  if (Array.isArray(map.terrain)) map.terrain = tiles
  else {
    const { id, field } = map.terrain
    const entity = inCampaign(source, id)
    const def = get(fieldsOf(source, inspection, entity.type ?? catalogue(source).get(id)?.entity?.type), field)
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
  const linked = ref && ref.id === map?.terrain?.id && ref.field === map?.terrain?.field
  scene.map = { ...map, x, y, pieces: list(map?.pieces), terrain: linked ? map.terrain : ref ? copy(ref) : tiles }
  if (map?.landscape && (map.landscape.rows?.length !== height || map.landscape.rows?.[0]?.length !== width))
    resizeLandscape(scene.map, tiles)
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

// Only literal limits can be applied before the project has been evaluated.
// Expressions and status modifiers are checked on the actual candidate below.
export function positionLimits(inspection, map, id) {
  const type = get(inspection?.entities, id)?.type
  const fields = get(inspection?.schema?.types, type)?.fields
  const x = get(fields, map.x), y = get(fields, map.y)
  const min = spec => Number.isFinite(spec?.min) ? Math.ceil(spec.min) : 0
  const max = spec => Number.isFinite(spec?.max) ? Math.floor(spec.max) : Infinity
  return { left: min(x), right: max(x), top: min(y), bottom: max(y) }
}

export function acceptsPosition(bounds, point) {
  return !bounds || (point.x >= bounds.left && point.x <= bounds.right &&
    point.y >= bounds.top && point.y <= bounds.bottom)
}

export function verifyPositions(checked, axes, expected) {
  for (const { id, label, x, y } of expected) {
    const fields = get(checked.entities, id)?.fields
    const a = get(fields, axes.x), b = get(fields, axes.y)
    if (a === x && b === y) continue
    const actual = Number.isFinite(a) && Number.isFinite(b) ? ' (' + a + ', ' + b + ')' : ''
    throw new Error((label || id) + ' · ' + w('Правила меняют позицию', 'Rules change the position') +
      ' (' + x + ', ' + y + ') →' + (actual || w(' нет координат', ' no coordinates')) + '. ' +
      w('Проверьте границы полей координат или выберите другое место.',
        'Check the coordinate field limits or choose another placement.'))
  }
}

export function placeable(source, inspection, type) {
  const fields = fieldsOf(source, inspection, type)
  const map = source.campaign.scene?.map
  return map && [map.x, map.y].every(key => {
    const field = get(fields, key)
    return field?.writable && field.type === 'Number'
  })
}

// Use the existing placement index for pointer previews. The actual edit
// below always validates against its own copy of the current draft.
export function checkPlacement(source, tiles, { cells, reserve }, id, x, y) {
  check(id == null || !entityInfo(source, id)?.ownerField, 'Личные предметы нельзя размещать на карте.')
  check(Number.isSafeInteger(x) && Number.isSafeInteger(y) && tiles[y]?.[x] != null,
    'За пределами карты.')
  if (!reserve.has(id)) {
    check(tiles[y][x] > 0, 'Клетка закрыта. Нарисуйте проход или выберите другое место.')
    const blocker = cells.get(x + ',' + y)?.find(other => other !== id)
    check(!blocker, 'Клетка занята · ' + entityLabel(source, blocker) + '. Выберите свободное место.')
  }
}

export function place(source, inspection, id, x, y) {
  const map = source.campaign.scene.map
  const effective = layerPreview(source.campaign.scene, terrainOf(source, inspection)).tiles
  checkPlacement(source, effective, positions(source, inspection), id, x, y)
  check(acceptsPosition(positionLimits(inspection, map, id), { x, y }),
    w('Клетка за границами полей координат', 'Cell outside the coordinate field limits') + ' · ' + id)
  const entity = inCampaign(source, id)
  check(placeable(source, inspection, entity.type ?? catalogue(source).get(id)?.entity?.type),
    'Типу нужны изменяемые числовые поля ' + map.x + ' и ' + map.y + '.')
  const fields = group(entity, 'fields')
  set(fields, map.x, x)
  set(fields, map.y, y)
  map.pieces = updateList(map.pieces, id, true)
}

// Reuse a direct link only when it already targets the right object for
// every instance. Never redirect an author's relation to a different object.
export function bindWorldObject(source, type, id, suggested) {
  const all = catalogue(source)
  const target = all.get(id)?.entity?.type
  check(target && own(source.rules.types, target), 'Проверьте тип объекта «' + id + '».')
  const actors = [...all].filter(([, { entity }]) => ancestry(source, entity?.type).includes(type))
  const fields = fieldsOf(source, null, type)
  const matched = entries(fields).find(([key, f]) => f.relation && f.type === target &&
    actors.length && actors.every(([, { entity }]) => get(entity.relations, key) === id))
  if (matched) return 'self.' + identifier(matched[0])

  const reserved = new Set(names(fields))
  for (const [name, def] of entries(source.rules.types)) {
    if (!ancestry(source, name).includes(type)) continue
    for (const key of [...names(def?.fields), ...names(def?.relations)]) reserved.add(key)
  }
  let link = suggested, next = 1
  while (reserved.has(link)) link = suggested + (++next)
  set(group(source.rules.types[type], 'relations'), link, target)
  set(group(source.campaign, 'ui', 'fields', type), link, { visibility: 'gm' })
  for (const [piece] of actors) set(group(inCampaign(source, piece), 'relations'), link, id)
  return 'self.' + link
}

function linkTerrain(source, map) {
  if (!Array.isArray(map.terrain)) return
  let i = 1
  const all = catalogue(source)
  while (own(source.rules.types, 'Сетка' + i) || all.has('terrain' + i)) i++
  const id = 'terrain' + i, board = 'Сетка' + i
  set(source.rules.types, board, { fields: { цены: { type: 'List<List<Number>>' } } })
  set(group(source.campaign, 'entities'), id, { type: board, fields: { цены: map.terrain } })
  set(group(source.campaign, 'ui', 'fields', board), 'цены', { visibility: 'gm' })
  map.terrain = { id, field: 'цены' }
}

function priceByBoard(source, inspection, type) {
  const scene = source.campaign.scene
  const { id, field } = scene.atlas
  const selector = bindWorldObject(source, type, id, 'мир') + '.' + identifier(field)
  const expressions = []
  for (const [key, board] of sceneBoards(scene)) {
    const map = board?.map
    check(map && rectangular(terrainOf(source, inspection, map)), 'Проверьте сетку «' + (key ?? scene.id) + '».')
    linkTerrain(source, map)
    const ref = map.terrain
    const target = catalogue(source).get(ref.id)?.entity?.type
    check(get(fieldsOf(source, inspection, target), ref.field)?.type === 'List<List<Number>>',
      'Проверьте поле стоимости «' + (key ?? scene.id) + '».')
    const rows = bindWorldObject(source, type, ref.id, 'местность') + '.' + identifier(ref.field)
    const price = '(y >= 0 && y < count(' + rows + ') ? get(' + rows + '[y], x, 0) : 0)'
    expressions.push(selector + ' == ' + JSON.stringify(key ?? scene.id) + ' ? ' + price)
  }
  // Unknown boards added later require an explicit update of this action.
  return '(' + expressions.join(' : ') + ' : 0)'
}

// Only generate this when the author creates a step. Changing the board policy
// must never rewrite an existing NP Script action.
function stepRange(source, type, x, y) {
  const scene = source.campaign.scene
  const boards = sceneBoards(scene)
  const hex = boards.filter(([, b]) => gridKind(source.rules.grid, b?.map) === 'hex')
  const dx = 'abs(self.' + x + ' - x)', dy = 'abs(self.' + y + ' - y)'
  const square = dx + ' + ' + dy + ' == 1'
  if (!hex.length) return square

  // An even row reaches x and x - 1 in the next row. An odd row reaches
  // x and x + 1. NP Script predicates use the board's original coordinates.
  const offset = '(self.' + y + ' == 2 * floor(self.' + y + ' / 2) ? -1 : 1)'
  const adjacent = '(self.' + y + ' == y && ' + dx + ' == 1 || ' + dy +
    ' == 1 && (self.' + x + ' == x || x == self.' + x + ' + ' + offset + '))'
  if (hex.length === boards.length) return adjacent
  const { id, field } = scene.atlas
  const selector = bindWorldObject(source, type, id, 'мир') + '.' + identifier(field)
  const matches = hex.map(([key]) => selector + ' == ' + JSON.stringify(key ?? scene.id)).join(' || ')
  return '(' + matches + ' ? ' + adjacent + ' : ' + square + ')'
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
    when: stepRange(source, type, x, y),
    do: ['self.' + x + ' = x', 'self.' + y + ' = y'],
  }
  if (resource) {
    check(get(fields, resource)?.writable && fields[resource].type === 'Number' &&
      resource !== x && resource !== y, 'Укажите изменяемый числовой ресурс.')
    if (source.campaign.scene.atlas) {
      const price = priceByBoard(source, inspection, type)
      step.when += ' && x == floor(x) && y == floor(y) && ' + price + ' > 0'
      step.cost = { [resource]: price }
      return writeAction(source, type, 'actions', null, name, step,
        { label: name, input: { kind: 'cell', x: 'x', y: 'y' } })
    }
    linkTerrain(source, map)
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
