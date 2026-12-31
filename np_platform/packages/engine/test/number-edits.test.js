import test from 'node:test'
import assert from 'node:assert/strict'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'

function fieldTable() {
  const source = expedition()
  const actor = source.rules.types.Техник
  actor.fields.баланс = { default: 3, min: -10, max: 'self.предел' }
  actor.fields.предел = 20
  source.campaign.entities.lev.fields.баланс = 7
  source.campaign.entities.lev.fields.предел = 10
  return table(source)
}
const set = (expression, field = 'баланс') => ({ kind: 'set', actor: 'ira', field, expression })
const both = (expression, field = 'баланс') => ({ kind: 'batch', op: 'set', actors: ['ira', 'lev'], field, expression })
const values = (t, field = 'баланс') => ['ira', 'lev'].map(id => t.view('gm').entities[id].fields[field])

test('A numeric edit is evaluated once, only for the GM, with explicit negative literals', () => {
  const t = fieldTable()
  const cmd = set('+5')
  const before = t.save()
  assert.equal(t.check(cmd, 'gm').ok, true)
  assert.deepEqual(t.save(), before)
  assert.equal(t.deny(cmd, 'guest').code, 'FORBIDDEN')
  const request = t.request(cmd, 'gm')
  assert.equal(t.session.dispatch('gm', request).ok, true)
  assert.equal(t.session.dispatch('gm', request).duplicate, true)
  assert.deepEqual(values(t), [8, 7])
  t.send(set('-7'))
  assert.deepEqual(values(t), [1, 7])
  t.send(set('=-7'))
  t.send(set('/2'))
  t.reopen()
  assert.deepEqual(values(t), [-3.5, 7])
  t.deny(set('/0'))
  t.deny(set('x+1'))
  t.deny(set('2', 'x'))
  t.deny({ ...cmd, value: 10 })
  t.deny(set(7))
  t.deny(set('3'.repeat(129)))
  t.deny(set('+1', 'обзор'))
  t.send(set('3', 'обзор'))
  assert.deepEqual(values(t, 'обзор'), [3, null])
})

test('All values use their own starting points and limits and commit or roll back together', () => {
  const t = fieldTable()
  const original = t.save()
  for (const cmd of [both('*2'), both('/0'), both('-20'), both('100'), both('1/2'),
    both('3', 'x'), both('3', 'y'), both('-1','обзор'), { ...both('+1'), op: 'hide' }]) {
    assert.equal(t.check(cmd, 'gm').ok, false)
    t.deny(cmd)
  }
  assert.deepEqual(t.save(), original)
  const cmd = both('+3')
  t.deny(cmd, 'guest')
  assert.equal(t.check(cmd, 'gm').ok, true)
  assert.deepEqual(t.save(), original)
  t.send(cmd)
  assert.deepEqual(values(t), [6, 10])
  t.send({ kind: 'undoBrush' })
  assert.deepEqual(values(t), [3, 7])
  t.send(both('*1,25'))
  t.reopen()
  assert.deepEqual(values(t), [3.75, 8.75])
})
