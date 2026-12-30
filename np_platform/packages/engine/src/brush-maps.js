import { counter, record, requireThat } from './protocol.js'
import { manualMask, paintVisibility } from './visibility.js'
import { editLayer, layersAt } from './layers.js'
import { terrainIndex } from './map.js'

// Это палитра ведущего на доске без авторского оформления. Пробел
// внутри созданного слоя сохраняет изначальный вид незакрашенных клеток.
const surfaces = {
  f: { label: 'Пол', kind: 'floor', color: '#a28c73' },
  x: { label: 'Стена', kind: 'wall', color: '#403941' },
  g: { label: 'Трава', kind: 'grass', color: '#91aa62' },
  p: { label: 'Дорога', kind: 'road', color: '#c4a15f' },
  h: { label: 'Подлесок', kind: 'forest', color: '#4b7749' },
  w: { label: 'Глубокая вода', kind: 'water', color: '#286887', opaque: false },
  v: { label: 'Брод', kind: 'water', color: '#56acb8' },
  b: { label: 'Мост', kind: 'bridge', color: '#b86c39' },
}
const prices = { f: 1, x: 0, g: 1, p: 1, h: 2, w: 0, v: 2, b: 1 }

export function palette(map) {
  if (!map) return {}
  return map.landscape && !map.standard ? { materials: map.landscape.legend }
    : { materials: surfaces, materialCosts: prices }
}

// Определяем цену до выбора ветви мира. В закрытой команде останется
// конкретная стоимость, не зависящая от последующих версий палитры.
export function pricedPaint({ build, schema }, cmd) {
  if (cmd.cost !== undefined || typeof cmd.material !== 'string') return cmd
  const cost = palette(build.scene.map).materialCosts?.[cmd.material]
  return Number.isFinite(cost) && canPaintCost(build, schema) ? { ...cmd, cost } : cmd
}

export function canPaintCost(build, schema) {
  const terrain = build.scene.map?.terrain
  if (!terrain || Array.isArray(terrain)) return !!terrain
  const type = build.script.entities[terrain.id].type
  const def = schema.types[type].fields[terrain.field]
  return !!def?.writable && !def.constant && !def.computed
}

export function checkCells(build, cells, limit, index) {
  const { map } = build.scene
  requireThat(map && Array.isArray(cells) && cells.length > 0 && cells.length <= limit,
    'CELLS', 'Выберите от 1 до ' + limit + ' клеток на текущей карте')
  // Отдельный динамический настил без оформления и тумана может
  // менять размер. При загрузке для него нет исторических границ.
  const rows = Array.isArray(map.terrain) ? map.terrain : map.landscape?.rows
  const width = index?.width ?? build.width ?? rows?.[0].length
  const height = index?.tiles.length ?? build.height ?? rows?.length
  const seen = new Set()
  for (const cell of cells) {
    requireThat(record(cell) && Object.keys(cell).length === 2 && counter(cell.x) && counter(cell.y) &&
      (width === undefined || (cell.x < width && cell.y < height)), 'CELL', 'Выберите клетки в пределах карты')
    const key = cell.x + ',' + cell.y
    requireThat(!seen.has(key), 'CELLS', 'Клетка указана дважды')
    seen.add(key)
  }
}

// У каждой редакции партии свой набор карт. Меняется только затронутая
// часть. Исходная сборка, предыдущая ревизия и соседние доски независимы.
function withArea(build, areas, pieces = build.atlas.pieces) {
  return { ...build, atlas: { ...build.atlas, areas, pieces }, ...areas.get(build.board.id) }
}

function withMap(build, map) {
  const scene = { ...build.scene, map }
  if (!build.atlas) return { ...build, scene }
  const areas = new Map(build.atlas.areas)
  areas.set(build.board.id, { ...areas.get(build.board.id), scene })
  return withArea(build, areas)
}

// При чтении истории нельзя опираться на итоговую динамическую матрицу
// в момент давно прошедшего штриха. Явный запрет слоя, статический пол и
// собственная цена штриха известны и в журнале. Остальное проверит finish
// с фактическим миром сразу после правки.
function checkPassages(build, map, cmd) {
  const spawns = build.network?.get(build.board.id).spawns
  if (!spawns?.length && !build.zones.size) return
  const reserved = new Set(spawns?.map(({ x, y }) => x + ',' + y))
  for (const { x, y } of cmd.cells) {
    const key = x + ',' + y
    if (!reserved.has(key) && !build.zones.has(key)) continue
    const flag = layersAt(map, x, y).findLast(zone => zone.logic?.passable !== undefined)?.logic.passable
    const base = cmd.cost ?? (Array.isArray(map.terrain) ? map.terrain[y]?.[x] : undefined)
    if (flag === true || (flag === undefined && base !== 0)) continue
    requireThat(!reserved.has(key), 'PORTAL', 'Клетка появления у перехода должна оставаться проходимой')
    requireThat(!build.zones.has(key), 'ZONE', 'Клетка перехода должна оставаться проходимой')
  }
}

export function changeLayer(build, cmd, live) {
  const { map } = build.scene
  if (cmd.kind === 'zonePaint') checkCells(build, cmd.cells, 1024, live?.index)
  const next = editLayer(map, cmd)
  if (cmd.kind === 'zonePaint') checkPassages(build, next, cmd)
  return withMap(build, next)
}

