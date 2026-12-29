import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../index.js'
import { decodeSave, encodeSave } from '../../project/index.js'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'

const cell = (x, y) => ({ x, y })
const assign = (actor = 'ira', player = 'a') => ({ kind: 'assign', actor, player })
const undo = { kind: 'undoBrush' }
const paint = (cells, options) => ({ kind: 'paint', cells, ...options })
const stamp = (source, options) => ({ kind: 'stamp', source, ...options })
const batch = (op, actors, extra) => ({ kind: 'batch', op, actors, ...extra })
const set = (actors, field, value) => batch('set', actors, { field, value })
const place = (x, y, actor = 'ira') => ({ kind: 'place', x, y, actor })
const step = (x, y) => ({ kind: 'action', actor: 'ira', action: 'Шаг', args: { x, y } })

function refuse(t, command, user = 'gm', expected) {
  const gm = t.view('gm')
  const check = t.check(command, user)
  assert.equal(check.ok, false, JSON.stringify(command))
  const result = t.deny(command, user)
  assert.equal(result.code, check.code)
  if (expected) assert.equal(result.code, expected)
  assert.deepEqual(t.view('gm'), gm)
}

function probe(t, command) {
  const before = t.save()
  const gm = t.view('gm')
  const check = t.check(command, 'gm')
  assert.ok(check.ok, check.message)
  assert.deepEqual(t.save(), before)
  assert.deepEqual(t.view('gm'), gm)
}

test('Один штрих меняет правила шага и обзор, память игрока хранит прежние материал и цену до повторного осмотра', () => {
  const t = table(expedition())
  const original = structuredClone(t.build)
  t.send(assign())
  const initial = t.view('gm')
  assert.ok(initial.worldTools.canPaintCost)
  assert.deepEqual(initial.worldTools.materials, initial.map.landscape.legend)
  assert.equal(initial.worldTools.canUndo, false)
  assert.equal(t.view().worldTools, undefined)
  assert.equal(t.check(step(2, 2)).costs[0].amount, 1)
  const cells = [cell(2, 2), cell(3, 1)]
  const stroke = paint(cells, { material: 't', cost: 3 })
  probe(t, stroke)
  refuse(t, stroke, 'a', 'FORBIDDEN')
  const req = t.request(stroke, 'gm')
  const result = t.session.dispatch('gm', req)
  assert.equal(result.ok, true)
  assert.equal(result.view.revision, initial.revision + 1)
  assert.equal(result.view.worldTools.canUndo, true)
  assert.equal(t.session.dispatch('gm', req).duplicate, true)
  assert.equal(t.session.dispatch('gm', { ...req, cost: 4 }).code, 'CONFLICT')
  assert.equal(t.view().map.fog.rows[2][3], '1')
  for (const { x, y } of cells) {
    assert.equal(result.view.entities.station.fields.настил[y][x], 3)
    assert.equal(result.view.entities.station.fields.архив[y][x], 3)
    assert.equal(result.view.map.tiles[y][x], 3)
    assert.equal(result.view.map.landscape.rows[y][x], 't')
  }
  assert.equal(t.check(step(2, 2)).costs[0].amount, 3)
  result.view.worldTools.materials.t.label = 'Подмена'
  cells[0].x = 0
  assert.equal(t.view('gm').journal.at(-1).command.cells[0].x, 2)
  assert.equal(t.view().map.landscape.legend.t.label, 'Густой лес')
  t.send(place(7, 2))
  refuse(t, undo, 'gm', 'UNDO')
  t.send(paint([cell(2, 2)], { material: 'w' }))
  t.send(paint([cell(2, 2)], { material: 'X', cost: 7 }))
  function memory() {
    const player = t.view()
    assert.equal(player.map.fog.rows[2][2], '1')
    assert.equal(player.map.landscape.rows[2][2], 't')
    assert.equal(player.map.tiles[2][2], 3)
    assert.equal(player.entities.station.fields.настил, undefined)
    assert.equal(player.entities.station.fields.архив, undefined)
    assert.doesNotMatch(JSON.stringify(player), /Скрытый тайник|Ручей|worldTools|receipts|paint/)
    assert.equal(t.view('gm').map.landscape.rows[2][2], 'X')
    assert.equal(t.view('gm').map.tiles[2][2], 7)
  }
  memory()
  t.reopen()
  assert.equal(t.view('gm').worldTools.canUndo, false)
  assert.equal(t.view().map.fog.rows[2][2], '0')
  t.send(assign())
  memory()
  t.send(place(1, 2))
  assert.equal(t.view().map.landscape.rows[2][2], 'X')
  assert.equal(t.view().map.tiles[2][2], 7)
  assert.deepEqual(t.view().journal, [])
  assert.deepEqual(t.build, original)
  assert.equal(createSession(t.build).view('gm').map.tiles[2][2], 1)
})

