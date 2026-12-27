import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../packages/project/index.js'

const source = decodeProject(readFileSync(new URL('../examples/travel-five.json', import.meta.url)), 'travel-five.json')
const player = id => 'guest-' + id
const walk = (actor, x, y, kind = 'route') => ({ kind, actor, action: 'Walk', args: { x, y } })
const fight = { kind: 'mode', mode: 'Fight' }
const stacks = view => view.map.stacks ?? []

function open(edition, state) {
  const session = createSession(edition, { seed: 51, state })
  let serial = 0
  function request(user, body) {
    const { sessionId, revision } = session.view(user)
    return { ...body, sessionId, revision, requestId: 'camp-' + (++serial) }
  }
  function send(user, body) {
    const result = session.dispatch(user, request(user, body))
    assert.equal(result.ok, true, result.message)
    return result.view
  }
  function give(actor, user = player(actor)) {
    send('gm', { kind: 'assign', actor, player: user })
  }
  if (!state) for (const id of edition.scene.participants) give(id)
  return { ...session, give, request, send }
}

function resume(edition, game) {
  const before = game.save()
  const restored = decodeSave(encodeSave(edition, before), edition)
  assert.deepEqual(restored, before)
  const next = open(edition, restored)
  assert.deepEqual(next.save(), { ...before, pending: Object.keys(before.assignments) })
  return next
}

function meet(game) {
  for (const id of ['p2', 'p3', 'p1']) game.send(player(id), walk(id, 4, 2))
}

test('В проекте фигуры начинают на разных клетках, общая позиция относится только к сохранению', () => {
  const invalid = structuredClone(source)
  invalid.campaign.entities.p2.fields.y = 2
  const error = { code: 'MAP', path: 'campaign.scene.map.pieces[1]' }
  assert.throws(() => buildProject(invalid), error)
  assert.throws(() => encodeProject(invalid), error)

  const edition = buildProject(source)
  const game = open(edition)
  meet(game)
  const packed = decodeProject(encodeProject(source), 'travel-five.npprj')
  assert.deepEqual(packed, source)
  const imported = buildProject(packed)
  assert.equal(imported.id, edition.id)
  const fresh = createSession(imported).view('gm')
  assert.deepEqual(stacks(fresh), [])
  assert.equal(fresh.entities.p2.fields.y, 4)
  assert.equal(fresh.entities.p2.fields.steps, 0)
  const loaded = resume(imported, game)
  assert.deepEqual(stacks(loaded.view('gm')), [{ x: 4, y: 2, ids: ['p2', 'p3', 'p1'] }])

  // Даже при верной контрольной сумме перестановка фигур противоречит журналу прибытия.
  const shuffled = game.save()
  shuffled.stacks[0].ids.reverse()
  const state = decodeSave(encodeSave(edition, shuffled), imported)
  assert.throws(() => createSession(imported, { state }), { code: 'STATE' })

  const blocked = structuredClone(source)
  blocked.campaign.scene.modes.Travel.blockPieces = true
  const save = encodeSave(edition, game.save())
  assert.throws(() => decodeSave(save, buildProject(blocked)), { code: 'BUILD_MISMATCH' })
})

test('Три игрока собираются по очереди. После загрузки в бой вступают те же фигуры на тех же местах', () => {
  const edition = buildProject(source)
  const live = open(edition)
  meet(live)
  const before = live.view('gm')
  const loaded = resume(edition, live)
  const expected = [{ x: 4, y: 2, ids: ['p2', 'p3', 'p1'] }]
  for (const id of ['p1', 'p2', 'p3']) {
    assert.deepEqual(stacks(live.view(player(id))), expected)
    assert.deepEqual(stacks(loaded.view(player(id))), [])
    loaded.give(id)
    assert.deepEqual(stacks(loaded.view(player(id))), expected)
  }

  const original = live.send('gm', fight)
  const restored = loaded.send('gm', fight)
  assert.deepEqual(stacks(restored), [])
  assert.equal(Object.hasOwn(loaded.save(), 'stacks'), false)
  assert.deepEqual(restored.turns.order, edition.scene.participants)
  const cells = new Set()
  for (const id of edition.scene.participants) {
    const fields = restored.entities[id].fields
    assert.deepEqual(fields, original.entities[id].fields)
    const { x, y } = fields
    cells.add(x + ',' + y)
    if (id === 'p1' || id === 'p3') {
      assert.equal(Math.max(Math.abs(x - 4), Math.abs(y - 2)), 1)
      assert.deepEqual(fields, { ...before.entities[id].fields, x, y })
    } else assert.deepEqual(fields, before.entities[id].fields)
  }
  assert.equal(cells.size, edition.scene.participants.length)
  const inBattle = resume(edition, loaded).view('gm')
  assert.equal(inBattle.mode.id, 'Fight')
  assert.deepEqual(inBattle.turns, restored.turns)
  assert.deepEqual(stacks(inBattle), [])
  for (const id of edition.scene.participants) {
    assert.deepEqual(inBattle.entities[id].fields, restored.entities[id].fields)
  }
})

