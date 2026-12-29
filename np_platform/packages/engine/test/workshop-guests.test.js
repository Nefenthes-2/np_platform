import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createRunnerService } from '../../runner/index.js'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'

test('Пустой стол и два игрока по TLS. Живая смена листов сохраняет подтверждённые места, обычная загрузка закрывает их', async t => {
  const gm = createRunnerService(), a = createRunnerService(), b = createRunnerService()
  t.after(() => { a.close(); b.close(); gm.close() })
  const p = {
    format: 1, id: 'watch', name: 'На разведку', version: '1.0', rules: { types: {}, grid: 'both' },
    campaign: { entities: {}, scene: { id: 'field', mode: 'free', participants: [] } },
  }
  let build = buildProject(p), game = createSession(build, { seed: 33 })
  gm.open(game, build)
  const password = randomUUID()
  const { endpoint } = await gm.host({ host: '127.0.0.1', port: 0, password })
  const one = await a.join({ ...endpoint, name: 'Первый', password })
  const two = await b.join({ ...endpoint, name: 'Второй', password })
  assert.deepEqual(one.view.entities, {})
  assert.deepEqual(two.view.roster, [])

  async function sync() {
    const current = gm.status().view
    for (const [peer, id] of [[a, one.me], [b, two.me]]) {
      const until = Date.now() + 5000
      while (true) {
        const { connection, view, me } = peer.status()
        assert.equal(connection, 'client')
        assert.equal(me, id)
        if (view.sessionId === current.sessionId && view.revision === current.revision) {
          assert.doesNotMatch(JSON.stringify(view), /Секретный склад|treasure|assignments|rosterJoins|receipts|pending|worldTools/)
          break
        }
        if (Date.now() > until) assert.fail('Изменения не дошли до игрока')
        await delay(10)
      }
    }
  }

  async function apply(options) {
    const to = buildProject(p)
    const previous = gm.status().view
    const { session } = game.workshop(build, to, options)
    gm.replace(session, to, () => {
      game = session
      build = to
    }, { notice: 'Листы обновлены' })
    assert.notEqual(gm.status().view.sessionId, previous.sessionId)
    assert.equal(gm.status().view.revision, previous.revision)
    await sync()
  }

  assert.ok(gm.dispatch({ kind: 'time', amount: 2 }).ok)
  p.rules.types.NPBlank = { fields: {} }
  const { entities, scene } = p.campaign
  entities.ira = { type: 'NPBlank' }
  entities.lev = { type: 'NPBlank' }
  scene.participants = ['ira', 'lev']
  await apply()
  assert.ok(gm.dispatch({ kind: 'assign', actor: 'ira', player: one.me }).ok)
  assert.ok(gm.dispatch({ kind: 'assign', actor: 'lev', player: two.me }).ok)
  await sync()
  const original = a.status().view
  assert.equal(original.entities.ira.controlled, true)
  p.rules.types.Следопыт = {
    fields: { x: 0, y: 0, находки: 0, счёт: { type: 'Number', calc: 'self.находки * 2' } },
    actions: { Осмотреть: { do: ['self.находки += 1'] } },
  }
  entities.ira = { type: 'Следопыт' }
  entities.lev = { type: 'Следопыт', fields: { x: 5 } }
  entities.treasure = { type: 'Следопыт', fields: { x: 1 } }
  p.campaign.ui = { entities: { treasure: { label: 'Секретный склад' } } }
  scene.hidden = ['treasure']
  scene.map = { grid: 'hex', x: 'x', y: 'y', terrain: [[1, 1, 1, 1, 1, 1]],
    pieces: ['ira', 'lev', 'treasure'], fog: { radius: 1 } }
  await apply({ replace: ['ira', 'lev'] })
  assert.equal(gm.status().view.entities.treasure.label, 'Секретный склад')
  assert.deepEqual(gm.status().view.pending, [])
  assert.equal(a.status().view.map.grid, 'hex')
  assert.equal(a.status().view.map.fog.rows[0], '220000')
  assert.equal(b.status().view.map.fog.rows[0], '000022')
  assert.deepEqual(Object.keys(a.status().view.entities), ['ira'])
  assert.deepEqual(Object.keys(b.status().view.entities), ['lev'])
  const act = { kind: 'action', actor: 'ira', action: 'Осмотреть' }
  const untouched = gm.save()
  const late = await a.dispatch({ ...act, sessionId: original.sessionId, revision: original.revision })
  assert.equal(late.ok, false)
  assert.equal((await b.dispatch(act)).ok, false)
  assert.equal((await a.dispatch({ kind: 'workshop', replace: ['lev'] })).ok, false)
  assert.deepEqual(gm.save(), untouched)
  assert.ok((await a.dispatch(act)).ok)
  await sync()
  assert.equal(a.status().view.entities.ira.fields.счёт, 2)
  p.rules.types.Следопыт.fields.счёт.calc = 'self.находки * 3'
  await apply()
  assert.equal(a.status().view.entities.ira.fields.счёт, 3)
  assert.equal(b.status().view.journal.length, 0)
  assert.ok((await b.dispatch({ ...act, actor: 'lev' })).ok)
  await sync()
  const bytes = encodeSave(build, gm.save())
  const disk = createSession(build, { state: decodeSave(bytes, build) })
  gm.replace(disk, build, () => { game = disk })
  await sync()
  assert.deepEqual(gm.status().view.pending, ['ira', 'lev'])
  assert.deepEqual(a.status().view.entities, {})
  assert.deepEqual(b.status().view.entities, {})
  assert.equal((await a.dispatch(act)).ok, false)
  assert.ok(gm.dispatch({ kind: 'assign', actor: 'ira', player: one.me }).ok)
  await sync()
  assert.equal(a.status().view.entities.ira.fields.счёт, 3)
  assert.deepEqual(b.status().view.entities, {})
  assert.ok((await a.dispatch(act)).ok)
  await sync()
  assert.equal(a.status().view.entities.ira.fields.счёт, 6)
})
