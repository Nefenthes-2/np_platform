import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../desktop/examples.js'
import { buildProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

async function game(name, seed = 175) {
  const build = buildProject(await example(name))
  let session = createSession(build, { seed }), serial = 0
  const view = id => session.view(id)
  function send(user, command, accepted = true) {
    const { sessionId, revision } = view(user)
    const before = !accepted && session.save()
    const result = session.dispatch(user, { sessionId, revision, requestId: ++serial, ...command })
    assert.equal(result.ok, accepted, user + ' / ' + command.kind + ' / ' + (result.message ?? ''))
    if (!accepted) assert.deepEqual(session.save(), before)
    return result.view
  }
  function restore() {
    const saved = session.save()
    session = createSession(build, { state: decodeSave(encodeSave(build, saved), build) })
    return view('gm')
  }
  return { view, send, restore, gm: (cmd, ok) => send('gm', cmd, ok) }
}

const assign = (actor, player) => ({ kind: 'assign', actor, player })
const place = (actor, x, y) => ({ kind: 'place', actor, x, y })
const walk = (actor, x, y) => ({ kind: 'action', actor, action: 'Move.Walk', args: { x, y } })

test('Barfight. Дуэль в зале не лишает игрока права на третьего героя после возвращения в путешествие', async () => {
  const { view, send, gm, restore } = await game('barfight')
  gm({ kind: 'mode', mode: 'Travel' })
  gm(assign('human', 'alfa'))
  gm(assign('bartender', 'beta'))
  gm({ kind: 'pause', paused: true })
  send('alfa', walk('human', 2, 1), false)
  gm(place('goblin', 0, 0), false)
  gm(place('goblin', 1, 1), false)
  gm(place('goblin', 2, 2))
  gm({ kind: 'set', actor: 'goblin', field: 'HP', value: 12 })
  const combat = gm({ kind: 'mode', mode: 'Fight', participants: ['human', 'goblin'] })
  assert.deepEqual(combat.turns.order, ['human', 'goblin'])
  assert.equal(view('beta').entities.bartender.assigned, true)
  assert.equal(view('beta').entities.bartender.controlled, false)
  gm({ kind: 'pause', paused: false })
  send('beta', walk('bartender', 2, 8), false)
  const hit = send('alfa', { kind: 'action', actor: 'human', action: 'Attack.Punch', args: { target: 'goblin' } })
  assert.ok(hit.entities.goblin.fields.HP < 12)
  const loaded = restore()
  assert.deepEqual(loaded.turns, hit.turns)
  assert.equal(loaded.entities.goblin.fields.HP, hit.entities.goblin.fields.HP)
  assert.equal(view('beta').entities.bartender.assigned, false)
  gm(assign('bartender', 'beta'))
  const free = gm({ kind: 'mode', mode: 'Travel' })
  assert.deepEqual(free.turns.participants, ['human', 'goblin', 'bartender'])
  const moving = send('beta', walk('bartender', 2, 8))
  assert.deepEqual(moving.entities.bartender.position, { x: 2, y: 8 })
  send('beta', walk('human', 2, 1), false)
})

test('Пауза на дуэли. Бармен действует по решению ведущего, не присваивая себе ход', async () => {
  const { view, send, gm, restore } = await game('barfight')
  gm({ kind: 'mode', mode: 'Travel' })
  gm(assign('human', 'alfa'))
  gm(assign('bartender', 'beta'))
  const fight = gm({ kind: 'mode', mode: 'Fight', participants: ['human', 'goblin'] })
  const step = walk('bartender', 2, 8)
  gm(step, false)
  const paused = gm({ kind: 'pause', paused: true })
  assert.ok(paused.entities.bartender.actions.some(a => a.name === 'Move.Walk'))
  send('beta', step, false)
  send('alfa', walk('human', 2, 1), false)
  gm({ kind: 'endTurn', actor: 'bartender' }, false)
  const moved = gm(step)
  assert.equal(moved.entities.bartender.fields.AP, 3)
  assert.deepEqual(moved.entities.bartender.position, { x: 2, y: 8 })
  assert.deepEqual(moved.turns, fight.turns)
  gm(walk('bartender', 1, 7), false)
  gm(place('bartender', 3, 1))
  assert.equal(view('gm').entities.bartender.fields.AP, 3)
  const loaded = restore()
  assert.equal(loaded.paused, true)
  assert.deepEqual(loaded.turns, fight.turns)
  assert.deepEqual(loaded.entities.bartender.position, { x: 3, y: 1 })
  assert.equal(loaded.entities.bartender.fields.AP, 3)
  gm(assign('human', 'alfa'))
  gm({ kind: 'pause', paused: false })
  gm(walk('bartender', 4, 1), false)
  const hero = send('alfa', walk('human', 2, 1))
  assert.deepEqual(hero.entities.human.position, { x: 2, y: 1 })
})

test('У тайника. Ведущий делает пометку для себя и показывает результат участникам разведки', async () => {
  const { view, send, gm, restore } = await game('expedition')
  gm(assign('ira', 'alfa'))
  const mark = { kind: 'mark', x: 18, y: 46, text: 'Успех с поправкой на ловкость', shared: false }
  send('alfa', mark, false)
  gm(mark)
  assert.equal(JSON.stringify(view('alfa')).includes(mark.text), false)
  assert.equal(restore().map.marks[0].text, mark.text)
  gm(assign('ira', 'alfa'))
  gm({ ...mark, text: 'Проверили замок', shared: true })
  assert.equal(view('alfa').map.marks[0].text, 'Проверили замок')
  assert.equal(JSON.stringify(view('beta')).includes('Проверили замок'), false)
  gm(place('ira', 32, 47))
  assert.equal(JSON.stringify(view('alfa')).includes('Проверили замок'), false)
  gm({ ...mark, text: '' })
  assert.equal(restore().map.marks, undefined)
})
