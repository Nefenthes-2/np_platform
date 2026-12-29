import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:tls'
import { createRunnerService } from '../index.js'
import { createSession } from '../../engine/index.js'
import { gameBuild } from '../qa/fixture.js'
import { pictureVersion } from '../src/pictures.js'
import { binaryLimit, certificate, channel, commandLimit, digest, nonce, proof, roomKey,
  snapshotLimit, VERSION } from '../src/channel.js'

function transport({ binary = true, limit = snapshotLimit } = {}) {
  const events = [], writes = []
  const socket = Object.assign(new EventEmitter(), {
    writable: true, writableLength: 0,
    setNoDelay() {}, setKeepAlive() {}, setTimeout() {},
    destroy() { this.destroyed = true },
    write(packet) { writes.push(packet) },
  })
  const send = channel(socket, limit, value => events.push(value), { binary })
  return { send, events, socket, emitted: () => Buffer.concat(writes) }
}

function frameHeader(length, raw) {
  const header = Buffer.alloc(raw === undefined ? 4 : 8)
  header.writeUInt32BE(length + (raw === undefined ? 0 : 0x80000000))
  if (raw !== undefined) header.writeUInt32BE(raw, 4)
  return header
}

test('Двоичные и обычные рамки вперемешку. Разрыв в каждом байте заголовка, метаданных или тела', () => {
  const sender = transport()
  const data = Buffer.from([255, 0, 0, 3, 224, 172, 125, 10, 64])
  const messages = [
    { type: 'ping' },
    { type: 'picture', rpc: 'загрузка', ok: true, offset: 0, data },
    { type: 'state', view: { role: 'gm' }, pictureData: [digest(data)], data },
    { type: 'result', rpc: 'блок', result: { done: true }, data },
    { type: 'ended' },
  ]
  for (const msg of messages) assert.equal(sender.send(msg), true)
  const wire = sender.emitted()
  for (let split = 0; split <= wire.length; split++) {
    const { socket, events } = transport()
    socket.emit('data', wire.subarray(0, split))
    socket.emit('data', wire.subarray(split))
    assert.deepEqual(events, messages)
  }
  const { socket, events } = transport()
  for (const byte of wire) socket.emit('data', Buffer.from([byte]))
  assert.deepEqual(events, messages)
})

test('PK-43. Лишнее тело, двоичная команда игрока и превышение размера отклонены до обработки', () => {
  const overlap = Buffer.from(JSON.stringify({ type: 'picture', ok: true, data: 'YWJj' }))
  const forged = Buffer.concat([frameHeader(overlap.length + 7, 3), overlap, Buffer.from('abc')])
  const command = Buffer.from(JSON.stringify({ type: 'dispatch', rpc: 'ход' }))
  const blob = Buffer.concat([frameHeader(command.length + 5, 1), command, Buffer.from([11])])
  for (const bytes of [
    frameHeader(0), frameHeader(snapshotLimit + 1), frameHeader(snapshotLimit + 1, 45),
    frameHeader(123, 0), frameHeader(123, 119), frameHeader(123, 124),
    frameHeader(binaryLimit + 1024, binaryLimit + 1), forged, blob,
  ]) {
    const { socket, events } = transport()
    socket.emit('data', bytes)
    assert.equal(socket.destroyed, true)
    assert.deepEqual(events, [])
  }
  const server = transport({ binary: false, limit: commandLimit })
  server.socket.emit('data', frameHeader(200, 30).subarray(0, 4))
  assert.equal(server.socket.destroyed, true)
  assert.deepEqual(server.events, [])
})

test('Нельзя случайно передать текстовые портреты, data URL или сериализованный Buffer', () => {
  const url = 'data:image/png;base64,YWJj'
  for (const msg of [
    { type: 'picture', ok: true, data: 'YWJj' },
    { type: 'picture', ok: true, data: [1, 2, 3] },
    { type: 'picture', ok: true, data: Buffer.alloc(binaryLimit + 1) },
    { type: 'state', pictureData: { key: 'YWJj' } },
    { type: 'state', portraits: { lamp: url } },
    { type: 'portrait', data: 'YWJj' },
    { type: 'dispatch', cmd: { value: url } },
    { type: 'chat', entry: { text: 'data:audio/wav;base64,YWJj' } },
    { type: 'result', result: { data: Buffer.from([1, 2, 3]) } },
  ]) {
    const sender = transport()
    assert.equal(sender.send(msg), false)
    assert.equal(sender.emitted().length, 0)
  }
})

// Изолированный TLS-источник на loopback для проверки отказов настоящего
// клиента. Ведущий игры не участвует, ключ живёт до конца данного теста.
async function incompatibleHost(t, issue) {
  const host = '127.0.0.1', password = 'Тест рамок'
  const { cert, key, fingerprint } = certificate()
  const salt = nonce(), challenge = nonce()
  const secret = await roomKey(password, salt)
  const view = createSession(gameBuild()).view('guest')
  const expected = Buffer.from([0, 205, 255, 33])
  const received = [], sockets = new Set()
  const server = createServer({ cert, key, minVersion: 'TLSv1.3' }, socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    const send = channel(socket, commandLimit, msg => {
      received.push(msg.type)
      if (msg.type === 'auth')
        send({ type: 'authorized', proof: proof(secret, 'host', fingerprint, challenge) })
      if (msg.type === 'enter')
        send({ type: 'welcome', view, id: 'guest', ticket: nonce(),
          members: [{ id: 'gm', online: true }, { id: 'guest', online: true }],
          pictureRefs: { lamp: { mime: 'image/png', sha256: digest(expected), size: expected.length } } })
      if (msg.type === 'picture')
        send({ type: 'picture', rpc: msg.rpc, ok: true, sessionId: view.sessionId, offset: 0,
          data: issue === 'size' ? expected.subarray(0, 2) : Buffer.alloc(expected.length) })
    })
    send({ type: 'hello', version: VERSION, salt, challenge,
      ...(issue !== 'legacy' && { pictures: pictureVersion }) })
  })
  t.after(() => {
    for (const s of sockets) s.destroy()
    server.close()
  })
  server.listen(0, host)
  await once(server, 'listening')
  return { options: { host, port: server.address().port, name: 'Читатель', password }, received }
}

test('PK-43. Подключение к старому хосту останавливается до отправки имени и получения текстовой картинки', async t => {
  const { options, received } = await incompatibleHost(t, 'legacy')
  const guest = createRunnerService()
  t.after(() => guest.close())
  await assert.rejects(guest.join(options), /обновите NP Runner у хоста и игрока/)
  assert.deepEqual(received, [])
  assert.equal(guest.status().connection, 'offline')
})

test('PK-43. Сумма и длина фрагмента проверяются в настоящем TLS-клиенте до публикации', async t => {
  for (const issue of ['size', 'digest']) {
    const { options, received } = await incompatibleHost(t, issue)
    const shown = []
    const guest = createRunnerService({ onChange: s => shown.push(...Object.keys(s.portraits)) })
    t.after(() => guest.close())
    await assert.rejects(guest.join(options), /проверить данные или изображение/)
    assert.deepEqual(received, ['auth', 'enter', 'picture'])
    assert.deepEqual(shown, [])
    assert.deepEqual(guest.status().portraits, {})
    assert.equal(guest.status().connection, 'offline')
  }
})
