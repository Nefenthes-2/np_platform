import { sightGrid, visitVisible } from '../vision.js'
import { isHex } from '../grid.js'
import { requireThat, record, token } from './protocol.js'
import { loadMemory, branchMemory, remember, observedMaterial } from './exploration.js'
import { level } from './access.js'
import { concealed } from './visibility.js'

// Флаг u считает кодовые точки, включая знаки за пределами BMP.
const badgePattern = /^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]{1,6}$/u

// Вне поля зрения держим только последнее наблюдение настила.
// Текущие фигуры и источники обзора каждый раз выводятся из мира и прав.
export function validateMap(build, { index, schema }) {
  const { map } = build.scene
  if (!map) return
  const { fog, landscape } = map
  if (landscape !== undefined) {
    const invalidLandscape = 'Проверьте размер оформления карты и легенду'
    requireThat(record(landscape) && record(landscape.legend) && Array.isArray(landscape.rows) &&
      landscape.rows.length === index.tiles.length && landscape.rows.every(row =>
        typeof row === 'string' && row.length === index.width &&
        [...row].every(code => (map.standard && code === ' ') ||
          (/^[A-Za-z0-9]$/.test(code) && Object.hasOwn(landscape.legend, code)))),
    'MAP', invalidLandscape)
    for (const item of Object.values(landscape.legend)) {
      requireThat(record(item) && (item.opaque === undefined || typeof item.opaque === 'boolean'), 'MAP', invalidLandscape)
      const { badge } = item
      if (badge === undefined) continue
      requireThat(typeof badge === 'string' && badgePattern.test(badge) && badge.trim() === badge,
        'MAP', 'Для подписи нужны 1–6 символов без пробелов по краям, переносов строк и управляющих символов')
    }
  }
  if (fog === undefined) return
  requireThat(record(fog) && Number.isInteger(fog.radius) && fog.radius >= 1 && fog.radius <= 64 &&
    (fog.field === undefined || token(fog.field)) &&
    (fog.memory === undefined || typeof fog.memory === 'boolean'),
  'MAP', 'Проверьте радиус и память обзора')
  if (fog.field) {
    for (const id of map.pieces) {
      const field = schema.types[build.script.entities[id].type].fields[fog.field]
      requireThat(!field || ['Number', 'Number?'].includes(field.type), 'MAP', 'Радиус обзора задаёт число')
    }
  }
}

export function openFog(build, live, restored) {
  validateMap(build, live)
  const { map } = build.scene
  const enabled = !!map?.fog && map.fog.memory !== false
  const memory = loadMemory(live.state, live.index, enabled, restored)
  return createFog(map, live.index, memory)
}

export function createFog(map, index, memory) {
  const manualOnly = !map?.fog
  if (manualOnly && !map?.visibility?.hidden) return null
  const grid = manualOnly
    ? { width: index.width, height: index.tiles.length, grid: map.grid }
    : sightGrid({ tiles: index.tiles, landscape: map.landscape, grid: map.grid })
  return {
    grid, manualOnly, visibility: map.visibility,
    tiles: index.tiles, landscape: map.landscape, edited: !!map.materialHistory,
    sources: new Map(), memory, cache: new Map(),
  }
}

function gridFor(fog, map, index) {
  if (index.tiles === fog.tiles && map.landscape === fog.landscape && map.visibility === fog.visibility)
    return fog.grid
  requireThat(index.width === fog.grid.width && index.tiles.length === fog.grid.height,
    'MAP', 'Размер карты с туманом не должен меняться во время партии')
  return sightGrid({ tiles: index.tiles, landscape: map.landscape, grid: map.grid })
}

function observeSource(build, schema, world, id, player, index, grid, previous) {
  const { map } = build.scene
  const { field, radius: fallback } = map.fog
  const { x, y } = index.positions.get(id)
  const type = build.script.entities[id].type
  const value = field && Object.hasOwn(schema.types[type].fields, field) ? world.get(id, field) : null
  const radius = Number.isFinite(value) ? Math.min(64, Math.max(0, value)) : fallback
  if (previous && previous.x === x && previous.y === y && previous.radius === radius &&
      previous.player === player) return previous
  const source = { x, y, radius, player, cells: [] }
  // Спрятанный разведчик не оставляет ни ореола, ни следа новой
  // разведки. Раскрытие ведущим само по себе не разведка фигуры.
  if (!concealed(map, x, y)) visitVisible(grid, source, cell => {
    if (!map.visibility?.hidden || !concealed(map, cell % index.width, Math.floor(cell / index.width)))
      source.cells.push(cell)
  })
  return source
}

// Пока проверяется маршрут, назначения остаются теми же. Следим и за
// остальными фигурами, если шаг изменил их координаты, радиус или преграды.
export function beginTrail(fog) {
  if (!fog?.memory || !fog.sources.size) return
  return { ...fog, memory: branchMemory(fog.memory), sources: new Map(fog.sources) }
}

export function recordStep(trail, build, live, world, index) {
  if (!trail) return
  const grid = gridFor(trail, build.scene.map, index)
  for (const [id, previous] of trail.sources) {
    const source = observeSource(build, live.schema, world, id, previous.player, index, grid,
      grid === trail.grid ? previous : null)
    if (source !== previous) {
      remember(trail.memory, id, source.cells, index.tiles, live.state.revision + 1)
      trail.sources.set(id, source)
    }
  }
  trail.grid = grid
  trail.tiles = index.tiles
  trail.landscape = build.scene.map.landscape
}