test('После выхода и возвращения Лев оказывается сверху, при загрузке Нина остаётся внизу', () => {
  const edition = buildProject(source)
  const game = open(edition)
  meet(game)
  const left = game.send(player('p2'), walk('p2', 5, 2, 'action'))
  assert.deepEqual(stacks(left), [{ x: 4, y: 2, ids: ['p3', 'p1'] }])
  game.send(player('p2'), walk('p2', 4, 2, 'action'))
  const loaded = resume(edition, game)
  const before = loaded.view('gm')
  assert.deepEqual(stacks(before), [{ x: 4, y: 2, ids: ['p3', 'p1', 'p2'] }])
  const battle = loaded.send('gm', fight)
  assert.deepEqual(battle.entities.p3.fields, before.entities.p3.fields)
})

test('Один игрок собирает своих героев. После загрузки вход Иры в зону разводит их без повторных затрат', () => {
  const edition = buildProject(source)
  const live = open(edition)
  const team = player('p2')
  live.give('p3', team)
  for (const y of [5, 4]) {
    const step = walk('p3', 2, y, 'action')
    const preview = live.check(team, live.request(team, step))
    assert.deepEqual(preview.costs, [{ id: 'p3', field: 'energy', amount: 1 }])
    const moved = live.send(team, step)
    assert.equal(moved.entities.p3.fields.steps, 6 - y)
    assert.equal(moved.entities.p3.fields.energy, 1000)
  }
  const group = [{ x: 2, y: 4, ids: ['p2', 'p3'] }]
  assert.deepEqual(stacks(live.view(team)), group)
  for (const x of [8, 14, 20, 26, 32]) live.send(player('p1'), walk('p1', x, 2))
  const loaded = resume(edition, live)
  loaded.give('p1')
  loaded.give('p2', team)
  loaded.give('p3', team)
  assert.deepEqual(stacks(loaded.view(team)), group)
  assert.deepEqual(stacks(loaded.view(player('p1'))), [])

  const step = loaded.request(player('p1'), walk('p1', 33, 2, 'action'))
  const before = loaded.save()
  const preview = loaded.check(player('p1'), step)
  assert.equal(preview.ok, true, preview.message)
  assert.deepEqual(preview.costs, [{ id: 'p1', field: 'energy', amount: 1 }])
  assert.deepEqual(loaded.save(), before)
  const entered = loaded.dispatch(player('p1'), step)
  assert.equal(entered.ok, true, entered.message)
  assert.equal(entered.view.mode.id, 'Fight')
  assert.equal(entered.view.revision, before.revision + 1)
  assert.deepEqual(entered.view.entities.p1.fields, { x: 33, y: 2, steps: 31, energy: 1000, signals: 0 })
  assert.equal(entered.view.entities.p3, undefined)
  const battle = resume(edition, loaded).view('gm')
  assert.deepEqual(stacks(battle), [])
  assert.deepEqual(battle.entities.p2.fields, { x: 2, y: 4, steps: 0, energy: 1000, signals: 0 })
  const { x, y, ...counters } = battle.entities.p3.fields
  assert.equal(Math.max(Math.abs(x - 2), Math.abs(y - 4)), 1)
  assert.deepEqual(counters, { steps: 2, energy: 1000, signals: 0 })
})

