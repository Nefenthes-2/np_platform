import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { Draft, newProject } from '../model.js'
import { checkPlacement, grid, markerPiece, place, positions } from '../board.js'

function project(kind) {
  const source = newProject('Ворота', 'gate')
  source.rules.grid = kind
  source.rules.types.Piece = { fields: { col: 0, row: 0, ready: true } }
  source.campaign.entities = {
    active: { type: 'Piece', fields: { col: 1, row: 1 } },
    waiting: { type: 'Piece', fields: { col: 1, row: 1, ready: false } },
    other: { type: 'Piece', fields: { col: 4, row: 2 } },
  }
  const terrain = grid(6, 4)
  terrain[1][3] = 0
  source.campaign.scene.participants = ['active', 'other']
  source.campaign.scene.map = { x: 'col', y: 'row', terrain,
    pieces: ['waiting', 'active', 'other'], presence: { waiting: 'ready' } }
  return source
}

test('In a shared cell, drag the selected piece or the first active one, never rotate the stack', () => {
  const source = project('square')
  const { markers } = positions(source, inspect(source))
  const stack = markers.get('1,1')
  assert.equal(markerPiece(stack, 'other'), 'active')
  assert.equal(markerPiece(stack, 'waiting'), 'waiting')
  assert.equal(markerPiece(stack, 'active'), 'active')
  assert.equal(markerPiece(markers.get('4,2'), 'active'), 'other')
  assert.equal(markerPiece(markers.get('3,1'), 'active'), undefined)
  assert.deepEqual(stack, ['active', 'waiting'])
})

for (const kind of ['square', 'hex']) {
  test(kind + ' · preview and placement agree on walls, occupied cells, reserve and bounds', () => {
    const source = project(kind)
    const inspection = inspect(source)
    assert.deepEqual(inspection.errors, [])
    const placement = positions(source, inspection)
    for (const id of ['active', 'waiting']) {
      for (const [x, y] of [[4, 2], [3, 1], [1, 1], [5, 3], [6, 0], [1.5, 2], [1, -1]]) {
        const draft = new Draft(source)
        const preview = () => checkPlacement(source, source.campaign.scene.map.terrain, placement, id, x, y)
        const apply = () => draft.edit(id, s => place(s, inspection, id, x, y))
        const error = x === 6 || y < 0 || !Number.isInteger(x) ? /пределами/ :
          id === 'waiting' ? null : x === 4 ? /занята/ : x === 3 ? /закрыта/ : null
        if (error) {
          assert.throws(preview, error)
          assert.throws(apply, error)
          assert.equal(draft.past.length, 0)
        } else {
          preview()
          assert.equal(apply(), x !== 1 || y !== 1)
          assert.deepEqual(inspect(draft.value).errors, [])
        }
      }
    }
    assert.deepEqual(source, project(kind))
  })

  test(kind + ' · one edit moves both custom coordinates, undo restores the exact source and redo survives export', () => {
    const source = project(kind)
    const draft = new Draft(source)
    const inspection = inspect(source)
    draft.edit('Move', s => place(s, inspection, 'active', 2, 3))
    const moved = draft.value
    assert.deepEqual(moved.campaign.entities.waiting, source.campaign.entities.waiting)
    assert.deepEqual(moved.campaign.scene, source.campaign.scene)
    assert.equal(draft.travel(), 'Move')
    assert.deepEqual(draft.value, source)
    assert.equal(draft.dirty, false)
    assert.equal(draft.travel(true), 'Move')
    const restored = decodeProject(encodeProject(draft.value), 'gate.npprj')
    assert.deepEqual(restored, moved)
    const view = createSession(buildProject(restored)).view('gm')
    assert.deepEqual(view.entities.active.position, { x: 2, y: 3 })
    assert.ok(!view.entities.waiting.position)
  })
}