export function nextFog(build, live, previousFog, { trail, retained } = {}) {
  const { state, index, schema, world } = live
  const { map } = build.scene
  if (!map.fog) return createFog(map, index, null)
  const last = trail ?? previousFog
  const grid = gridFor(last, map, index)
  const memory = trail?.memory ?? branchMemory(last.memory)
  const sources = new Map()
  if (!state.hidden.includes(map.terrain.id)) {
    for (const [id, player] of Object.entries(state.assignments)) {
      if (!index.positions.has(id) || state.pending.includes(id) || state.hidden.includes(id)) continue
      if (level(build.ui?.entities?.[id]?.visibility) === 'private') continue
      const { x, y } = index.positions.get(id)
      if (concealed(map, x, y)) continue
      const previous = retained?.get(id) ?? (grid === last.grid ? last.sources.get(id) : null)
      const source = observeSource(build, schema, world, id, player, index, grid, previous)
      sources.set(id, source)
      // Пересборка не была ходом. Прежний неизменный обзор не меняет
      // дату разведки, но новый радиус или позицию нужно учесть сразу.
      if (!retained || source !== previous) remember(memory, id, source.cells, index.tiles, state.revision)
    }
  }
  return { grid, visibility: map.visibility, tiles: index.tiles, landscape: map.landscape, edited: !!map.materialHistory,
    sources, memory, cache: new Map() }
}

export function knowledge(fog, player, visibilityOnly = false) {
  const sources = []
  for (const [id, source] of fog.sources) {
    if (source.player === player) sources.push([id, source])
  }
  // Неподтверждённым участникам достаточно одного пустого представления.
  const key = sources.length ? player : null
  const cached = fog.cache?.get(key)
  if (cached) return cached
  const { width, height } = fog.grid
  const visible = new Uint8Array(width * height)
  if (fog.manualOnly) visible.fill(2)
  for (const [, source] of sources)
    for (const cell of source.cells) visible[cell] = 2
  // Временное значение 3 не даёт подставить старое наблюдение
  // поверх закрытой клетки. В ответе видимость всегда 0, 1 или 2.
  for (const [y, values] of fog.visibility?.rows ?? []) {
    for (const [x, code] of values) visible[y * width + x] = code === '2' ? 2 : 3
  }
  // На промежуточных ревизиях достаточно прав на фигуру и источник
  // действия. Стоимость и память по всей карте нужны лишь на концах окна.
  if (visibilityOnly) return { width, visible }
  const remembered = sources.map(([id]) => fog.memory?.pieces.get(id)).filter(Boolean)
  const observed = fog.edited && remembered.length ? new Float64Array(width * height) : null
  const materials = remembered.some(p => p.material) ? new Uint8Array(width * height) : null
  const tiles = [], rows = []
  let minCost = Infinity
  for (let y = 0; y < height; y++) {
    const row = []
    let mask = ''
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      let cost = null
      if (visible[i] === 3) visible[i] = 0
      else if (visible[i]) cost = fog.tiles[y][x]
      else {
        let when = 0
        for (const history of remembered) {
          if (history.when[i] <= when) continue
          when = history.when[i]
          cost = history.cost[i]
          if (materials) materials[i] = history.material?.[i] ?? 0
          visible[i] = 1
        }
        if (observed) observed[i] = when
      }
      mask += visible[i]
      row.push(cost)
      if (cost > 0 && cost < minCost) minCost = cost
    }
    rows.push(mask)
    tiles.push(row)
  }
  const result = { width, minCost, tiles, rows, visible, observed, materials }
  if (isHex(fog.grid)) result.grid = 'hex'
  fog.cache?.set(key, result)
  return result
}

export function targetKnown(sight, input, x, y) {
  if (!sight) return true
  const row = sight.rows[y]
  return row?.[x] === '2' || (input.movement && row?.[x] === '1' && sight.tiles[y][x] > 0)
}

export function mapView(index, map, sight) {
  const result = { tiles: sight?.tiles ?? index.tiles }
  if (isHex(map)) result.grid = 'hex'
  if (!sight && map.background !== undefined) {
    result.background = map.background
    if (map.backgroundFit) result.backgroundFit = { ...map.backgroundFit }
  }
  if (sight) result.fog = { rows: sight.rows }
  if (!map.landscape) return result
  const { rows, legend } = map.landscape
  if (!sight) {
    result.landscape = { rows, legend }
    return result
  }
  const known = new Set()
  const publicRows = rows.map((row, y) => {
    let line = ''
    for (let x = 0; x < row.length; x++) {
      if (sight.rows[y][x] === '0') line += ' '
      else {
        let code = row[x]
        if (sight.rows[y][x] === '1' && (map.materialHistory || sight.materials)) {
          const i = y * sight.width + x
          code = observedMaterial(map, sight.width, i, sight.observed?.[i], sight.materials)
        }
        if (code !== ' ') known.add(code)
        line += code
      }
    }
    return line
  })
  if (!map.standard || known.size)
    result.landscape = { rows: publicRows, legend: Object.fromEntries([...known].map(id => [id, legend[id]])) }
  return result
}
