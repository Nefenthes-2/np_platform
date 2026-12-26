import test from 'node:test'
import assert from 'node:assert/strict'
import {
  Draft, catalogue, copy, newProject, onMap, referencesTo, removeEntity, setMembership,
} from '../model.js'
import { configureMap, grid, paint, place, terrainOf } from '../board.js'
import {
  addBoard, atlasErrors, boardPatch, boardSource, checkOtherPositions, editBoard,
  labelBoard, maxBoards, removeBoard, selectors, setSelector,
} from '../atlas.js'
import { modeErrors, modeUses, paintZone, removeMode, writeMode } from '../modes.js'
import { writeOwnership } from '../items.js'
import { applyObstacles, planObstacles } from '../obstacles.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { inspect } from '../../../desktop/inspect.js'

function base() {
  const s = newProject('Переправа', 'bridge')
  const rows = grid(10, 5)
  s.rules.types = {
    Переходы: { fields: { пол: { type: 'List<List<Number>>' }, путь: 'мост', нет: { type: 'String?' } } },
    Страж: { fields: { col: 3, row: 3, опыт: 5 }, triggers: { Пора: { event: 'пора', do: ['self.опыт = 6'] } } },
    Конь: { fields: { col: 5, row: 0 }, relations: { всадник: 'Страж?' } },
  }
  s.packs = [{ id: 'assets', version: '1', entities: {
    переходы: { type: 'Переходы', fields: { пол: rows, путь: 'мост' } },
    p: { type: 'Страж' }, h: { type: 'Конь', relations: { всадник: 'p' } },
  } }]
  const scene = s.campaign.scene
  scene.participants = ['p', 'h']
  scene.map = { x: 'col', y: 'row', pieces: ['p'], terrain: { field: 'пол', id: 'переходы' } }
  scene.zones = [{ mode: 'Fight', cells: [{ x: 2, y: 1 }] }]
  scene.modes = { Camp: { flow: 'turns', participants: ['p'] } }
  scene.timers = [{ id: 'p', event: 'пора', every: 2, modes: ['Camp'] }]
  return s
}

const extra = { key: 'B.зал', label: 'Зал', clone: true, pieces: 'all', zones: true }

test('board selection and camera memory are local, old worlds retain exact property order and no atlas', () => {
  const s = base(), original = JSON.stringify(s)
  assert.deepEqual(atlasErrors(s), [])
  assert.equal(boardSource(s, null), s)
  configureMap(s, null, { x: 'col', y: 'row', width: 10, height: 5, ref: { id: 'переходы', field: 'пол' } })
  assert.equal(JSON.stringify(s), original)
  const draft = new Draft(s)
  draft.edit('Создать карту', next => addBoard(next, null, extra))
  const { atlas } = draft.value.campaign.scene
  assert.equal(atlas.id, 'переходы2')
  assert.equal(draft.value.campaign.entities[atlas.id].type, 'Переходы2')
  assert.deepEqual(draft.value.campaign.scene.hidden, [atlas.id])
  assert.deepEqual(inspect(draft.value).errors, [])
  assert.equal(draft.value.campaign.entities[atlas.id].fields[atlas.field], 'start')
  const state = { boardKey: null, camera: { zoom: 30, cx: 2 }, material: 'g', tool: 'wall', zoneIndex: 1 }
  Object.assign(state, boardPatch(state, extra.key))
  assert.equal(state.tool, 'select')
  assert.deepEqual(state.camera, {})
  state.camera = { zoom: 55 }
  Object.assign(state, boardPatch(state, null))
  assert.deepEqual(state.camera, { zoom: 30, cx: 2 })
  assert.equal(state.material, 'g')
  assert.equal(state.zoneIndex, 1)
  Object.assign(state, boardPatch(state, extra.key))
  assert.equal(state.camera.zoom, 55)
  assert.equal(draft.past.length, 1)
  draft.travel(false)
  assert.equal(JSON.stringify(draft.value), original)
  assert.equal(draft.dirty, false)
  draft.travel(true)
  assert.equal(draft.value.campaign.scene.atlas.boards[extra.key].label, 'Зал')
})

