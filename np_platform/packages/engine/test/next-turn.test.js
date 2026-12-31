import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { table } from '../qa/table.js'

function game(groups) {
  const source = JSON.parse(readFileSync(new URL('../../../examples/travel-five.json', import.meta.url)))
  const { scene } = source.campaign
  delete scene.map.fog
  scene.mode = 'Fight'
  if (groups) scene.modes.Fight.teams = [
    { label: 'South', members: ['p3', 'p2', 'p1'] },
    { label: 'North', members: ['p4', 'p5'] },
  ]
  scene.modes.Fight.to = ['Travel']
  return table(source)
}

for (const groups of [false, true]) {
  test('The next-turn hint is only for the real next seat · ' + (groups ? 'teams' : 'ordinary turns'), () => {
    const t = game(groups)
    const [first, second, third, fourth] = t.view('gm').turns.order
    t.send({ kind: 'assign', actor: second, player: 'a' })
    t.send({ kind: 'assign', actor: third, player: 'b' })
    t.send({ kind: 'assign', actor: fourth, player: 'b' })
    assert.equal(t.view('a').nextTurn, second)
    for (const seat of ['b', 'gm', 'observer']) assert.equal(t.view(seat).nextTurn, undefined)
    const hide = (actor, hidden) => t.send({ kind: 'hide', actor, hidden })
    hide(first, true)
    assert.equal(t.view().turns.current, null)
    assert.equal(t.view().nextTurn, undefined)
    hide(first, false)
    hide(second, true)
    assert.equal(t.view('b').turns.order[1], third)
    assert.equal(t.view('b').nextTurn, undefined)
    hide(second, false)
    t.send({ kind: 'endTurn', actor: first })
    assert.equal(t.view('b').nextTurn, third)
    t.send({ kind: 'endTurn', actor: second })
    assert.equal(t.view('b').nextTurn, undefined)
    t.send({ kind: 'mode', mode: 'Travel' })
    assert.equal(t.view('b').nextTurn, undefined)
    assert.equal(Object.hasOwn(t.save(), 'nextTurn'), false)
  })
}

test('A handover between teams and the round boundary use the actual successor', () => {
  const t = game(true)
  const [first, , , fourth, last] = t.view('gm').turns.order
  t.send({ kind: 'assign', actor: first, player: 'a' })
  t.send({ kind: 'assign', actor: last, player: 'b' })
  t.send({ kind: 'endTeam', actor: first })
  assert.equal(t.view('b').turns.current, fourth)
  assert.equal(t.view('b').nextTurn, last)
  t.send({ kind: 'endTurn', actor: fourth })
  assert.equal(t.view('a').nextTurn, first)
  t.send({ kind: 'endTurn', actor: last })
  assert.equal(t.view('a').nextTurn, undefined)
})
