import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { connect } from 'node:tls'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { channel, digest, orderedSender, proof, roomKey, snapshotLimit, VERSION } from '../src/channel.js'
import { gameBuild } from '../qa/fixture.js'

const host = '127.0.0.1', password = 'Временная вахта'
const delegate = player => ({ kind: 'delegate', player })
async function until(ready) {
  const end = Date.now() + 8000
  while (!ready()) {
    if (Date.now() > end) assert.fail('Истекло ожидание данных комнаты.')
    await pause(5)
  }
}

async function start(t, build = gameBuild()) {
  const owner = createRunnerService()
  t.after(() => owner.close())
  owner.open(createSession(build), build)
  await owner.host({ host, port: 0, password })
  return owner
}

// Читаем фактические данные до фильтров клиента. Вход версии 0.7.0
// поддерживает смену редакции, но не умеет принимать роль ведущего.
async function wire(t, owner, name, extra = {}) {
  const socket = connect({ ...owner.status().endpoint, minVersion: 'TLSv1.3', rejectUnauthorized: false })
  t.after(() => socket.destroy())
  const frames = []
  const send = channel(socket, snapshotLimit, async msg => {
    frames.push(msg)
    if (msg.type === 'hello') {
      const key = await roomKey(password, msg.salt)
      send({ type: 'auth', version: VERSION, proof: proof(key, 'client', digest(socket.getPeerCertificate().raw), msg.challenge) })
    }
    if (msg.type === 'authorized') send({ type: 'enter', name, editions: true, role: 'gm', ...extra })
  })
  const last = type => frames.findLast(m => m.type === type)
  await until(() => last('welcome'))
  const { id, ticket } = last('welcome')
  return { send, frames, last, id, ticket, async reply(rpc, payload) {
    send({ ...payload, rpc, user: 'gm', who: 'gm', gmId: id })
    const response = () => frames.find(m => m.rpc === rpc)
    await until(response)
    return response()
  } }
}

test('В TLS роль выдаётся только выбранному клиенту. Старый клиент остаётся игроком и не получает закрытые данные', async t => {
  const owner = await start(t)
  const old = await wire(t, owner, 'Клиент 0.7.0')
  const a = await wire(t, owner, 'Аня', { delegation: true })
  const before = owner.status()
  assert.equal(before.members.find(p => p.id === old.id).canLead, false)
  assert.equal(owner.dispatch(delegate(old.id)).code, 'UNAVAILABLE')
  assert.equal(a.last('welcome').view.role, 'player')
  await owner.sendChat('/w Аня Раннее письмо')
  assert.equal(owner.dispatch(delegate(a.id)).ok, true)
  await until(() => a.last('edition') && old.last('edition'))
  const { view, chat } = a.last('edition')
  assert.equal(view.role, 'gm')
  assert.equal(view.entities.ира.fields.секрет, 1743)
  assert.deepEqual(chat, [])
  assert.equal(old.last('edition').view.role, 'player')
  const envelope = { sessionId: view.sessionId, revision: view.revision, requestId: 'проверка' }
  const impersonation = await old.reply('подмена', { type: 'dispatch', cmd: {
    ...envelope, kind: 'set', actor: 'ира', field: 'секрет', value: 17,
  } })
  assert.equal(impersonation.result.code, 'FORBIDDEN')
  assert.equal((await old.reply('роль', { type: 'dispatch', cmd: {
    ...envelope, ...delegate(old.id),
  } })).result.code, 'FORBIDDEN')
  assert.equal((await old.reply('письмо', { type: 'chat', text: { to: 'gm', body: 'Старый адресат' } })).type, 'error')
  const late = await a.reply('не тот стол', { type: 'chat', sessionId: before.view.sessionId, text: '/w "Клиент 0.7.0" Старый адресат' })
  assert.equal(late.type, 'error')
  await old.reply('разговор', { type: 'chat', text: 'Общий разговор' })
  await until(() => a.last('chat')?.entry.text === 'Общий разговор')
  assert.doesNotMatch(JSON.stringify(old.frames), /секрет|Запасная линза|eHl6|worldTools|Раннее письмо|Старый адресат/)
  assert.doesNotMatch(JSON.stringify(a.frames), /Старый адресат/)
  assert.equal(owner.ownerView().entities.ира.fields.секрет, 1743)
  assert.equal(owner.status().view.entities.ира.fields.секрет, undefined)
  assert.ok(!JSON.stringify(owner.status()).includes(a.ticket))
})

