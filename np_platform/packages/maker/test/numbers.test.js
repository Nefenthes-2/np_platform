import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject } from '../../project/index.js'
import { Draft, copy, newProject } from '../model.js'
import { grid, paint } from '../board.js'
import { addBoard, boardPatch } from '../atlas.js'
import { brushFor, flood, rectangle } from '../landscape.js'
import { numberLayer, paintNumbers, prepareNumbers } from '../numbers.js'

function project() {
  const s = newProject('Опасные места', 'hazards')
  const rows = { type: 'List<List<Number>>' }
  s.rules.types = {
    Земля: {
      fields: { пол: rows, река: rows, риск: rows, флаги: rows, дубли: { ...rows, calc: 'self.пол' }, сезон: 'лето' },
    },
  }
  s.packs = [{ id: 'bases', version: '1', entities: {
    остров: { type: 'Земля', fields: { пол: grid(12, 8), река: grid(12, 8, [], 2),
      риск: grid(12, 8, [], 0), флаги: [] } },
  } }]
  const scene = s.campaign.scene
  scene.map = { x: 'x', y: 'y', terrain: { id: 'остров', field: 'пол' }, pieces: [] }
  scene.zones = [{ mode: 'Fight', cells: [{ x: 7, y: 1 }] }]
  addBoard(s, inspect(s), { key: 'other', label: 'Переправа', clone: true })
  scene.atlas.boards.other.map.terrain = { id: 'остров', field: 'река' }
  return s
}

test('number layer excludes every price of the same holder on both boards, scalar and computed fields', () => {
  const s = project(), checked = inspect(s)
  assert.deepEqual(checked.errors, [])
  for (const board of [null, 'other']) {
    const off = numberLayer(s, checked, board)
    assert.equal(off.ready, false)
    assert.deepEqual(off.fields, ['риск', 'флаги'])
    assert.equal(off.shared.length, 1)
    for (const field of ['пол', 'река', 'дубли', 'сезон', 'constructor', 'нет']) {
      const bad = numberLayer(s, checked, board, field)
      assert.equal(bad.ready, false)
      assert.throws(() => paintNumbers(s, checked, board, { id: 'остров', field }, [{ x: 0, y: 0 }], 8))
    }
    const selected = numberLayer(s, checked, board, 'риск')
    assert.ok(selected.ready)
    assert.equal(selected.filled, 0)
  }
  s.campaign.scene.map.terrain = grid(12, 8)
  const inline = numberLayer(s, checked, null, 'риск')
  assert.match(inline.reason, /источником цен/)
  assert.equal(inline.ready, false)
})

test('one signed stroke overrides just the campaign, zero erases and unchanged stroke never shadows a pack', () => {
  const s = project(), before = JSON.stringify(s), checked = inspect(s)
  const draft = new Draft(s)
  const layer = numberLayer(s, checked, 'other', 'риск')
  const points = new Map()
  rectangle(points, { x: 6, y: 1 }, { x: 9, y: 2 }, layer.width, layer.height)
  const draw = value => draft.edit('Числа', d => paintNumbers(d, checked, 'other', layer, points.values(), value))
  assert.equal(draw(0), false)
  assert.equal(draw(-4.75), true)
  assert.equal(draft.past.length, 1)
  const current = draft.value
  const result = numberLayer(current, inspect(current), null, 'риск')
  assert.equal(result.filled, 8)
  assert.equal(result.scale, 4.75)
  assert.equal(result.values[1][7], -4.75)
  assert.deepEqual(current.campaign.scene, s.campaign.scene)
  assert.deepEqual(current.packs, s.packs)
  assert.deepEqual(current.campaign.entities.остров.fields.река, checked.entities.остров.fields.река)
  assert.deepEqual(current.campaign.entities.остров.fields.пол, checked.entities.остров.fields.пол)
  assert.equal(checked.entities.остров.fields.риск[1][7], 0)
  assert.equal(buildProject(current).script.entities.остров.fields.риск[1][7], -4.75)
  assert.equal(flood(current.campaign.scene.map, result.values, { x: 7, y: 1 }, 'numbers').size, 8)
  assert.equal(draw(0), true)
  assert.equal(draft.value.campaign.entities.остров.fields.риск[1][7], 0)
  draft.travel()
  draft.travel()
  assert.equal(draft.dirty, false)
  assert.equal(JSON.stringify(draft.value), before)
})

