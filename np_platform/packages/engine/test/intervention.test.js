import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { ship } from '../qa/atlas.js'
import { guests } from '../qa/guests.js'
import { table } from '../qa/table.js'

const pause = paused => ({ kind: 'pause', paused })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const end = actor => ({ kind: 'endTurn', actor })
const act = (actor, action, args = {}) => ({ kind: 'action', actor, action, args })
const go = (actor, x, y, kind = 'route') => ({ ...act(actor, 'Шаг', { x, y }), kind })
const hints = actor => ({ kind: 'cells', actor, action: 'Шаг' })
const place = (actor, x, y) => ({ kind: 'place', actor, x, y })

function devices() {
  const source = ship()
  const { Щит } = source.rules.types
  Щит.fields.заряд = { default: 3, min: 0 }
  Щит.actions = {
    Шаг: {
      params: { x: 'Number', y: 'Number' }, when: 'рядом(self, x, y)',
      cost: { заряд: 1 }, do: ['self.x = x', 'self.y = y'],
    },
    Рычаг: { when: 'self.готовность < 2', cost: { заряд: 1 }, do: ['self.готовность += 1'] },
    Ремонт: { do: ['self.заряд = 3'] },
  }
  const { Fight } = source.campaign.scene.modes
  Fight.actions = ['Рычаг', 'Шаг', 'Метка', 'Спуск', 'Подъём']
  Fight.movement = ['Шаг']
  return source
}

test('Ведущий на паузе действует вне состава с ценой, условиями, границами и ограничением режима', () => {
  const t = table(devices())
  const lever = act('panel', 'Рычаг')
  const fight = t.send({ kind: 'mode', mode: 'Fight' })
  assert.equal(fight.turns.current, 'lev')
  assert.equal(fight.entities.panel.controlled, false)
  assert.deepEqual(fight.entities.panel.actions, [])
  assert.equal(t.deny(lever).code, 'CONTROL')
  const paused = t.send(pause(true))
  assert.equal(paused.entities.panel.controlled, true)
  assert.deepEqual(paused.entities.panel.actions.map(a => a.name), ['Шаг', 'Рычаг'])
  assert.deepEqual(paused.entities.crate.actions, [])
  assert.equal(t.deny(act('panel', 'Ремонт')).code, 'ACTION')
  assert.equal(t.deny(act('crate', 'Рычаг')).code, 'CONTROL')
  assert.equal(t.deny(end('panel')).code, 'CONTROL')
  assert.equal(t.deny(end('ira')).code, 'TURN')
  assert.ok(t.check(hints('panel'), 'gm').cells.some(c => c.x === 2 && c.y === 2))
  assert.equal(t.check(go('panel', 6, 2, 'action'), 'gm').ok, false)
  t.deny(go('panel', 1, 2, 'action'))
  t.deny(go('panel', 99, 2))
  assert.deepEqual(t.check(lever, 'gm').costs, [{ id: 'panel', field: 'заряд', amount: 1 }])
  t.send(lever)
  t.send(lever)
  assert.equal(t.deny(lever).code, 'WHEN')
  const step = t.send(go('panel', 2, 2))
  assert.deepEqual(step.entities.panel.position, { x: 2, y: 2 })
  assert.equal(step.entities.panel.fields.заряд, 0)
  assert.equal(t.deny(go('panel', 2, 1, 'action')).code, 'COST')
  const moved = t.send(place('panel', 7, 4))
  assert.equal(moved.entities.panel.fields.заряд, 0)
  assert.deepEqual(moved.turns, fight.turns)
  t.reopen()
  assert.deepEqual(t.view('gm').turns, fight.turns)
  assert.equal(t.view('gm').entities.panel.fields.готовность, 2)
  assert.equal(t.view('gm').paused, true)
  assert.equal(t.send(end('lev')).turns.current, 'ira')
  const resumed = t.send(pause(false))
  assert.equal(resumed.entities.panel.controlled, false)
  assert.equal(t.deny(lever).code, 'CONTROL')
  assert.deepEqual(t.send(place('panel', 2, 3)).entities.panel.position, { x: 2, y: 3 })
})