test('selector type and replacement are explicit, including a campaign override of an imported entity', () => {
  const s = base(), inspection = inspect(s)
  assert.deepEqual(inspection.errors, [])
  const choice = selectors(s, inspection).find(opt => opt.field === 'путь')
  assert.ok(choice?.writable)
  assert.equal(selectors(s, inspection).some(opt => opt.field === 'нет'), false)
  const draft = new Draft(s)
  assert.throws(() => draft.edit('', next => addBoard(next, inspection, { ...extra, choice })), /Подтвердите/)
  assert.throws(() => draft.edit('', next => setSelector(next, inspection, { ...choice, field: 'нет' })), /String/)
  assert.equal(draft.dirty, false)
  draft.edit('', next => addBoard(next, inspection, { ...extra, choice, replace: true }))
  const world = draft.value
  assert.equal(world.campaign.entities.переходы.fields.путь, 'start')
  assert.equal(world.packs[0].entities.переходы.fields.путь, 'мост')
  assert.deepEqual(inspect(world).errors, [])
  assert.deepEqual(world.campaign.scene.hidden, [])
  assert.deepEqual(atlasErrors(world), [])
  const game = createSession(buildProject(world))
  const { sessionId, revision } = game.view('gm')
  const result = game.dispatch('gm', { kind: 'set', actor: choice.id, field: choice.field, value: extra.key,
    sessionId, revision, requestId: 1 })
  assert.equal(result.ok, true, result.message)
  assert.deepEqual(result.view.map.board, { id: extra.key, label: extra.label })
  world.campaign.entities.переходы.fields.путь = 'мост'
  assert.equal(atlasErrors(world)[0].path, 'campaign.scene.atlas.field')
})

test('duplicate a linked grid, edit local terrain, zones and fog, remove the final board without erasing any rules', () => {
  const s = base(), home = copy(s.campaign.scene)
  addBoard(s, null, extra)
  const scene = s.campaign.scene, board = scene.atlas.boards[extra.key]
  assert.deepEqual(board.map.terrain, terrainOf(s))
  assert.notEqual(board.map.terrain[0], terrainOf(s)[0])
  assert.notEqual(board.zones[0].cells, scene.zones[0].cells)
  editBoard(s, extra.key, view => {
    paint(view, null, [{ x: 8, y: 0 }], 8)
    view.campaign.scene.map.fog = { radius: 3, memory: false }
    paintZone(view.campaign.scene, terrainOf(view), [{ x: 4, y: 0 }], null, 'Camp')
  })
  assert.equal(terrainOf(s)[0][8], 1)
  assert.equal(board.map.terrain[0][8], 8)
  assert.equal(board.zones.length, 2)
  assert.deepEqual(scene.zones, home.zones)
  assert.deepEqual(scene.map, home.map)
  assert.deepEqual(scene.timers, home.timers)
  assert.deepEqual(inspect(s).errors, [])
  labelBoard(scene, extra.key, 'Дворец')
  const service = scene.atlas.id
  removeBoard(scene, extra.key)
  assert.equal('atlas' in scene, false)
  assert.ok(catalogue(s).has(service))
  assert.deepEqual(inspect(s).errors, [])
})

test('shared pieces must have free coordinates on every board, hidden property and terrain links count on secondary boards', () => {
  const s = base(), scene = s.campaign.scene
  addBoard(s, null, { ...extra, clone: false, width: 6, height: 4 })
  editBoard(s, extra.key, view => {
    place(view, null, 'h', 5, 0)
    paint(view, null, [{ x: 0, y: 0 }], 0)
  })
  assert.equal('zones' in scene.atlas.boards[extra.key], false)
  assert.throws(() => checkOtherPositions(s, null, null, 'p', 0, 0), /закрыта/)
  assert.throws(() => checkOtherPositions(s, null, null, 'p', 5, 0), /занята/)
  assert.throws(() => checkOtherPositions(s, null, null, 'p', 6, 0), /нет/)
  assert.doesNotThrow(() => checkOtherPositions(s, null, null, 'p', 2, 0))
  editBoard(s, extra.key, view => place(view, null, 'p', 2, 0))
  assert.equal(s.campaign.entities.p.fields.row, 0)
  assert.equal(s.campaign.entities.p.fields.col, 2)
  assert.ok(onMap(scene, 'h'))
  assert.ok(referencesTo(s, 'h').some(v => v.includes(extra.key)))
  scene.participants = ['p']
  assert.throws(() => writeOwnership(s, null, 'h', {}, 'всадник', 'p'), /вне карты/)
  assert.deepEqual(inspect(s).errors, [])
  removeEntity(s, 'h', 'campaign')
  assert.ok(scene.atlas.boards[extra.key].map.pieces.includes('h'), 'lower layer still provides h')
  removeEntity(s, 'h', 'packs[0]')
  assert.deepEqual(scene.atlas.boards[extra.key].map.pieces, ['p'])
  assert.deepEqual(inspect(s).errors, [])
})

