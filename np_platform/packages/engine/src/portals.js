import { portalReport } from '../../shared/portal-network.js'
import { requireThat } from './protocol.js'
import { absent, indexMap, directionsFor } from './map.js'
import { boardFor, sameBoardForStep } from './atlas.js'
import { inLayer } from './layers.js'
import { matches } from './modes.js'
import { concealed } from './visibility.js'
import { boundaryEvents } from './zone-events.js'

function check(ok, message) {
  requireThat(ok, 'PORTAL', message)
}

// Храним только ссылки на исходные описания переходов. Слой читаем
// с действующей доски, в том числе после кисти и отмены.
export function configurePortals(build, world, schema, restored) {
  const { scene, atlas } = build
  if (build.network || (scene.portals === undefined && scene.boardLayout === undefined)) return
  const fields = new Map(Object.entries(build.script.entities)
    .map(([id, entity]) => [id, schema.types[entity.type].fields]))
  const rows = new Map()
  // В снимке динамическая матрица уже отражает игру. Исходная проверка
  // не должна трактовать её как начальный настил до правок ведущего.
  if (!restored && atlas) for (const [id, area] of atlas.areas) {
    const { terrain } = area.scene.map
    rows.set(id, Array.isArray(terrain) ? terrain : world.get(terrain.id, terrain.field))
  }
  const [problem] = portalReport(scene, { rows, fields }).issues
  if (problem) check(false, problem.path + ' — ' + problem.message)
  if (!scene.portals?.length) return
  const selector = atlas && fields.get(atlas.id)[atlas.field]
  check(selector?.writable && !selector.constant, 'Для порталов нужен записываемый переключатель досок')
  const network = new Map([...atlas.areas.keys()].map(id => [id, { exits: new Map(), spawns: [] }]))
  for (const portal of scene.portals) {
    const { id, from, to, twoWay } = portal
    network.get(from.board).exits.set(id, portal)
    if (twoWay) network.get(to.board).exits.set(id, { ...portal, from: to, to: from })
    for (const end of [from, to]) network.get(end.board).spawns.push(end.spawn)
  }
  build.network = network
}

export function protectSpawns(build, index) {
  if (!build.network) return
  for (const { x, y } of build.network.get(build.board.id).spawns)
    check(index.tiles[y]?.[x] > 0, 'Клетка появления у перехода должна оставаться проходимой')
}

export function exits(build) {
  return build.network?.get(build.board.id).exits
}

export function openEnds(build, edge) {
  const visible = end => !build.atlas.areas.get(end.board).scene.map.layers.zones.get(end.zone).hidden
  return visible(edge.from) && visible(edge.to)
}

export function availablePortal(build, state, world, actor, edge, point) {
  if (!edge || state.paused || state.hidden.includes(actor) || !openEnds(build, edge)) return false
  const { map } = build.scene
  const next = build.atlas.areas.get(edge.to.board)
  return inLayer(map, edge.from.zone, point.x, point.y) && !concealed(map, point.x, point.y) &&
    next.placed.has(actor) && !absent(map, world, actor) && !absent(next.scene.map, world, actor) &&
    matches(world, edge.when)
}

// Переход не является обязательным действием. Маршрут останавливается
// именно на входе. Уход после отказа и движение внутри не спрашивают снова.
export function entering(build, state, world, actor, from, to) {
  if (!build.network) return
  const ids = []
  for (const edge of exits(build).values()) {
    if (!inLayer(build.scene.map, edge.from.zone, from.x, from.y) &&
        availablePortal(build, state, world, actor, edge, to)) ids.push(edge.id)
  }
  if (ids.length) return ids
}

export function decision(build, state, world, cmd) {
  const offer = state.portal
  const edge = exits(build)?.get(cmd.id)
  check(offer?.ids.includes(cmd.id) && availablePortal(build, state, world, offer.actor, edge, offer),
    'Предложение перехода уже закрыто или недоступно')
  delete state.portal
  if (cmd.accept) return { actor: offer.actor, edge }
}

// Ищем места в одной связной части карты. Через занятую проходимую
// клетку поиск продолжается, через стену — нет. На занятую не ставим.
function destination(world, map, ids, spawn) {
  const travellers = new Set(ids)
  const local = { ...map, pieces: map.pieces.filter(id => !travellers.has(id)) }
  const { occupied, width, tiles } = indexMap(world, local)
  check(tiles[spawn.y]?.[spawn.x] > 0, 'Клетка появления у перехода недоступна')
  const queue = [spawn], seen = new Set([spawn.y * width + spawn.x])
  const cells = []
  for (const cell of queue) {
    if (!occupied.has(cell.y * width + cell.x)) cells.push(cell)
    if (cells.length === ids.length) return cells
    for (const [dx, dy] of directionsFor(map, cell.y)) {
      const x = cell.x + dx, y = cell.y + dy
      const k = y * width + x
      if (tiles[y]?.[x] > 0 && !seen.has(k)) {
        seen.add(k)
        queue.push({ x, y })
      }
    }
  }
  check(false, 'Не хватает свободных клеток рядом с местом появления всей группы')
}

// Переход сохраняет порядок хода. Одна запись переключателя и всех
// координат даёт реакциям уже собранную группу. Не имитируем движения,
// не запускаем stay, обратный портал или ещё одно начало хода.
export function transport(build, live, { actor, edge }) {
  const { world, index } = live
  const next = boardFor(build, edge.to.board)
  const { map } = next.scene
  const shared = id => index.positions.has(id) && next.placed.has(id) && !absent(map, world, id)
  check(shared(actor), 'Вошедшая фигура должна быть на обеих досках')
  const ids = [actor, ...build.scene.map.pieces.filter(id => id !== actor && shared(id))]
  const receipts = []
  for (const id of ids) boundaryEvents(build, world, id, index.positions.get(id), 'leave', receipts)
  sameBoardForStep(build, world)
  const places = destination(world, map, ids, edge.to.spawn)
  const changes = [{ id: build.atlas.id, field: build.atlas.field, value: edge.to.board }]
  for (const [i, id] of ids.entries()) {
    changes.push({ id, field: map.x, value: places[i].x }, { id, field: map.y, value: places[i].y })
  }
  receipts.push(world.update(changes))
  function validate() {
    sameBoardForStep(next, world)
    const result = indexMap(world, map)
    for (const [i, id] of ids.entries()) {
      const p = result.positions.get(id)
      check(p?.x === places[i].x && p.y === places[i].y, 'Правила изменили место появления группы')
    }
  }
  validate()
  const at = receipts.length
  for (const [i, id] of ids.entries()) boundaryEvents(next, world, id, places[i], 'enter', receipts)
  if (receipts.length > at) validate()
  return receipts
}
