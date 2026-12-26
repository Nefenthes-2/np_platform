import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject } from '../../project/index.js'
import { guests } from '../qa/guests.js'

const move = (actor, x, y, kind = 'action') => ({ kind, actor, action: 'Идти', args: { x, y } })

test('Два гостя TLS с одной ревизии. Независимые шаги, повтор, общий финиш и вход в бой через напарника', async t => {
  const source = JSON.parse(readFileSync(new URL('../../../examples/crossing.json', import.meta.url)))
  const { a, b, gm, one, two, send } = await guests(t, buildProject(source))
  await send(gm, { kind: 'assign', actor: 'ira', player: one.me })
  await send(gm, { kind: 'assign', actor: 'lev', player: two.me })
  const { sessionId, revision } = a.status().view
  assert.equal(revision, 2)
  const first = { ...move('ira', 2, 2), revision, sessionId, requestId: 'A1' }
  const second = { ...move('lev', 2, 3), revision, sessionId, requestId: 'B1' }
  const replies = await Promise.all([a.dispatch(first), b.dispatch(second)])
  assert.ok(replies.every(answer => answer.ok))
  const duplicate = await send(b, second)
  assert.equal(duplicate.duplicate, true)
  assert.deepEqual(gm.save().journal.map(entry => entry.command.revision), [0, 1, 2, 3])
  for (const guest of [a, b]) {
    const view = guest.status().view
    assert.equal(view.revision, 4)
    assert.deepEqual(view.entities.ira.position, first.args)
    assert.deepEqual(view.entities.lev.position, second.args)
  }

  const goal = { ...move('lev', 3, 2, 'route'), revision: 4, sessionId, requestId: 'B2' }
  assert.equal((await b.check(goal)).revision, 4)
  await send(a, move('ira', 3, 2))
  const before = gm.save()
  assert.equal((await b.check(goal)).code, 'OCCUPIED')
  assert.equal((await b.dispatch(goal)).code, 'OCCUPIED')
  assert.deepEqual(gm.save(), before)

  await send(a, move('ira', 3, 3))
  const last = move('lev', 4, 3, 'route')
  assert.deepEqual((await b.check(last)).path, [{ x: 3, y: 3 }, { x: 4, y: 3 }])
  await send(b, last)
  for (const guest of [a, b]) {
    const view = guest.status().view
    assert.equal(view.revision, 7)
    assert.equal(view.mode.id, 'Fight')
    assert.deepEqual(view.entities.ira.position, { x: 3, y: 3 })
    assert.deepEqual(view.entities.lev.position, last.args)
    assert.deepEqual(view.journal.map(entry => entry.travel), [true, true, true, true, undefined])
    assert.doesNotMatch(JSON.stringify(view.journal), /motion|path|command|receipts|seed|секрет|мельницы/)
  }
})
