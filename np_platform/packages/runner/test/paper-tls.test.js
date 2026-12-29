import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { gameBuild } from '../qa/fixture.js'
import { createRunnerService } from '../index.js'

const host = '127.0.0.1', password = 'Листочки у маяка'
const common = { page: 'common', members: [] }
const personal = { page: 'personal', members: [] }
const group = (...tables) => ({ page: 'group', members: tables.map(t => t.status().me) })
const line = { points: [5, 6, 12, 16, 61, 321], size: 7, color: '#395ae9' }
const query = (table, sheet) => ({ kind: 'paper', paperId: table.status().paper.id, ...sheet })
const change = (table, sheet, op, version, values = {}) =>
  table.dispatch({ ...query(table, sheet), op, version, ...values })
const put = (t, sheet, version = 0, color = line.color, requestId) =>
  change(t, sheet, 'add', version, { line: { ...line, color }, ...(requestId && { requestId }) })
async function get(t, sheet) {
  const answer = await t.check(query(t, sheet))
  assert.equal(answer.ok, true, answer.message)
  return answer.sheet.lines
}
async function until(test) {
  const stop = Date.now() + 8000
  while (!test()) {
    if (Date.now() > stop) assert.fail('Изменение не дошло до участника.')
    await sleep(5)
  }
}

async function setup(t, count, extensions) {
  const frames = new Map()
  function seat() {
    const changes = []
    const table = createRunnerService({ onChange: s => changes.push(s), extensions })
    frames.set(table, changes)
    t.after(() => table.close())
    return table
  }
  const owner = seat(), build = gameBuild()
  owner.open(createSession(build), build)
  const { endpoint } = await owner.host({ host, port: 0, password, name: 'Марта' })
  const join = async (name, port = endpoint.port) => {
    const client = seat()
    await client.join({ host, port, password, name })
    return client
  }
  const guests = []
  for (const name of ['Лев', 'Тая', 'Ира', 'Ада'].slice(0, count)) guests.push(await join(name))
  await until(() => guests.every(g => g.status().members.length === count + 1))
  return { owner, guests, frames, join, endpoint }
}

async function relay(t, port) {
  const sockets = new Set()
  const server = createServer(a => {
    const b = connect({ host, port })
    for (const [from, to] of [[a, b], [b, a]]) {
      sockets.add(from)
      from.on('error', () => from.destroy())
      from.on('close', () => { sockets.delete(from); to.destroy() })
      from.pipe(to)
    }
  })
  server.listen(0, host)
  await once(server, 'listening')
  const cut = () => { for (const socket of sockets) socket.destroy() }
  t.after(() => { cut(); server.close() })
  return { port: server.address().port, cut }
}