test('Цена 0 закрывает проход. Ошибка последней клетки не меняет ни мир, ни память, ни возможность отмены', () => {
  const t = table(expedition())
  t.send(assign())
  const before = t.save()
  const wall = paint([cell(2, 2), cell(3, 2)], { cost: 0 })
  const stale = t.request(step(2, 2))
  t.send(wall)
  assert.equal(t.view('gm').map.tiles[2][2], 0)
  assert.equal(t.view().map.fog.rows[2][3], '1')
  assert.equal(t.check(step(2, 2)).ok, false)
  assert.equal(t.session.dispatch('a', stale).code, 'STALE')
  const bad = cell(13, 0), ok = cell(0, 0)
  for (const command of [
    paint([ok, cell(1, 2)], { cost: 0, material: 't' }),
    paint([ok, bad], { cost: 3 }), paint([ok, ok], { cost: 1 }),
    paint([ok], { cost: -1 }), paint([ok], { cost: '1' }),
    paint([ok], { material: 'q' }), paint([ok], { material: '__proto__' }),
    paint([ok], {}), paint([], { cost: 2 }), paint([cell(1.5, 0)], { cost: 2 }),
    paint([{ ...ok, height: 6 }], { cost: 3 }), paint([ok], { cost: 2, board: 'deck' }),
  ]) refuse(t, command)
  probe(t, undo)
  refuse(t, undo, 'a', 'FORBIDDEN')
  const gm = t.send(undo)
  assert.equal(gm.revision, before.revision + 2)
  assert.deepEqual(t.save().world, before.world)
  assert.deepEqual(t.save().explored, before.explored)
  assert.equal(t.view().map.fog.rows[2][3], '2')
  assert.deepEqual(t.view().journal, [])
  refuse(t, undo)
  t.reopen()
  assert.deepEqual(t.save().world, before.world)
  assert.deepEqual(t.view('gm').journal.slice(-2).map(row => row.kind), ['paint', 'undoBrush'])
})

test('Большая карта сохраняет штрих без записи полных матриц в журнал. Предельная пачка проходит целиком', () => {
  const t = table(expedition(128, 96))
  const cells = Array.from({ length: 1024 }, (_, n) => cell(n % 128, 16 + Math.floor(n / 128)))
  refuse(t, paint([...cells, cell(1, 25)], { cost: 3 }))
  t.send(paint(cells, { cost: 2, material: 'w' }))
  const state = t.save()
  assert.equal(state.journal.length, 1)
  const bytes = encodeSave(t.build, state)
  assert.ok(JSON.stringify(state.journal).length < 24000)
  const next = createSession(t.build, { state: decodeSave(bytes, t.build) })
  const gm = next.view('gm')
  assert.equal(gm.worldTools.canUndo, false)
  assert.equal(gm.map.tiles[15][0], 1)
  assert.equal(gm.map.tiles[24][0], 1)
  for (const { x, y } of cells) {
    assert.equal(gm.map.tiles[y][x], 2)
    assert.equal(gm.map.landscape.rows[y][x], 'w')
  }
})

test('Авторское поле с прежним рисунком не открывается после правок в тумане, включая карту без памяти', () => {
  for (const memory of [true, false]) {
    const p = expedition()
    const { map } = p.campaign.scene
    map.fog.memory = memory
    p.rules.types.Станция.fields.чертёж = { type: 'List<String>', default: map.landscape.rows.slice() }
    const t = table(p)
    t.send(assign())
    const check = () => {
      assert.equal(t.view().entities.station.fields.чертёж, undefined)
      assert.equal(t.view('b').entities.station.fields.чертёж, undefined)
      assert.equal(t.view('gm').entities.station.fields.чертёж[3][11], 'X')
    }
    check()
    t.send(paint([cell(10, 2)], { material: 'w' }))
    check()
    t.send(paint([cell(10, 2), cell(11, 3)], { material: 't' }))
    check()
    t.reopen()
    t.send(assign())
    check()
  }
})

test('Оформление на вычисляемом настиле меняет только видимость. Отмена возвращает линию взгляда и легенду', () => {
  const p = expedition()
  p.campaign.scene.map.terrain.field = 'архив'
  const t = table(p)
  t.send(assign())
  const gm = t.view('gm')
  assert.equal(gm.worldTools.canPaintCost, false)
  const before = t.save()
  const cells = [cell(2, 2)]
  refuse(t, paint(cells, { material: 't', cost: 0 }), 'gm', 'PAINT')
  t.send(paint(cells, { material: 't' }))
  assert.equal(t.view().map.fog.rows[2][3], '1')
  assert.deepEqual(t.save().world, before.world)
  assert.deepEqual(t.send(undo).map, gm.map)
  assert.equal(t.view().map.fog.rows[2][3], '2')
  t.reopen()
  assert.deepEqual(t.view('gm').map, gm.map)
})

test('Одна запись NP Script на весь настил. Отмена убирает в том числе эффект и расход генератора бросков', () => {
  const p = expedition()
  const type = p.rules.types.Станция
  type.fields.события = 0
  type.fields.бросок = 0
  type.triggers = { Настил: { event: 'change', field: 'настил',
    do: ['self.события += 1', "self.бросок = roll('1d6')"] } }
  const t = table(p)
  const before = t.save()
  const command = paint([cell(7, 3), cell(4, 4)], { cost: 2 })
  probe(t, command)
  const once = t.send(command)
  assert.equal(once.entities.station.fields.события, 1)
  assert.equal(once.journal.at(-1).receipts[0].rolls[0].total, once.entities.station.fields.бросок)
  assert.deepEqual(t.view().journal, [])
  assert.notEqual(t.save().world.seed, before.world.seed)
  t.send(undo)
  assert.deepEqual(t.save().world, before.world)
  const again = t.send(command)
  assert.deepEqual(again.entities.station.fields, once.entities.station.fields)
  t.reopen()
  assert.deepEqual(t.view('gm').entities.station.fields, once.entities.station.fields)
})
