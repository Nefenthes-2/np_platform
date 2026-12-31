import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { outpostDrill } from '../desktop/training.js'
import { connectionState, controlState } from '../packages/runner/ui/table-status.js'

const project = await example('outpost')
function controller(t) {
  const game = gameController()
  t.after(() => game.close())
  return game
}

test('Перерыв не замещает партию и не меняет снимок даже при попытке сменить локацию', async t => {
  const game = controller(t)
  game.play(project, { seed: 1 })
  const before = game.download()
  const { view: { sessionId, revision } } = game.table.status()
  const call = (op, payload) => game.exchange('room.' + op, payload, sessionId)
  await call('away', { away: true })
  await call('break', { active: true, text: 'Чай' })
  const paused = game.table.status()
  assert.equal(controlState(paused).code, 'break')
  assert.equal(paused.members.find(m => m.id === paused.me).away, true)
  assert.equal(paused.intermission.text, 'Чай')
  for (const kind of ['excursion', 'replaceTrip', 'returnTrip', 'time', 'endTurn'])
    assert.equal(game.table.dispatch({ kind, actor: 'ira', amount: 1, sessionId, revision }).code, 'INTERMISSION')
  assert.deepEqual(game.download(), before)
  await call('away', { away: false })
  assert.equal(game.table.status().intermission.text, 'Чай')
  await call('break', { active: false })
  assert.equal(controlState(game.table.status()).code, 'turn')
  assert.ok(game.table.dispatch({ kind: 'endTurn', actor: 'ira', sessionId, revision }).ok)
  await assert.rejects(game.exchange('room.break', { active: true }, 'old'), { code: 'SESSION' })
  assert.equal(game.table.status().intermission, null)
})

test('У тренировочного игрока есть свой статус и сигнал, но нет ведущих команд', async t => {
  const game = controller(t)
  const { project: clone, opponent } = outpostDrill(project)
  const initial = await game.train(clone, { seed: 1, opponent })
  const { sessionId, scene, map } = initial.view
  const p = initial.view.entities.ira.position
  const call = (op, payload) => game.exchange('room.' + op, payload, sessionId)
  assert.equal(initial.view.role, 'player')
  assert.equal(controlState(initial).code, 'turn')
  await call('away', { away: true })
  await call('ping', { x: p.x, y: p.y, board: map.board?.id ?? scene })
  await assert.rejects(call('break', { active: true }))
  await assert.rejects(game.exchange('copy.offer', {}, sessionId))
  const now = game.table.status()
  assert.equal(now.members.find(m => m.id === now.me).away, true)
  assert.equal(now.pings[0].from, now.me)
  assert.equal(now.view.revision, initial.view.revision)
  assert.equal(now.view.turns.current, 'ira')
  await call('away', { away: false })
  assert.ok((await game.table.dispatch({ kind: 'endTurn', actor: 'ira' })).ok)
})

test('Состояние связи не показывает данные прежнего стола, сетевой адрес и технические причины', () => {
  const status = { connection: 'disconnected', message: 'SECRET', endpoint: 'endpoint', view: {
    role: 'player', entities: { id: { label: 'hidden', controlled: true } } } }
  assert.deepEqual(controlState(status), { code: 'offline', heroes: [] })
  for (const link of ['closed', 'retry', 'lost']) {
    const [code, ...details] = connectionState(status, link)
    assert.equal(code, link)
    assert.doesNotMatch(details.join(' '), /SECRET|endpoint|hidden/)
  }
  assert.equal(connectionState({ connection: 'client', view: {} }, 'back')[0], 'live')
})

test('Назначение, текущий режим, паузы и пропуск чужого хода объяснены независимо', () => {
  const hero = { id: 'hero', label: 'Один', controlled: false, assigned: false, actions: [] }
  const view = { role: 'player', entities: { hero }, turns: { mode: 'turns', current: null } }
  const state = { view, connection: 'client' }
  const reason = () => controlState(state).code
  assert.equal(reason(), 'unassigned')
  state.requested = 'hero'
  assert.equal(reason(), 'requested')
  hero.assigned = true
  assert.equal(reason(), 'outside')
  hero.controlled = true
  assert.equal(reason(), 'waiting')
  view.turns.current = 'hero'
  assert.equal(reason(), 'turn')
  view.paused = true
  assert.equal(reason(), 'paused')
  state.intermission = { text: 'Чай' }
  assert.equal(reason(), 'break')
  state.intermission = null
  view.paused = false
  view.turns.mode = 'free'
  assert.equal(reason(), 'restricted')
  hero.actions.push({ name: 'Шаг' })
  assert.equal(reason(), 'free')
})