test('Подключение с действующим билетом не переносит полномочия даже при замене ещё живого сокета', async t => {
  const owner = await start(t)
  const a = await wire(t, owner, 'Анна', { delegation: true })
  assert.equal(owner.dispatch(delegate(a.id)).ok, true)
  await until(() => a.last('edition')?.view.role === 'gm')
  const prior = a.last('edition').view
  const b = await wire(t, owner, 'Анна', { id: a.id, ticket: a.ticket, delegation: true })
  const current = b.last('welcome')
  assert.equal(owner.status().view.role, 'gm')
  assert.equal(current.gmId, current.hostId)
  assert.equal(current.id, a.id)
  assert.notEqual(current.view.sessionId, prior.sessionId)
  assert.equal(current.view.role, 'player')
  assert.equal(current.view.entities.тайник, undefined)
  assert.equal(current.portraits.private, undefined)
  assert.equal(current.last, null)
  const reply = await b.reply('запоздавшая команда', { type: 'dispatch', cmd: {
    sessionId: prior.sessionId, revision: prior.revision, requestId: 8, kind: 'pause', paused: true,
  } })
  assert.equal(reply.result.ok, false)
  assert.equal(owner.status().view.paused, false)
})

test('Смена роли прерывает очередь с портретом, письмом и закрытым ответом. Две смены до drain', async () => {
  const socket = Object.assign(new EventEmitter(), { writable: true, writableNeedDrain: false })
  const packets = []
  const send = orderedSender(socket, packet => packets.push(packet))
  send({ type: 'welcome', view: { sessionId: 'one' } })
  socket.writableNeedDrain = true
  send({ type: 'picture', rpc: 'first', sessionId: 'one', data: Buffer.alloc(96000) })
  assert.equal(packets.at(-1).type, 'picture')
  send({ type: 'picture', rpc: 'secret', sessionId: 'one', data: Buffer.from('Закрыто') })
  send({ type: 'chat', entry: { text: 'Закрыто' } })
  send({ type: 'result', rpc: 'старый ответ', result: { roll: {} } })
  function transfer(previous, sessionId, role) {
    send({ type: 'edition', handoff: true, previous, view: { sessionId, role },
      pictureRefs: {}, pictureData: ['public'], data: Buffer.from(sessionId) })
  }
  transfer('one', 'two', 'gm')
  transfer('two', 'three', 'player')
  socket.writableNeedDrain = false
  socket.emit('drain')
  await until(() => packets.at(-1)?.type === 'edition')
  assert.equal(packets[2].previous, 'one')
  assert.equal(packets[2].view.sessionId, 'three')
  assert.deepEqual(packets.slice(2).map(p => p.type), ['edition'])
  assert.deepEqual(packets[2].data, Buffer.from('three'))
  assert.doesNotMatch(JSON.stringify(packets.slice(2)), /secret|Закрыто|старый ответ|two/)
})

test('Крупный закрытый портрет по TLS исчезает при возврате роли. Открытое изображение загружается заново', async t => {
  const build = gameBuild()
  build.assets.private.data = 'eHl6'.repeat(270000)
  build.assets.lamp.data = 'YWJj'.repeat(85000)
  const owner = await start(t, build)
  const seen = []
  const guest = createRunnerService({ onChange: s => {
    if (s.view) seen.push([s.view.role, !!s.portraits.private, !!s.portraits.lamp])
  } })
  t.after(() => guest.close())
  const joined = await guest.join({ ...owner.status().endpoint, name: 'Штурман', password })
  assert.equal(owner.dispatch(delegate(joined.me)).ok, true)
  await until(() => guest.status().portraits.private)
  assert.equal(guest.status().view.role, 'gm')
  assert.equal(guest.status().portraits.private, 'data:image/gif;base64,' + build.assets.private.data)
  assert.equal(owner.dispatch(delegate(owner.status().hostId)).ok, true)
  await until(() => guest.status().view?.role === 'player' && guest.status().portraits.lamp)
  assert.equal(guest.status().portraits.lamp, joined.portraits.lamp)
  assert.equal(guest.status().portraits.private, undefined)
  assert.ok(seen.some(([role, secret, lamp]) => role === 'player' && !secret && !lamp))
  assert.ok(!seen.some(([role, secret]) => role === 'player' && secret))
})
