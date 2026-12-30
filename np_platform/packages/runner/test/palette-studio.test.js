import assert from 'node:assert/strict'
import test from 'node:test'
import { makeBlank } from '../../../desktop/blank-source.js'
import { example } from '../../../desktop/examples.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { brushCommand, chosenCell, materialPrice, paintOptions } from '../ui/world-tools.js'
import { defaultOrder, layoutOf, preferences, pinLimit, pinsOf, presetOf } from '../ui/palette-preferences.js'
import { sourceRows } from '../ui/palette-catalog.js'

function game(source) {
  const session = createSession(buildProject(source))
  const gm = () => session.view('gm')
  const guest = () => session.view('guest')
  const cell = { x: 2, y: 2 }
  function apply(command) {
    const { sessionId, revision } = gm()
    const result = session.dispatch('gm', { ...command, sessionId, revision, requestId: 'test-' + revision })
    assert.equal(result.ok, true, result.message)
    assert.equal(gm().revision, revision + 1)
  }
  const paint = options => apply(brushCommand(gm(), { mode: 'paint', ...options }, [cell, cell]))
  return { gm, guest, apply, paint, cell }
}

for (const grid of ['square', 'hex']) {
  test('palette · empty ' + grid + ' table gets real materials, overrides and undo', async () => {
    const { gm, paint, apply, cell } = game(await makeBlank({ source: 'open', map: true, grid }))
    assert.equal(gm().map.landscape, undefined)
    assert.deepEqual(gm().worldTools.materialCosts, { f: 1, x: 0, g: 1, p: 1, h: 2, w: 0, v: 2, b: 1 })
    for (const [material, price] of Object.entries(gm().worldTools.materialCosts)) {
      assert.equal(materialPrice(gm(), material), price)
      paint({ material })
      assert.equal(gm().map.tiles[2][2], price)
      assert.equal(gm().map.landscape.rows[2][2], material)
      assert.throws(() => brushCommand(gm(), { mode: 'paint', material }, [cell]), /уже заданы/)
    }
    paint({ material: 'h', cost: 0.5 })
    assert.equal(gm().map.tiles[2][2], 0.5)
    paint({ material: 'h' })
    assert.equal(gm().map.tiles[2][2], 2)
    apply({ kind: 'undoBrush' })
    assert.equal(gm().map.tiles[2][2], 0.5)
    assert.equal(gm().map.landscape.rows[2][2], 'h')
  })
}

test('palette · visibility defaults to auto, hides even on an open map, undo restores a prior mask', async () => {
  const { gm, guest, cell, paint, apply } = game(await makeBlank({ source: 'open', map: true }))
  assert.equal(gm().worldTools.visibility, undefined)
  assert.throws(() => paint({ visibility: 'auto' }), /уже заданы/)
  for (const bad of [false, null, '__proto__', ['hide'], '0'])
    assert.throws(() => paintOptions(gm(), undefined, undefined, bad))
  assert.throws(() => paintOptions(guest(), undefined, undefined, 'show'))
  const brush = { mode: 'paint', visibility: 'hide', material: 'h', cost: 2 }
  assert.deepEqual(brushCommand(gm(), brush, [cell, cell]),
    { kind: 'paint', visibility: 'hide', material: 'h', cost: 2, cells: [cell] })
  paint(brush)
  assert.equal(gm().worldTools.visibility[2][2], '1')
  assert.equal(guest().worldTools, undefined)
  assert.equal(guest().map.tiles[2][2], null)
  assert.equal(guest().map.fog.rows[2][2], '0')
  assert.throws(() => paint({ visibility: 'hide' }), /уже заданы/)
  paint({ visibility: 'show' })
  assert.equal(gm().worldTools.visibility[2][2], '2')
  assert.equal(guest().map.tiles[2][2], 2)
  apply({ kind: 'undoBrush' })
  assert.equal(guest().map.tiles[2][2], null)
  paint({ visibility: 'auto' })
  assert.equal(gm().worldTools.visibility, undefined)
  assert.equal(guest().map.tiles[2][2], 2)
})