test('Листочек по TLS · общая страница, закрытый лист и три собеседника без владельца и наблюдателя', async t => {
  const { owner, guests: [a, b, c, other], frames } = await setup(t, 4)
  const before = owner.save()
  const trio = group(a, b, c)
  for (const log of frames.values()) log.length = 0
  assert.equal((await put(a, personal, 0, '#999888')).ok, true)
  assert.equal((await put(b, trio, 0, '#889911', 'draw-B')).ok, true)
  assert.equal((await put(b, trio, 0, '#889911', 'draw-B')).duplicate, true)
  await until(() => a.status().paper.pages.length === 2 && c.status().paper.pages.length === 1)
  for (const outsider of [owner, other]) {
    assert.equal(frames.get(outsider).length, 0, 'Нет уведомления о чужом жесте')
    assert.deepEqual(outsider.status().paper.pages, [])
    assert.equal((await outsider.check(query(outsider, trio))).code, 'FORBIDDEN')
    assert.equal((await put(outsider, trio)).code, 'FORBIDDEN')
    assert.deepEqual(await get(outsider, personal), [])
    assert.deepEqual(await get(outsider, group(a, b, c, outsider)), [])
  }
  assert.equal((await a.check({ ...query(a, personal), owner: b.status().me })).code, 'INVALID')
  assert.equal((await get(a, personal))[0].color, '#999888')
  assert.deepEqual(await get(b, personal), [])
  assert.deepEqual(await get(a, group(c, b, a)), await get(b, trio))
  assert.equal((await get(c, group(b, c, a)))[0].owner, b.status().me)
  assert.deepEqual(await get(c, group(a, c)), [])
  assert.equal((await put(c, group(c, a, b), 1)).ok, true)
  assert.equal((await change(a, trio, 'clearAll', 2)).code, 'FORBIDDEN')
  assert.equal((await change(a, trio, 'remove', 2, { ids: [1] })).code, 'FORBIDDEN')
  assert.equal((await change(a, common, 'add', 0, { line: { ...line, owner: 'gm' } })).code, 'INVALID')
  assert.equal((await change(a, common, 'add', 0, { line, owner: 'gm' })).code, 'INVALID')
  assert.equal((await put(c, common)).ok, true)
  await until(() => other.status().paper.pages.length === 1)
  assert.equal((await get(other, common))[0].owner, c.status().me)
  assert.equal((await change(c, common, 'clearAll', 1)).code, 'FORBIDDEN')
  assert.equal((await change(owner, common, 'clearAll', 1)).ok, true)
  await until(() => other.status().paper.pages[0].version === 2)
  assert.deepEqual(await get(c, common), [])
  await owner.sendChat('Синхронизация')
  await until(() => other.status().chat.length === 1)
  for (const log of frames.values()) assert.doesNotMatch(JSON.stringify(log), /#889911|#999888|"points":/)
  assert.deepEqual(owner.save(), before)
})

test('Листочек по TLS · после смены роли права каждого места прежние, старые команды и подмена отклоняются', async t => {
  const { owner, guests: [a, b, c] } = await setup(t, 3)
  const sid = owner.status().view.sessionId
  assert.ok((await put(owner, personal, 0, '#b3951f')).ok)
  assert.ok((await put(a, personal, 0, '#ffe000')).ok)
  assert.ok((await put(owner, group(owner, b), 0, '#412389')).ok)
  assert.ok((await put(owner, common)).ok)
  const earlier = { ...query(a, personal), sessionId: sid, revision: 0, requestId: 'stale' }
  assert.ok((await owner.dispatch({ kind: 'delegate', player: a.status().me })).ok)
  await until(() => [a,b,c].every(s => s.status().gmId === a.status().me))
  assert.notEqual(owner.status().me, 'gm')
  assert.equal((await a.check(earlier)).code, 'SESSION')
  assert.equal((await get(a, personal))[0].color, '#ffe000')
  assert.equal((await get(owner, personal))[0].color, '#b3951f')
  assert.equal((await get(b, group(b, owner)))[0].owner, owner.status().me)
  assert.equal((await get(a, common))[0].owner, owner.status().me)
  assert.equal((await a.check(query(a, group(b, owner)))).code, 'FORBIDDEN')
  assert.equal((await change(owner, common, 'clearAll', 1)).code, 'FORBIDDEN')
  assert.equal((await change(a, common, 'clearAll', 1)).ok, true)
  assert.equal((await a.dispatch({ kind: 'delegate', player: c.status().me })).ok, true)
  await until(() => b.status().gmId === c.status().me && c.status().view.role === 'gm')
  assert.deepEqual(await get(c, personal), [])
  assert.equal((await c.check(query(c, group(b, owner)))).code, 'FORBIDDEN')
  assert.equal((await get(a, personal))[0].color, '#ffe000')
  assert.equal((await get(owner, group(owner, b)))[0].color, '#412389')
})

test('Листочек по TLS · разрыв, возврат с билетом и новый вход под прежним именем', async t => {
  const { owner, guests: [a], endpoint, join } = await setup(t, 1)
  const tunnel = await relay(t, endpoint.port)
  const b = await join('Варя', tunnel.port)
  const original = b.status().me
  assert.ok((await put(b, personal)).ok)
  assert.ok((await put(a, group(a, b))).ok)
  assert.ok((await owner.dispatch({ kind: 'delegate', player: original })).ok)
  await until(() => b.status().view.role === 'gm')
  tunnel.cut()
  await until(() => b.status().connection === 'disconnected' && a.status().gmId === owner.status().me)
  assert.equal(b.status().paper, null)
  assert.equal(owner.status().paper.pages.length, 0)
  const again = await b.reconnect()
  assert.equal(again.me, original)
  assert.equal(again.view.role, 'player')
  assert.equal((await get(b, personal))[0].owner, original)
  assert.equal((await get(b, group(b, a)))[0].owner, a.status().me)
  const old = group(a, b)
  b.leave()
  await until(() => a.status().members.length === 2 && !a.status().paper.pages.length)
  const second = await join('Варя')
  assert.notEqual(second.status().me, original)
  assert.deepEqual(await get(second, personal), [])
  assert.deepEqual(await get(second, group(second, a)), [])
  assert.equal((await second.check(query(second, old))).code, 'FORBIDDEN')
  owner.leave()
  await until(() => second.status().connection === 'offline')
  assert.equal(second.status().paper, null)
})

test('Листочек по TLS · при переносе хоста чтение работает, записи приостановлены', async t => {
  let frozen = false
  const { owner, guests: [a] } = await setup(t, 1, { frozen: () => frozen })
  assert.ok((await put(a, common)).ok)
  frozen = true
  assert.equal((await put(a, personal)).code, 'PAUSED')
  assert.equal((await change(owner, common, 'clearAll', 1)).code, 'PAUSED')
  assert.equal((await get(a, common)).length, 1)
  frozen = false
  assert.equal((await put(a, personal)).ok, true)
})
