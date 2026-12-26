import test from 'node:test'
import assert from 'node:assert/strict'
import { areaCells } from '../area.js'
import { writeAction, newProject } from '../model.js'

test('area hints use cell centers and validate both shape and radius', () => {
  const count = (shape, r) => areaCells(shape, r).length
  assert.equal(count('square', 1), 9)
  assert.equal(count('diamond', 3), 25)
  assert.equal(count('circle', 3), 29)
  assert.equal(count('square', 32), 4225)
  for (const shape of ['square', 'circle', 'diamond']) {
    assert.ok(areaCells(shape, 4).some(p => !p.x && !p.y))
    for (const radius of [0, -1, 0.5, 33, NaN, Infinity, '2']) assert.throws(() => areaCells(shape, radius))
  }
  for (const shape of ['constructor', 'line', '__proto__']) assert.throws(() => areaCells(shape, 1))
})

test('an additional implementation of an action keeps the global hint, input area, icon and visibility', () => {
  const s = newProject()
  s.rules.types = { Мастер: {}, Ученик: {} }
  const input = { kind: 'cell', x: 'x', y: 'y', area: { radius: 3, shape: 'diamond' } }
  const ui = { input, hint: 'Укажите центр', icon: 'aim', visibility: 'owner', panelOnly: true }
  writeAction(s, 'Мастер', 'actions', null, 'Искра', { do: [] }, ui)
  writeAction(s, 'Ученик', 'actions', null, 'Искра', { do: [] },
    { label: 'Искра', input: { kind: 'cell', x: 'x', y: 'y' } })
  assert.deepEqual(s.campaign.ui.actions.Искра, { ...ui, label: 'Искра' })
})
