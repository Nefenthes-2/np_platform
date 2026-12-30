import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import translations from '../locales/palette.js'
import {
  batchCommand, brushCommand, fieldsFor, fieldValue, filterObjects,
  limits, materialsOf, paintOptions, stampOptions, toolsOf,
} from '../ui/world-tools.js'

async function table(key = 'crossing') {
  const session = createSession(buildProject(await example(key)))
  const gm = () => session.view('gm')
  let number = 0
  function send(command) {
    const { sessionId, revision } = gm()
    return session.dispatch('gm', { sessionId, revision, requestId: 'palette-' + ++number, ...command })
  }
  return { gm, send, player: () => session.view('guest') }
}

test('world palette · no capability for players or older views', async () => {
  const { player, gm } = await table()
  const wrongRole = { ...gm(), role: 'player' }
  const old = { ...gm(), worldTools: undefined }
  for (const view of [player(), wrongRole, old, null]) {
    assert.equal(toolsOf(view), undefined)
    assert.deepEqual(filterObjects(view, '', 'all', new Set()), [])
    assert.deepEqual(materialsOf(view), {})
    assert.throws(() => batchCommand(view, ['ira'], { op: 'hide' }))
  }
})

test('world palette · paint a wall and surface in one revision, then undo', async () => {
  const { gm, send } = await table()
  const view = gm()
  const cell = { x: 2, y: 2 }
  assert.deepEqual(paintOptions(view, 0), { cost: 0 })
  assert.deepEqual(paintOptions(view, undefined, 'm'), { material: 'm' })
  for (const cost of [-1, NaN, Infinity, '0', undefined]) assert.throws(() => paintOptions(view, cost))
  assert.throws(() => paintOptions(view, 1, 'unknown'))
  assert.throws(() => paintOptions({ ...view, worldTools: { canPaintCost: false } }, 1))
  assert.throws(() => brushCommand(view, { mode: 'paint', cost: 1 }, [cell]))
  const paint = brushCommand(view, { mode: 'paint', cost: 0, material: 'm' }, [cell, { ...cell, extra: true }])
  assert.deepEqual(paint, { kind: 'paint', cost: 0, material: 'm', cells: [cell] })
  assert.equal(send(paint).ok, true)
  assert.equal(gm().revision, view.revision + 1)
  assert.equal(gm().map.tiles[2][2], 0)
  assert.equal(gm().map.landscape.rows[2][2], 'm')
  assert.equal(gm().worldTools.canUndo, true)
  assert.equal(send({ kind: 'undoBrush' }).ok, true)
  assert.deepEqual(gm().map.tiles, view.map.tiles)
  assert.deepEqual(gm().map.landscape.rows, view.map.landscape.rows)
  assert.equal(gm().worldTools.canUndo, false)
})

test('world palette · one copy per free cell, occupied stroke is atomic, only copies can be erased', async () => {
  const { gm, send, player } = await table()
  const start = gm()
  const brush = { mode: 'stamp', source: 'ira', visibility: 'hidden' }
  const free = { x: 2, y: 2 }, other = { x: 3, y: 2 }
  assert.throws(() => stampOptions(start, 'shore', 'inherit'))
  const occupied = send(brushCommand(start, brush, [free, start.entities.lev.position]))
  assert.equal(occupied.ok, false)
  assert.equal(gm().revision, start.revision)
  assert.deepEqual(gm().worldTools.created, [])
  assert.equal(send(brushCommand(gm(), brush, [free, other])).ok, true)
  const ids = gm().worldTools.created
  assert.equal(ids.length, 2)
  assert.deepEqual(ids.map(id => gm().entities[id].position), [free, other])
  assert.ok(ids.every(id => gm().entities[id].hidden && !Object.hasOwn(player().entities, id)))
  assert.throws(() => batchCommand(gm(), [...ids, 'ira'], { op: 'erase' }))
  const erase = brushCommand(gm(), { mode: 'erase' }, [free, other, start.entities.ira.position])
  assert.deepEqual(erase, { kind: 'batch', op: 'erase', actors: ids })
  assert.equal(send(erase).ok, true)
  assert.deepEqual(gm().worldTools.created, [])
  assert.ok(gm().entities.ira)
  assert.equal(send({ kind: 'undoBrush' }).ok, true)
  assert.deepEqual(gm().worldTools.created, ids)
})

test('world palette · mapless workshop, filtered selection and off-board copies', async () => {
  const { gm, send } = await table('workshop')
  assert.equal(gm().map, null)
  const visible = filterObjects(gm(), ' МАСТЕР ', 'all', new Set())
  const ids = visible.map(e => e.id)
  assert.deepEqual(ids, ['а', 'б'])
  assert.deepEqual(filterObjects(gm(), '', 'selected', new Set(ids)), visible)
  const field = fieldsFor(visible).find(f => f.name === 'опыт')
  const cmd = batchCommand(gm(), ids.concat(ids), { op: 'set', field, value: fieldValue(field, '0') })
  assert.deepEqual(cmd, { kind: 'batch', op: 'set', actors: ids, field: 'опыт', value: 0 })
  assert.equal(send(cmd).ok, true)
  assert.deepEqual(ids.map(id => gm().entities[id].fields.опыт), [0, 0])
  assert.equal(send(batchCommand(gm(), ids, { op: 'hide' })).ok, true)
  assert.deepEqual(filterObjects(gm(), '', 'hidden').map(e => e.id), ids)
  const options = stampOptions(gm(), ids[0], 'inherit', 3)
  assert.deepEqual(options, { source: ids[0], count: 3 })
  assert.equal(send({ kind: 'stamp', ...options }).ok, true)
  const copies = filterObjects(gm(), 'Мастер', 'copies')
  assert.equal(copies.length, 3)
  assert.ok(copies.every(e => e.hidden && !e.position))
  assert.equal(send(batchCommand(gm(), copies.map(e => e.id), { op: 'show' })).ok, true)
  assert.equal(filterObjects(gm(), '', 'hidden').length, 2)
})

