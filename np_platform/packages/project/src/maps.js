import { ensure, key, record, reference, references, text } from './checks.js'
import { checkFog, checkLandscape } from './vision.js'
import { validFit } from '../../shared/map-fit.js'
import { passageIndex } from '../../shared/portal-network.js'

function checkPresence(map, path, { entities, world, types, participants }) {
  const absent = new Set()
  if (map.presence === undefined) return absent
  const pieces = new Set(map.pieces)
  for (const [id, field] of Object.entries(record(map.presence, path))) {
    const at = path + '.' + id
    ensure(pieces.has(id), 'MISSING_REF', at, 'добавьте «' + id + '» в pieces этой карты')
    ensure(!participants.has(id), 'MAP', at, 'условие появления доступно только фигурам вне списка участников сцены')
    const def = reference(types[entities[id].type].fields, field, at)
    ensure(def.type === 'Boolean', 'INPUT', at, 'для появления «' + id + '» нужно поле Boolean')
    if (!world.get(id, field)) absent.add(id)
  }
  return absent
}

function checkMap(map, path, context, zones, home) {
  const { entities, world, types } = context
  record(map, path, ['x', 'y', 'pieces', 'terrain', 'landscape', 'fog', 'presence', 'grid', 'background', 'backgroundFit'])
  const { x, y, pieces, terrain, landscape, fog } = map
  if (map.grid !== undefined) {
    ensure(map.grid === 'square' || map.grid === 'hex', 'MAP', path + '.grid', 'выберите square или hex')
    ensure(context.policy === 'both' || map.grid === context.policy, 'MAP', path + '.grid',
      'для этой карты выберите ' + context.policy + ' или разрешите обе сетки в rules.grid')
  }
  if (map.background !== undefined) reference(context.assets, map.background, path + '.background')
  if (map.backgroundFit !== undefined) ensure(map.background !== undefined && validFit(map.backgroundFit),
    'MAP', path + '.backgroundFit', 'укажите подложку, область изображения и угол поворота')
  if (home) {
    for (const axis of ['x', 'y']) {
      ensure(map[axis] === home[axis], 'MAP', path + '.' + axis,
        'на всех картах используйте поле «' + home[axis] + '» для координаты ' + axis)
    }
  }
  text(x, path + '.x')
  text(y, path + '.y')
  ensure(x !== y, 'MAP', path, 'координатам нужны разные поля')
  references(pieces, entities, path + '.pieces')
  const absent = checkPresence(map, path + '.presence', context)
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
    const invalid = row.findIndex(cost => !Number.isFinite(cost) || cost < 0)
    if (invalid >= 0) {
      ensure(false, 'MAP', rowPath + '[' + invalid + ']', 'нужна неотрицательная стоимость клетки')
    }
  })
  if (landscape !== undefined) checkLandscape(landscape, rows, path + '.landscape')
  if (fog !== undefined) checkFog(fog, pieces, entities, types, path + '.fog')
  const occupied = new Map(), passable = passageIndex(zones)
  pieces.forEach((id, i) => {
    const at = path + '.pieces[' + i + ']'
    let px, py
    try {
      px = world.get(id, x)
      py = world.get(id, y)
    } catch {
      ensure(false, 'MISSING_REF', at, 'объекту «' + id + '» нужны поля «' + x + '» и «' + y + '»')
    }
    ensure(Number.isSafeInteger(px) && Number.isSafeInteger(py) && px >= 0 && px < width && py >= 0 && py < rows.length,
      'MAP', at, 'объекту «' + id + '» нужны целые координаты в пределах карты')
    // У резерва есть стартовые координаты. Клетку он займёт только при появлении.
    if (absent.has(id)) return
    ensure(passable(rows, px, py), 'MAP', at, 'объект «' + id + '» на закрытой клетке')
    const pos = py * width + px
    ensure(!occupied.has(pos), 'MAP', at, 'объект «' + id + '» на клетке «' + occupied.get(pos) + '»')
    occupied.set(pos, id)
  })
  return rows
}

export function sceneMaps(scene) {
  const others = Object.values(scene.atlas?.boards ?? {}).map(board => board.map)
  return [scene.map, ...others].filter(Boolean)
}

// Стартовые позиции проверяются на каждой доске в одном исходном мире.
// Сохраняем сетки только на время проверки зон, не меняя документ автора.
export function checkMaps(scene, { entities, types, world, assets, grid: policy = 'square' }) {
  const { map, atlas } = scene
  const context = { entities, types, world, assets, policy, participants: new Set(scene.participants) }
  const rows = map === null ? null : checkMap(map, 'campaign.scene.map', context, scene.zones)
  const boards = [{ id: scene.id, rows, zones: scene.zones, path: 'campaign.scene.zones' }]
  if (atlas === undefined) return boards

  const root = 'campaign.scene.atlas'
  record(atlas, root, ['id', 'field', 'home', 'boards'])
  ensure(map, 'MAP', 'campaign.scene.map', 'для связанных карт нужна стартовая карта')
  key(atlas.home, root + '.home')
  ensure(atlas.home === scene.id, 'MAP', root + '.home', 'укажите ID стартовой сцены «' + scene.id + '»')
  const { type } = reference(entities, atlas.id, root + '.id')
  const field = reference(types[type].fields, atlas.field, root + '.field')
  ensure(field.type === 'String', 'INPUT', root + '.field', 'для выбора карты требуется поле String')
  ensure(world.get(atlas.id, atlas.field) === atlas.home, 'MAP', root + '.field',
    'начальное значение «' + atlas.id + '.' + atlas.field + '» должно быть «' + atlas.home + '»')

  const entries = Object.entries(record(atlas.boards, root + '.boards'))
  ensure(entries.length > 0 && entries.length <= 32, 'MAP', root + '.boards',
    'укажите от 1 до 32 дополнительных карт')
  for (const [id, board] of entries) {
    const path = root + '.boards.' + id
    key(id, path)
    ensure(id !== atlas.home, 'DUPLICATE', path, 'стартовая карта уже задана в campaign.scene.map')
    record(board, path, ['label', 'map', 'zones'])
    text(board.label, path + '.label', 120)
    const grid = checkMap(board.map, path + '.map', context, board.zones, map)
    boards.push({ id, rows: grid, zones: board.zones, path: path + '.zones' })
  }
  return boards
}

// Validate catalog entries against the same starting world, but do not add
// them to the atlas or select a board without an explicit campaign binding.
export function catalogBoards(scene, { maps = {}, entities, types, world, assets, grid: policy = 'square' }) {
  const context = { entities, types, world, assets, policy, participants: new Set(scene.participants) }
  return Object.entries(maps).map(([id, board]) => {
    const path = 'maps.' + id
    key(id, path)
    record(board, path, ['label', 'map', 'zones'])
    text(board.label, path + '.label', 120)
    const rows = checkMap(board.map, path + '.map', context, board.zones)
    return { rows, zones: board.zones, path: path + '.zones' }
  })
}