function piecesOn(map, added, erased, gate) {
  let presence = map.presence
  if (gate || (presence && erased.size)) {
    presence = { ...presence }
    for (const id of erased) delete presence[id]
    for (const id of added) presence[id] = gate
  }
  const pieces = map.pieces.filter(id => !erased.has(id)).concat(added)
  return { ...map, pieces, ...(presence && { presence }) }
}

export function changePieces(build, added, erased, gate) {
  if (!build.atlas) {
    const { map } = build.scene
    if (!added.length && !map?.pieces.some(id => erased.has(id))) return build
    return withMap(build, piecesOn(map, added, erased, gate))
  }
  const pieces = new Set(build.atlas.pieces)
  for (const id of erased) pieces.delete(id)
  for (const id of added) pieces.add(id)
  const areas = new Map()
  for (const [key, area] of build.atlas.areas) {
    const excluded = new Set(area.excluded)
    for (const id of erased) excluded.delete(id)
    const here = key === build.board.id
    if (!here) for (const id of added) excluded.add(id)
    const map = piecesOn(area.scene.map, here ? added : [], erased, here && gate)
    areas.set(key, { ...area, scene: { ...area.scene, map }, placed: new Set(map.pieces), excluded })
  }
  return withArea(build, areas, pieces)
}

// Для памяти разведки достаточно истории только перекрашенных клеток.
// Версию наблюдения уже содержит explored. Историю получаем из закрытого
// журнала и не дублируем карты или их легенды в файле сохранения.
function paintMaterial(map, { cells, material, revision }, index) {
  const rows = map.landscape ? map.landscape.rows.slice() : Array(index.tiles.length).fill(' '.repeat(index.width))
  const changed = new Map()
  const history = map.fog && map.fog.memory !== false ? new Map(map.materialHistory) : null
  for (const { x, y } of cells) {
    if (rows[y][x] === material) continue
    if (!changed.has(y)) changed.set(y, [...rows[y]])
    changed.get(y)[x] = material
    if (history) {
      const i = y * rows[y].length + x
      history.set(i, [...(history.get(i) ?? []), { revision: revision + 1, before: rows[y][x] }])
    }
  }
  if (!changed.size) return map
  for (const [y, row] of changed) rows[y] = row.join('')
  const landscape = { legend: map.landscape?.legend ?? surfaces, rows }
  return { ...map, landscape, ...(history && { materialHistory: history }), ...(!map.landscape && { standard: true }) }
}

function paintPrices(tiles, { cells, cost }) {
  const rows = tiles.slice()
  for (const { x, y } of cells) {
    if (rows[y] === tiles[y]) rows[y] = rows[y].slice()
    rows[y][x] = cost
  }
  return rows
}

export function paint(build, schema, cmd, live, receipts, restoredWorld) {
  const { cost, material, cells, visibility } = cmd
  const { map } = build.scene
  // Для первого покрытия нужны фактические размеры динамического поля.
  // При загрузке отменённый штрих проверяем, но не строим его слой.
  const index = live?.index ?? (restoredWorld && map && !map.landscape && material !== undefined
    ? terrainIndex(restoredWorld, map) : undefined)
  checkCells(build, cells, 1024, index)
  const { terrain, landscape } = map
  requireThat(cost !== undefined || material !== undefined || visibility !== undefined,
    'PAINT', 'Выберите стоимость, материал или видимость')
  let updated = map
  // Стоимость слоя не записываем в исходный динамический настил даже
  // при одной правке в другой клетке.
  const base = live?.index.underlay ?? live?.index.tiles
  if (material !== undefined) {
    const { materials, materialCosts } = palette(map)
    requireThat(typeof material === 'string' && /^[A-Za-z0-9]$/.test(material) &&
      Object.hasOwn(materials, material), 'PAINT', 'Выберите материал из легенды текущей карты')
    if (live && materialCosts && cost === undefined) {
      requireThat(cells.every(({ x, y }) => !!index.tiles[y][x] === !!materialCosts[material]),
        'PAINT', 'Проходимость этого настила задают правила. Выберите совместимое покрытие')
    }
    if (landscape || index) updated = paintMaterial(map, cmd, index)
  }
  if (visibility !== undefined) updated = paintVisibility(updated, cmd)
  if (cost !== undefined) {
    requireThat(Number.isFinite(cost) && cost >= 0, 'PAINT', 'Стоимость клетки должна быть числом от нуля')
    requireThat(canPaintCost(build, schema), 'PAINT', 'Стоимость задаёт недоступное для записи поле правил')
    if (!cost && build.network) checkPassages(build, map, cmd)
    if (!cost) for (const { x, y } of cells) {
      requireThat(!build.zones?.has(x + ',' + y), 'ZONE', 'Клетка перехода должна оставаться проходимой')
      if (live) requireThat(!live.index.occupied.has(y * live.index.width + x), 'OCCUPIED', 'Сначала освободите клетку')
    }
    if (Array.isArray(terrain)) updated = { ...updated, terrain: paintPrices(terrain, cmd) }
    else if (live) {
      const { id, field } = terrain
      receipts.push(live.world.set(id, field, paintPrices(base, cmd)))
      const actual = live.world.get(id, field)
      requireThat(cells.every(({ x, y }) => actual[y]?.[x] === cost), 'PAINT', 'Правила изменили стоимость выбранных клеток')
    }
  }
  if (live) requireThat(updated.landscape !== landscape || manualMask(updated) !== manualMask(map) ||
    (cost !== undefined && cells.some(({ x, y }) => base[y][x] !== cost)),
  'PAINT', 'Такие значения уже заданы')
  return updated === map ? build : withMap(build, updated)
}
