import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gameController } from '../../../desktop/game.js'
import { buildProject, decodeSave } from '../../project/index.js'
import { neighbors } from '../grid.js'
import { presetGenerator } from '../wilderness.js'
import { table } from '../qa/table.js'
import { ship } from '../qa/atlas.js'
import { expedition } from '../qa/expedition.js'
import { guests } from '../qa/guests.js'

const point = (x, y) => ({ x, y })
const price = (x, y, cost, material) => ({ kind: 'paint', cells: [point(x, y)], cost, ...(material && { material }) })
const stamp = (source, ...cells) => ({ kind: 'stamp', source, cells })
const setBoard = value => ({ kind: 'set', actor: 'station', field: 'место', value })
const assign = (actor = 'ira', player = 'a') => ({ kind: 'assign', actor, player })
const undo = { kind: 'undoBrush' }

function ferry() {
  const p = ship()
  p.rules.grid = 'both'
  const { scene } = p.campaign
  scene.atlas.boards.hold.map.grid = 'hex'
  scene.modes.Travel.after = [{ action: 'Спуск', to: 'Fight' }]
  return p
}

test('Атлас. Одна координата на трёх досках, два настила NP Script и один статический. Удаление на неактивной карте', () => {
  const t = table(ferry())
  t.send(assign())
  const home = t.send(price(2, 2, 4, 'w'))
  assert.equal(home.map.tiles[2][2], 4)
  assert.equal(home.map.landscape.rows[2][2], 'w')
  assert.equal(t.deny(price(4, 1, 0)).code, 'ZONE')
  const [deck] = t.send(stamp('panel', point(2, 2))).worldTools.created
  assert.ok(t.view().entities[deck])
  const down = t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  assert.equal(down.mode.id, 'Fight')
  assert.equal(down.map.board.id, 'hold')
  assert.equal(down.map.grid, 'hex')
  assert.equal(down.map.tiles[2][2], 2)
  assert.equal(down.entities[deck], undefined)
  assert.equal(t.view('gm').entities[deck].position, undefined)
  assert.deepEqual(Object.keys(t.view('gm').worldTools.materials), ['D'])
  t.deny(price(2, 2, 1, 'w'))
  assert.equal(t.deny(price(4, 2, 0)).code, 'ZONE')
  t.send(price(2, 2, 6))
  const [, hold] = t.send(stamp('crate', point(2, 2))).worldTools.created
  assert.ok(t.view().entities[hold])
  t.send(setBoard('pier'))
  // У причала нет авторской легенды. Палитра доступна сразу, вид
  // нетронутой доски остаётся прежним до первого покрытия.
  assert.equal(t.view('gm').map.landscape, undefined)
  assert.equal(t.view('gm').worldTools.materials.x.kind, 'wall')
  assert.equal(t.view('gm').worldTools.materialCosts.x, 0)
  assert.equal(t.view('gm').worldTools.materials.D, undefined)
  assert.equal(t.view().entities[hold], undefined)
  assert.equal(t.view().entities[deck], undefined)
  const prior = t.save().world
  const pier = t.send(price(2, 2, 8))
  assert.equal(pier.map.tiles[2][2], 8)
  assert.deepEqual(prior, t.save().world)
  t.send(undo)
  assert.equal(t.view().map.tiles[2][2], 3)
  t.send(price(2, 2, 9))
  t.reopen()
  assert.equal(t.view().map.tiles[2][2], 9)
  t.send(assign())
  t.send(setBoard('deck'))
  assert.equal(t.view().map.tiles[2][2], 4)
  assert.ok(t.view().entities[deck])
  assert.equal(t.view().entities[hold], undefined)
  t.send({ kind: 'batch', op: 'erase', actors: [hold] })
  t.send(setBoard('hold'))
  assert.equal(t.view().map.tiles[2][2], 6)
  assert.equal(t.view('gm').entities[hold], undefined)
  assert.equal(t.view().entities[deck], undefined)
  t.reopen()
  assert.deepEqual(t.view('gm').worldTools.created, [deck])
  assert.equal(t.view('gm').map.tiles[2][2], 6)
  assert.equal(t.view('gm').map.grid, 'hex')
  assert.deepEqual(t.build.scene.atlas.boards.pier.map.terrain[2][2], 3)
})

