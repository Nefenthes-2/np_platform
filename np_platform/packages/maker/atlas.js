// A board is a view onto the same campaign. Neither selecting it in Maker
// nor undoing a brush stroke should change the world's String switch.
import {
  catalogue, check, copy, entries, fieldsOf, get, group, inCampaign, list, names, own,
  projectKey, record, sceneBoards, set, updateList, valuesOf,
} from './model.js'
import { grid, mapErrors, positions, rectangular, terrainOf } from './board.js'
import { zoneErrors } from './modes.js'
import { layerPreview } from './zone-paint.js'

const basePath = 'campaign.scene.atlas.boards.'
export const maxBoards = 32

export function boardSource(source, key) {
  if (key == null) return source
  const scene = source.campaign.scene
  const board = get(scene?.atlas?.boards, key)
  check(record(board), 'Выбранная карта не найдена.')
  const projected = { ...scene, id: key, map: board.map }
  if (own(board, 'zones')) projected.zones = board.zones
  else delete projected.zones
  return { ...source, campaign: { ...source.campaign, scene: projected } }
}

// Only board edits are projected. Prices stored in a field, overrides from a
// pack and the coordinates of a piece remain in the common entity catalogue.
export function editBoard(source, key, mutate) {
  if (key == null) return mutate(source)
  const projected = boardSource(source, key)
  mutate(projected)
  const { scene, entities } = projected.campaign
  if (entities !== undefined) source.campaign.entities = entities
  if (projected.assets !== undefined) source.assets = projected.assets
  const board = source.campaign.scene.atlas.boards[key]
  board.map = scene.map
  set(board, 'zones', scene.zones)
}

export function boardError(key, issue) {
  if (key == null) return issue
  return { ...issue, boardKey: key, message: key + ' · ' + issue.message,
    path: issue.path.replace(/^campaign\.scene\./, () => basePath + key + '.') }
}

export function boardContext(ctx) {
  const key = ctx.state.boardKey
  if (key == null || ctx.world) return ctx
  const original = ctx.source
  const selected = boardSource(original, key)
  return Object.create(ctx, {
    world: { value: ctx },
    source: { get: () => ctx.source === original ? selected : boardSource(ctx.source, key) },
    board: { get: () => ctx.board, set: value => { ctx.board = value } },
    edit: { value: (label, mutate, patch) =>
      ctx.edit(key + ' · ' + label, source => editBoard(source, key, mutate), patch) },
    jump: { value: issue => ctx.jump(boardError(key, issue)) },
  })
}

function boardView({ camera = {}, cursor = null, mapFocus = null, visionId = null, material = null,
  zoneIndex = null, zoneMode = null, zoneErase = false, zonePattern = null,
  numberField = null, numberValue = 1, numberErase = false } = {}) {
  return { camera, cursor, mapFocus, visionId, material, zoneIndex, zoneMode, zoneErase, zonePattern,
    numberField, numberValue, numberErase }
}

// Transient camera state is keyed by board, outside the project and its undo
// history. Reset the tool to avoid drawing when the user meant to look around.
export function boardPatch(state, key, fresh = false) {
  if (key === state.boardKey && !fresh) return {}
  const boardViews = new Map(state.boardViews)
  boardViews.set(state.boardKey ?? null, boardView(state))
  return { ...boardView(fresh ? undefined : boardViews.get(key)), boardKey: key, boardViews, tool: 'select' }
}

export function otherBoards(scene, key, id) {
  return sceneBoards(scene).filter(([k, b]) => k !== key && list(b?.map?.pieces).includes(id))
}

export function checkOtherPositions(source, inspection, key, id, x, y) {
  const scene = source.campaign.scene
  if (!scene.atlas) return
  const all = catalogue(source)
  for (const [k, board] of otherBoards(scene, key, id)) {
    const target = boardSource(source, k)
    const tiles = layerPreview(board, terrainOf(target, inspection)).tiles
    const { cells, reserve } = positions(target, inspection, all)
    const reason = tiles[y]?.[x] == null ? 'клетки нет' : reserve.has(id) ? null :
      tiles[y][x] <= 0 ? 'клетка закрыта' :
        cells.get(x + ',' + y)?.some(other => other !== id) ? 'клетка занята' : null
    if (reason) throw new Error('На карте «' + (board.label || k || scene.id) + '» ' + reason +
      '. У фигуры общие координаты. Выберите другое место или снимите её с той карты.')
  }
}

export function selectors(source, inspection) {
  const choices = []
  for (const [id, { entity }] of catalogue(source)) {
    const fields = fieldsOf(source, inspection, entity?.type)
    for (const [field, def] of entries(fields)) {
      if (def?.type !== 'String' || def.relation) continue
      choices.push({ id, field, writable: !!def.writable,
        value: get(valuesOf(source, inspection, id, entity), field) })
    }
  }
  return choices
}

function unique(base, used) {
  let name = base, n = 1
  while (used.has(name)) name = base + (++n)
  return name
}

export function serviceNames(source) {
  const reserved = new Set([...catalogue(source).keys(), ...['types', 'enums', 'structs', 'functions']
    .flatMap(key => names(source.rules[key]))])
  return { id: unique('переходы', reserved), type: unique('Переходы', reserved), field: 'место' }
}

