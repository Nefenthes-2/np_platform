import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'

const view = game => game.table.status().view
const preview = (game, player, revision = view(game).revision, sessionId = view(game).sessionId) =>
  game.exchange('player.view', { player, revision }, sessionId).then(result => result.view)
const game = t => {
  const instance = gameController()
  t.after(() => instance.close())
  return instance
}
async function play(owner, command) {
  const result = await owner.table.dispatch(command)
  assert.ok(result.ok, result.message)
}

async function current(client, owner, role = 'player') {
  const until = Date.now() + 8000
  for (;;) {
    const received = view(client)
    if (received?.role === role && received?.revision === view(owner).revision &&
        received?.sessionId === view(owner).sessionId) return received
    if (Date.now() > until) assert.fail('Изменения стола не пришли')
    await wait(10)
  }
}

test('Вид игрока за одним экраном. Только назначенное место или зритель, игровое состояние не изменяется', async t => {
  const owner = game(t)
  const source = await example('loot')
  owner.play(source)
  await play(owner, { kind: 'assign', actor: 'ira', player: 'local:Лена' })
  const before = owner.download()
  const personal = await preview(owner, 'local:Лена')
  assert.equal(personal.role, 'player')
  assert.ok(personal.entities.ira.controlled)
  assert.ok(!personal.entities.lev.controlled)
  for (const key of ['worldTools', 'pending', 'assignments', 'parameters']) assert.ok(!(key in personal))
  const guest = await preview(owner, null)
  assert.equal(guest.role, 'player')
  assert.ok(!Object.values(guest.entities).some(entity => entity.controlled))
  for (const id of ['local:Другое имя', 'gm', 'ira', undefined, { gm: true }, '']) {
    await assert.rejects(preview(owner, id))
  }
  await assert.rejects(preview(owner, null, view(owner).revision - 1))
  assert.ok(before.equals(owner.download()))
  const old = view(owner)
  owner.recover(source, before)
  assert.deepEqual(view(owner).pending, ['ira'])
  await assert.rejects(preview(owner, 'local:Лена'))
  await assert.rejects(preview(owner, null, old.revision, old.sessionId))
})

test('По TLS хост и переданный ведущий получают ровно представление игрока с туманом', { timeout: 30000 }, async t => {
  const host = game(t), leader = game(t), player = game(t)
  host.play(await example('farhex'))
  const password = randomUUID()
  const { endpoint } = await host.table.host({ host: '127.0.0.1', port: 0, password })
  const a = await leader.table.join({ ...endpoint, name: 'Аня', password })
  const b = await player.table.join({ ...endpoint, name: 'Борис', password })
  await play(host, { kind: 'assign', actor: 'ada', player: b.me })
  const actual = await current(player, host)
  assert.ok(actual.map.fog.rows.some(row => row.includes('0')))
  assert.ok(actual.entities.ada.controlled)
  const before = host.download()
  assert.deepEqual(await preview(host, b.me), actual)
  assert.deepEqual(await preview(host, null), await current(leader, host))
  assert.ok(before.equals(host.download()))
  await assert.rejects(preview(player, b.me))
  await assert.rejects(preview(leader, b.me))
  await assert.rejects(preview(host, randomUUID()))
  await play(host, { kind: 'delegate', player: a.me })
  await current(leader, host, 'gm')
  await assert.rejects(preview(host, b.me))
  await assert.rejects(preview(leader, a.me))
  assert.deepEqual(await preview(leader, b.me), await current(player, host))
  assert.deepEqual(await preview(leader, host.table.status().me), JSON.parse(JSON.stringify(view(host))))
  await player.close()
  for (let i = 0; i < 100 && host.table.status().members.some(m => m.id === b.me && m.online); i++) await wait(20)
  await assert.rejects(preview(leader, b.me))
  await play(host, { kind: 'delegate', player: host.table.status().me })
  await current(leader, host)
  await assert.rejects(preview(leader, null))
  assert.deepEqual(await preview(host, a.me), view(leader))
})