test('Оформление статической карты переоткрывает обзор на обеих сетках, не подменяя память изменениями в тумане', () => {
  for (const grid of ['square', 'hex']) {
    const p = expedition()
    p.rules.grid = grid
    const map = p.campaign.scene.map
    map.terrain = p.campaign.entities.station.fields.настил.map(row => [...row])
    const t = table(p)
    t.send(assign())
    const before = t.save().world
    assert.equal(t.view().map.fog.rows[2][3], '2')
    const cells = [point(2, 2)]
    t.send({ kind: 'paint', cells, material: 't' })
    assert.equal(t.view().map.fog.rows[2][3], '1')
    t.send(price(3, 2, 0, 'X'))
    assert.equal(t.view().map.landscape.rows[2][3], 'g')
    assert.equal(t.view().map.landscape.legend.X, undefined)
    assert.equal(t.view().map.tiles[2][3], 1)
    t.reopen()
    t.send(assign())
    assert.equal(t.view().map.landscape.rows[2][3], 'g')
    assert.equal(t.view().map.tiles[2][3], 1)
    t.send({ kind: 'paint', cells, material: 'g' })
    assert.equal(t.view().map.fog.rows[2][3], '2')
    assert.equal(t.view().map.landscape.rows[2][3], 'X')
    assert.equal(t.view().map.tiles[2][3], 0)
    assert.deepEqual(t.save().world, before)
  }
})

test('«Ворота прилива». Массовая кисть исключает координаты даже на другой доске, одиночный лист резерва сохраняется', () => {
  const p = JSON.parse(readFileSync(new URL('../../../examples/tidegate.json', import.meta.url), 'utf8'))
  const t = table(p)
  const gm = t.view('gm')
  assert.equal(gm.map.board.id, 'river')
  assert.equal(gm.entities.watch.position, undefined)
  assert.ok(gm.worldTools.coordinates.pieces.includes('watch'))
  const { x, y } = gm.worldTools.coordinates
  for (const field of [x, y]) {
    const cmd = { kind: 'batch', op: 'set', field, actors: ['watch'], value: 3 }
    assert.equal(t.deny(cmd).code, 'FIELD')
  }
  const [copy] = t.send({ kind: 'stamp', source: 'watch', count: 1 }).worldTools.created
  assert.ok(!t.view('gm').worldTools.coordinates.pieces.includes(copy))
  t.send({ kind: 'batch', op: 'set', field: x, actors: [copy], value: 3 })
  const withPiece = t.send(stamp(copy, point(5, 8)))
  const placed = withPiece.worldTools.created.at(-1)
  assert.ok(withPiece.worldTools.coordinates.pieces.includes(placed))
  assert.equal(t.view().worldTools, undefined)
  t.send({ kind: 'batch', op: 'erase', actors: [placed] })
  t.reopen()
  assert.ok(!t.view('gm').worldTools.coordinates.pieces.includes(placed))

  const reserve = expedition()
  reserve.campaign.scene.map.presence = { panel: 'свет' }
  const s = table(reserve)
  assert.equal(s.view('gm').entities.panel.position, undefined)
  assert.ok(s.view('gm').entities.panel.editable.includes('x'))
  assert.ok(s.view('gm').worldTools.coordinates.pieces.includes('panel'))
  assert.equal(s.deny({ kind: 'batch', op: 'set', actors: ['panel'], field: 'x', value: 3 }).code, 'FIELD')
  s.send({ kind: 'set', actor: 'panel', field: 'x', value: 3 })
  const appeared = s.send({ kind: 'set', actor: 'panel', field: 'готовность', value: 2 })
  assert.equal(appeared.entities.panel.position.x, 3)
})

