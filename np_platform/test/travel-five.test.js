import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../packages/project/index.js'

const source = decodeProject(readFileSync(new URL('../examples/travel-five.json', import.meta.url)), 'travel-five.json')
const build = buildProject(source)
const ids = ['p1', 'p2', 'p3', 'p4', 'p5']
const owner = actor => 'player-' + actor
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const walk = (actor, x, y, kind = 'action') => ({ kind, actor, action: 'Walk', args: { x, y } })
const signal = actor => ({ kind: 'action', actor, action: 'Signal', args: {} })

// В Travel запас полон после каждого шага. Цену пути сверяем до исполнения,
// пройденные клетки — по счётчику героя после него.
function checkWalk(session, command, steps = 1) {
  const result = session.check(owner(command.actor), command)
  assert.equal(result.ok, true, result.message)
  assert.deepEqual(result.costs, [{ id: command.actor, field: 'energy', amount: steps }])
  if (command.kind === 'route') assert.equal(result.path.length, steps)
  return result
}

function table(edition = build) {
  const session = createSession(edition, { seed: 713 })
  let serial = 0
  function request(user, body) {
    const { sessionId, revision } = session.view(user)
    return { ...body, sessionId, revision, requestId: 'trip-' + (++serial) }
  }
  function accept(user, command) {
    const revision = session.view('gm').revision
    const result = session.dispatch(user, command)
    assert.equal(result.ok, true, result.message)
    assert.equal(result.view.revision, revision + 1)
    return result.view
  }
  function reject(user, command, code) {
    const before = session.save()
    const result = session.dispatch(user, command)
    assert.equal(result.ok, false)
    if (code) assert.equal(result.code, code)
    assert.deepEqual(result.view, session.view(user))
    assert.deepEqual(session.save(), before)
  }
  const send = (user, body) => accept(user, request(user, body))
  for (const id of ids) send('gm', assign(id, owner(id)))
  return { session, request, accept, send, reject }
}

test('Пять путников · архив, восемь направлений и пять отдельных назначений', () => {
  const archived = decodeProject(encodeProject(source), 'travel-five.npprj')
  assert.deepEqual(archived, source)
  assert.equal(buildProject(archived).id, build.id)
  assert.deepEqual(build.scene.practice, ids)
  const { session, request, reject } = table()
  const gm = session.view('gm')
  assert.deepEqual(gm.turns.participants, ids)
  assert.equal(gm.turns.mode, 'free')
  assert.equal(gm.map.tiles.length, 17)
  assert.ok(gm.map.tiles.every(row => row.length === 36 && row.every(price => price === 1)))
  const idle = session.save()
  for (const [i, id] of ids.entries()) {
    const user = owner(id)
    const view = session.view(user)
    assert.deepEqual(Object.keys(view.entities).filter(key => view.entities[key].controlled), [id])
    assert.deepEqual(view.entities[id].fields, { x: 2, y: 2 + i * 2, energy: 1000, steps: 0, signals: 0 })
    assert.deepEqual(view.entities[id].actions.map(a => [a.name, !!a.input?.movement]), [['Walk', true], ['Signal', false]])
    const preview = session.check(user, request(user, { kind: 'cells', actor: id, action: 'Walk' }))
    assert.equal(preview.ok, true, preview.message)
    assert.equal(preview.cells.length, 8)
    for (const cell of preview.cells) assert.deepEqual(cell.costs, [{ id, field: 'energy', amount: 1 }])
  }
  assert.equal(session.view(owner('p1')).entities.p2.label, 'Лев')
  assert.equal(session.view(owner('p1')).entities.p5, undefined)
  assert.deepEqual(session.view('observer').roster, [])
  assert.deepEqual(session.save(), idle)
  const user = owner('p1')
  for (const [x, y] of [[2, 2], [4, 2], [2.5, 3]]) reject(user, request(user, walk('p1', x, y)))
  reject(user, request(user, walk('p2', 3, 4)), 'CONTROL')
})

