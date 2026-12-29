import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { quickResult, quickSession } from '../quick-test.js'

const action = (action, args = {}) => ({ kind: 'action', action, args })
const end = { kind: 'endTurn' }
const route = (action, x, y) => ({ kind: 'route', action, args: { x, y } })

async function trial(key) {
  const source = await example(key)
  const working = structuredClone(source)
  const engine = createSession(buildProject(working), { seed: 1 })
  const commands = []
  const game = quickSession(engine.view('gm'), command => {
    commands.push(command)
    if (!command) return
    assert.equal(Object.hasOwn(command, 'requestId'), false)
    const { sessionId, revision } = engine.view('gm')
    assert.equal(command.sessionId, sessionId)
    assert.equal(command.revision, revision)
    return engine.dispatch('gm', { ...command, requestId: commands.length })
  })
  async function send(command, code) {
    const before = game.view
    const reply = await game.send(command)
    assert.equal(reply.ok, !code, reply.message)
    assert.equal(reply.code, code)
    assert.equal(game.view.revision, before.revision + (code ? 0 : 1))
    assert.deepEqual(game.view, engine.view('gm'))
    assert.deepEqual(working, source)
    return quickResult(before, reply).join('\n')
  }
  return { game, send, commands, source }
}

test('F5 · the bridge owns request IDs. Refusal, grant transfer and turn handoff use the live GM projection', async () => {
  const { game, send, source, commands } = await trial('lighthouse')
  assert.equal(game.actor.id, 'ira')
  assert.match(await send(action('Шаг', { x: 3, y: 0 }), 'WHEN'), /WHEN/)
  assert.match(await send(action('Шаг', { x: 1, y: 1 })), /Силы 4 → 2/)
  await send(action('Шаг', { x: 2, y: 1 }))
  assert.match(await send(action('Передать', { target: 'lev' })), /ira → lev/)
  assert.deepEqual(game.actor.actions.map(a => a.name), ['Шаг'])
  game.select('lev')
  await send(end, 'TURN')
  game.select('ira')
  await send(end)
  assert.equal(game.actor.id, 'lev')
  assert.equal(game.actor.actions.find(a => a.name === 'Настроить').via.source, 'key')
  assert.deepEqual(commands.map(c => c.revision), [0, 0, 1, 2, 3, 3])
  const reopened = createSession(buildProject(source)).view('gm')
  assert.equal(reopened.turns.current, 'ira')
  assert.deepEqual(reopened.entities.ira.position, { x: 0, y: 1 })
  assert.notEqual(game.view.sessionId, reopened.sessionId)
})

test('F5 · free movement follows the selected character, then the first combatant at the zone', async () => {
  const { game, send } = await trial('crossing')
  assert.equal(game.view.turns.current, null)
  game.select('lev')
  await send(action('Идти', { x: 2, y: 3 }))
  assert.equal(game.actor.id, 'lev')
  const result = await send(route('Идти', 4, 3))
  assert.match(result, /Лев · x 2 → 4/)
  assert.doesNotMatch(result, /силы/i)
  assert.equal(game.actor.id, 'ira')
  assert.equal(game.view.mode.id, 'Fight')
  await send(end)
  assert.equal(game.actor.id, 'lev')
})

test('F5 · map, turn, presence and action changes follow a live square to hex transition', async () => {
  const { game, send } = await trial('tidegate')
  assert.equal(game.view.map.board.id, 'river')
  await send(route('Идти', 20, 8))
  await send(action('Войти'))
  assert.equal(game.view.map.grid, 'hex')
  assert.equal(game.view.map.board.id, 'court')
  assert.equal(game.actor.id, 'ira')
  await send(route('Манёвр', 5, 4))
  const shoot = action('Выстрел', { цель: 'watch' })
  await send(shoot)
  assert.equal(game.view.entities.watch.fields.печать, 3)
  await send(end)
  assert.equal(game.actor.id, 'lev')
  await send(route('Манёвр', 5, 5))
  await send(shoot)
  assert.equal(game.view.entities.watch.position, undefined)
  await send(action('Выйти'))
  assert.equal(game.view.map.board.id, 'river')
  assert.equal(game.view.map.grid, undefined)
  assert.equal(game.view.turns.current, null)
})

test('F5 · selected targets keep their order and the latest report includes both hits', async () => {
  const { send, commands } = await trial('outpost')
  const result = await send(action('Залп', { цели: ['thrower', 'scout'] }))
  assert.deepEqual(commands[0].args.цели, ['thrower', 'scout'])
  assert.match(result, /Разведчик.*8 → 5/)
  assert.match(result, /Метатель.*9 → 6/)
  assert.doesNotMatch(await send(end), /Залп/)
})

test('F5 · a scene without a map supports grants and isolated field edits', async () => {
  const { game, send } = await trial('workshop')
  assert.equal(game.view.map, null)
  assert.match(await send(action('Работа.Показать')), /Уровень 20/)
  assert.match(await send({ kind: 'set', field: 'энергия', value: 1 }), /энергия 2 → 1/)
  game.select('б')
  assert.equal(game.actor.id, 'б')
  assert.equal(game.view.entities.а.fields.энергия, 1)
})

test('F5 · the same actor can begin a new round. Team order comes from Engine', async () => {
  const arena = await trial('arena')
  assert.match(await arena.send(end), /Промах/)
  assert.equal(arena.game.actor.id, 'ira')
  assert.equal(arena.game.view.turns.round, 2)
  const team = await trial('relay')
  for (const id of ['lev', 'nina', 'boris', 'ira']) {
    await team.send(end)
    assert.equal(team.game.actor.id, id)
  }
  assert.equal(team.game.view.turns.round, 2)
})

test('F5 · one outstanding request, close once and ignore a late reply', async () => {
  const engine = createSession(buildProject(await example('lighthouse')))
  const initial = engine.view('gm')
  let resolve
  const calls = []
  const pending = quickSession(initial, command => {
    calls.push(command)
    if (command) return new Promise(done => { resolve = () => done(engine.dispatch('gm', { ...command, requestId: 1 })) })
  })
  const reply = pending.send(end)
  pending.select('lev')
  assert.equal(pending.actor.id, 'ira')
  assert.equal(await pending.send(end), undefined)
  await pending.close()
  await pending.close()
  resolve()
  assert.equal(await reply, undefined)
  assert.equal(pending.view, initial)
  assert.equal(engine.view('gm').turns.current, 'lev')
  assert.deepEqual(calls, [{ ...end, sessionId: initial.sessionId, revision: 0, actor: 'ira' }, null])
})

test('F5 · a rejected bridge call or a response from another trial cannot replace this session', async () => {
  const build = buildProject(await example('lighthouse'))
  const local = createSession(build), other = createSession(build)
  const initial = local.view('gm')
  let request = 0
  const game = quickSession(initial, async cmd => {
    request++
    if (request === 1) throw Error('Нет ответа')
    if (request === 2) return { ok: true, view: other.view('gm') }
    return local.dispatch('gm', { ...cmd, requestId: request })
  })
  await assert.rejects(game.send(end), /Нет ответа/)
  await assert.rejects(game.send(end), /проба уже закрыта/)
  assert.equal(game.view, initial)
  assert.equal(game.busy, false)
  assert.ok((await game.send(end)).ok)
  assert.equal(game.actor.id, 'lev')
  assert.equal(other.view('gm').revision, 0)
})