test('secondary zone errors, composition, initiative, timer and mode rewrites are world-wide', () => {
  const s = base(), scene = s.campaign.scene
  addBoard(s, null, extra)
  const board = scene.atlas.boards[extra.key]
  board.zones[0] = { mode: 'Camp', participants: ['h'], cells: [{ x: 9, y: 4 }] }
  board.map.terrain[4][9] = 0
  assert.equal(modeUses(scene, 'Camp').zones.length, 1)
  const errors = atlasErrors(s)
  assert.equal(errors[0].boardKey, extra.key)
  assert.equal(errors[0].path, 'campaign.scene.atlas.boards.B.зал.zones[0]')
  board.map.terrain[4][9] = 1
  const def = { ...scene.modes.Camp, initiative: { field: 'опыт' } }
  assert.throws(() => writeMode(s, null, 'Camp', 'Camp', def), /инициативы/)
  scene.modes.Camp = def
  assert.equal(modeErrors(s)[0].modeId, 'Camp')
  setMembership(scene, 'h', false)
  assert.deepEqual(board.zones[0].participants, [])
  writeMode(s, null, 'Camp', 'Rest', def)
  assert.equal(board.zones[0].mode, 'Rest')
  assert.deepEqual(scene.timers[0].modes, ['Rest'])
  removeMode(scene, 'Rest', 'Travel')
  assert.equal(board.zones[0].mode, 'Travel')
  assert.deepEqual(scene.timers[0].modes, ['Travel'])
  assert.deepEqual(inspect(s).errors, [])
})

test('a shared writable terrain protects pieces and zones of all boards in the generator', () => {
  const s = base(), scene = s.campaign.scene
  addBoard(s, null, extra)
  const board = scene.atlas.boards[extra.key]
  board.map.terrain = copy(scene.map.terrain)
  board.map.pieces = ['h']
  board.zones = [{ mode: 'Travel', cells: [{ x: 9, y: 1 }] }]
  const view = boardSource(s, extra.key)
  const plan = planObstacles(view, null, 463, s)
  assert.equal(plan.boards, 2)
  assert.equal(plan.keep[5], 3)
  assert.equal(plan.keep[33], 3)
  assert.equal(plan.keep[12], 2)
  assert.equal(plan.keep[19], 2)
  assert.deepEqual(plan.order, planObstacles(s, null, 463).order)
  editBoard(s, extra.key, local => applyObstacles(local, null, plan, plan.order.length))
  assert.deepEqual(inspect(s).errors, [])
  assert.equal(terrainOf(s).flat().filter(cost => !cost).length, plan.order.length)
})

test('50 edits of a 33-board world retain only edited rows and preserve ordered snapshots and branching', () => {
  const s = newProject('Архипелаг')
  s.campaign.scene.map = { x: 'x', y: 'y', terrain: grid(128, 96), pieces: [] }
  for (let n = 1; n <= 32; n++) addBoard(s, null, { ...extra, key: 'island' + n })
  const draft = new Draft(s)
  const first = draft.value.campaign.scene.atlas.boards
  const rows = new Set(first.island32.map.terrain)
  for (let n = 0; n < 50; n++) {
    draft.edit('Мазок ' + n, world => { world.campaign.scene.atlas.boards.island32.map.terrain[5][n] = 0 })
    const current = draft.value.campaign.scene.atlas.boards
    assert.equal(current.island31, first.island31)
    current.island32.map.terrain.forEach(row => rows.add(row))
  }
  assert.equal(rows.size, 96 + 50)
  assert.deepEqual(first.island32.map.terrain[5], Array(128).fill(1))
  for (let n = 49; n >= 0; n--) assert.equal(draft.travel(), 'Мазок ' + n)
  assert.equal(draft.dirty, false)
  draft.edit('Порядок', world => {
    const atlas = world.campaign.scene.atlas
    atlas.boards = Object.fromEntries(Object.entries(atlas.boards).reverse())
  })
  assert.equal(Object.keys(draft.value.campaign.scene.atlas.boards)[0], 'island32')
  assert.equal(draft.dirty, true)
  assert.equal(draft.future.length, 0)
})

test('reject duplicate, invalid and excessive boards without corrupting the draft or special object keys', () => {
  const s = base(), draft = new Draft(s)
  for (const bad of [{ key: 'start' }, { key: '__proto__' }, { label: ' ' }, { label: 'л'.repeat(121) },
    { clone: false, width: 3, height: 2 }]) {
    assert.throws(() => draft.edit('x', next => addBoard(next, null, { ...extra, ...bad })))
    assert.equal(draft.dirty, false)
  }
  for (let i = 0; i < maxBoards; i++) {
    addBoard(s, null, { ...extra, key: i ? 'map.' + i : 'toString' })
  }
  assert.equal(boardSource(s, 'toString').campaign.scene.id, 'toString')
  assert.throws(() => addBoard(s, null, { ...extra, key: 'toString' }), /занят/)
  assert.throws(() => addBoard(s, null, extra), /32/)
  assert.equal(atlasErrors(s).length, 0)
  assert.deepEqual(inspect(s).errors, [])
})