test('Пять путников · три шага и два маршрута с общей ревизии дают тот же мир, что по очереди', () => {
  const { session, request, accept, reject } = table()
  const sequential = table()
  const initial = session.save()
  const commands = ids.map((id, i) => walk(id, i % 2 ? 4 : 3, 2 + i * 2, i % 2 ? 'route' : 'action'))
  const intents = commands.map(cmd => request(owner(cmd.actor), cmd))
  const staleSignal = request(owner('p1'), signal('p1'))
  for (const cmd of intents) checkWalk(session, cmd, cmd.kind === 'route' ? 2 : 1)
  assert.deepEqual(session.save(), initial)
  for (const [i, cmd] of intents.entries()) {
    const user = owner(cmd.actor)
    const view = accept(user, cmd)
    assert.equal(cmd.revision, initial.revision)
    const steps = i % 2 ? 2 : 1
    assert.deepEqual(view.entities[cmd.actor].fields, { ...cmd.args, steps, energy: 1000, signals: 0 })
    sequential.send(user, commands[i])
  }
  const actual = session.save()
  const expected = sequential.session.save()
  assert.equal(actual.revision, initial.revision + 5)
  assert.deepEqual(actual.world, expected.world)
  assert.deepEqual(actual.explored, expected.explored)
  assert.deepEqual(decodeSave(encodeSave(build, actual), build), actual)
  reject(owner('p1'), staleSignal, 'STALE')

  const first = request(owner('p1'), walk('p1', 3, 3))
  const second = request(owner('p2'), walk('p2', 3, 3))
  checkWalk(session, second)
  accept(owner('p1'), first)
  reject(owner('p2'), second, 'OCCUPIED')
  // Лев видел свободную клетку. Только новый выбор после появления Иры разрешает встать вместе.
  const next = request(owner('p2'), walk('p2', 3, 3))
  checkWalk(session, next)
  const joined = accept(owner('p2'), next)
  assert.deepEqual(joined.map.stacks, [{ x: 3, y: 3, ids: ['p1', 'p2'] }])
  assert.deepEqual(joined.entities.p2.fields, { x: 3, y: 3, steps: 3, energy: 1000, signals: 0 })
})

test('Пять путников · диагональ через Льва и обход за дополнительный шаг при blockPieces', () => {
  assert.ok(!Object.hasOwn(build.scene.modes.Travel, 'blockPieces'))
  const blocked = structuredClone(source)
  blocked.campaign.scene.modes.Travel.blockPieces = true
  for (const [edition, steps] of [[build, 4], [buildProject(blocked), 5]]) {
    const { session, request, accept, reject } = table(edition)
    const user = owner('p1')
    const lev = request(owner('p2'), walk('p2', 4, 4, 'route'))
    checkWalk(session, lev, 2)
    accept(owner('p2'), lev)
    const action = session.view(user).entities.p1.actions.find(item => item.name === 'Walk')
    assert.equal(action.input.passThrough === true, steps === 4)
    assert.equal(action.input.stackable === true, steps === 4)
    const toLev = request(user, walk('p1', 4, 4, 'route'))
    if (steps === 5) reject(user, toLev, 'OCCUPIED')
    else assert.equal(session.check(user, toLev).ok, true)
    const command = request(user, walk('p1', 6, 6, 'route'))
    const preview = checkWalk(session, command, steps)
    assert.equal(preview.path.some(cell => cell.x === 4 && cell.y === 4), steps === 4)
    const result = accept(user, command)
    assert.deepEqual(result.map.stacks ?? [], [])
    assert.deepEqual(result.entities.p1.fields, { x: 6, y: 6, steps, energy: 1000, signals: 0 })
    assert.deepEqual(result.entities.p2.fields, { x: 4, y: 4, steps: 2, energy: 1000, signals: 0 })
  }
})

test('Пять путников · разведка следует за фигурой при передаче прав и восстановлении', () => {
  const { session, request, send, reject } = table()
  const user = owner('p1')
  const idle = session.view(owner('p5'))
  for (const x of [8, 14]) send(user, walk('p1', x, 2, 'route'))
  const scout = session.view(user)
  assert.equal(scout.map.fog.rows[2][2], '1')
  assert.equal(scout.map.fog.rows[2][14], '2')
  assert.equal(scout.map.fog.rows[2][21], '0')
  assert.equal(scout.map.tiles[2][21], null)
  const untouched = session.view(owner('p5'))
  assert.deepEqual(untouched.entities.p5, idle.entities.p5)
  assert.deepEqual(untouched.map.fog, idle.map.fog)
  assert.deepEqual(untouched.journal, idle.journal)

  const old = request(user, walk('p1', 15, 2))
  send('gm', assign('p1', 'сменщик'))
  reject(user, old, 'STALE')
  reject(user, request(user, walk('p1', 15, 2)), 'CONTROL')
  assert.ok(session.view(user).map.fog.rows.every(row => /^0+$/.test(row)))
  assert.deepEqual(session.view('сменщик').map.fog, scout.map.fog)
  const saved = session.save()
  const state = decodeSave(encodeSave(build, saved), build)
  assert.deepEqual(state, saved)
  const restored = createSession(build, { state })
  assert.deepEqual(restored.save(), { ...saved, pending: Object.keys(saved.assignments) })
  assert.deepEqual(restored.view('сменщик').roster, [])
  const { sessionId, revision } = restored.view('gm')
  const confirmed = restored.dispatch('gm', { ...assign('p1', 'сменщик'), sessionId, revision, requestId: 'confirm' })
  assert.equal(confirmed.ok, true, confirmed.message)
  assert.deepEqual(restored.view('сменщик').map.fog, scout.map.fog)
  assert.deepEqual(restored.view('сменщик').entities.p1.fields, scout.entities.p1.fields)
})

