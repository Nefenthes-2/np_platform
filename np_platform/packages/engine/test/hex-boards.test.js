import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { hexDistance } from '../grid.js'
import { table } from '../qa/table.js'
import { guests } from '../qa/guests.js'
import { ship } from '../qa/atlas.js'
import { expedition } from '../qa/expedition.js'
import { plaza, walk, route, assign, paidEnergy } from '../qa/frontier.js'

const place = (actor, x, y) => ({ kind: 'place', actor, x, y })
const fight = { kind: 'mode', mode: 'Fight' }
const descend = { kind: 'action', actor: 'ira', action: 'Спуск' }

function ferry() {
  const source = ship()
  const { scene } = source.campaign
  source.rules.grid = 'both'
  scene.modes.Travel.after = [{ action: 'Спуск', to: 'Fight' }, { action: 'Подъём', to: 'Fight' }]
  scene.atlas.boards.hold.map.grid = 'hex'
  for (const [id, map] of [['deckArt', scene.map], ['holdArt', scene.atlas.boards.hold.map]]) {
    source.assets[id] = { name: id + '.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
    map.background = id
  }
  return source
}

test('Два гостя TLS. Открытая палуба и трюм с туманом меняют геометрию, фон и режим за одну ревизию', async ctx => {
  const source = ferry()
  delete source.campaign.scene.map.fog
  const { gm, a, b, send, one, two } = await guests(ctx, buildProject(source))
  const view = guest => guest.status().view
  for (const guest of [gm, a, b]) {
    assert.equal(view(guest).map.background, 'deckArt')
    assert.equal(view(guest).map.grid, undefined)
    assert.doesNotMatch(JSON.stringify(view(guest)), /holdArt|R0lGODlh/)
  }
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  const before = view(a)
  assert.ok((await a.check(descend)).ok)
  assert.deepEqual(view(a), before)
  await send(a, descend)
  assert.equal(view(gm).map.background, 'holdArt')
  for (const guest of [a, b]) {
    const current = view(guest)
    assert.equal(current.revision, before.revision + 1)
    assert.equal(current.mode.id, 'Fight')
    assert.equal(current.map.board.id, 'hold')
    assert.equal(current.map.grid, 'hex')
    assert.equal(Object.hasOwn(current.map, 'background'), false)
    assert.doesNotMatch(JSON.stringify(current), /deckArt|holdArt|R0lGODlh/)
  }
  assert.equal(view(a).map.fog.rows[3][2], '2')
  assert.equal(view(a).map.fog.rows[3][3], '0')
  assert.equal(view(a).entities.lev, undefined)
  assert.equal(view(a).turns.current, null)
  assert.equal(view(b).turns.current, 'lev')
  await send(gm, { kind: 'mode', mode: 'Travel' })
  await send(a, { ...descend, action: 'Подъём' })
  for (const guest of [a, b]) {
    assert.equal(view(guest).mode.id, 'Fight')
    assert.equal(view(guest).map.grid, undefined)
    assert.equal(view(guest).map.background, 'deckArt')
    assert.equal(view(guest).map.fog, undefined)
    assert.doesNotMatch(JSON.stringify(view(guest)), /holdArt/)
  }
})

test('У разных досок своя память и геометрия. Подтверждение назначения после загрузки не открывает фон', () => {
  const t = table(ferry())
  t.send(assign('ira'))
  const deck = t.view().map
  assert.equal(deck.fog.rows[3][2], '2')
  assert.equal(deck.fog.rows[3][0], '2')
  assert.equal(deck.background, undefined)
  t.send(descend, 'a')
  t.send({ kind: 'mode', mode: 'Travel' })
  const hold = t.view().map
  assert.equal(hold.grid, 'hex')
  assert.equal(hold.fog.rows[3][2], '2')
  t.send(place('ira', 6, 4))
  const moved = t.view().map
  assert.equal(moved.fog.rows[2][1], '1')
  assert.equal(moved.fog.rows[2][0], '1')
  assert.equal(moved.fog.rows[3][3], '0')
  const saved = t.save()
  assert.ok(saved.boardExplored.hold.ira.length)
  assert.ok(saved.boardExplored.deck.ira.length)
  t.reopen()
  assert.equal(t.view().map.grid, 'hex')
  assert.deepEqual(t.view().map.landscape.legend, {})
  assert.equal(t.view().map.background, undefined)
  t.send(assign('ira'))
  assert.deepEqual(t.view().map, moved)
  t.send({ ...descend, action: 'Подъём' }, 'a')
  assert.equal(t.view().map.fog.rows[2][1], '1')
  assert.equal(t.view().map.grid, undefined)
  assert.equal(t.view('gm').map.background, 'deckArt')
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'deck')
})