test('Туман и скрытие действуют и на состав общей клетки после подтверждения прав', () => {
  const edition = buildProject(source)
  const live = open(edition)
  meet(live)
  assert.deepEqual(stacks(live.view(player('p5'))), [])
  assert.deepEqual(stacks(live.view('observer')), [])
  live.send('gm', { kind: 'hide', actor: 'p3', hidden: true })
  const loaded = resume(edition, live)
  loaded.give('p1')
  loaded.give('p5')
  assert.deepEqual(stacks(loaded.view('gm')), [{ x: 4, y: 2, ids: ['p2', 'p3', 'p1'] }])
  const close = loaded.view(player('p1'))
  assert.equal(close.entities.p3, undefined)
  assert.deepEqual(stacks(close), [{ x: 4, y: 2, ids: ['p2', 'p1'] }])
  assert.deepEqual(stacks(loaded.view(player('p5'))), [])
  // После шага к группе Борис видит только Льва и Иру. Отказ не должен выдать Нину.
  loaded.give('p4')
  const guest = player('p4')
  assert.deepEqual(stacks(loaded.view(guest)), [])
  loaded.send(guest, walk('p4', 2, 7, 'action'))
  assert.deepEqual(stacks(loaded.view(guest)), stacks(close))
  const join = loaded.request(guest, walk('p4', 4, 2))
  const before = loaded.save()
  for (const result of [loaded.check(guest, join), loaded.dispatch(guest, join)]) {
    assert.equal(result.ok, false)
    assert.equal(result.code, 'RULE')
    assert.doesNotMatch(result.message, /p3|Нина/)
  }
  assert.deepEqual(loaded.save(), before)
  loaded.send('gm', { kind: 'hide', actor: 'p2', hidden: true })
  assert.deepEqual(stacks(loaded.view(player('p1'))), [])
  assert.deepEqual(stacks(loaded.view('gm'))[0].ids, ['p2', 'p3', 'p1'])
})

test('Узкий проход после загрузки позволяет пересечь занятую клетку, если ещё одному герою негде встать в бою', () => {
  const copy = structuredClone(source)
  const { entities, scene } = copy.campaign
  // Для сообщения о нехватке соседей игрок должен видеть обе стены целиком.
  delete scene.map.fog
  for (const y of [3, 5]) scene.map.terrain[y].fill(0, 5, 8)
  for (const [id, x] of [['p1', 8], ['p2', 6], ['p3', 5], ['p4', 4]]) {
    entities[id].fields = { x, y: 4 }
  }
  const edition = buildProject(copy)
  const live = open(edition)
  live.send(player('p3'), walk('p3', 6, 4, 'action'))
  live.send(player('p1'), walk('p1', 6, 4))
  const loaded = resume(edition, live)
  const user = player('p4')
  loaded.give('p4')
  const before = loaded.save()
  const toGroup = loaded.request(user, walk('p4', 6, 4))
  assert.equal(loaded.check(user, toGroup).code, 'OCCUPIED')
  assert.equal(loaded.dispatch(user, toGroup).code, 'OCCUPIED')
  assert.deepEqual(loaded.save(), before)
  const across = walk('p4', 8, 4)
  const plan = loaded.check(user, loaded.request(user, across))
  assert.equal(plan.ok, true, plan.message)
  assert.deepEqual(plan.path, [5, 6, 7, 8].map(x => ({ x, y: 4 })))
  assert.deepEqual(plan.costs, [{ id: 'p4', field: 'energy', amount: 4 }])
  assert.deepEqual(loaded.save(), before)
  const crossing = loaded.send(user, across)
  assert.deepEqual(crossing.entities.p4.fields, { x: 8, y: 4, steps: 4, energy: 1000, signals: 0 })
  assert.deepEqual(stacks(crossing), [{ x: 6, y: 4, ids: ['p2', 'p3', 'p1'] }])
  const battle = loaded.send('gm', fight)
  const positions = ['p1', 'p2', 'p3'].map(id => battle.entities[id].fields)
  assert.ok(positions.every(p => p.y === 4))
  assert.deepEqual(positions.map(p => p.x).sort((a, b) => a - b), [5, 6, 7])
  assert.equal(battle.entities.p2.fields.x, 6)
})

test('Отряд из десяти путников занимает второе кольцо только после восьми соседей', () => {
  const copy = structuredClone(source)
  const { scene, entities } = copy.campaign
  const camp = [12, 8]
  const starts = [camp, [9, 5], [12, 5], [15, 5], [15, 8], [15, 11], [12, 11], [9, 11], [9, 8], [16, 8]]
  const ids = starts.map((_, i) => 'p' + (i + 1))
  for (const [i, [x, y]] of starts.entries()) entities[ids[i]] = { type: 'Walker', fields: { x, y } }
  scene.participants = [...ids]
  scene.map.pieces = [...ids]
  const edition = buildProject(copy)
  const live = open(edition)
  for (const id of ids.slice(1)) live.send(player(id), walk(id, ...camp))
  const loaded = resume(edition, live)
  assert.deepEqual(stacks(loaded.view('gm')), [{ x: 12, y: 8, ids }])
  const battle = loaded.send('gm', fight)
  const positions = ids.map(id => battle.entities[id].fields)
  assert.equal(new Set(positions.map(p => p.x + ',' + p.y)).size, 10)
  assert.deepEqual(positions.map(p => Math.max(Math.abs(p.x - 12), Math.abs(p.y - 8))), [0, 1, 1, 1, 1, 1, 1, 1, 1, 2])
})
