import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { blankProject, buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { gameBuild } from '../qa/fixture.js'
import { createPresence, receivePresence } from '../src/presence.js'
import { orderedSender } from '../src/channel.js'

function setup(t, build = gameBuild(), extensions) {
  const events = []
  const table = createRunnerService({ onChange: status => events.push(status), extensions })
  t.after(() => table.close())
  const { view } = table.open(createSession(build), build)
  const call = (op, payload, session = view.sessionId) => table.exchange('room.' + op, payload, session)
  return { table, call, view, build, events }
}

for (const grid of ['square', 'hex']) test('Blank · ' + grid + ' · сигнал виден без фигур и не меняет игру', async t => {
  const build = buildProject(blankProject(undefined, { width: 7, height: 5, grid }))
  const { table, call, view, events } = setup(t, build)
  assert.equal(view.map.grid ?? 'square', grid)
  assert.equal(table.status().diagnostics.canPing, true)
  const saved = table.save()
  const target = { board: view.scene, x: 6, y: 4 }
  for (const data of [{ x: 7 }, { y: -1 }, { y: 5 }, { x: 1.5 }, { x: '1' }, { board: 'wrong' }])
    await assert.rejects(call('ping', { ...target, ...data }), { code: 'UNAVAILABLE' })
  for (const data of [{ from: 'another' }, { name: 'GM' }, { inkSlot: 7 }, { expiresAt: 1 }, { audience: [] }])
    await assert.rejects(call('ping', { ...target, ...data }), { code: 'INVALID' })
  await assert.rejects(call('ping', target, 'stale'), { code: 'SESSION' })
  assert.equal(events.length, 1)
  const now = Date.now()
  assert.deepEqual(await call('ping', target), { ok: true })
  assert.equal(events.length, 2)
  const { pings, me, members, diagnostics } = table.status()
  assert.equal(pings.length, 1)
  assert.deepEqual(diagnostics, { connection: 'local', sessionId: view.sessionId, revision: 0,
    latencyMs: null, presence: true, canPing: true })
  const { id, expiresAt, ...point } = pings[0]
  assert.ok(id && expiresAt >= now + 4000 && expiresAt <= Date.now() + 4000)
  assert.deepEqual(point, { ...target, from: me, name: members[0].name, inkSlot: 0 })
  pings[0].x = -1
  assert.equal(table.status().pings[0].x, 6)
  await assert.rejects(call('ping', target), { code: 'LIMIT' })
  assert.deepEqual(table.save(), saved)
  assert.deepEqual(table.status().view, view)
  assert.deepEqual(table.close().pings, [])
})

test('Нет карты · перерыв, отметка и чат работают, метки карты недоступны', async t => {
  const { table, call, view } = setup(t, buildProject(blankProject()))
  assert.equal(view.map, null)
  assert.equal(table.status().diagnostics.canPing, false)
  await assert.rejects(call('ping', { board: view.scene, x: 0, y: 0 }))
  await call('away', { away: true })
  await call('break', { active: true })
  await table.sendChat('Back shortly')
  assert.equal(table.status().members[0].away, true)
  assert.equal(table.status().intermission.text, '')
  assert.equal(table.status().chat.at(-1).text, 'Back shortly')
  await call('break', { active: false })
  assert.equal(table.status().members[0].away, true)
  await call('away', { away: false })
  assert.equal(table.status().members[0].away, false)
})

test('Перерыв не снимает паузу вмешательства, не меняет снимок и закрывает служебную правку', async t => {
  const { table, call, build, events } = setup(t)
  const intervention = table.dispatch({ kind: 'pause', paused: true })
  assert.ok(intervention.ok)
  const { sessionId, revision } = intervention.view
  const saved = table.save()
  for (const payload of [{ active: 1 }, { active: true, text: 0 }, { active: true, text: 'a'.repeat(241) },
    { active: true, text: 'a\nb' }, { active: true, gm: true }, { active: true, text: 'a\u202eb' }])
    await assert.rejects(call('break', payload), { code: 'INVALID' })
  for (const payload of [{ away: 1 }, { away: true, id: 'guest' }])
    await assert.rejects(call('away', payload), { code: 'INVALID' })
  const text = 'Перерыв · Back in five'
  const count = events.length
  await call('break', { active: true, text: ' ' + text + ' ' })
  await call('break', { active: true, text })
  assert.equal(events.length, count + 1)
  const published = table.status()
  assert.equal(published.intermission.text, text)
  published.intermission.text = 'spoofed'
  assert.equal(table.status().intermission.text, text)
  const correction = { kind: 'set', actor: 'ира', field: 'силы', value: 3 }
  for (const command of [correction, { kind: 'pause', paused: false }, { kind: 'time', amount: 1 },
    { kind: 'place', actor: 'ира', x: 1, y: 1 }, { kind: 'endTurn', actor: 'ира' }])
    assert.equal(table.dispatch(command).code, 'INTERMISSION')
  assert.equal(table.gmCommand(correction, sessionId, revision).code, 'INTERMISSION')
  assert.throws(() => table.replace(createSession(build), build, () => assert.fail('Unexpected commit')),
    { code: 'INTERMISSION' })
  assert.deepEqual(table.save(), saved)
  assert.equal(table.status().view.paused, true)
  await call('break', { active: false })
  assert.equal(table.status().view.paused, true)
  assert.ok(table.dispatch(correction).ok)
  assert.ok(table.dispatch({ kind: 'pause', paused: false }).ok)
  assert.equal(table.status().view.entities.ира.fields.силы, 3)
})

test('Старое сохранение и новое открытие не переносят состояние общения и не меняют права', async t => {
  let frozen = false
  const { table, call, build, view } = setup(t, gameBuild(), { frozen: () => frozen })
  frozen = true
  await assert.rejects(call('break', { active: true }), { code: 'PAUSED' })
  frozen = false
  await call('ping', { board: view.scene, x: 2, y: 0 }) // Visible obstacle
  await call('away', { away: true })
  await call('break', { active: true, text: 'Не сохранять' })
  const saved = table.save()
  assert.doesNotMatch(JSON.stringify(saved), /Не сохранять|expiresAt|intermission|away/)
  const fresh = table.open(createSession(build, { state: saved }), build)
  assert.notEqual(fresh.view.sessionId, view.sessionId)
  assert.deepEqual(fresh.pings, [])
  assert.equal(fresh.intermission, null)
  assert.equal(fresh.members[0].away, false)
  await assert.rejects(call('break', { active: true }), { code: 'SESSION' })
  assert.ok(table.dispatch({ kind: 'endTurn', actor: 'ира' }).ok)
})

test('Часы хоста сдвинуты, повторный кадр не продлевает сигнал', t => {
  const { view } = setup(t)
  const frame = {
    now: 1000, revision: view.revision, away: [],
    pings: [{ id: 'test', name: 'Alice', from: 'player', board: view.scene, x: 1, y: 2, expiresAt: 1500 }],
  }
  const time = Date.now()
  const first = receivePresence(frame, view)
  const { expiresAt } = first.pings[0]
  assert.ok(expiresAt >= time + 500 && expiresAt <= Date.now() + 500)
  assert.equal(receivePresence({ ...frame, now: 100 }, view, first).pings[0].expiresAt, expiresAt)
  assert.deepEqual(receivePresence({ ...frame, now: 1500 }, view).pings, [])
  assert.equal(receivePresence({ ...frame, revision: view.revision + 1 }, view), null)
})

test('Буфер TLS · перед фактической отправкой убирает отозванные и истёкшие сигналы', () => {
  const socket = Object.assign(new EventEmitter(), { writable: true, writableNeedDrain: true })
  const writes = []
  const send = orderedSender(socket, msg => { writes.push(msg); return true })
  const now = Date.now()
  const keep = { id: 'keep', expiresAt: now + 3000 }
  const expired = { id: 'expired', expiresAt: now - 1 }
  const revoked = { id: 'revoked', expiresAt: now + 3000 }
  const view = { sessionId: 'live' }
  send({ type: 'welcome', view })
  send({ type: 'presence', presence: { now: now - 1000, pings: [keep, expired, revoked] } })
  send({ type: 'chat' })
  send({ type: 'state', view, presence: { now, pings: [keep, expired] } })
  assert.equal(writes.length, 1)
  socket.writableNeedDrain = false
  socket.emit('drain')
  assert.deepEqual(writes.map(m => m.type), ['welcome', 'presence', 'chat', 'state'])
  for (const msg of [writes[1], writes[3]]) {
    assert.ok(msg.presence.now >= now)
    assert.deepEqual(msg.presence.pings, [keep])
  }
})

test('Поток комнаты · смена автора не обходит общий лимит сигналов', t => {
  const { view } = setup(t)
  const room = createPresence(() => {})
  t.after(() => room.reset())
  const cell = { board: view.scene, x: 0, y: 1 }
  const send = name => {
    room.frame(name, view)
    return room.exchange({ id: name, name, sessionId: view.sessionId }, 'room.ping', cell)
  }
  for (let i = 0; i < 12; i++) assert.ok(send('sender' + i).ok)
  assert.throws(() => send('another'), { code: 'LIMIT' })
})