test('Расстановка группы при action + after использует сетку назначения до инициативы и первого хода', () => {
  for (const hex of [true, false]) {
    const source = ferry()
    const { scene, entities } = source.campaign
    const type = source.rules.types.Техник
    scene.map.grid = hex ? 'square' : 'hex'
    scene.atlas.boards.hold.map.grid = hex ? 'hex' : 'square'
    entities.lev.fields.x = 2
    type.actions.Спуск.do[3] = 'self.станция.второй.x = 1'
    type.triggers.Построение = { event: 'строй', do: ['self.сигналы = self.x * 10 + self.y'] }
    Object.assign(scene.modes.Fight, { initiative: { field: 'x' }, turnStart: 'строй' })
    const t = table(source)
    t.send(assign('ira'))
    t.send({ kind: 'action', actor: 'lev', action: 'Шаг', args: { x: 1, y: 2 } })
    assert.deepEqual(t.view('gm').map.stacks, [{ x: 1, y: 2, ids: ['ira', 'lev'] }])
    const original = t.save()
    assert.ok(t.check(descend).ok)
    assert.deepEqual(t.save(), original)
    const result = t.send(descend, 'a')
    assert.equal(result.mode.id, 'Fight')
    assert.equal(result.map.stacks, undefined)
    assert.deepEqual(result.entities.ira.position, { x: 1, y: 2 })
    assert.deepEqual(result.entities.lev.position, hex ? { x: 2, y: 2 } : { x: 1, y: 1 })
    assert.equal(result.turns.current, hex ? 'lev' : 'ira')
    assert.equal(result.entities[result.turns.current].fields.сигналы, hex ? 22 : 12)
    const entry = t.save().journal.at(-1)
    assert.equal(entry.after, 0)
    assert.deepEqual(entry.initiative, hex ? [1, 2] : [1, 1])
    t.reopen()
    assert.deepEqual(t.view('gm').entities.lev.position, result.entities.lev.position)
  }
})

test('Шесть соседей в первом кольце. Седьмой и восьмой спутник переходят во второе без лишнего списания', () => {
  const source = plaza()
  const { scene, entities } = source.campaign
  delete scene.map.fog
  for (let i = 6; i <= 9; i++) {
    const id = 'p' + i
    scene.map.pieces.push(id)
    scene.participants.push(id)
    entities[id] = { type: 'Walker', fields: { x: i, y: 12 } }
  }
  const t = table(source)
  t.send(place('p1', 8, 8))
  for (const id of scene.participants.slice(1)) {
    t.send(place(id, 9, 8))
    t.send(walk(8, 8, id))
  }
  assert.deepEqual(t.view('gm').map.stacks[0].ids, scene.participants)
  t.reopen()
  const result = t.send(fight)
  assert.equal(result.map.stacks, undefined)
  const center = { x: 8, y: 8 }
  const positions = scene.participants.map(id => result.entities[id].position)
  assert.deepEqual(positions[0], center)
  assert.equal(new Set(positions.map(p => p.x + ',' + p.y)).size, 9)
  assert.deepEqual(positions.map(p => hexDistance(center, p)), [0, 1, 1, 1, 1, 1, 1, 2, 2])
  for (const id of scene.participants.slice(1)) {
    assert.equal(result.entities[id].fields.energy, 1000)
    assert.deepEqual(paidEnergy(t.save(), id), [1])
    assert.equal(result.entities[id].fields.steps, 1)
  }
  t.reopen()
})

