import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { layerIssue } from '../../shared/zone-layers.js'
import { Draft } from '../model.js'
import { boardSource, editBoard, removeBoard } from '../atlas.js'
import { mapErrors, place, terrainOf } from '../board.js'
import { paintZone, removeZone, zoneCells, zoneErrors } from '../modes.js'
import { layerPreview, moveLayer, newLayer, paintLayer, writeLayer } from '../zone-paint.js'
import { previewVisibility } from '../zone-render.js'
import { resourceRows } from '../resources.js'

const point = { x: 1, y: 0 }
const wall = { x: 2, y: 0 }
async function setup() {
  const source = await example('lighthouse')
  const result = inspect(source)
  return { source, scene: source.campaign.scene, result, base: terrainOf(source, result) }
}

test('Two checkboxes, independent overlap and eraser leave the original mode zone untouched', async () => {
  const { source, scene, result, base } = await setup()
  const legacy = { mode: 'turns', cells: [point], participants: ['ira'] }
  scene.zones = [structuredClone(legacy)]
  assert.throws(() => newLayer(scene, { id: 'trap', logic: false, visual: false }), /логику/)
  const i = paintLayer(scene, base, [wall, point, point], null, { id: 'floor' })
  const j = paintLayer(scene, base, [point], null, { id: 'trap' })
  const k = paintLayer(scene, base, [point], null, { id: 'trap', visual: true, logic: false })
  assert.equal(scene.zones[i].logic, undefined)
  assert.equal(scene.zones[j].visual, undefined)
  assert.ok(scene.zones[k].visual)
  assert.equal(scene.zones[k].logic, undefined)
  assert.deepEqual(scene.zones[i].cells, [wall, point])
  assert.equal(zoneCells(scene).get('1,0'), 0)
  assert.equal(zoneCells(scene).has('2,0'), false)
  assert.deepEqual(zoneErrors(source, result), [])
  assert.deepEqual(inspect(source).errors, [])
  assert.throws(() => paintZone(scene, base, [point], null, 'Travel'), /занимает/)
  assert.throws(() => paintZone(scene, base, [wall], null, 'Travel'), /закрыта/)
  assert.throws(() => paintZone(scene, base, [point], i, 'Travel', true), /зону/)
  assert.throws(() => paintLayer(scene, base, [point], 0, null, true), /слой/)
  paintLayer(scene, base, [point], i, null, true)
  assert.deepEqual(scene.zones[i].cells, [wall])
  assert.equal(paintLayer(scene, base, [point], j, null, true), null)
  assert.equal(scene.zones.length, 3)
  assert.deepEqual(scene.zones[0], legacy)
  assert.throws(() => paintLayer(scene, base, [point, { x: 30, y: 0 }], i), /вне карты/)
  assert.deepEqual(scene.zones[i].cells, [wall])
})

test('Cost, visibility and passability combine independently and match the actual session', async () => {
  const { source, scene, result, base } = await setup()
  const original = structuredClone(base)
  const a = paintLayer(scene, base, [point, wall], null, { id: 'marsh' })
  scene.zones[a].logic.visibility = 'hide'
  const b = paintLayer(scene, base, [point], null, { id: 'barrier' })
  scene.zones[b].hidden = true
  const c = paintLayer(scene, base, [point], null, { id: 'zone', visual: false })
  scene.zones[c].logic = { cost: 5, visibility: 'show' }
  const check = () => {
    const index = layerPreview(scene, base)
    assert.deepEqual(index.tiles, createSession(buildProject(source)).view('gm').map.tiles)
    assert.deepEqual(base, original)
    assert.equal(index.tiles[1], base[1])
    return index
  }
  let index = check()
  assert.equal(index.tiles[0][1], 0)
  assert.equal(index.tiles[0][2], 0)
  assert.throws(() => place(source, result, 'ira', 1, 0), /закрыта/)
  assert.deepEqual([...previewVisibility(new Uint8Array(3), index, 5)], [0, 1, 0])
  scene.zones[c].logic.passable = true
  index = check()
  assert.equal(index.tiles[0][1], 5)
  assert.equal(moveLayer(scene, c, -1), b)
  assert.equal(check().tiles[0][1], 0)
  moveLayer(scene, b, 1)
  place(source, result, 'ira', 1, 0)
  const moved = inspect(source)
  assert.deepEqual(mapErrors(source, moved), [])
  scene.zones[c].logic.passable = false
  assert.ok(mapErrors(source, moved).some(e => e.id === 'ira'))
})