test('palette · authored surface retains its price, point creation never falls through to a batch command', async () => {
  const { gm, cell, paint } = game(await example('crossing'))
  assert.equal(materialPrice(gm(), 'm'), undefined)
  paint({ cost: 7 })
  paint({ material: 'm' })
  assert.equal(gm().map.tiles[2][2], 7)
  assert.deepEqual(chosenCell(gm(), { ...cell, secret: 'unused' }), cell)
  for (const point of [null, { x: 1.5, y: 2 }, { x: -1, y: 0 }]) assert.throws(() => chosenCell(gm(), point))
  assert.throws(() => brushCommand(gm(), { mode: 'create' }, [gm().entities.ira.position]), /действие/)
})

test('palette · corrupt local settings cannot add commands, duplicate controls or hide the settings entry', () => {
  const custom = layoutOf({ order: ['draw', 'draw', 'role', 'pointer'], hidden: ['paint', 'paint', 'settings'] })
  assert.deepEqual(custom.order, ['draw', ...defaultOrder.filter(v => v !== 'draw')])
  assert.deepEqual(custom.hidden, ['paint'])
  assert.deepEqual(layoutOf(null), { order: defaultOrder, hidden: [] })
  const preset = { radius: 2, shape: 'area', material: 'x', kind: 'wall', cost: 0 }
  assert.deepEqual(presetOf({ ...preset, op: 'erase', actors: ['hero'] }), preset)
  for (const patch of [{ shape: 'bogus' }, { radius: 4 }, { cost: -1 }, { kind: null }, { material: {} }])
    assert.equal(presetOf({ ...preset, ...patch }), undefined)
  const ids = Array.from({ length: 60 }, (_, i) => 'type:' + i)
  assert.deepEqual(pinsOf({ ids: [null, ...ids], brushes: [false, preset, preset] }),
    { ids: ids.slice(0, pinLimit), brushes: [preset] })
})

test('palette · local profile layout, separate project pins, no serialized source objects or commands', () => {
  const memory = new Map()
  const store = { getItem: k => memory.get(k), setItem: (k, v) => memory.set(k, v) }
  const open = (who, project) => preferences(who, project, store)
  const first = open('ГМ', 'one')
  first.layout.hidden.push('stamp')
  first.pins.ids.push('template:hero', { id: 'template:secret', fields: [{ value: 42 }] })
  first.pins.brushes.push({ radius: 0, shape: 'free', cost: 0, hidden: true })
  assert.equal(first.saveLayout() && first.savePins(), true)
  assert.deepEqual(open('гм', 'one').pins.ids, ['template:hero'])
  assert.deepEqual(open('ГМ', 'two').layout.hidden, ['stamp'])
  assert.deepEqual(open('ГМ', 'two').pins.ids, [])
  assert.deepEqual(open('guest', 'one').layout.hidden, [])
  assert.deepEqual(open('guest', 'one').pins.brushes, [])
  for (const text of memory.values()) assert.doesNotMatch(text, /secret|fields|true/)
  const blocked = preferences('ГМ', 'one', { getItem: () => '{', setItem: () => { throw Error('Quota') } })
  assert.deepEqual(blocked.layout.order, defaultOrder)
  assert.equal(blocked.saveLayout(), false)
})

test('palette · favorites and recent IDs resolve only against the new live catalog', () => {
  const sources = [
    { id: 'campaign:sword', kind: 'campaign', label: 'Клинок', type: 'Вещь' },
    { id: 'template:npc', kind: 'template', label: 'Дозорный', type: 'Персонаж' },
    { id: 'personal:user', kind: 'personal', label: 'Мой страж', type: 'Персонаж' },
    { id: 'type:hero', kind: 'type', label: 'Герой', type: 'Персонаж' },
  ]
  const rows = (filter, query = '') => sourceRows(sources, ['missing', 'template:npc'],
    ['personal:user', 'missing', 'template:npc'], query, filter).map(row => row.source.id)
  assert.deepEqual(rows(''), ['template:npc', 'personal:user', 'type:hero', 'campaign:sword'])
  assert.deepEqual(rows('recent'), ['personal:user', 'template:npc'])
  assert.deepEqual(rows('pinned'), ['template:npc'])
  assert.deepEqual(rows('templates', 'МОЙ персонаж'), ['personal:user'])
  assert.deepEqual(rows('objects'), ['campaign:sword'])
  assert.deepEqual(rows('types'), ['type:hero'])
})
