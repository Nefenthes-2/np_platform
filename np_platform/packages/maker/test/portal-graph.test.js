import test from 'node:test'
import assert from 'node:assert/strict'
import { blankProject, buildProject, encodeProject, decodeProject, upgradePacks } from '../../project/index.js'
import { makePack } from '../../project/src/make-pack.js'
import { sample } from '../../project/spec/sample.js'
import { createSession } from '../../engine/index.js'
import { inspect } from '../../../desktop/inspect.js'
import { inspectPacks } from '../../../desktop/pack-inspector.js'
import { Draft } from '../model.js'
import {
  applyGraph, connect, createMap, graphOf, mapDefaults, moveDoor, reveal, setLayout,
} from '../portal-model.js'
import { portalWords } from '../portal-words.js'

const t = portalWords('ru')
const door = { board: 'pier', cell: { x: 2, y: 1 } }
const loft = { board: 'склад.2', cell: { x: 1, y: 0 } }
function second(project, inspection) {
  const graph = graphOf(project, inspection)
  return createMap(project, inspection, graph, 'pier', {
    key: loft.board, label: 'Второй этаж', width: 5, height: 3,
  }, t)
}

test('Первая дверь одним жестом сохраняет связанные цены, общих героев и отдельный скрытый выбор карты', () => {
  const source = sample(), prior = structuredClone(source), schema = inspect(source)
  const draft = new Draft(source)
  draft.edit('дверь', project => {
    second(project, schema)
    connect(project, graphOf(project, schema), door, loft, t)
  })
  const { scene } = draft.value.campaign
  assert.deepEqual(scene.map, prior.campaign.scene.map)
  assert.deepEqual(scene.atlas.boards[loft.board].map.pieces, ['вика', 'ник'])
  assert.deepEqual(scene.atlas.boards[loft.board].zones[0].cells, [loft.cell])
  assert.equal(scene.portals[0].twoWay, true)
  assert.ok(scene.hidden.includes(scene.atlas.id))
  assert.deepEqual(source, prior)
  draft.travel()
  assert.deepEqual(draft.value, prior)
  draft.travel(true)
  applyGraph(source, draft.value)
  const opened = decodeProject(encodeProject(source))
  assert.deepEqual(opened.campaign.scene, scene)
  const build = buildProject(opened)
  const game = createSession(build)
  const send = cmd => {
    const { sessionId, revision } = game.view('gm')
    const result = game.dispatch('gm', { ...cmd, sessionId, revision, requestId: 'переход-' + revision })
    assert.ok(result.ok, result.message)
  }
  send({ kind: 'action', action: 'Идти', actor: 'вика', args: { кX: 2, кY: 1 } })
  assert.equal(game.view('gm').portal.id, scene.portals[0].id)
  send({ kind: 'portal', id: scene.portals[0].id, accept: true })
  assert.equal(game.view('gm').map.board.id, loft.board)
  assert.deepEqual(game.view('gm').entities.вика.position, loft.cell)
})

test('Неудачный жест не оставляет лишнюю карту или служебный объект. В одной партии может быть несколько этажей', () => {
  const source = sample(), draft = new Draft(source)
  assert.throws(() => draft.edit('ошибочная клетка', project => {
    second(project)
    connect(project, graphOf(project), { board: 'pier', cell: { x: 2, y: 0 } }, loft, t)
  }), /проходимую/)
  assert.deepEqual(draft.value, source)
  assert.equal(draft.past.length, 0)
  second(source)
  const { scene } = source.campaign
  const graph = graphOf(source)
  const opts = mapDefaults(graph, loft.board)
  const extra = createMap(source, null, graph, loft.board, { ...opts, label: 'Галерея' }, t)
  connect(source, graphOf(source), door, loft, t)
  connect(source, graphOf(source), loft, { board: extra }, t)
  setLayout(scene, extra, { x: -18.5, y: 72 }, { region: 'Гавань', floor: '3', location: 'Восточная' })
  assert.equal(scene.atlas.boards[loft.board].zones.length, 1)
  assert.equal(new Set(scene.portals.map(link => link.id)).size, 2)
  assert.equal(scene.portals[0].to.zone, scene.portals[1].from.zone)
  assert.deepEqual(graphOf(source).unreachable, [])
  source.campaign.scene.atlas.boards[loft.board].zones[0].hidden = true
  assert.deepEqual(graphOf(source).unreachable, [loft.board, extra])
  reveal(source, graphOf(source).boards.get(loft.board), scene.portals[0].to.zone, t)
  const copy = decodeProject(encodeProject(source))
  assert.deepEqual(graphOf(copy).unreachable, [])
  assert.deepEqual(copy.campaign.scene.boardLayout, scene.boardLayout)
})

