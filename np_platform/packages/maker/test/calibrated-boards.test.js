import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../../../desktop/inspect.js'
import { openRules } from '../../../desktop/open-rules.js'
import { partyBytes, prepareParty } from '../../../desktop/party-state.js'
import { portalTable, step } from '../../../test/portal-table.js'
import { buildProject, decodeProject, decodeSave, encodeProject } from '../../project/index.js'
import { sample } from '../../project/spec/sample.js'
import { verifyPositions } from '../board.js'
import { makeLandscape } from '../landscape.js'
import { storeFit } from '../map-calibration.js'
import { mapBasis, planResize, writeResize } from '../map-resize.js'

const point = (x, y) => ({ x, y })

function resize(source, key, size, options) {
  const inspection = inspect(source)
  assert.deepEqual(inspection.errors, [])
  const plan = planResize(mapBasis(source, inspection, key), size)
  const draft = structuredClone(source)
  const params = { x: 'x', y: 'y', expandPolicy: true, ...options }
  writeResize(draft, inspection, key, plan, params)
  const checked = inspect(draft)
  assert.deepEqual(checked.errors, [])
  verifyPositions(checked, params, plan.pieces)
  const project = decodeProject(encodeProject(draft), 'map.npprj')
  assert.equal(buildProject(project).id, buildProject(draft).id)
  return project
}

function play(source, saved) {
  const basis = buildProject(source)
  const state = saved && decodeSave(saved, basis)
  return prepareParty({ source, basis, state, seed: 1 }).home
}

function send(home, command, user = 'gm') {
  const { revision, sessionId } = home.session.view(user)
  const result = home.session.dispatch(user, { ...command, revision, sessionId, requestId: revision + 1 })
  assert.equal(result.ok, true, result.message)
  return result.view
}

test('Перенос цен в другое поле той же сущности сохраняет стену и отдельный числовой слой в партии', () => {
  const source = openRules({ width: 2, height: 2 })
  const { entities, scene } = source.campaign
  const type = 'List<List<Number>>'
  source.rules.types.Board = { fields: { current: { type }, other: { type }, depth: { type } } }
  entities.floor = { type: 'Board', fields: {
    current: [[1, 0], [1, 3]], other: [[2, 2], [2, 2]], depth: [[-3.5, 0], [1, 8]],
  } }
  scene.map.terrain = { id: 'floor', field: 'current' }
  entities.scout = { type: 'Character', fields: point(0, 0) }
  scene.map.pieces.push('scout')
  scene.participants.push('scout')

  // На момент расчёта плана other ещё входит в список числовых слоёв.
  const ref = { id: 'floor', field: 'other' }
  const project = resize(source, null, { width: 4, height: 4, grid: 'square' }, { ref, useTarget: false })
  const fields = project.campaign.entities.floor.fields
  assert.deepEqual(project.campaign.scene.map.terrain, ref)
  assert.deepEqual(fields.current, [[1, 0], [1, 3]])
  assert.deepEqual(fields.other, [[1, 1, 0, 0], [1, 1, 0, 0], [1, 1, 3, 3], [1, 1, 3, 3]])
  assert.deepEqual(fields.depth, [[-3.5, -3.5, 0, 0], [-3.5, -3.5, 0, 0], [1, 1, 8, 8], [1, 1, 8, 8]])
  const { session } = play(project, partyBytes(play(project)))
  const { map, revision, sessionId } = session.view('gm')
  assert.deepEqual(map.tiles, fields.other)
  assert.equal(map.backgroundFit, undefined)
  assert.deepEqual(session.save().world.entities.floor.fields.depth, fields.depth)
  const result = session.dispatch('gm', { kind: 'action', actor: 'scout', action: 'move', args: point(2, 1),
    revision, sessionId, requestId: 1 })
  assert.equal(result.code, 'CELL')
  assert.deepEqual(session.view('gm').entities.scout.position, point(1, 1))
})