test('Legacy mode transitions see the effective passable flag, even over a base wall', async () => {
  const { source, scene, result, base } = await setup()
  const i = paintLayer(scene, base, [wall], null, { id: 'zone', visual: false })
  scene.zones[i].logic.passable = true
  paintZone(scene, base, [wall], null, 'Travel')
  assert.deepEqual(zoneErrors(source, result), [])
  assert.deepEqual(inspect(source).errors, [])
  scene.zones[i].logic.passable = false
  assert.equal(zoneErrors(source, result)[0].zoneIndex, 1)
  assert.ok(inspect(source).errors.length)
})

test('Zone IDs, reserved identifiers and typed properties have local diagnostics before save', async () => {
  const { scene, base, result, source } = await setup()
  paintLayer(scene, base, [point], null, { id: 'trap' })
  paintLayer(scene, base, [point], null, { id: 'floor' })
  const first = scene.zones[0]
  const logic = { events: { enter: 'вход', leave: 'выход', stay: 'шаг', turn: 'ход' },
    properties: { сила: 2.5, признак: false, описание: 'тест', constructor: 0 } }
  writeLayer(scene, 0, { ...first, logic }, base, {})
  for (const invalid of [{ cost: -1 }, { portal: false }, { events: { leave: 'вход 2' } },
    { events: { turn: 'prototype' } }, { properties: { ошибка: [] } }])
    assert.throws(() => writeLayer(scene, 0, { ...first, logic: invalid }, base))
  assert.throws(() => writeLayer(scene, 0, { ...first, id: scene.zones[1].id }, base), /занят/)
  assert.throws(() => writeLayer(scene, 0, { ...first, visual: { color: '#ffffff', opacity: .5, texture: 'missing' } },
    base, {}), /изображение/)
  assert.equal(layerIssue(scene.zones[0], { rows: base }), null)
  assert.deepEqual(scene.zones[0].logic, logic)
  scene.zones[1].id = first.id
  assert.equal(zoneErrors(source, result)[0].zoneIndex, 1)
})

test('Portal references are board-local, undeletable while linked, rewritable and undoable in a projected edit', async () => {
  const { source, scene, base } = await setup()
  paintLayer(scene, base, [point], null, { id: 'portal' })
  scene.atlas = { boards: { cave: { map: structuredClone(scene.map), zones: structuredClone(scene.zones) } } }
  scene.boardLayout = { deck: { x: 0, y: 0 }, cave: { x: 1, y: 1 } }
  scene.portals = [{ from: { board: 'deck', zone: 'portal_1' }, to: { board: 'cave', zone: 'portal_1' } }]
  const draft = new Draft(source)
  const initial = JSON.stringify(draft.value)
  const change = mutate => draft.edit('cave', s => editBoard(s, 'cave', p => mutate(p.campaign.scene)))
  assert.throws(() => change(s => removeZone(s, 0)), /графе/)
  assert.throws(() => change(s => paintLayer(s, base, [point], 0, null, true)), /графе/)
  assert.throws(() => change(s => writeLayer(s, 0, { ...s.zones[0], logic: {} }, base)), /графе/)
  assert.throws(() => draft.edit('remove', s => removeBoard(s.campaign.scene, 'cave')), /графе/)
  assert.equal(JSON.stringify(draft.value), initial)
  change(s => writeLayer(s, 0, { ...s.zones[0], id: 'лестница' }, base))
  const edited = boardSource(draft.value, 'cave').campaign.scene
  assert.equal(edited.zones[0].id, 'лестница')
  assert.equal(edited.portals[0].from.zone, 'portal_1')
  assert.equal(edited.portals[0].to.zone, 'лестница')
  draft.travel(false)
  assert.equal(JSON.stringify(draft.value), initial)
  delete scene.portals
  removeBoard(scene, 'cave')
  assert.deepEqual(scene.boardLayout, { deck: { x: 0, y: 0 } })
})

test('A texture used by a world, linked board or package remains discoverable in resources', async () => {
  const { source, scene, base } = await setup()
  paintLayer(scene, base, [point], null, { id: 'floor' })
  scene.zones[0].visual.texture = 'texture'
  scene.atlas = { boards: { linked: { zones: scene.zones } } }
  source.packs = [{ id: 'extras', maps: { extra: { zones: scene.zones } } }]
  const missing = resourceRows(source).find(row => row.id === 'texture')
  assert.ok(missing.missing)
  assert.equal(missing.uses.length, 3)
})
