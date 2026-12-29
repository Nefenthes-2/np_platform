import { counter, record, requireThat } from './protocol.js'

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
function paintMaterial(build, { cells, material, revision }) {
  const { map } = build.scene
  const rows = map.landscape.rows.slice()
  const changed = new Map()
  // Даже без запоминания клеток прежние копии оформления в полях
  // мира остаются закрыты за туманом и на других досках.
  const history = map.fog || build.atlas ? new Map(map.materialHistory) : null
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
  return { ...map, landscape: { ...map.landscape, rows }, ...(history && { materialHistory: history }) }
}

function paintPrices(tiles, { cells, cost }) {
  const rows = tiles.slice()
  for (const { x, y } of cells) {
    if (rows[y] === tiles[y]) rows[y] = rows[y].slice()
    rows[y][x] = cost
  }
  return rows
}

export function paint(build, schema, cmd, live, receipts) {
  const { cost, material, cells } = cmd
  checkCells(build, cells, 1024, live?.index)
  const { map } = build.scene
  const { terrain, landscape } = map
  requireThat(cost !== undefined || material !== undefined, 'PAINT', 'Выберите стоимость или материал')
  let updated = map
  if (material !== undefined) {
    requireThat(typeof material === 'string' && /^[A-Za-z0-9]$/.test(material) && landscape &&
      Object.hasOwn(landscape.legend, material), 'PAINT', 'Выберите материал из легенды текущей карты')
    updated = paintMaterial(build, cmd)
  }
  if (cost !== undefined) {
    requireThat(Number.isFinite(cost) && cost >= 0, 'PAINT', 'Стоимость клетки должна быть числом от нуля')
    requireThat(canPaintCost(build, schema), 'PAINT', 'Стоимость задаёт недоступное для записи поле правил')
    if (!cost) for (const { x, y } of cells) {
      requireThat(!build.zones?.has(x + ',' + y), 'ZONE', 'Клетка перехода должна оставаться проходимой')
      if (live) requireThat(!live.index.occupied.has(y * live.index.width + x), 'OCCUPIED', 'Сначала освободите клетку')
    }
    if (Array.isArray(terrain)) updated = { ...updated, terrain: paintPrices(terrain, cmd) }
    else if (live) {
      const { id, field } = terrain
      receipts.push(live.world.set(id, field, paintPrices(live.index.tiles, cmd)))
      const actual = live.world.get(id, field)
      requireThat(cells.every(({ x, y }) => actual[y]?.[x] === cost), 'PAINT', 'Правила изменили стоимость выбранных клеток')
    }
  }
  if (live) requireThat(updated.landscape !== landscape ||
    (cost !== undefined && cells.some(({ x, y }) => live.index.tiles[y][x] !== cost)),
  'PAINT', 'Такие значения уже заданы')
  return updated === map ? build : withMap(build, updated)
}
