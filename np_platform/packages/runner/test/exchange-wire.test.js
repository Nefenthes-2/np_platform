import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { connect } from 'node:tls'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { gameBuild } from '../qa/fixture.js'
import { createRunnerService } from '../index.js'
import { channel, digest, orderedSender, proof, roomKey, snapshotLimit, VERSION } from '../src/channel.js'
import { chunkSize, exchangeVersion } from '../src/exchange.js'
import { pictureVersion } from '../src/pictures.js'

const host = '127.0.0.1', password = 'Изолированный канал'
async function until(ready) {
  const end = Date.now() + 8000
  while (!ready()) {
    if (Date.now() > end) assert.fail('Истекло время проверки обмена.')
    await pause(5)
  }
}

async function start(t, extensions = {}) {
  const owner = createRunnerService({ extensions })
  t.after(() => owner.close())
  const build = gameBuild()
  owner.open(createSession(build), build)
  const { endpoint } = await owner.host({ host, port: 0, name: 'Организатор', password })
  async function join(name, extensions, onChange) {
    const client = createRunnerService({ extensions, onChange })
    t.after(() => client.close())
    await client.join({ ...endpoint, name, password })
    return client
  }
  return { owner, join, endpoint }
}

// Участник читает рамки своего временного соединения до любой обработки UI.
async function wire(t, endpoint, name, extra = {}) {
  const socket = connect({ ...endpoint, minVersion: 'TLSv1.3', rejectUnauthorized: false })
  t.after(() => socket.destroy())
  const frames = [], chunks = []
  socket.on('data', piece => chunks.push(piece))
  const send = channel(socket, snapshotLimit, async msg => {
    frames.push(msg)
    if (msg.type === 'hello') {
      const key = await roomKey(password, msg.salt), fp = digest(socket.getPeerCertificate().raw)
      send({ type: 'auth', version: VERSION, proof: proof(key, 'client', fp, msg.challenge) })
    }
    if (msg.type === 'authorized')
      send({ type: 'enter', editions: true, delegation: true, pictures: pictureVersion,
        canHost: true, exchange: exchangeVersion, name, ...extra })
  })
  const welcome = () => frames.find(m => m.type === 'welcome')
  await until(welcome)
  const { id, ticket, view } = welcome()
  const request = (rpc, op, payload = {}, sessionId = view.sessionId) =>
    send({ type: 'exchange', rpc, op, payload, sessionId, who: 'gm', user: 'gm', gm: true, host: true })
  async function ask(...args) {
    const from = frames.length
    request(...args)
    const result = () => frames.slice(from).find(m => m.rpc === args[0])
    await until(result)
    return result()
  }
  return { id, ticket, view, request, ask, frames, socket, bytes: () => Buffer.concat(chunks) }
}

test('Прямой RPC не подменяет место или возможности клиента. Старому клиенту закрыты сводка и выдача', async t => {
  const seen = []
  const { owner, endpoint } = await start(t, {
    summary: seat => ({ key: 'разрешено-' + seat.name, ...(seat.gm && { history: 'Секретные заметки' }) }),
    exchange(seat) { seen.push(seat); return seat },
  })
  const old = await wire(t, endpoint, 'Старая версия', { exchange: 0 })
  const a = await wire(t, endpoint, 'Анна')
  assert.equal(owner.members().find(p => p.id === old.id).canHost, false)
  assert.equal(owner.members().find(p => p.id === a.id).canHost, true)
  assert.equal((await old.ask('no', 'who')).code, 'UNAVAILABLE')
  assert.equal((await a.ask('bad', 'who', {}, 'подмена')).code, 'SESSION')
  assert.equal((await a.ask('badType', 'who', [])).code, 'INVALID')
  assert.equal((await a.ask('tooLong', 'о'.repeat(65))).code, 'INVALID')
  assert.equal(seen.length, 0)
  const reply = await a.ask('one', 'who', { seat: { id: 'gm' }, role: 'gm', user: 'gm', name: 'Ведущий' })
  assert.deepEqual(reply.result, { id: a.id, name: 'Анна', host: false, gm: false, sessionId: a.view.sessionId })
  assert.equal((await a.ask('one', 'who')).code, 'DUPLICATE')
  assert.equal(seen.length, 1)
  owner.refreshExtras()
  await until(() => a.frames.some(f => f.type === 'extras'))
  assert.ok(old.frames.every(f => !Object.hasOwn(f, 'extras')))
  assert.ok(a.frames.every(f => !Object.hasOwn(f, 'addresses')))
  assert.doesNotMatch(JSON.stringify(a.frames), /Секретные заметки|разрешено-Старая версия|разрешено-Организатор/)
  assert.match(JSON.stringify(a.frames), /разрешено-Анна/)
  assert.doesNotMatch(JSON.stringify(old.frames), /Секретные заметки|разрешено-/)
})

