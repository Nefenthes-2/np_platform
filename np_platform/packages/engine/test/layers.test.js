import test from 'node:test'
import assert from 'node:assert/strict'
import { blankProject, buildProject } from '../../project/index.js'
import { createSession } from '../index.js'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'
import { assign, cabins, cell, edit, hide, image, layer, move, route, visual } from '../qa/portals.js'

const undo = { kind: 'undoBrush' }
const mask = visibility => ({ kind: 'paint', cells: [cell(1, 1)], visibility })
const cost = (x, y, cost) => ({ kind: 'paint', cells: [cell(x, y)], cost })
const floor = (grid = 'square') => blankProject(undefined, { width: 10, height: 6, grid })

test('Пустой стол с квадратами и гексами. Оформление, цена и проходимость перекрываются независимо', () => {
  for (const grid of ['square', 'hex']) {
    const source = floor(grid)
    const { scene } = source.campaign
    source.assets.мозаика = image
    const picture = { ...visual, texture: 'мозаика' }
    scene.map.terrain[1][3] = 0
    scene.map.terrain[1][4] = 0
    scene.zones = [
      { id: 'mosaic', label: 'Двор', visual: picture, cells: [cell(1, 1), cell(4, 1)] },
      layer('rain', [1, 2, 3, 4].map(x => cell(x, 1)), { cost: 5, properties: { ветер: 17 } }),
      layer('ditch', [cell(1, 1), cell(2, 1)], { passable: false }),
      layer('bridge', [cell(1, 1), cell(3, 1)], { passable: true }, { visual }),
      layer('price', [cell(1, 1), cell(2, 1)], { cost: 2 }),
    ]
    const before = structuredClone(source)
    const t = table(source)
    const gm = t.view('gm')
    assert.deepEqual(gm.turns.order, [])
    assert.deepEqual(gm.map.tiles[1].slice(0, 5), [1, 2, 0, 5, 0])
    assert.deepEqual(gm.map.zones.map(r => r.id), ['mosaic', 'rain', 'ditch', 'bridge', 'price'])
    assert.deepEqual(t.view().map.zones[0], scene.zones[0])
    assert.deepEqual(t.view().map.zones[1], { id: 'rain', label: 'rain', cells: scene.zones[1].cells })
    assert.deepEqual(t.view().map.tiles, gm.map.tiles)
    assert.equal(JSON.stringify(t.view()).includes('ветер'), false)
    gm.map.zones[0].cells[0].x = 9
    gm.map.zones[0].visual.opacity = 0
    assert.deepEqual(t.view('gm').map.zones[0], scene.zones[0])
    t.send(cost(1, 1, 8))
    assert.equal(t.view().map.tiles[1][1], 2)
    t.send(edit('price', [cell(1, 1)], true))
    assert.equal(t.view().map.tiles[1][1], 5)
    t.send(edit('rain', [cell(1, 1)], true))
    assert.equal(t.view().map.tiles[1][1], 8)
    t.reopen()
    assert.equal(t.view().map.tiles[1][1], 8)
    assert.deepEqual(source, before)
  }
})

test('Последняя явная видимость, ручной штрих над слоем, авто, отмена и восстановление', () => {
  const p = floor()
  const { scene } = p.campaign
  scene.map.background = 'план'
  p.assets.план = image
  scene.zones = [
    layer('крыша', [cell(1, 1), cell(2, 1), cell(3, 1)], { visibility: 'hide' }),
    layer('окно', [cell(2, 1)], { visibility: 'show' }),
    layer('обычно', [cell(3, 1)], { visibility: 'auto' }),
  ]
  const t = table(p)
  assert.equal(t.view().map.fog.rows[1].slice(1, 4), '022')
  assert.equal(t.view().map.background, undefined)
  assert.equal(t.view('gm').worldTools.visibility, undefined)
  assert.equal(t.view('gm').worldTools.backgroundRestricted, true)
  t.send(mask('show'))
  assert.equal(t.view().map.fog, undefined)
  assert.equal(t.view().map.background, 'план')
  assert.equal(t.view('gm').worldTools.visibility[1][1], '2')
  t.send(mask('auto'))
  assert.equal(t.view().map.tiles[1][1], null)
  t.send(undo)
  assert.equal(t.view().map.tiles[1][1], 1)
  t.send(mask('hide'))
  t.send(edit('крыша', [cell(1, 1)], true))
  assert.equal(t.view().map.tiles[1][1], null)
  t.reopen()
  t.send(mask('auto'))
  assert.equal(t.view().map.fog, undefined)
  t.send(edit('крыша', [cell(4, 1)]))
  assert.equal(t.view().map.tiles[1][4], null)
  t.reopen()
  assert.equal(t.view().map.tiles[1][4], null)
  assert.equal(t.view('gm').worldTools.visibility, undefined)
})