test('Обычное действие ведущего вне очереди переносит группу, на паузе полномочия следуют текущей доске', () => {
  const t = table(devices())
  const fight = t.send({ kind: 'mode', mode: 'Fight' })
  assert.equal(t.deny(act('ira', 'Спуск')).code, 'TURN')
  t.send(pause(true))
  const down = t.send(act('ira', 'Спуск'))
  assert.deepEqual(down.turns, fight.turns)
  assert.equal(down.map.board.id, 'hold')
  assert.equal(down.entities.panel.controlled, false)
  assert.equal(down.entities.crate.controlled, true)
  assert.equal(t.check(hints('panel'), 'gm').code, 'CONTROL')
  assert.equal(t.deny(act('panel', 'Рычаг')).code, 'CONTROL')
  t.send(act('crate', 'Рычаг'))
  t.send(go('crate', 3, 3))
  t.reopen()
  const now = t.view('gm')
  assert.equal(now.entities.crate.fields.заряд, 1)
  assert.deepEqual(now.entities.crate.position, { x: 3, y: 3 })
  assert.deepEqual(now.turns, fight.turns)
  const back = t.send(act('ira', 'Подъём'))
  assert.equal(back.entities.crate.controlled, false)
  assert.equal(back.entities.panel.controlled, true)
  assert.equal(t.deny(act('crate', 'Рычаг')).code, 'CONTROL')
  t.send(pause(false))
  assert.equal(t.deny(act('ira', 'Спуск')).code, 'TURN')
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'deck')
  assert.deepEqual(t.view('gm').turns, fight.turns)
})

test('На паузе маршрут через зону не меняет режим. После загрузки и снятия паузы зона снова работает', () => {
  const t = table(devices())
  t.send(place('ira', 3, 1))
  t.send(pause(true))
  const route = go('ira', 5, 1)
  assert.equal(t.check(route, 'gm').path.length, 2)
  const through = t.send(route)
  assert.equal(through.mode.id, 'Travel')
  assert.deepEqual(through.entities.ira.position, { x: 5, y: 1 })
  assert.equal(t.save().journal.at(-1).motion.zone, undefined)
  t.reopen()
  assert.equal(t.view('gm').paused, true)
  t.send(pause(false))
  assert.equal(t.send(go('ira', 4, 1)).mode.id, 'Fight')
  t.reopen()
  assert.equal(t.view('gm').turns.current, 'ira')
})

test('В старом снимке штатный ход ГМ на паузе мог запустить зону', () => {
  const t = table(devices())
  t.send(place('ira', 3, 1))
  t.send(pause(true))
  t.send(pause(false))
  const actual = t.send(go('ira', 4, 1))
  assert.equal(actual.mode.id, 'Fight')
  // Формат прежней сессии, в которой переход случался до снятия паузы.
  const legacy = t.save()
  legacy.journal.splice(2, 1)
  legacy.revision--
  legacy.journal.at(-1).revision--
  legacy.journal.at(-1).command.revision--
  legacy.journal.at(-1).public.revision--
  legacy.paused = true
  const loaded = createSession(t.build, { state: decodeSave(encodeSave(t.build, legacy), t.build) })
  assert.equal(loaded.view('gm').paused, true)
  assert.deepEqual(loaded.view('gm').turns, actual.turns)
})

test('Barfight по TLS. На паузе действует только ведущий, завершить можно лишь текущий ход', async t => {
  const build = buildProject(await example('barfight'))
  const { gm, a, b, one, two, send } = await guests(t, build)
  await send(gm, assign('human', one.me))
  await send(gm, assign('goblin', two.me))
  const turn = gm.status().view.turns
  assert.equal(turn.current, 'human')
  const walk = act('goblin', 'Move.Walk', { x: 4, y: 4 })
  const batch = { kind: 'cells', actor: 'goblin', action: 'Move.Walk' }
  assert.equal((await gm.check(walk)).code, 'TURN')
  await send(gm, pause(true))
  const initial = gm.save()
  for (const [user, actor] of [[a, 'human'], [b, 'goblin']]) {
    assert.equal((await user.check({ ...batch, actor })).code, 'PAUSED')
    assert.equal((await user.check({ ...walk, actor })).code, 'PAUSED')
    assert.equal((await user.dispatch({ ...walk, actor })).code, 'PAUSED')
    assert.equal((await user.dispatch(end(actor))).code, 'PAUSED')
    assert.deepEqual(user.status().view.entities[actor].actions, [])
  }
  assert.equal((await gm.dispatch(end('goblin'))).code, 'TURN')
  assert.deepEqual(gm.save(), initial)
  const check = await gm.check(walk)
  assert.equal(check.ok, true)
  assert.ok(check.costs[0].amount > 0)
  await send(gm, walk)
  const now = a.status().view
  assert.equal(now.entities.goblin.position.x, 4)
  assert.deepEqual(now.turns, turn)
  assert.equal(gm.status().view.entities.goblin.fields.AP, 4 - check.costs[0].amount)
  const restored = createSession(build, { state: decodeSave(encodeSave(build, gm.save()), build) })
  assert.deepEqual(restored.view('gm').turns, turn)
  assert.equal(restored.view('gm').paused, true)
  await send(gm, pause(false))
  assert.equal((await gm.check(walk)).code, 'TURN')
  await send(a, end('human'))
  assert.equal(gm.status().view.turns.current, 'goblin')
  await send(b, act('goblin', 'Move.Walk', { x: 3, y: 4 }))
  assert.equal(a.status().view.entities.goblin.position.x, 3)
})
