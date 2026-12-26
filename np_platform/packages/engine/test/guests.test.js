import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createRunnerService } from '../../runner/index.js'
import { readProject, buildProject } from '../../project/index.js'
import { createSession } from '../index.js'

const crossing = fileURLToPath(new URL('../../../examples/crossing.json', import.meta.url))
const shot = actor => ({ kind: 'action', action: 'Бросок', actor, args: { цель: 'goblin' } })
const route = (actor, action, x, y) => ({ kind: 'route', action, actor, args: { x, y } })

test('Мост через TLS — два гостя, бой до снятия щита и выход на нуле сил', async t => {
  const build = buildProject(await readProject(crossing))
  const gm = createRunnerService(), ira = createRunnerService(), lev = createRunnerService()
  t.after(() => { ira.close(); lev.close(); gm.close() })
  const password = randomUUID()
  gm.open(createSession(build, { seed: 175 }), build)
  const { endpoint } = await gm.host({ host: '127.0.0.1', port: 0, password })
  const one = await ira.join({ ...endpoint, name: 'Ирина', password })
  const two = await lev.join({ ...endpoint, name: 'Леонид', password })
  assert.equal(one.view.description, build.description)
  assert.deepEqual(one.view.modes, [])

  async function send(client, command) {
    const response = await client.dispatch(command)
    assert.equal(response.ok, true, response.message)
    const current = gm.status().view
    for (const guest of [ira, lev]) {
      const until = Date.now() + 5000
      while (guest.status().view?.revision !== current.revision) {
        if (Date.now() >= until) assert.fail('Клиент не получил актуальную версию')
        await delay(10)
      }
      const view = guest.status().view
      assert.equal(view.mode.id, current.mode.id)
      assert.deepEqual(view.turns, current.turns)
      assert.doesNotMatch(JSON.stringify(view), /мельницы|секрет|enterWhen|exitWhen|zones|receipts|seed|assignments/)
    }
    return current
  }
  await send(gm, { kind: 'assign', actor: 'ira', player: one.me })
  await send(gm, { kind: 'assign', actor: 'lev', player: two.me })
  const batched = await ira.check({ kind: 'cells', actor: 'ira', action: 'Идти' })
  assert.ok(batched.cells.some(cell => cell.x === 2 && cell.y === 2))
  const go = route('ira', 'Идти', 5, 2)
  const preview = await ira.check(go)
  assert.equal(preview.revision, batched.revision)
  assert.deepEqual(preview.path, [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }])
  const fight = await send(ira, go)
  assert.equal(fight.turns.current, 'ira')
  assert.equal(fight.mode.id, 'Fight')
  assert.deepEqual(fight.entities.ira.position, { x: 4, y: 2 })
  await send(ira, shot('ira'))
  await send(ira, shot('ira'))
  const journal = lev.status().view.journal
  assert.deepEqual(journal.at(-1).changes.find(change => change.id === 'goblin'),
    { id: 'goblin', field: 'щит', before: 4, after: 2 })
  assert.deepEqual(journal.at(-2).changes.find(change => change.id === 'goblin'),
    { id: 'goblin', field: 'щит', before: 6, after: 4 })
  assert.deepEqual(ira.status().view.modes, [])
  const before = gm.save()
  const denied = await ira.dispatch({ kind: 'mode', mode: 'Travel', actor: 'ira' })
  assert.equal(denied.code, 'FORBIDDEN')
  assert.equal((await lev.dispatch({ kind: 'mode', mode: 'Travel', actor: 'lev' })).code, 'TURN')
  assert.deepEqual(gm.save(), before)
  assert.equal(before.world.entities.ira.fields.силы, 0)
  const next = await send(ira, { kind: 'endTurn', actor: 'ira' })
  assert.equal(next.turns.current, 'lev')
  await send(lev, route('lev', 'Манёвр', 3, 3))
  const last = await send(lev, shot('lev'))
  assert.equal(last.entities.lev.fields.силы, 0)
  assert.equal(last.entities.goblin.fields.щит, 0)
  assert.deepEqual(lev.status().view.modes.map(m => m.id), ['Travel'])
  await send(lev, { kind: 'mode', mode: 'Travel', actor: 'lev' })
  const crossed = await send(lev, route('lev', 'Идти', 8, 2))
  assert.equal(crossed.mode.id, 'Travel')
  assert.deepEqual(crossed.entities.lev.position, { x: 8, y: 2 })
  assert.ok(!lev.status().view.modes.some(m => m.id === 'Fight'))
  assert.equal((await lev.dispatch({ kind: 'mode', mode: 'Fight', actor: 'lev' })).code, 'FORBIDDEN')
  const victory = await send(lev, { kind: 'action', actor: 'lev', action: 'Зажечь', args: { цель: 'panel' } })
  assert.equal(victory.entities.panel.fields.горит, true)
  const restored = createSession(build, { state: gm.save() })
  assert.deepEqual(restored.view('gm').turns, victory.turns)
  assert.equal(restored.view('gm').mode.id, 'Travel')
  assert.equal(restored.view('gm').entities.panel.fields.горит, true)
})