test('world palette · same-cell targets, field intersections and explicit typed values', async () => {
  const { gm, send } = await table()
  const view = gm()
  const { ira, lev, goblin, panel } = view.entities
  const field = fieldsFor([ira, lev]).find(f => f.name === 'силы')
  assert.deepEqual(fieldsFor([ira, goblin]), [])
  assert.ok(fieldsFor([ira, goblin], false).some(f => f.name === 'силы'))
  assert.throws(() => batchCommand(view, ['ira', 'goblin'], { op: 'set', field, value: 1 }))
  const stack = { ...view, entities: { ...view.entities, lev: { ...lev, position: ira.position } } }
  assert.deepEqual(brushCommand(stack, { mode: 'hide' }, [ira.position]).actors, ['ira', 'lev'])
  const set = brushCommand(view, { mode: 'set', field, value: 1 }, [ira.position, goblin.position])
  assert.deepEqual(set.actors, ['ira'])
  assert.equal(send(set).ok, true)
  assert.equal(gm().entities.ira.fields.силы, 1)
  assert.throws(() => brushCommand(view, { mode: 'set', field, value: 1 }, [panel.position]))
  assert.equal(fieldValue({ type: 'Boolean' }, 'false'), false)
  assert.equal(fieldValue({ type: 'String' }, '  <span>  '), '  <span>  ')
  assert.equal(fieldValue({ type: 'String?' }, ''), '')
  assert.equal(fieldValue({ type: 'Number?' }, '', true), null)
  assert.deepEqual(fieldValue({ type: 'List<Number>' }, '[1, 0]'), [1, 0])
  assert.throws(() => fieldValue({ type: 'Boolean' }, ''))
  assert.throws(() => fieldValue({ type: 'Number' }, ' '))
  assert.throws(() => fieldValue({ type: 'List<Number>' }, 'oops'))
})

test('world palette · no partial command when limits or coordinates fail', async () => {
  const { gm } = await table()
  const view = gm()
  const cells = Array.from({ length: 1025 }, (_, x) => ({ x, y: 0 }))
  const wide = { ...view, map: { tiles: [cells.map(() => 1)] } }
  const brush = { mode: 'paint', cost: 0 }
  assert.equal(brushCommand(wide, brush, cells.slice(0, -1)).cells.length, 1024)
  assert.throws(() => brushCommand(wide, brush, cells))
  assert.throws(() => brushCommand(view, brush, [{ x: 1, y: 1 }, { x: -1, y: 1 }]))
  assert.throws(() => brushCommand(wide, { mode: 'stamp', source: 'ira' }, cells.slice(0, 65)))
  for (const n of [0, 2.5, 65, NaN]) assert.throws(() => stampOptions(view, 'ira', 'visible', n))
  assert.deepEqual(stampOptions(view, 'ira', 'visible', limits.stamp), { source: 'ira', count: 64, hidden: false })
  assert.throws(() => batchCommand(view, Array.from({ length: 257 }, (_, i) => String(i)), { op: 'hide' }), /256/)
  assert.throws(() => batchCommand(view, ['ira', 'gone'], { op: 'show' }))
})

test('world palette · coordinates on other atlas boards and reserves are protected only in batch', async () => {
  const { gm } = await table('tidegate')
  const view = gm(), { watch } = view.entities
  const axes = view.worldTools.coordinates
  assert.ok(axes.pieces.includes(watch.id))
  assert.equal(watch.position, undefined)
  const fields = fieldsFor([watch], true, axes)
  assert.deepEqual(fields.map(f => f.name), ['пост'])
  const axis = { name: axes.x, type: 'Number' }
  assert.throws(() => batchCommand(view, [watch.id], { op: 'set', field: axis, value: 3 }))
  const offMap = { ...watch, id: 'outside' }
  assert.ok(fieldsFor([offMap], true, axes).some(f => f.name === axes.x))
  assert.ok(!fieldsFor([offMap, watch], true, axes).some(f => f.name === axes.x))
})

test('world palette · English strings preserve each interpolation slot', async () => {
  for (const name of ['world-palette', 'world-tools', 'palette-catalog', 'palette-terrain']) {
    const source = await readFile(new URL('../ui/' + name + '.js', import.meta.url), 'utf8')
    for (const [, phrase] of source.matchAll(/\bt\('([^']+)'/g)) {
      assert.ok(translations[phrase], phrase)
      const slots = text => (text.match(/\{\w+\}/g) ?? []).sort()
      assert.deepEqual(slots(translations[phrase]), slots(phrase), phrase)
    }
  }
})
