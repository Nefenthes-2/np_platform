import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../desktop/examples.js'
import { buildProject, decodeProject, encodeProject } from '../packages/project/index.js'
import { table } from '../packages/engine/qa/table.js'
import { hexDistance } from '../packages/engine/grid.js'
import { farhexTerrain } from '../tools/farhex.mjs'

const actor = 'ada', player = 'a'
const point = (x, y) => ({ x, y })
const action = (action, args = {}) => ({ kind: 'action', actor, action, args })
const go = (x, y) => ({ kind: 'route', actor, action: 'Шаг', args: point(x, y) })
const assign = { kind: 'assign', actor, player }
const fields = t => t.view().entities[actor].fields
const panel = t => t.view().entities[actor].panels.find(p => p.id === 'trail').rows
const price = amount => [{ id: actor, field: 'силы', amount }]
const controls = t => t.check({ kind: 'cells', actor, action: 'Шаг' }).cells

// These are the stops given to the player. Keep them independent of the
// drawing and the zone order so a moved or obscured landmark fails the run.
const first = [[14, 4], [24, 12], [36, 20]]
const second = [[48, 28], [60, 38], [72, 42]]
const last = [[96, 60], [108, 68], [118, 78], [125, 88]]

async function start() {
  const t = table(await example('farhex'))
  t.send(assign)
  return t
}

function denied(t, command) {
  const before = t.save()
  assert.equal(t.check(command).ok, false)
  assert.deepEqual(t.save(), before)
  t.deny(command, player)
}

// Preview as the travelling player, then compare the receipt of the actual
// route with every visible tile price. A GM's unmasked plan is insufficient.
function travel(t, x, y) {
  const { map, entities, revision } = t.view()
  assert.equal(map.fog.rows[y][x], '2', 'Не видно следующей вехи ' + [x, y])
  const hero = entities[actor]
  const before = t.save()
  const plan = t.check(go(x, y))
  assert.ok(plan.ok, plan.message)
  assert.deepEqual(t.save(), before)
  let previous = hero.position, cost = 0
  for (const cell of plan.path) {
    assert.equal(hexDistance(previous, cell), 1)
    const value = map.tiles[cell.y][cell.x]
    assert.ok(value > 0)
    cost += value
    previous = cell
  }
  assert.deepEqual(previous, point(x, y))
  assert.deepEqual(plan.costs, price(cost))
  const result = t.send(go(x, y), player)
  const { position, fields } = result.entities[actor]
  assert.equal(result.revision, revision + 1)
  assert.deepEqual(position, point(x, y))
  assert.equal(fields.шаги, hero.fields.шаги + plan.path.length)
  assert.equal(fields.силы, hero.fields.силы - cost)
  assert.equal(fields.расход, hero.fields.расход + cost)
  assert.deepEqual(t.save().journal.at(-1).motion.path, plan.path)
  return plan.path
}

function resume(t) {
  const { map, entities } = t.view()
  // The save carries the expedition, not the login of the old player.
  t.reopen()
  assert.equal(t.view().entities[actor], undefined)
  assert.equal(t.view().map.tiles[entities[actor].position.y][entities[actor].position.x], null)
  t.send(assign)
  assert.deepEqual(t.view().entities[actor].fields, entities[actor].fields)
  assert.deepEqual(t.view().map, map)
}

function collect(t, name) {
  assert.ok(panel(t).some(row => row.actions.includes(name)))
  t.send(action(name), player)
  denied(t, action(name))
}