test('После переноса вычисляемый предел колонки зависит от нового ряда. Нельзя принять другое место молча', () => {
  const source = openRules({ width: 4, height: 3 })
  const { scene, entities } = source.campaign
  const axes = { x: 'column', y: 'row' }
  Object.assign(scene.map, axes)
  source.rules.types.Keeper = { fields: { column: { default: 0, max: 'self.row + 1' }, row: 0 } }
  entities.box = { type: 'Keeper', fields: { column: 3, row: 2 } }
  scene.map.pieces.push('box')
  const before = encodeProject(source)
  assert.throws(() => resize(source, null, { width: 8, height: 6, grid: 'square' }, axes),
    /box.*\(7, 5\).*\(6, 5\)/u)
  assert.deepEqual(encodeProject(source), before)
  assert.deepEqual(play(source).session.view('gm').entities.box.position, point(3, 2))
})

test('Через портал на дальний край гексов и обратно после загрузки с туманом и общей группой', () => {
  const source = portalTable({ one: true })
  const { scene, entities } = source.campaign
  const { map, zones } = scene.atlas.boards.arch
  scene.portals[0].to.spawn = point(6, 5)
  zones[0].cells = [point(6, 5)]
  map.terrain[0][6] = 0
  map.terrain[1][0] = 0
  map.landscape = makeLandscape(map.terrain)
  zones.push({ id: 'ford', label: 'Брод', cells: [point(0, 1)], logic: { passable: true, cost: 3 } })
  source.rules.types.Target.fields.ready = false
  entities.cache = { type: 'Target', fields: point(6, 0) }
  map.pieces.push('cache')
  map.presence = { cache: 'ready' }
  map.fog = { radius: 2 }
  source.assets = sample().assets
  map.background = 'аватар'
  const size = { width: 10, height: 8, grid: 'hex' }
  const fit = storeFit({ width: 540, height: 450 }, { ...size, x: 8, y: 10, sx: 50, sy: 58, angle: 1.75 })
  const project = resize(source, 'arch', size, { fit })
  const { portals, atlas } = project.campaign.scene
  assert.deepEqual(project.campaign.scene.map, scene.map)
  assert.deepEqual(portals[0].from, scene.portals[0].from)
  assert.deepEqual(portals[0].to.spawn, point(9, 7))
  assert.deepEqual(project.campaign.entities.cache.fields, point(9, 0))
  assert.equal(atlas.boards.arch.map.terrain[1][0], 0)
  assert.equal(project.assets.аватар.data, source.assets.аватар.data)

  const home = play(project)
  const assign = { kind: 'assign', actor: 'north', player: 'guest' }
  const accept = { kind: 'portal', id: 'arch', accept: true }
  assert.deepEqual(send(home, assign).entities.north.position, point(1, 3))
  send(home, step(1), 'guest')
  assert.equal(send(home, step(2), 'guest').portal.id, 'arch')
  const arrival = send(home, accept)
  assert.equal(arrival.map.grid, 'hex')
  assert.equal(arrival.map.board.id, 'arch')
  assert.equal(arrival.map.tiles[1][0], 3)
  assert.equal(arrival.map.tiles[0][9], 0)
  assert.equal(arrival.map.landscape.rows[0][9], 'x')
  assert.equal(arrival.entities.cache.position, undefined)
  assert.deepEqual(arrival.entities.north.position, point(9, 7))
  assert.deepEqual(arrival.entities.south.position, point(8, 7))

  const loaded = play(project, partyBytes(home))
  const gm = loaded.session.view('gm')
  assert.deepEqual(gm.map, arrival.map)
  assert.equal(gm.map.background, 'аватар')
  assert.deepEqual(gm.map.backgroundFit, fit)
  assert.deepEqual(gm.pending, ['north'])
  assert.equal(loaded.session.view('guest').map.tiles[7][9], null)
  send(loaded, assign)
  const guest = loaded.session.view('guest')
  assert.equal(guest.map.background, undefined)
  assert.equal(guest.map.backgroundFit, undefined)
  assert.equal(guest.map.tiles[7][9], 1)
  assert.equal(guest.map.tiles[0][9], null)
  assert.equal(guest.entities.cache, undefined)
  const move = y => send(loaded, { ...step(9), args: point(9, y) }, 'guest')
  assert.equal(move(6).portal, undefined)
  assert.equal(move(7).portal.id, 'arch')
  const back = send(loaded, accept)
  assert.equal(back.map.board.id, 'start')
  assert.equal(back.map.grid, undefined)
  assert.equal(back.map.backgroundFit, undefined)
  assert.deepEqual(back.entities.north.position, point(2, 2))
  assert.deepEqual(play(project, partyBytes(loaded)).session.view('gm').map, back.map)
})
