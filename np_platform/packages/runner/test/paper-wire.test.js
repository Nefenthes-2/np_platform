import test from 'node:test'
import assert from 'node:assert/strict'
import { connect } from 'node:tls'
import { setTimeout as sleep } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { channel, commandLimit, digest, proof, roomKey, snapshotLimit, VERSION } from '../src/channel.js'
import { paperVersion } from '../src/paper.js'
import { gameBuild } from '../qa/fixture.js'

const password = 'Бумага / грифель'
const line = { color: '#b76428', size: 2, points: [200, 201, 202, 203] }

async function waitFor(messages, test) {
  const end = Date.now() + 5000
  while (Date.now() < end) {
    const frame = messages.find(test)
    if (frame) return frame
    await sleep(5)
  }
  assert.fail('Не получен кадр TLS.')
}

async function reader(t, endpoint, advertised) {
  const socket = connect({ ...endpoint, minVersion: 'TLSv1.3', rejectUnauthorized: false })
  t.after(() => socket.destroy())
  const messages = []
  const write = channel(socket, snapshotLimit, message => {
    if (message.type === 'ping') return write({ type: 'pong' })
    messages.push(message)
  })
  const frame = kind => waitFor(messages, m => m.type === kind)
  const hello = await frame('hello')
  assert.equal(hello.paper, paperVersion)
  const key = await roomKey(password, hello.salt)
  const fingerprint = digest(socket.getPeerCertificate().raw)
  write({ type: 'auth', version: VERSION, proof: proof(key, 'client', fingerprint, hello.challenge) })
  await frame('authorized')
  write({ type: 'enter', name: advertised ? 'Наблюдатель' : 'Предыдущий клиент',
    paper: advertised, delegation: true, editions: true })
  const welcome = await frame('welcome')
  let number = 0
  async function invoke(cmd, type = 'check') {
    const rpc = 'read-' + (++number)
    const packet = { type, rpc, cmd: { kind: 'paper', paperId: welcome.paper?.id ?? 'unknown',
      sessionId: welcome.view.sessionId, revision: welcome.view.revision, requestId: rpc,
      page: 'common', members: [], ...cmd } }
    assert.ok(Buffer.byteLength(JSON.stringify(packet)) <= commandLimit)
    assert.equal(write(packet), true)
    const answer = await waitFor(messages, m => m.rpc === rpc)
    assert.equal(answer.type, 'result')
    assert.ok(!answer.view && !answer.data)
    return answer.result
  }
  return { messages, welcome, frame, invoke }
}

test('Листочек · кадры TLS не выдают чужой рисунок или состав беседы. Прежний клиент видит только обычную игру', async t => {
  const server = createRunnerService(), author = createRunnerService()
  t.after(() => { author.close(); server.close() })
  const build = gameBuild()
  server.open(createSession(build), build)
  const { endpoint } = await server.host({ host: '127.0.0.1', port: 0, password })
  const guest = await author.join({ ...endpoint, name: 'Автор', password })
  const modern = await reader(t, endpoint, paperVersion)
  const legacy = await reader(t, endpoint, undefined)
  const common = { kind: 'paper', paperId: guest.paper.id, op: 'add', version: 0, page: 'common', members: [], line }
  const members = [guest.me, server.status().me]
  assert.equal(legacy.welcome.paper, undefined)
  assert.ok(!modern.welcome.paper.members.includes(legacy.welcome.id))
  modern.messages.length = legacy.messages.length = 0
  assert.ok((await author.dispatch({ ...common, page: 'group', members })).ok)
  assert.ok((await author.dispatch({ ...common, page: 'personal' })).ok)
  await server.sendChat('Сверка')
  await modern.frame('chat')
  await legacy.frame('chat')
  for (const { messages } of [modern, legacy]) assert.deepEqual(messages.map(m => m.type), ['chat'])
  const denied = await modern.invoke({ page: 'group', members })
  assert.equal(denied.code, 'FORBIDDEN')
  assert.equal(denied.sheet, undefined)
  assert.deepEqual((await modern.invoke({ page: 'personal' })).sheet.lines, [])
  assert.equal((await modern.invoke({ ...common, owner: guest.me }, 'dispatch')).code, 'INVALID')
  assert.equal((await legacy.invoke({ paperId: guest.paper.id })).code, 'UNAVAILABLE')
  assert.ok((await author.dispatch(common)).ok)
  const changed = await modern.frame('paper')
  assert.deepEqual(changed.paper.pages.map(p => p.page), ['common'])
  assert.doesNotMatch(JSON.stringify(changed), /points|b76428|base64/i)
  const result = await modern.invoke({})
  assert.deepEqual(result.sheet.lines, [{ id: 1, owner: guest.me, ...line }])
  assert.doesNotMatch(JSON.stringify(result), /data:|base64/i)
  assert.ok(server.dispatch({ kind: 'time', amount: 2 }).ok)
  await legacy.frame('state')
  assert.ok(!legacy.messages.some(m => m.type === 'paper' || m.paper))
  assert.doesNotMatch(JSON.stringify(legacy.messages), /b76428|points|group.*members/i)
})
