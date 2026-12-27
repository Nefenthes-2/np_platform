import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { createRunnerService } from '../index.js'

async function room(t, campaign, actors) {
  const gm = createRunnerService()
  const guests = actors.map(() => createRunnerService())
  t.after(() => {
    for (const guest of guests) guest.close()
    gm.close()
  })
  const build = buildProject(JSON.parse(readFileSync(new URL('../../../examples/' + campaign + '.json', import.meta.url))))
  const session = createSession(build)
  gm.open(session, build)
  const password = 'Пять путников на переправе'
  const { endpoint } = await gm.host({ host: '127.0.0.1', port: 0, password })
  for (const [i, guest] of guests.entries()) {
    const { me } = await guest.join({ ...endpoint, password, name: 'Путник ' + (i + 1) })
    const reply = await gm.dispatch({ kind: 'assign', actor: actors[i], player: me })
    assert.ok(reply.ok, reply.message)
  }
  async function sync() {
    const revision = session.view('gm').revision
    const end = Date.now() + 5000
    while (guests.some(g => g.status().view?.revision !== revision) && Date.now() < end) await wait(5)
    for (const guest of guests) {
      const { view, me, connection } = guest.status()
      assert.equal(connection, 'client')
      assert.deepEqual(view, JSON.parse(JSON.stringify(session.view(me))))
    }
    return revision
  }
  assert.equal(await sync(), guests.length)
  return { guests, gm, sync }
}

const walk = (actor, x, y, revision, requestId, action = 'Walk') =>
  ({ kind: 'action', actor, action, args: { x, y }, revision, requestId })

test('Travel over TLS: both approved bridge steps land without retry after an intervening broadcast', async t => {
  const { guests: [a, b], sync } = await room(t, 'crossing', ['ira', 'lev'])
  const first = walk('ira', 2, 2, 2, 'left', 'Идти')
  const second = walk('lev', 2, 3, 2, 'right', 'Идти')
  assert.ok((await a.check(first)).ok)
  assert.ok((await b.check(second)).ok)
  assert.ok((await a.dispatch(first)).ok)
  assert.equal(await sync(), 3)
  // The client has seen the update. The original intent still belongs to revision 2.
  assert.ok((await b.check(second)).ok)
  const moved = await b.dispatch(second)
  assert.ok(moved.ok, moved.message)
  assert.equal(await sync(), 4)
  assert.deepEqual(moved.view.entities.lev.position, second.args)
  assert.equal((await b.dispatch(second)).duplicate, true)
  assert.equal((await b.dispatch({ ...second, revision: 4 })).code, 'CONFLICT')
  assert.equal(await sync(), 4)
})

test('Travel over TLS: five clients keep independent views, costs, and one winner per contested cell', async t => {
  const actors = ['p1', 'p2', 'p3', 'p4', 'p5']
  const { guests, gm, sync } = await room(t, 'travel-five', actors)
  assert.equal(guests[0].status().view.entities.p5, undefined)
  const submit = commands => Promise.all(commands.map((cmd, i) => guests[i].dispatch(cmd)))
  async function checkPrices(commands) {
    const results = await Promise.all(commands.map((cmd, i) => guests[i].check(cmd)))
    for (const [i, result] of results.entries()) {
      assert.ok(result.ok, result.message)
      assert.deepEqual(result.costs, [{ id: commands[i].actor, field: 'energy', amount: 1 }])
    }
  }
  const moves = actors.map((id, i) => walk(id, 3, 2 * (i + 1), 5, 'lane-' + id))
  await checkPrices(moves)
  const results = await submit(moves)
  assert.deepEqual(results.map(r => r.ok || r.code), actors.map(() => true))
  assert.equal(await sync(), 10)
  const race = actors.slice(0, 2).map(id => walk(id, 4, 3, 10, 'race-' + id))
  await checkPrices(race)
  const pair = await submit(race)
  const winner = pair.findIndex(r => r.ok)
  assert.notEqual(winner, -1)
  const loser = 1 - winner
  assert.equal(pair[loser].code, 'OCCUPIED')
  assert.equal(await sync(), 11)
  assert.equal((await guests[winner].dispatch(race[winner])).duplicate, true)
  const still = await guests[loser].dispatch({ kind: 'action', action: 'Signal', actor: actors[loser], args: {}, revision: 10 })
  assert.equal(still.code, 'STALE')
  assert.equal(await sync(), 11)
  const { entities } = gm.status().view
  for (const [i, id] of actors.entries()) {
    const count = i === winner ? 2 : 1
    assert.deepEqual(entities[id].position, i === winner ? race[i].args : moves[i].args)
    assert.equal(entities[id].fields.energy, 1000)
    assert.equal(entities[id].fields.steps, count)
    assert.equal(entities[id].fields.signals, 0)
  }
})