test('Скрытие действует на оформление. Физику и цену меняет только правка состава клеток', () => {
  const p = expedition()
  const { scene } = p.campaign
  delete scene.map.fog
  scene.zones = [layer('fence', [cell(2, 2)], { passable: false }, { visual }),
    layer('болото', [cell(2, 1)], { cost: 11 })]
  const t = table(p)
  t.send(assign())
  const frozen = t.save()
  const cmd = hide('fence')
  assert.deepEqual(t.check(cmd, 'gm'), { ok: true })
  assert.equal(t.check(cmd).code, 'FORBIDDEN')
  assert.equal(t.deny(cmd, 'a').code, 'FORBIDDEN')
  assert.deepEqual(t.save(), frozen)
  const gm = t.send(cmd)
  assert.equal(gm.worldTools.canUndo, true)
  assert.equal(gm.map.zones[0].hidden, true)
  assert.equal(t.view().map.zones.length, 1)
  assert.equal(t.view().map.tiles[2][2], 0)
  assert.equal(t.check(move(2, 2)).ok, false)
  const planned = t.check(route(3, 2))
  assert.ok(planned.ok)
  assert.ok(planned.path.some(p => p.y === 3))
  assert.equal(planned.path.some(p => p.y === 1), false)
  t.send(cost(5, 3, 7))
  const raw = t.view('gm').entities.station.fields.настил
  assert.deepEqual([raw[2][2], raw[1][2], raw[3][5]], [1, 1, 7])
  t.send(edit('fence', [cell(4, 2)]))
  t.send(edit('fence', [cell(2, 2)], true))
  assert.equal(t.view().map.tiles[2][2], 1)
  assert.equal(t.check(move(2, 2)).ok, true)
  t.send(undo)
  t.reopen()
  assert.equal(t.view().map.tiles[2][2], 0)
  assert.equal(t.view().map.tiles[3][5], 7)
  assert.equal(t.view().map.zones.length, 1)
  t.send(hide('fence', false))
  assert.deepEqual(t.view().map.zones[0].cells, [cell(2, 2), cell(4, 2)])
  assert.deepEqual(t.view().journal, [])
})

test('Форма зоны защищает последнюю клетку, фигуру, старый переход и место появления. Ошибка не меняет ни одной клетки', () => {
  const p = cabins()
  p.campaign.scene.zones.push(layer('wall', [cell(4, 4)], { passable: false }))
  const t = table(p)
  const good = edit('wall', [cell(4, 5)])
  const prior = t.save()
  for (const cmd of [hide('missing'), hide('wall', false), hide('wall', 0), edit('unknown', [cell(1, 0)]),
    edit('wall', []), edit('wall', [cell(4, 4)], true), edit('wall', [cell(1, 1)], 1),
    edit('wall', [cell(5, 5), cell(5, 5)]), edit('wall', [cell(4, 4)]), edit('wall', [cell(1, 0)], true),
    ...[cell(1, 2), cell(4, 1), cell(2, 2), cell(99, 2), cell(-1, 1)].map(c => edit('wall', [cell(1, 0), c])),
    cost(2, 2, 0), { ...good, board: 'hold' }, { ...good, cells: Array(1025).fill(cell(1, 0)) }]) {
    const check = t.check(cmd, 'gm')
    assert.equal(check.ok, false, JSON.stringify(cmd))
    assert.equal(t.deny(cmd).code, check.code)
  }
  assert.equal(t.deny(good, 'a').code, 'FORBIDDEN')
  assert.deepEqual(t.save(), prior)
  const envelope = t.request(good, 'gm')
  assert.ok(t.session.dispatch('gm', envelope).ok)
  assert.equal(t.session.dispatch('gm', envelope).duplicate, true)
  assert.equal(t.save().revision, 1)
  for (const point of [cell(4, 4), cell(4, 1), cell(2, 2)]) {
    const bad = t.save()
    bad.journal[0].command.cells = [point]
    assert.throws(() => t.session.restore(bad))
  }
  assert.equal(t.view('gm').map.tiles[5][4], 0)
  t.send(undo)
  assert.equal(t.view('gm').map.tiles[5][4], 1)
  t.reopen()
})

test('Защита createSession при передаче сборки напрямую и точные границы старых зон', () => {
  const build = buildProject(floor())
  const valid = layer('wall', [cell(0, 0)], { passable: false })
  const old = { cells: [cell(0, 0)], mode: 'Fight' }
  for (const zones of [[valid, valid], [valid, old], [old, old], [{ ...valid, cells: [cell(100, 1)] }],
    [{ ...valid, logic: { events: { stay: '?' } } }], [{ ...valid, logic: { cost: 0 } }],
    [{ ...valid, visual: { ...visual, texture: 'нет' } }], [{ ...valid, mode: 'Travel' }],
    [{ id: 'нет', label: 'Слой', cells: [cell(2, 2)] }]]) {
    assert.throws(() => createSession({ ...build, scene: { ...build.scene, zones } }))
  }
  assert.equal(createSession(build).view('gm').map.zones, undefined)
})
