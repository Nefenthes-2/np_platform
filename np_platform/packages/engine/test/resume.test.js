import test from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from '../../../script.js'
import { table } from '../qa/table.js'
import { assign, plaza, walk } from '../qa/frontier.js'

test('Возврат к открытому столу сохраняет мир и права, закрывает старые запросы, пробы и окно Travel', ctx => {
  const t = table(plaza())
  t.send(assign())
  t.send(assign('p2', 'b'))
  const accepted = t.request(walk(3, 2))
  const delayed = t.request(walk(3, 4, 'p2'), 'b')
  const game = t.session
  assert.ok(game.dispatch('a', accepted).ok)
  assert.ok(game.dispatch('a', accepted).duplicate)
  assert.ok(game.check('b', delayed).ok)
  const next = t.request(walk(4, 2))
  const runs = ctx.mock.method(Engine.prototype, 'run')
  assert.ok(game.check('a', next).ok)
  assert.ok(game.check('a', next).ok)
  assert.equal(runs.mock.callCount(), 1)
  const saved = t.save(), before = t.view('gm'), player = t.view()
  const returned = game.resume()
  const { sessionId } = returned
  assert.notEqual(sessionId, before.sessionId)
  assert.deepEqual(returned, { ...before, sessionId })
  assert.deepEqual(t.view(), { ...player, sessionId })
  assert.deepEqual(t.save(), saved)
  for (const [user, command] of [['a', accepted], ['b', delayed], ['a', next]]) {
    assert.equal(game.check(user, command).code, 'SESSION')
    assert.equal(game.dispatch(user, command).code, 'SESSION')
  }
  assert.equal(game.check('b', { ...delayed, sessionId }).code, 'STALE')
  assert.equal(game.dispatch('b', { ...delayed, sessionId }).code, 'STALE')
  assert.ok(game.check('a', { ...next, sessionId }).ok)
  assert.equal(runs.mock.callCount(), 2)
  assert.deepEqual(t.save(), saved)
  const reused = { ...next, sessionId, requestId: accepted.requestId }
  assert.ok(game.dispatch('a', reused).ok)
  assert.ok(game.dispatch('a', reused).duplicate)
  assert.equal(t.view().entities.p1.fields.steps, 2)
  assert.equal(t.view().revision, before.revision + 1)
  t.reopen()
})

test('resume не снимает паузу и сохраняет неподтверждённое назначение, оставшееся после restore', () => {
  const t = table(plaza())
  t.send(assign())
  t.send(assign('p2', 'b'))
  t.session.restore(t.save())
  t.send(assign())
  t.send({ kind: 'pause', paused: true })
  const before = t.save()
  const first = t.session.resume()
  const second = t.session.resume()
  assert.notEqual(second.sessionId, first.sessionId)
  assert.deepEqual(second.pending, ['p2'])
  assert.deepEqual(second.assignments, { p1: 'a', p2: 'b' })
  assert.equal(second.paused, true)
  assert.equal(t.check(walk(3, 2)).code, 'PAUSED')
  second.pending.length = 0
  assert.deepEqual(t.save(), before)
  t.send({ kind: 'pause', paused: false })
  assert.equal(t.check(walk(3, 4, 'p2'), 'b').code, 'CONTROL')
  assert.ok(t.check(walk(3, 2)).ok)
})
