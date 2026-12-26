import { record, requireThat, token } from './protocol.js'
import { indexMap, terrainIndex, validateZones } from './map.js'
import { zoneIndex } from './modes.js'
import { createFog, validateMap } from './fog.js'
import { loadMemory, saveMemory } from './exploration.js'

// У досок общие правила, режимы, таймеры и мир. В отдельном описании
// храним только местные данные, ничего не меняя при пробном переходе.
export function configureAtlas(build, world, schema, restored) {
  const { scene, script } = build
  const spec = scene.atlas
  if (spec === undefined || build.atlas) return
  requireThat(record(spec) && scene.map && spec.home === scene.id && token(spec.id) &&
    Object.hasOwn(script.entities, spec.id) && token(spec.field) && record(spec.boards) &&
    schema.types[script.entities[spec.id].type].fields[spec.field]?.type === 'String',
  'ATLAS', 'Для атласа нужны домашняя карта и строковое поле выбора доски')
  const { id, field, home, boards } = spec
  const extra = Object.entries(boards)
  requireThat(extra.length >= 1 && extra.length <= 32 && !Object.hasOwn(boards, home),
    'ATLAS', 'Задайте от 1 до 32 дополнительных карт с разными ключами')
  if (!restored) requireThat(world.get(id, field) === home, 'ATLAS', 'Начните с домашней карты')
  const areas = new Map(), pieces = new Set(), terrains = new Set()
  const main = { label: build.name, map: scene.map, zones: scene.zones }
  for (const [key, raw] of [[home, main], ...extra]) {
    requireThat(token(key) && record(raw) && token(raw.label) && record(raw.map) &&
      raw.map.x === scene.map.x && raw.map.y === scene.map.y,
    'ATLAS', 'Проверьте название и общие поля координат карт')
    const { label, map, zones } = raw
    const local = { ...scene, map, zones }
    const cells = key === home ? build.zones : zoneIndex(local, build.modes)
    const index = restored ? terrainIndex(world, map) : indexMap(world, map)
    if (!restored) validateZones(local, index)
    validateMap({ scene: local, script }, { index, schema })
    const placed = new Set(map.pieces)
    for (const piece of placed) pieces.add(piece)
    if (map.terrain.id) terrains.add(map.terrain.id)
    areas.set(key, {
      scene: local, zones: cells, board: { id: key, label }, placed,
      width: index.width, height: index.tiles.length,
    })
  }
  for (const item of build.owners.keys())
    requireThat(!pieces.has(item) && !terrains.has(item), 'OWNER', 'Личная вещь не может быть частью карты')
  for (const area of areas.values()) {
    const excluded = new Set()
    for (const piece of pieces) if (!area.placed.has(piece)) excluded.add(piece)
    for (const terrain of terrains) {
      if (terrain !== id && terrain !== area.scene.map.terrain.id && !area.placed.has(terrain) &&
          !scene.participants.includes(terrain)) excluded.add(terrain)
    }
    area.excluded = excluded
  }
  build.atlas = { id, field, home, areas, pieces }
}

export function boardFor(build, key) {
  if (!build.atlas || (build.board && build.board.id === key)) return build
  const area = build.atlas.areas.get(key)
  requireThat(area, 'ATLAS', 'В правилах выбрана неизвестная карта')
  return { ...build, ...area }
}

export function boardKey(build, world) {
  const { id, field } = build.atlas
  return world.get(id, field)
}

export function sameBoardForStep(build, world) {
  if (build.atlas) requireThat(boardKey(build, world) === build.board.id,
    'ATLAS', 'Нельзя менять карту во время шага или маршрута. Используйте отдельное действие у перехода.')
}

// Ключ после команды подтверждается отчётами NP Script. При загрузке
// нельзя заново запускать ни действие, ни таймер, ни событие начала хода.
export function replayBoard(build, entry) {
  if (!build.atlas) return build
  const { id, field } = build.atlas
  const valid = ok => requireThat(ok, 'STATE', 'Смена карты расходится с журналом')
  let key = build.board.id
  valid(entry.board === key)
  for (const receipt of entry.receipts) {
    valid(Array.isArray(receipt?.changes))
    for (const change of receipt.changes) {
      if (change?.id !== id || change.field !== field) continue
      valid(!entry.motion && !['route', 'assign', 'hide', 'pause', 'modeAccess'].includes(entry.kind) &&
        change.before === key && typeof change.after === 'string')
      key = change.after
    }
  }
  return boardFor(build, key)
}

export function loadBoards(build, live, restored) {
  const { state, index, world } = live
  const saved = state.boardExplored
  delete state.boardExplored
  requireThat(state.explored === undefined && (!restored || record(saved)),
    'STATE', 'Проверьте память разведки по картам')
  const memories = new Map()
  for (const [key, area] of build.atlas.areas) {
    const { map } = area.scene
    const grid = key === state.board ? index : terrainIndex(world, map)
    validateSize(area, grid)
    if (!map.fog || map.fog.memory === false) continue
    const memory = loadMemory({
      explored: saved?.[key], journal: state.journal, revision: state.revision, board: state.board,
    }, { ...grid, positions: area.placed }, true, restored, key)
    memories.set(key, memory)
  }
  if (restored) requireThat(Object.keys(saved).every(id => memories.has(id)),
    'STATE', 'Память относится к неизвестной карте или доске без разведки')
  live.memories = memories
  live.fog = createFog(build.scene.map, index, memories.get(state.board))
}

export function saveBoards({ build, world, index, memories }) {
  const entries = []
  for (const [key, memory] of memories) {
    if (!memory.pieces.size) {
      entries.push([key, {}])
      continue
    }
    // Пока группа в другом месте, таймер мог изменить прежний настил.
    // Сравниваем цены именно с миром, который попадёт в этот снимок.
    const map = build.atlas.areas.get(key).scene.map
    const grid = key === build.board.id ? index : terrainIndex(world, map)
    entries.push([key, saveMemory(memory, grid).explored])
  }
  return { boardExplored: Object.fromEntries(entries) }
}

export function validateSize(area, index) {
  requireThat(area.width === index.width && area.height === index.tiles.length,
    'ATLAS', 'Размер доски в атласе не должен меняться во время партии')
}

// Положение фигур проверяем только на выбранной карте. Форма изменённого
// настила также должна быть пригодна для записи памяти неактивной доски.
export function validateTerrain(build, world, entry) {
  const changed = new Set()
  for (const receipt of entry.receipts)
    for (const { id, field } of receipt.changes) changed.add(id + '.' + field)
  if (!changed.size) return
  for (const area of build.atlas.areas.values()) {
    if (area.board.id === build.board.id) continue
    const { map } = area.scene
    const { id, field } = map.terrain
    if (id && changed.has(id + '.' + field)) validateSize(area, terrainIndex(world, map))
  }
}