test('Ограничение служебных запросов не лишает игрока команд, чата или прогресса загрузки', async t => {
  let calls = 0
  const { owner, endpoint } = await start(t, {
    exchange(seat, op) {
      if (op === 'copy.chunk') return { done: true, data: Buffer.from([255, 0, 3]) }
      return ++calls
    },
  })
  const a = await wire(t, endpoint, 'Штурман')
  for (let i = 0; i < 55; i++) a.request('rpc' + i, 'who')
  await until(() => a.frames.filter(f => f.rpc?.startsWith('rpc')).length === 55)
  assert.ok(calls > 0 && calls < 55)
  assert.ok(a.frames.some(f => f.code === 'LIMIT'))
  const end = await a.ask('другая порция', 'copy.chunk', { offset: 0 })
  assert.deepEqual(end.data, Buffer.from([255, 0, 3]))
  assert.ok(owner.dispatch({ kind: 'time', amount: 1 }).ok)
  await owner.sendChat('Стол работает')
  await until(() => a.frames.some(f => f.entry?.text === 'Стол работает'))
  assert.ok(a.frames.some(f => f.view?.revision === 1))
})

test('PK-40. Все три вида порций идут как исходные байты, поля ответа остаются в заголовке', async t => {
  const source = Buffer.alloc(chunkSize)
  for (let i = 0; i < source.length; i++) source[i] = (i * 43 + 201) & 255
  const { endpoint } = await start(t, {
    exchange: (seat, op, { offset }) => ({ data: source, offset, done: true, name: seat.name }),
  })
  const a = await wire(t, endpoint, 'Штурман')
  const ops = ['copy.chunk', 'move.chunk', 'report.chunk']
  for (const op of ops) {
    const msg = await a.ask(op, op, { offset: 1712 })
    assert.deepEqual(msg.result, { offset: 1712, done: true, name: 'Штурман' })
    assert.ok(msg.data.equals(source))
  }
  let bytes = a.bytes()
  const decoded = []
  while (bytes.length) {
    const word = bytes.readUInt32BE(), length = word & 0x7fffffff
    const binary = word >= 0x80000000, size = binary ? bytes.readUInt32BE(4) : 0
    const json = bytes.toString('utf8', binary ? 8 : 4, length + 4 - size)
    const header = JSON.parse(json)
    assert.doesNotMatch(json, /"type":"Buffer"|;base64,|"data":/)
    for (const encoding of ['hex', 'base64']) assert.ok(!json.includes(source.subarray(0, 90).toString(encoding)))
    if (header.type === 'result') {
      decoded.push(header.exchange)
      assert.equal(size, source.length)
      assert.ok(bytes.subarray(length + 4 - size, length + 4).equals(source))
    }
    bytes = bytes.subarray(length + 4)
  }
  assert.deepEqual(decoded, ops)
})