test('Сад солёного ветра · библиотека с портретом и автономный проект открывают одну карту', async () => {
  const picture = (name, bytes) => ({ name, mime: 'image/png', data: bytes.toString('base64') })
  const source = await example('farhex', picture, new URL('../web/portraits/', import.meta.url))
  const copy = decodeProject(encodeProject(source))
  const t = table(copy)
  assert.equal(t.build.id, buildProject(source).id)
  assert.equal(t.build.grid, 'hex')
  assert.deepEqual(t.build.scene.practice, [actor])
  assert.deepEqual(t.build.scene.participants, [actor])
  assert.equal(t.build.ui.entities[actor].portrait, 'ira')
  assert.ok(t.build.assets.ira.data)
  const { prices, landscape } = farhexTerrain()
  const map = t.view('gm').map
  assert.equal(map.grid, 'hex')
  assert.equal(map.tiles.length, 96)
  assert.ok(map.tiles.every(row => row.length === 128))
  assert.deepEqual(map.tiles, prices)
  assert.deepEqual(map.landscape, landscape)
  assert.deepEqual(new Set(map.tiles.flat()), new Set([0, 1, 2, 3]))
  assert.ok(t.view().map.tiles.every(row => row.every(value => value === null)))
  t.send(assign)
  assert.equal(t.view().entities[actor].portrait, 'ira')
  assert.equal(t.view().entities.valley.fields.земля, undefined)
  assert.equal(t.view().entities[actor].fields.край, undefined)
  assert.equal(t.view().map.landscape.legend.G, undefined)
  assert.equal(t.view().map.tiles[95][127], null)
  assert.deepEqual(t.view().map.zones.map(z => z.id), ['cleft'])
  denied(t, go(127, 95))
  const path = travel(t, 14, 4)
  assert.equal(path.length, 12)
  assert.ok(path.some(cell => cell.y % 2 === 1))
  assert.ok(path.some(cell => cell.y === 6))
  assert.equal(fields(t).силы, 72)
  assert.match(fields(t).веха, /24, 12/)
})

test('У чётного и нечётного ряда разные шесть соседей. С берега нельзя ступить в разлом', async () => {
  const t = await start()
  const nearby = () => controls(t).map(({ x, y, costs }) => [x, y, costs[0].amount])
    .sort(([x, y], [u, v]) => y - v || x - u)
  assert.deepEqual(nearby(), [
    [3, 3, 3], [4, 3, 1], [3, 4, 2], [5, 4, 1], [3, 5, 1], [4, 5, 1],
  ])
  denied(t, action('Шаг', point(5, 5)))
  t.send(action('Шаг', point(4, 5)), player)
  assert.deepEqual(nearby(), [
    [4, 4, 1], [5, 4, 1], [3, 5, 1], [5, 5, 1], [4, 6, 1], [5, 6, 1],
  ])
  denied(t, action('Шаг', point(3, 4)))
  t.send(action('Шаг', point(5, 4)), player)
  t.send(action('Шаг', point(6, 4)), player)
  assert.equal(t.view().map.tiles[4][7], 0)
  denied(t, action('Шаг', point(7, 4)))
  denied(t, go(7, 4))
  assert.equal(fields(t).силы, 83)
  travel(t, 14, 4)
})

test('У кромки карты считаются только существующие соседи, цены соли и топи сохраняются после загрузки', async () => {
  const t = await start()
  assert.equal(t.view().map.fog.rows[0][19], '2')
  travel(t, 0, 0)
  assert.equal(fields(t).расход, 9)
  assert.deepEqual(controls(t), [
    { x: 1, y: 0, costs: price(2) }, { x: 0, y: 1, costs: price(3) },
  ])
  assert.equal(t.view().map.fog.rows[0][18], '2')
  assert.equal(t.view().map.fog.rows[0][19], '1')
  assert.equal(t.view().map.fog.rows[0][21], '0')
  denied(t, action('Шаг', point(-1, 0)))
  t.send(action('Шаг', point(0, 1)), player)
  resume(t)
  assert.equal(fields(t).силы, 74)
  t.send(action('Шаг', point(0, 0)), player)
  assert.equal(fields(t).силы, 72)
  for (const [x, y, expected] of [
    [127, 0, ['126,0', '126,1', '127,1']],
    [0, 95, ['0,94', '1,94', '1,95']],
    [127, 95, ['126,95', '127,94']],
  ]) {
    t.send({ kind: 'place', actor, x, y })
    assert.deepEqual(controls(t).map(c => [c.x, c.y].join(',')).sort(), expected)
    denied(t, go(x === 127 ? 128 : -1, y))
    denied(t, go(x, y ? 96 : -1))
  }
  // Standing in the destination alone is not enough to grow the garden.
  denied(t, action('Посеять'))
})

test('За туманом мост помнит прежнюю цену до повторной разведки даже после загрузки', async () => {
  const t = await start()
  for (const point of first) travel(t, ...point)
  const bridge = () => {
    const { fog, tiles, landscape } = t.view().map
    return [fog.rows[4][11], tiles[4][11], landscape.rows[4][11]]
  }
  assert.deepEqual(bridge(), ['1', 2, 'x'])
  t.send({ kind: 'paint', cells: [point(11, 4)], cost: 7, material: 'm' })
  assert.equal(t.view('gm').map.tiles[4][11], 7)
  assert.deepEqual(bridge(), ['1', 2, 'x'])
  assert.equal(t.view('other').map.tiles[4][11], null)
  resume(t)
  assert.deepEqual(bridge(), ['1', 2, 'x'])
  travel(t, 24, 12)
  assert.deepEqual(bridge(), ['2', 7, 'm'])
})