test('В узком проходе четвёртая фигура проходит сквозь группу. Занятый выход блокирует только вход в бой', () => {
  const source = plaza()
  const { map } = source.campaign.scene
  delete map.fog
  for (const y of [7, 9]) for (const x of [7, 8]) map.terrain[y][x] = 0
  const t = table(source)
  t.send(place('p1', 8, 8))
  for (const id of ['p2', 'p3']) {
    t.send(place(id, 7, 8))
    t.send(walk(8, 8, id))
  }
  t.send(place('p4', 7, 8))
  t.send(assign('p4'))
  assert.equal(t.check(walk(8, 8, 'p4')).code, 'OCCUPIED')
  const through = route(9, 8, 'p4')
  assert.deepEqual(t.check(through).path, [{ x: 8, y: 8 }, { x: 9, y: 8 }])
  t.send(through, 'a')
  assert.equal(t.deny(fight).code, 'MAP')
  assert.equal(t.view().mode.id, 'Travel')
  t.send(walk(10, 8, 'p4'), 'a')
  assert.equal(t.send(fight).map.stacks, undefined)
  t.reopen()
})

test('Скрытая помеха рассредоточению не выдаётся как видимая нехватка соседей', () => {
  const source = plaza()
  const { map } = source.campaign.scene
  for (const y of [7, 9]) for (const x of [7, 8]) map.terrain[y][x] = 0
  const t = table(source)
  t.send(place('p1', 8, 8))
  t.send(place('p2', 7, 8))
  t.send(walk(8, 8, 'p2'))
  t.send(place('p3', 9, 8))
  t.send(place('p4', 7, 8))
  t.send(assign('p4'))
  const arrival = walk(8, 8, 'p4')
  assert.equal(t.check(arrival).code, 'OCCUPIED')
  t.send({ kind: 'hide', actor: 'p3', hidden: true })
  const denied = t.check(arrival)
  assert.equal(denied.code, 'RULE')
  assert.doesNotMatch(JSON.stringify(denied), /p3|групп|сосед/)
  assert.equal(t.deny(arrival, 'a').code, 'RULE')
  t.send(place('p3', 10, 8))
  assert.ok(t.check(arrival).ok)
})

test('Обновление настила не сбрасывает геометрию обзора. Авторский запрет шага по наклонной остаётся', () => {
  const source = expedition()
  source.rules.grid = 'hex'
  source.campaign.scene.map.fog = { radius: 1, memory: false }
  const t = table(source)
  t.send(assign('ira'))
  const view = t.view()
  assert.equal(view.map.fog.rows[1][0], '2')
  assert.equal(view.map.fog.rows[1][2], '0')
  const terrain = structuredClone(source.campaign.entities.station.fields.настил)
  terrain[2][0] = 0
  t.send({ kind: 'set', actor: 'station', field: 'настил', value: terrain })
  assert.deepEqual(t.view().map.fog, view.map.fog)
  assert.equal(t.view().map.tiles[2][0], 0)
  const cmd = { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 0, y: 1 } }
  assert.equal(t.check(cmd).code, 'RULE')
  const path = { ...cmd, kind: 'route' }
  assert.deepEqual(t.check(path).path, [{ x: 1, y: 1 }, { x: 0, y: 1 }])
  assert.deepEqual(t.send(path, 'a').entities.ira.position, cmd.args)
  t.reopen()
  t.send(assign('ira'))
  assert.equal(t.view().map.fog.rows[0][1], '2')
})