test('Карта из пакета отдаёт свою зону без подмены локального слоя. Снятие скрытия требует авторской копии', () => {
  const source = sample()
  second(source)
  connect(source, graphOf(source), door, loft, t)
  const zone = source.campaign.scene.atlas.boards[loft.board].zones[0]
  zone.hidden = true
  const pack = makePack(source, { id: 'этажи', version: '1', selection: { maps: [loft.board] } })
  const { upgraded } = upgradePacks(source)
  upgraded.packs.push(pack)
  upgraded.campaign.map_bindings = { [loft.board]: loft.board }
  const local = upgraded.campaign.scene.atlas.boards[loft.board]
  delete local.zones
  const before = structuredClone(upgraded)
  const catalog = inspectPacks(upgraded).maps
  const graph = graphOf(upgraded, inspect(upgraded), catalog)
  assert.deepEqual(graph.issues, [])
  assert.deepEqual(graph.unreachable, [loft.board])
  assert.ok(graph.boards.get(loft.board).locked)
  assert.throws(() => reveal(upgraded, graph.boards.get(loft.board), zone.id, t), /скопируйте/)
  assert.deepEqual(upgraded, before)
  assert.ok(buildProject(upgraded).scene.atlas.boards[loft.board].zones[0].hidden)
})

test('У старого вычисляемого селектора сохраняются сценарий и прежняя сборка', () => {
  const source = sample()
  second(source)
  const atlas = source.campaign.scene.atlas
  const selector = source.campaign.entities[atlas.id]
  source.rules.types[selector.type].fields[atlas.field] = { type: 'String', calc: "'pier'" }
  delete selector.fields[atlas.field]
  const before = buildProject(source)
  const graph = graphOf(source, inspect(source))
  assert.equal(graph.readOnly, true)
  const draft = new Draft(source)
  assert.throws(() => draft.edit('связь', next => connect(next, graph, door, loft, t)), /String/)
  assert.deepEqual(draft.value, source)
  assert.equal(buildProject(draft.value).id, before.id)
})

test('Кампания без поля боя получает пустую гексагональную карту и переход без служебной фигуры', () => {
  const source = blankProject(undefined, { map: false })
  source.rules.grid = 'hex'
  const first = graphOf(source)
  const home = createMap(source, null, first, null, mapDefaults(first), t)
  const next = graphOf(source)
  const other = createMap(source, null, next, home, { ...mapDefaults(next, home), label: 'Тоннель' }, t)
  connect(source, graphOf(source), { board: home }, { board: other }, t)
  const build = buildProject(decodeProject(encodeProject(source)))
  assert.deepEqual(build.scene.participants, [])
  assert.deepEqual(build.scene.map.pieces, [])
  assert.deepEqual(build.scene.atlas.boards[other].map.pieces, [])
  assert.equal(graphOf(source).boards.get(other).grid, 'hex')
  assert.deepEqual(graphOf(source).issues, [])
})

test('На гексах дверь переходит в нечётный ряд без искажения. Внешняя точка появления остаётся на месте', () => {
  const project = sample()
  project.rules.grid = 'hex'
  second(project)
  connect(project, graphOf(project), door, loft, t)
  const { scene } = project.campaign
  const entrance = scene.atlas.boards[loft.board].zones[0]
  entrance.cells.push({ x: 1, y: 1 })
  const select = () => graphOf(project).boards.get(loft.board)
  moveDoor(project, select(), entrance.id, { x: 2, y: 1 }, t)
  assert.deepEqual(entrance.cells, [{ x: 2, y: 1 }, { x: 3, y: 2 }])
  assert.deepEqual(scene.portals[0].to.spawn, { x: 2, y: 1 })
  scene.portals[0].to.spawn = { x: 4, y: 1 }
  moveDoor(project, select(), entrance.id, { x: 0, y: 0 }, t)
  assert.deepEqual(entrance.cells, [{ x: 0, y: 0 }, { x: 0, y: 1 }])
  assert.deepEqual(scene.portals[0].to.spawn, { x: 4, y: 1 })
  const snapshot = structuredClone(project)
  assert.throws(() => moveDoor(project, select(), entrance.id, { x: 4, y: 1 }, t), /границы/)
  assert.deepEqual(project, snapshot)
  assert.deepEqual(decodeProject(encodeProject(project)), snapshot)
})
