import test from 'node:test'
import assert from 'node:assert/strict'
import { approach, cueHistory, turnPreference } from '../ui/next-turn.js'

function game() {
  return { view: {
    sessionId: 'desk', role: 'player', nextTurn: 'me', mode: { id: 'battle' },
    turns: { current: 'one', mode: 'turns', round: 1, order: ['one', 'me', 'two'] },
    entities: { one: { id: 'one' }, me: { id: 'me', controlled: true }, two: { id: 'two', controlled: true } },
  } }
}

test('A visible server hint is necessary and is delivered once per approach, across refreshes', () => {
  const data = new Map()
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
  const once = cueHistory(storage)
  const status = game()
  assert.equal(once(approach(status).ticket), true)
  status.view.revision = 42
  assert.equal(once(approach(status).ticket), false)
  assert.equal(cueHistory(storage)(approach(status).ticket), false)
  status.view.nextTurn = 'two'
  assert.equal(once(approach(status).ticket), true)
  status.view.turns.round++
  assert.equal(once(approach(status).ticket), true)
  delete status.view.nextTurn
  assert.equal(approach(status), undefined)
})

test('Starting another battle with the same leader and order starts a new approach', () => {
  const data = new Map()
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key) }
  const fresh = cueHistory(storage)
  const { ticket } = approach(game())
  assert.equal(fresh(ticket), true)
  assert.equal(fresh(ticket), false)
  fresh(null)
  assert.equal(data.size, 0)
  assert.equal(cueHistory(storage)(ticket), true)
  assert.equal(fresh(ticket), true)
  assert.equal(fresh(ticket), false)
})

test('No cues for hidden, uncontrolled, free, finished or GM turns', () => {
  const status = game()
  for (const change of [v => { v.entities.one.anonymous = true }, v => { delete v.entities.one },
    v => { v.turns.current = null }, v => { v.entities.me.controlled = false },
    v => { v.role = 'gm' }, v => { v.turns.mode = 'free' }, v => { v.turns.current = 'two' }]) {
    const next = structuredClone(status)
    change(next.view)
    assert.equal(approach(next), undefined)
  }
  assert.equal(approach({ ...status, practiceResult: {} }), undefined)
  assert.equal(approach({ view: null }), undefined)
  assert.equal(turnPreference('profile', { getItem: () => 'off' }), false)
  assert.equal(turnPreference('profile', { getItem: () => null }), true)
  assert.equal(turnPreference('profile', { getItem() { throw Error() } }), true)
})