test('Один клиент последовательно получает 100 МиБ при лимите порции 48 КиБ. Второй участник играет', async t => {
  const expected = createHash('sha256'), result = createHash('sha256')
  const total = 100 * 1024 * 1024
  let sent = 0, pulls = 0
  const { owner, join } = await start(t, {
    exchange(seat, op, body) {
      if (op !== 'move.chunk' || body.offset !== sent || seat.name !== 'Получатель') throw Error('Неверная порция')
      const data = Buffer.alloc(Math.min(total - sent, chunkSize), ++pulls % 256)
      expected.update(data)
      sent += data.length
      return { data, offset: body.offset, done: sent === total }
    },
  })
  const a = await join('Получатель')
  const b = await join('Игрок')
  assert.ok(owner.dispatch({ kind: 'assign', actor: 'ира', player: b.status().me }).ok)
  await until(() => b.status().view.entities.ира.controlled)
  assert.equal(sent, 0)
  const { sessionId } = a.status().view
  for (let offset = 0; offset < total;) {
    const part = await a.exchange('move.chunk', { offset }, sessionId)
    assert.ok(Buffer.isBuffer(part.data))
    assert.ok(part.data.length <= chunkSize)
    assert.equal(part.offset, offset)
    result.update(part.data)
    offset += part.data.length
    assert.equal(part.done, offset === total)
    if (pulls === 900) {
      const step = await b.dispatch({ kind: 'action', actor: 'ира', action: 'Шаг', args: { x: 1, y: 1 } })
      assert.ok(step.ok)
    }
  }
  assert.equal(pulls, Math.ceil(total / chunkSize))
  assert.equal(result.digest('hex'), expected.digest('hex'))
  assert.equal(owner.ownerView().revision, 2)
  assert.equal(b.status().extras, null)
  t.diagnostic('Получено ' + sent + ' байт за ' + pulls + ' запросов по TLS')
})

test('При замене живого сокета отзывается прежняя выдача. Новый сокет не получает её результат', async t => {
  const events = []
  let resume
  const { owner, endpoint } = await start(t, {
    disconnect(id) { events.push(id) },
    exchange(seat, op) {
      if (op === 'wait') return new Promise(resolve => { resume = resolve })
      return seat
    },
  })
  const first = await wire(t, endpoint, 'Аня')
  first.request('late', 'wait')
  await until(() => resume)
  const next = await wire(t, endpoint, 'Аня', { id: first.id, ticket: first.ticket, canHost: false })
  assert.equal(next.id, first.id)
  assert.equal(owner.members().find(p => p.id === next.id).canHost, false)
  assert.deepEqual(events, [first.id])
  resume({ secret: 'Старый ответ' })
  const current = await next.ask('now', 'who')
  assert.equal(current.result.id, first.id)
  assert.ok(next.frames.every(frame => frame.rpc !== 'late'))
  assert.doesNotMatch(JSON.stringify(next.frames), /Старый ответ/)
  await until(() => first.socket.destroyed)
})

test('При передаче подтверждение commit проходит до ended даже при заполненном буфере TLS', async t => {
  const socket = Object.assign(new EventEmitter(), { writable: true, writableNeedDrain: true })
  const outgoing = []
  const send = orderedSender(socket, msg => outgoing.push(msg))
  send({ type: 'state', view: { sessionId: 'live' } })
  send({ type: 'result', exchange: 'copy.chunk', data: Buffer.from([4]) })
  send({ type: 'result', exchange: 'move.commit', result: { committed: true } })
  send({ type: 'ended', reason: 'transferred' })
  socket.emit('drain')
  assert.deepEqual(outgoing.map(m => m.exchange ?? m.type), ['state', 'move.commit', 'ended'])

  const order = []
  let closing = false
  const { owner, join } = await start(t, {
    frozen: () => closing,
    summary: seat => closing && !seat.host ? { phase: 'committed', text: 'т'.repeat(150000) } : null,
    exchange(seat, op) {
      if (op !== 'move.commit') throw Error('Неожиданный вызов')
      closing = true
      owner.refreshExtras()
      setImmediate(() => owner.close('transferred'))
      return { id: seat.id, committed: true, confirmation: 'квитанция' }
    },
  })
  const a = await join('Получатель', { canHost: () => true }, s => {
    if (s.connection === 'offline') order.push('closed')
  })
  const b = await join('Игрок')
  const { me, view } = a.status()
  const answer = await a.exchange('move.commit', { id: me }, view.sessionId)
  order.push('receipt')
  assert.deepEqual(answer, { id: me, committed: true, confirmation: 'квитанция' })
  await until(() => [a, b].every(p => p.status().connection === 'offline'))
  assert.deepEqual(order, ['receipt', 'closed'])
  assert.match(owner.status().message, /Передача хоста зафиксирована.*нового приглашения/)
  assert.equal(owner.status().view, null)
  assert.equal(owner.status().extras, null)
  for (const p of [a, b]) {
    const { message, extras, portraits } = p.status()
    assert.match(message, /Хост сменился.*нового приглашения/)
    assert.equal(extras, null)
    assert.deepEqual(portraits, {})
    await assert.rejects(p.reconnect())
  }
})