test('Пять путников · после 31 шага в зоне полный запас, в бою энергия возвращается только на своём ходу', () => {
  const { session, request, accept, send, reject } = table()
  const user = owner('p1')
  for (const x of [8, 14, 20, 26, 32]) {
    const route = request(user, walk('p1', x, 2, 'route'))
    checkWalk(session, route, 6)
    const result = accept(user, route)
    assert.equal(result.mode.id, 'Travel')
    assert.equal(result.entities.p1.fields.steps, x - 2)
    assert.equal(result.entities.p1.fields.energy, 1000)
  }
  const other = owner('p2')
  const earlier = request(other, walk('p2', 3, 4))
  const entry = request(user, walk('p1', 33, 2))
  checkWalk(session, entry)
  const battle = accept(user, entry)
  const gm = session.view('gm')
  assert.equal(gm.mode.id, 'Fight')
  assert.notEqual(session.view(user).entities.p1.actions.find(item => item.name === 'Walk').input.stackable, true)
  assert.deepEqual(gm.turns.order, ids)
  assert.deepEqual(battle.entities.p1.fields, { x: 33, y: 2, steps: 31, energy: 1000, signals: 0 })
  assert.deepEqual(gm.entities.p1.fields, battle.entities.p1.fields)
  reject(other, earlier, 'STALE')
  reject(other, request(other, walk('p2', 3, 4)), 'TURN')
  const next = request(user, walk('p1', 34, 2))
  send(user, signal('p1'))
  reject(user, next, 'STALE')
  const step = request(user, walk('p1', 34, 2))
  checkWalk(session, step)
  const spent = accept(user, step).entities.p1.fields
  assert.deepEqual(spent, { x: 34, y: 2, steps: 32, energy: 999, signals: 1 })
  const saved = decodeSave(encodeSave(build, session.save()), build)
  assert.deepEqual(createSession(build, { state: saved }).view('gm').entities.p1.fields, spent)
  for (const actor of ids) {
    assert.equal(session.view('gm').turns.current, actor)
    assert.equal(session.view(user).entities.p1.fields.energy, 999)
    send(owner(actor), { kind: 'endTurn', actor })
  }
  const second = session.view('gm')
  assert.equal(second.turns.round, 2)
  assert.equal(second.turns.current, 'p1')
  assert.deepEqual(second.entities.p1.fields, { ...spent, energy: 1000 })
  assert.deepEqual(session.view(user).entities.p1.fields, second.entities.p1.fields)
  const restored = createSession(build, { state: decodeSave(encodeSave(build, session.save()), build) })
  assert.deepEqual(restored.view('gm').turns, second.turns)
  assert.deepEqual(restored.save().world, session.save().world)
})

test('Пять путников · с нулём из боя можно уйти шагом или маршрутом, прогноз и сигнал запас не меняют', () => {
  for (const [kind, steps] of [['action', 1], ['route', 3]]) {
    const { session, request, send, accept, reject } = table()
    const user = owner('p1')
    send('gm', { kind: 'mode', mode: 'Fight' })
    send('gm', { kind: 'set', actor: 'p1', field: 'energy', value: 1 })
    const empty = send(user, walk('p1', 3, 2)).entities.p1.fields
    assert.equal(empty.energy, 0)
    reject(user, request(user, walk('p1', 4, 2)), 'RULE')
    send('gm', { kind: 'mode', mode: 'Travel' })
    assert.deepEqual(send(user, signal('p1')).entities.p1.fields, { ...empty, signals: 1 })
    reject(user, request(user, walk('p1', 3, 2)))
    const command = request(user, walk('p1', 3 + steps, 2, kind))
    const before = session.save()
    checkWalk(session, command, steps)
    assert.deepEqual(session.save(), before)
    const arrival = accept(user, command)
    assert.deepEqual(arrival.entities.p1.fields, { ...command.args, steps: 1 + steps, energy: 1000, signals: 1 })
    const after = session.save()
    assert.ok(session.dispatch(user, command).duplicate)
    assert.deepEqual(session.save(), after)
  }
})