test('Ада прошла мимо родника. Старый указатель помогает вернуться за водой', async () => {
  const t = await start()
  for (const point of first) travel(t, ...point)
  t.send(action('Привал'), player)
  for (const point of second) travel(t, ...point)
  denied(t, action('Поймать'))
  assert.match(fields(t).веха, /36, 20/)
  assert.equal(fields(t).ветер, false)
  t.send(action('Привал'), player)
  for (const point of [[60, 38], [48, 28], [36, 20]]) travel(t, ...point)
  collect(t, 'Набрать')
  travel(t, 35, 20)
  travel(t, 36, 20)
  assert.match(fields(t).веха, /48, 28/)
})

function openSail(t) {
  denied(t, action('Набрать'))
  for (const point of first) travel(t, ...point)
  assert.equal(fields(t).силы, 42)
  collect(t, 'Набрать')
  assert.equal(fields(t).вода, true)
  assert.equal(fields(t).силы, fields(t).предел)
  for (const point of second) travel(t, ...point)
  collect(t, 'Поймать')
  assert.equal(fields(t).ветер, true)
  assert.equal(fields(t).силы, fields(t).предел)
  travel(t, 84, 52)
}

test('Янтарный сад · двенадцать маршрутов без ночёвки, продолжение с развилки и сохранение победы', async () => {
  const t = await start()
  openSail(t)
  resume(t)
  assert.match(fields(t).веха, /96, 60/)
  denied(t, action('Собрать'))
  for (const point of last) travel(t, ...point)
  travel(t, 127, 95)
  collect(t, 'Посеять')
  assert.equal(t.save().journal.filter(entry => entry.kind === 'route').length, 12)
  assert.deepEqual([fields(t).шаги, fields(t).расход, fields(t).силы, fields(t).ночи], [172, 174, 3, 0])
  assert.equal(fields(t).победа, true)
  assert.equal(fields(t).цель, 'Янтарный сад цветёт!')
  resume(t)
  assert.ok(panel(t).some(row => row.title === 'Путь окончен'))
  denied(t, go(126, 95))
})

test('Серебряный сад · крюк за пыльцой, нехватка сил до сада, привал и последний переход', async () => {
  const t = await start()
  openSail(t)
  travel(t, 90, 46)
  collect(t, 'Собрать')
  assert.equal(fields(t).пыльца, true)
  for (const point of last) travel(t, ...point)
  assert.equal(fields(t).силы, 3)
  denied(t, go(127, 95))
  assert.deepEqual(t.view().entities[actor].position, point(125, 88))
  resume(t)
  t.send(action('Привал'), player)
  assert.equal(fields(t).ночи, 1)
  assert.equal(fields(t).силы, 86)
  denied(t, action('Привал'))
  travel(t, 127, 95)
  collect(t, 'Посеять')
  assert.deepEqual([fields(t).шаги, fields(t).расход, fields(t).силы], [179, 181, 79])
  assert.equal(fields(t).победа, true)
  assert.equal(fields(t).цель, 'Серебряный сад цветёт!')
})

test('Ведущий меняет обзор и дневной запас. При запасе 100 серебряный сад достижим до темноты', async () => {
  const t = await start()
  const change = (field, value) => ({ kind: 'set', actor, field, value })
  assert.deepEqual(t.view('gm').parameters.map(p => p.field), ['предел', 'обзор'])
  assert.equal(t.view().parameters, undefined)
  t.deny(change('предел', 100), player)
  t.send(change('обзор', 6))
  t.send(change('предел', 100))
  resume(t)
  assert.equal(fields(t).предел, 100)
  assert.equal(fields(t).обзор, 6)
  assert.equal(t.view().map.fog.rows[4][14], '1')
  assert.equal(t.view().map.zones, undefined)
  t.send(change('обзор', 18))
  openSail(t)
  travel(t, 90, 46)
  collect(t, 'Собрать')
  for (const point of last) travel(t, ...point)
  travel(t, 127, 95)
  collect(t, 'Посеять')
  assert.equal(fields(t).силы, 10)
  assert.equal(fields(t).ночи, 0)
  assert.equal(fields(t).цель, 'Серебряный сад цветёт!')
})
