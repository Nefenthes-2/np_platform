import test from 'node:test'
import assert from 'node:assert/strict'
import { blankProject, buildProject } from '../../project/index.js'
import { createSession, transferState } from '../index.js'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'
import { ship } from '../qa/atlas.js'

const point = (x, y) => ({ x, y })
const paint = (material, cells, options) => ({ kind: 'paint', cells, material, ...options })
const step = (x, y) => ({ kind: 'action', actor: 'ira', action: 'Шаг', args: point(x, y) })
const assign = { kind: 'assign', actor: 'ira', player: 'a' }
const undo = { kind: 'undoBrush' }

test('Пустой стол с квадратами и гексами. Покрытия без авторской легенды, проход, отмена и повторная загрузка', () => {
  for (const grid of ['square', 'hex']) {
    const source = blankProject(undefined, { width: 24, height: 16, grid })
    const t = table(source)
    const base = structuredClone(t.build)
    const { worldTools: tools } = t.view('gm')
    assert.deepEqual(tools.materialCosts, { f: 1, x: 0, g: 1, p: 1, h: 2, w: 0, v: 2, b: 1 })
    assert.deepEqual(Object.keys(tools.materials), Object.keys(tools.materialCosts))
    assert.equal(t.view('gm').map.landscape, undefined)
    assert.equal(t.view().worldTools, undefined)
    tools.materialCosts.x = 9
    tools.materials.x.label = 'Подмена'
    const line = Array.from({ length: 10 }, (_, x) => point(3 + x, 2))
    const wall = paint('x', line)
    const before = t.save()
    assert.equal(t.deny(wall, 'visitor').code, 'FORBIDDEN')
    assert.equal(t.check(wall, 'gm').ok, true)
    assert.deepEqual(t.save(), before)
    const gm = t.send(wall)
    assert.equal(gm.map.landscape.legend.x.label, 'Стена')
    assert.equal(gm.map.landscape.rows[2], '   xxxxxxxxxx           ')
    assert.equal(gm.map.tiles[2][2], 1)
    assert.deepEqual(gm.map.tiles[2].slice(3, 13), Array(10).fill(0))
    assert.deepEqual(t.view().map.tiles, gm.map.tiles)
    assert.equal(gm.journal.at(-1).command.cost, 0)
    assert.equal(wall.cost, undefined)
    assert.deepEqual(t.save().world, before.world)
    t.send(undo)
    assert.equal(t.view('gm').map.landscape, undefined)
    t.reopen()
    assert.equal(t.view().map.landscape, undefined)
    t.send(wall)
    const floor = t.send(paint('f', [point(6, 2)]))
    assert.equal(floor.map.tiles[2][6], 1)
    assert.equal(floor.map.tiles[2][5], 0)
    const plant = t.send(paint('h', [point(7, 3)]))
    assert.equal(plant.map.tiles[3][7], 2)
    const road = t.send(paint('p', [point(9, 3)], { cost: 0.5 }))
    assert.equal(road.map.tiles[3][9], 0.5)
    assert.equal(t.deny(paint('z', line)).code, 'PAINT')
    assert.equal(t.deny(paint('p', [point(9, 3)], { cost: 0.5 })).code, 'PAINT')
    const after = t.save()
    t.reopen()
    assert.deepEqual(t.view().map, road.map)
    assert.deepEqual(t.save(), after)
    assert.deepEqual(t.build, base)
    assert.equal(createSession(t.build).view('gm').map.landscape, undefined)
    source.name = 'Новая редакция'
    const next = buildProject(source)
    const { state } = transferState(t.build, next, after)
    assert.deepEqual(createSession(next, { state }).view('gm').map, road.map)
  }
})