test('TLS. Гости видят только свои клетки и доступные фигуры, закрытые штрихи недоступны и не попадают в журнал', async ctx => {
  const build = buildProject(expedition())
  const { gm, a, b, send, one, two } = await guests(ctx, build)
  const view = guest => guest.status().view
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  const before = gm.save()
  const add = stamp('panel', point(2, 2), point(10, 2))
  const wall = price(3, 2, 0, 'X')
  for (const body of [add, wall, { kind: 'batch', actors: ['ira'], op: 'hide' }, undo]) {
    const r = await a.dispatch(body)
    assert.equal(r.ok, false)
    assert.deepEqual(gm.save(), before)
  }
  await send(gm, add)
  const [first, second] = view(gm).worldTools.created
  assert.ok(view(a).entities[first] && !view(a).entities[second])
  assert.ok(view(b).entities[second] && !view(b).entities[first])
  await send(gm, { kind: 'stamp', source: second, count: 1 })
  const spare = view(gm).worldTools.created.at(-1)
  assert.ok(view(gm).entities[spare].hidden)
  assert.equal(view(a).entities[spare], undefined)
  assert.equal(view(b).entities[spare], undefined)
  assert.equal((await a.dispatch({ kind: 'batch', op: 'show', actors: [spare] })).ok, false)
  await send(gm, wall)
  assert.equal(view(a).map.tiles[2][3], 0)
  assert.ok(view(a).map.landscape.legend.X)
  assert.equal(view(b).map.tiles[2][3], null)
  await send(gm, { kind: 'batch', actors: [first, second], op: 'hide' })
  for (const guest of [a, b]) {
    const s = view(guest)
    assert.ok(!s.entities[first] && !s.entities[second])
    assert.equal(s.worldTools, undefined)
    assert.deepEqual(s.journal, [])
    assert.doesNotMatch(JSON.stringify(s), /worldTools|created|copy_|receipts|Под лестницей|undoBrush/)
  }
  await send(gm, undo)
  assert.ok(view(a).entities[first] && !view(a).entities[second])
  assert.ok(view(b).entities[second] && !view(b).entities[first])
  assert.deepEqual(view(a).journal, [])
  assert.deepEqual(view(b).journal, [])
})

test('Настоящие вылазки на квадратах и гексах. Подбор копии предмета, запись обеих партий и возврат домой', () => {
  for (const grid of ['square', 'hex']) {
    const p = expedition()
    p.rules.grid = 'both'
    const game = gameController()
    try {
      game.play(p, { seed: 414 })
      const state = () => game.table.status()
      const act = body => {
        const { sessionId, revision } = state().view
        const result = game.table.dispatch({ sessionId, revision, requestId: randomUUID(), ...body })
        assert.ok(result.ok, result.message)
        return state().view
      }
      const home = act(price(4, 3, 7, 'w'))
      const template = { ...presetGenerator('blank'), grid, size: 'small', fog: true, radius: 2, entityCount: 1,
        entities: [{ label: 'Камень', weight: 100, min: 1, max: 1, interaction: 'take' }] }
      const trip = act({ kind: 'excursion', options: { template, grid, seed: 'Родник', actors: ['ira', 'lev'] } })
      const [{ id: item }] = state().excursion.spawns
      const origin = trip.entities.ira.position
      const occupied = new Set(Object.values(trip.entities).filter(r => r.position)
        .map(r => r.position.x + ',' + r.position.y))
      const [a, b] = neighbors(trip.map, origin).filter(({ x, y }) => trip.map.tiles[y]?.[x] > 0 &&
        !occupied.has(x + ',' + y))
      assert.ok(a && b)
      const [copy] = act(stamp(item, a)).worldTools.created
      assert.equal(act(price(b.x, b.y, 0)).map.tiles[b.y][b.x], 0)
      const taken = act({ kind: 'action', actor: 'ira', action: 'Подобрать', args: { цель: copy } })
      assert.equal(taken.entities[copy].position, undefined)
      assert.ok(taken.entities[item].position)
      assert.equal(taken.entities.ira.fields.подобрано, 1)
      const file = game.download()
      const saved = decodeSave(file, buildProject(p))
      assert.equal(saved.revision, home.revision)
      assert.equal(saved.excursion.state.revision, taken.revision)
      game.restore(file)
      assert.deepEqual(state().view.map, taken.map)
      assert.deepEqual(state().view.worldTools.created, [copy])
      assert.equal(state().view.entities[copy].position, undefined)
      const returned = act({ kind: 'returnTrip' })
      assert.notEqual(returned.sessionId, home.sessionId)
      assert.deepEqual(returned.map, home.map)
      assert.deepEqual(returned.worldTools.created, [])
      assert.deepEqual(returned.entities.ira, home.entities.ira)
    } finally { game.close() }
  }
})