export function setSelector(source, inspection, choice, replace = false) {
  const { scene } = source.campaign
  const home = projectKey(scene?.id)
  check(record(scene.map), 'Сначала создайте стартовую карту.')
  const atlas = group(scene, 'atlas')
  if (choice) {
    const current = selectors(source, inspection).find(item => item.id === choice.id && item.field === choice.field)
    check(current, 'Выберите поле типа String без знака вопроса.')
    if (current.value !== home) {
      check(current.writable, 'Исправьте начальное значение поля в правилах или выберите другое поле.')
      check(replace, 'Подтвердите запись стартовой карты в поле переключателя.')
      set(group(inCampaign(source, current.id), 'fields'), current.field, home)
    }
    atlas.id = current.id
    atlas.field = current.field
  } else {
    const { id, type, field } = serviceNames(source)
    set(group(source.rules, 'types'), type, { fields: { [field]: { type: 'String' } } })
    set(group(source.campaign, 'entities'), id, { type, fields: { [field]: home } })
    scene.hidden = updateList(scene.hidden, id, true)
    atlas.id = id
    atlas.field = field
  }
  atlas.home = home
}

function checkLabel(label) {
  check(typeof label === 'string' && label.trim() && label.length <= 120 && !label.includes('\0'),
    'Укажите название карты длиной от 1 до 120 символов.')
}

export function addBoard(source, inspection, options) {
  const { key, label, from = null, clone, width, height, pieces = 'none', zones } = options
  const scene = source.campaign.scene
  check(record(scene?.map), 'Сначала создайте стартовую карту.')
  projectKey(key)
  checkLabel(label)
  check(key !== scene.id && !own(scene.atlas?.boards, key), 'Такой ID карты уже занят.')
  check(names(scene.atlas?.boards).length < maxBoards, 'Допустимо до 32 дополнительных карт.')
  const original = boardSource(source, from)
  const { map, zones: originalZones } = original.campaign.scene
  const { x, y } = scene.map
  let next
  if (clone) {
    const tiles = terrainOf(original, inspection)
    check(map && rectangular(tiles), 'Проверьте сетку исходной карты.')
    // Copy linked data into independent inline prices. A shared writable
    // terrain field is a separate, explicit choice in the grid dialog.
    next = { ...copy(map), x, y, terrain: copy(tiles) }
  } else next = { x, y, pieces: [], terrain: grid(width, height) }
  next.pieces = list(map?.pieces).filter(id =>
    pieces === 'all' || pieces === 'party' && list(scene.participants).includes(id))
  const carried = new Set(next.pieces)
  const conditions = entries(map?.presence).filter(([id]) => carried.has(id))
  if (conditions.length) next.presence = Object.fromEntries(conditions)
  else delete next.presence
  const board = { label, map: next }
  if (clone && zones && Array.isArray(originalZones)) board.zones = copy(originalZones)
  if (!own(scene, 'atlas')) setSelector(source, inspection, options.choice, options.replace)
  set(group(scene, 'atlas', 'boards'), key, board)
  const error = mapErrors(boardSource(source, key), inspection)[0]
  check(!error, (error?.message || '') + '. Увеличьте карту или выберите вариант без фигур.')
}

export function labelBoard(scene, key, label) {
  const board = get(scene.atlas?.boards, key)
  check(record(board), 'Карта не найдена.')
  checkLabel(label)
  board.label = label
}

export function removeBoard(scene, key) {
  check(key != null && own(scene.atlas?.boards, key), 'Стартовую карту нельзя удалить.')
  check(!list(scene.portals).some(portal => portal?.from?.board === key || portal?.to?.board === key),
    'Сначала отсоедините карту в графе порталов.')
  if (own(scene.boardLayout, key)) {
    delete scene.boardLayout[key]
    if (!names(scene.boardLayout).length) delete scene.boardLayout
  }
  delete scene.atlas.boards[key]
  if (!names(scene.atlas.boards).length) delete scene.atlas
}

export function atlasErrors(source, inspection) {
  const scene = source.campaign.scene
  if (!own(scene, 'atlas')) return []
  const { atlas } = scene
  const problems = []
  const report = (path, message) => problems.push({ code: 'MAP', path: 'campaign.scene.' + path, message })
  if (!scene.map) report('map', 'Для связанных карт нужна стартовая карта.')
  if (!record(atlas)) {
    report('atlas', 'Проверьте описание связанных карт в исходнике.')
    return problems
  }
  if (scene.id !== atlas.home) report('atlas.home', 'ID стартовой карты должен совпадать с ID сцены.')
  const selected = selectors(source, inspection).find(item => item.id === atlas.id && item.field === atlas.field)
  if (!selected) report('atlas.field', 'Выберите для переключения карт поле String существующей сущности.')
  else if (selected.value !== atlas.home && (selected.writable || get(inspection?.entities, selected.id)))
    report('atlas.field', 'Задайте начальное значение «' + scene.id + '» для ' + selected.id + '.' + selected.field + '.')
  const boards = entries(atlas.boards)
  if (!boards.length || boards.length > maxBoards) report('atlas.boards', 'Добавьте от 1 до 32 дополнительных карт.')
  for (const [key, board] of boards) {
    const path = 'atlas.boards.' + key
    if (!record(board)) { report(path, 'Проверьте описание карты.'); continue }
    try { checkLabel(board.label) } catch (e) { report(path + '.label', e.message) }
    if (!record(board.map)) { report(path + '.map', 'Создайте сетку для карты «' + key + '».'); continue }
    if (scene.map && (board.map.x !== scene.map.x || board.map.y !== scene.map.y))
      report(path + '.map', 'Поля координат на всех картах должны совпадать со стартовой картой.')
    const project = boardSource(source, key)
    for (const issue of [...mapErrors(project, inspection), ...zoneErrors(project, inspection)])
      problems.push(boardError(key, issue))
  }
  return problems
}