test('Один динамический штрих меняет обзор и цену в NP Script единожды. Отказ, check и отмена сохраняют генератор', () => {
  const p = expedition()
  delete p.campaign.scene.map.landscape
  const area = p.rules.types.Станция
  area.fields.штрихи = 0
  area.fields.бросок = 0
  area.triggers = { След: { event: 'change', field: 'настил',
    do: ['self.штрихи += 1', "self.бросок = roll('1d6')"] } }
  const t = table(p)
  t.send(assign)
  const before = t.save()
  const cells = [point(2, 2), point(2, 3)]
  const wall = paint('x', cells)
  assert.equal(t.check(wall, 'gm').ok, true)
  assert.equal(t.deny(paint('w', [...cells, point(1, 2)])).code, 'OCCUPIED')
  assert.deepEqual(t.save(), before)
  const gm = t.send(wall)
  assert.equal(gm.entities.station.fields.штрихи, 1)
  assert.equal(gm.entities.station.fields.настил[2][2], 0)
  assert.equal(t.check(step(2, 2)).ok, false)
  assert.equal(t.view().map.fog.rows[2][3], '1')
  assert.equal(t.view().map.landscape.rows[2][3], ' ')
  assert.deepEqual(Object.keys(t.view().map.landscape.legend), ['x'])
  t.send(undo)
  assert.deepEqual(t.save().world, before.world)
  assert.equal(t.view().map.landscape, undefined)
  const wet = t.send(paint('w', cells))
  assert.equal(wet.entities.station.fields.бросок, gm.entities.station.fields.бросок)
  assert.equal(t.view().map.fog.rows[2][3], '2')
  assert.equal(t.check(step(2, 2)).ok, false)
  t.send(paint('v', cells))
  assert.equal(t.check(step(2, 2)).costs[0].amount, 2)
  const now = t.save()
  t.reopen()
  assert.deepEqual(t.save().world, now.world)
  t.send(assign)
  assert.equal(t.view().map.landscape.rows[2][2], 'v')
  assert.equal(t.view().map.tiles[3][2], 2)
  assert.equal(t.view().entities.station.fields.штрихи, 2)
})

test('Скрытая первая покраска без легенды не выдаёт покрытие. Прежняя память и исходная карта после отмены', () => {
  const p = expedition()
  delete p.campaign.scene.map.landscape
  const t = table(p)
  t.send(assign)
  t.send({ kind: 'place', actor: 'ira', x: 8, y: 2 })
  t.send(paint('x', [point(2, 2)]))
  assert.equal(t.view().map.fog.rows[2][2], '1')
  assert.equal(t.view().map.tiles[2][2], 1)
  assert.equal(t.view().map.landscape, undefined)
  t.reopen()
  t.send(assign)
  assert.equal(t.view().map.landscape, undefined)
  t.send({ kind: 'place', actor: 'ira', x: 1, y: 2 })
  assert.equal(t.view().map.landscape.rows[2][2], 'x')
  assert.equal(t.view().map.tiles[2][2], 0)
})

test('Авторские коды и вычисляемый настил сохраняют свою семантику. Нельзя создать мнимую стену или закрыть зону', () => {
  const p = ship()
  const t = table(p)
  assert.equal(t.view('gm').worldTools.materialCosts, undefined)
  const water = t.send(paint('w', [point(2, 2)]))
  assert.equal(water.map.tiles[2][2], 1)
  assert.equal(water.map.landscape.legend.w.label, 'Ручей')
  assert.equal(t.deny(paint('x', [point(3, 3)])).code, 'PAINT')
  delete p.campaign.scene.map.landscape
  const standard = table(p)
  assert.equal(standard.deny(paint('x', [point(4, 1)])).code, 'ZONE')
  assert.equal(standard.view().map.landscape, undefined)
  p.campaign.scene.map.terrain.field = 'архив'
  const fixed = table(p)
  assert.equal(fixed.view('gm').worldTools.canPaintCost, false)
  const before = fixed.save().world
  assert.equal(fixed.deny(paint('x', [point(2, 2)])).code, 'PAINT')
  assert.equal(fixed.deny(paint('f', [point(2, 2)], { cost: 2 })).code, 'PAINT')
  fixed.send(paint('g', [point(2, 2)]))
  assert.deepEqual(fixed.save().world, before)
  fixed.reopen()
  assert.equal(fixed.view('gm').map.landscape.rows[2][2], 'g')
})