test('empty matrices require explicit initialization and partial ones can only grow with preservation', () => {
  const s = project(), holder = s.packs[0].entities.остров
  const empty = numberLayer(s, inspect(s), null, 'флаги')
  assert.equal(empty.init, 'empty')
  assert.equal(empty.ready, false)
  assert.throws(() => paintNumbers(s, null, null, empty, [{ x: 1, y: 1 }], 1), /пустое/)
  assert.deepEqual(holder.fields.флаги, [])
  assert.equal(s.campaign.entities.остров, undefined)
  prepareNumbers(s, null, null, empty)
  assert.deepEqual(s.campaign.entities.остров.fields.флаги, grid(12, 8, [], 0))
  assert.throws(() => prepareNumbers(s, null, null, empty), /изменилось/)
  const fields = s.campaign.entities.остров.fields
  fields.риск = [[-3.5, 0, 9], [], [8]]
  const small = numberLayer(s, null, null, 'риск')
  assert.equal(small.init, 'extend')
  prepareNumbers(s, null, null, small)
  assert.deepEqual(fields.риск, grid(12, 8, [[-3.5, 0, 9], [], [8]], 0))
  for (const invalid of [grid(13, 8), grid(10, 9), [[5], [null]], ['текст'], null]) {
    fields.риск = invalid
    const untouched = copy(s)
    const result = numberLayer(s, null, null, 'риск')
    assert.equal(result.ready, false)
    assert.equal(result.init, undefined)
    assert.throws(() => prepareNumbers(s, null, null, result))
    assert.deepEqual(s, untouched)
  }
})

test('stroke bounds, stale selection and finite numbers are checked before any entity mutation', () => {
  const s = project(), prev = copy(s)
  const layer = numberLayer(s, null, null, 'риск')
  assert.throws(() => paintNumbers(s, null, null, layer, [{ x: 2, y: 1 }, { x: 2, y: -1 }], 7), /пределами/)
  for (const n of [null, '', NaN, Infinity])
    assert.throws(() => paintNumbers(s, null, null, layer, [{ x: 2, y: 1 }], n), /число/)
  assert.deepEqual(s, prev)
  s.campaign.scene.atlas.boards.other.map.terrain.field = 'риск'
  assert.throws(() => paintNumbers(s, null, null, layer, [{ x: 0, y: 0 }], 9), /Источник изменился/)
  assert.ok(!s.campaign.entities.остров)
  s.campaign.scene.atlas.boards.other.map.terrain.field = 'река'
  paint(s, null, [{ x: 0, y: 0 }], 7)
  assert.equal(s.campaign.entities.остров.fields.пол[0][0], 7)
  assert.deepEqual(s.campaign.entities.остров.fields.риск, prev.packs[0].entities.остров.fields.риск)
})

test('layer, value and eraser are transient board preferences, not project metadata or price brushes', () => {
  const state = { boardKey: null, numberField: 'флаги', numberValue: -6, numberErase: true, tool: 'numbers' }
  assert.deepEqual(brushFor({}, state), { tool: 'numbers', value: 0 })
  Object.assign(state, boardPatch(state, 'other'))
  assert.equal(state.numberField, null)
  assert.equal(state.numberValue, 1)
  assert.equal(state.numberErase, false)
  Object.assign(state, { numberField: 'риск', numberValue: 40 })
  Object.assign(state, boardPatch(state, null))
  assert.equal(state.numberField, 'флаги')
  assert.equal(state.numberErase, true)
  Object.assign(state, { tool: 'numbers', numberErase: false })
  assert.deepEqual(brushFor({}, state), { tool: 'numbers', value: -6 })
})
