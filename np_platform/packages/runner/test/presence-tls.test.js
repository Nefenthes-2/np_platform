import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { connect as connectTLS } from 'node:tls'
import { setTimeout as sleep } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { channel, digest, proof, roomKey, snapshotLimit, VERSION } from '../src/channel.js'
import { exchangeVersion } from '../src/exchange.js'
import { pictureVersion } from '../src/pictures.js'
import { presenceVersion } from '../src/presence.js'
import { gameBuild } from '../qa/fixture.js'
import { atlasBuild } from '../qa/atlas.js'
import { expeditionBuild } from '../qa/expedition.js'

const host = '127.0.0.1', password = 'Test table · 7'
const room = (t, op, payload, sessionId = t.status().view?.sessionId) =>
  t.exchange('room.' + op, payload, sessionId)
const ping = (t, x, y, board = 'маяк') => room(t, 'ping', { board, x, y })
const pause = (t, active, text = '') => room(t, 'break', { active, text })
const away = (t, value) => room(t, 'away', { away: value })
const assign = (actor, t) => ({ kind: 'assign', actor, player: t?.status().me ?? null })
const lead = player => ({ kind: 'delegate', player })
const end = { kind: 'endTurn', actor: 'ира' }
const step = { kind: 'action', actor: 'ира', action: 'Шаг', args: { x: 1, y: 1 } }

async function until(ready) {
  const end = Date.now() + 8000
  while (!ready()) {
    if (Date.now() > end) assert.fail('Изменение не дошло до участника.')
    await sleep(8)
  }
}

async function setup(t, build = gameBuild(), start) {
  const frames = new Map()
  function seat() {
    const data = []
    const table = createRunnerService({ onChange: status => data.push(status) })
    t.after(() => table.close())
    frames.set(table, data)
    return table
  }
  const owner = seat()
  owner.open(createSession(build), build)
  if (start) await start(owner)
  const { endpoint } = await owner.host({ host, port: 0, name: 'Феликс', password })
  async function join(name, port = endpoint.port) {
    const guest = seat()
    await guest.join({ host, port, name, password })
    return guest
  }
  async function play(table, cmd) {
    const result = await table.dispatch(cmd)
    assert.ok(result.ok, result.message)
    const { sessionId, revision } = result.view
    await until(() => Array.from(frames.keys()).every(p => {
      const { view } = p.status()
      return !view || (view.sessionId === sessionId && view.revision === revision)
    }))
    return result.view
  }
  return { owner, join, endpoint, play, frames }
}

test('Хост, игрок и зритель · источник, ограничение частоты и истечение без следующего хода', async t => {
  const build = gameBuild()
  build.grid = 'both'
  build.scene.map.grid = 'hex'
  const { owner, join, play, frames } = await setup(t, build)
  const a = await join('Alice'), b = await join('Борис')
  assert.equal(a.status().view.map.grid, 'hex')
  await play(owner, assign('ира', a))
  const before = owner.save()
  const journals = new Map([owner, a, b].map(p => [p, p.status().view.journal]))
  const { me, diagnostics } = a.status()
  assert.equal(diagnostics.connection, 'client')
  assert.equal(diagnostics.revision, before.revision)
  assert.ok(Number.isInteger(diagnostics.latencyMs) && diagnostics.latencyMs >= 0 && diagnostics.canPing)
  assert.equal(b.status().diagnostics.canPing, false)
  await assert.rejects(ping(b, 1, 0), { code: 'FORBIDDEN' })
  await assert.rejects(room(a, 'ping', { board: 'маяк', x: 1, y: 1, from: 'gm' }), { code: 'INVALID' })
  await assert.rejects(room(b, 'away', { away: true, player: me }), { code: 'INVALID' })
  await ping(a, 2, 0)
  await until(() => b.status().pings.length === 1)
  await assert.rejects(ping(a, 1, 1), { code: 'LIMIT' })
  const marker = owner.status().pings[0]
  assert.deepEqual([marker.from, marker.name, marker.inkSlot, marker.x, marker.y], [me, 'Alice', 1, 2, 0])
  for (const p of [owner, a, b]) {
    const state = p.status()
    assert.equal(state.pings[0].id, marker.id)
    assert.deepEqual(state.view.journal, journals.get(p))
    assert.equal(state.view.revision, before.revision)
    assert.deepEqual(state.chat, [])
  }
  await sleep(825)
  await ping(a, 0, 0)
  await until(() => b.status().pings[0]?.x === 0)
  assert.equal(owner.status().pings.length, 1)
  assert.notEqual(owner.status().pings[0].id, marker.id)
  await until(() => [owner, a, b].every(p => frames.get(p).at(-1).pings.length === 0))
  assert.ok(Date.now() >= marker.expiresAt)
  assert.deepEqual(owner.save(), before)
})

test('Туман · доступ только при прямом обзоре, отзыв без повторной выдачи', async t => {
  const { owner, join, play, frames } = await setup(t, expeditionBuild())
  const a = await join('Ира'), b = await join('Лев')
  await play(owner, assign('ира', a))
  const count = frames.get(b).length
  await ping(a, 64, 48)
  // Synchronize with the host without causing a world update.
  await assert.rejects(ping(b, 64, 48), { code: 'FORBIDDEN' })
  assert.equal(frames.get(b).length, count)
  assert.equal(b.status().pings.length, 0)
  await play(owner, assign('лев', b))
  assert.equal(b.status().view.map.fog.rows[48][64], '2')
  assert.equal(b.status().pings.length, 0, 'Нет повтора старого сигнала при назначении')
  await ping(owner, 64, 48)
  await until(() => a.status().pings.length === 2 && b.status().pings.length === 1)
  const shared = b.status().pings[0].id
  await play(owner, { kind: 'place', actor: 'лев', x: 80, y: 48 })
  assert.equal(b.status().view.map.fog.rows[48][64], '1')
  assert.equal(b.status().pings.length, 0)
  await assert.rejects(ping(b, 64, 48), { code: 'UNAVAILABLE' })
  await assert.rejects(ping(b, 127, 95), { code: 'UNAVAILABLE' })
  await play(owner, { kind: 'place', actor: 'лев', x: 61, y: 50 })
  assert.equal(b.status().pings.length, 0)
  await play(owner, assign('ира', null))
  assert.equal(a.status().diagnostics.canPing, false)
  assert.deepEqual(a.status().pings, [])
  assert.deepEqual(owner.status().pings.map(p => p.id), [shared])
  await play(owner, assign('ира', a))
  assert.deepEqual(a.status().pings, [])
  assert.deepEqual(owner.status().pings.map(p => p.id), [shared])
})

test('Другая доска в той же сессии · прежние координаты и старый сигнал не видны', async t => {
  const { owner, join, play } = await setup(t, atlasBuild())
  const a = await join('Лоцман')
  await play(owner, assign('ира', a))
  const before = a.status().view
  await ping(a, 64, 48)
  assert.ok(owner.status().pings.length)
  const open = { kind: 'action', actor: 'ира', action: 'Дверь', args: {} }
  const hall = await play(a, open)
  assert.equal(hall.sessionId, before.sessionId)
  assert.equal(hall.map.board.id, 'архив')
  await assert.rejects(ping(a, 64, 48), { code: 'UNAVAILABLE' })
  assert.deepEqual(owner.status().pings, [])
  assert.deepEqual(a.status().pings, [])
  await ping(owner, 64, 48, 'архив')
  await until(() => a.status().pings[0]?.board === 'архив')
  await play(a, open)
  assert.equal(a.status().view.map.board.id, 'маяк')
  assert.deepEqual(a.status().pings, [])
  assert.deepEqual(owner.status().pings, [])
})

test('Перерыв от местного ГМа до открытия комнаты · новый гость и смена ведущего', async t => {
  const { owner, join, play } = await setup(t, gameBuild(), async table => {
    await away(table, true)
    await pause(table, true, 'Через пять минут')
  })
  const a = await join('Анна'), b = await join('Bob')
  const before = owner.save()
  const old = owner.status()
  const actor = a.status().me
  for (const seat of [owner, a, b]) {
    assert.equal(seat.status().intermission.text, 'Через пять минут')
    assert.ok(seat.status().members.find(m => m.id === old.me).away)
    assert.equal((await seat.dispatch(end)).code, 'INTERMISSION')
  }
  await assert.rejects(pause(a, false), { code: 'FORBIDDEN' })
  await away(b, true)
  await b.sendChat('Отойду за чаем')
  await until(() => a.status().chat.at(-1)?.name === 'Bob')
  await play(owner, lead(actor))
  const hostId = owner.status().hostId
  assert.notEqual(hostId, 'gm')
  for (const seat of [owner, a, b]) {
    const status = seat.status()
    assert.equal(status.intermission.from, hostId)
    assert.equal(status.intermission.since, old.intermission.since)
    assert.equal(status.gmId, actor)
    assert.ok(status.members.find(m => m.id === hostId).away)
    assert.ok(status.members.find(m => m.name === 'Bob').away)
  }
  await assert.rejects(pause(owner, false), { code: 'FORBIDDEN' })
  await assert.rejects(room(a, 'break', { active: false }, old.view.sessionId), { code: 'SESSION' })
  await pause(a, true, 'Back in a minute')
  await until(() => b.status().intermission?.from === actor)
  assert.equal(owner.status().intermission.text, 'Back in a minute')
  assert.equal((await a.dispatch({ kind: 'time', amount: 5 })).code, 'INTERMISSION')
  assert.equal((await a.dispatch(assign('ира', b))).code, 'INTERMISSION')
  assert.equal((await a.dispatch({ kind: 'pause', paused: true })).code, 'INTERMISSION')
  assert.equal((await a.dispatch({ kind: 'mode', mode: 'Travel' })).code, 'INTERMISSION')
  assert.deepEqual(owner.save(), before)
  const paper = { kind: 'paper', page: 'common', members: [], paperId: b.status().paper.id }
  const line = { points: [5, 6, 12, 16], size: 7, color: '#395ae9' }
  assert.ok((await b.dispatch({ ...paper, op: 'add', version: 0, line })).ok)
  assert.equal((await a.check(paper)).sheet.lines.length, 1)
  await ping(a, 2, 1)
  await until(() => b.status().pings.length === 1)
  const author = b.status().pings[0]
  assert.deepEqual([author.from, author.name, author.inkSlot], [actor, 'Анна', 1])
  await play(owner, lead(hostId))
  assert.deepEqual(a.status().pings, [])
  assert.equal(a.status().view.role, 'player')
  await assert.rejects(pause(a, false), { code: 'FORBIDDEN' })
  await pause(owner, false)
  await until(() => !a.status().intermission && !b.status().intermission)
  assert.equal(b.status().members.find(m => m.name === 'Bob').away, true)
  await play(owner, assign('ира', b))
  const stepResult = await play(b, step)
  assert.equal(stepResult.entities.ира.position.x, 1)
  assert.equal(stepResult.entities.ира.fields.силы, 2)
  await away(b, false)
  assert.ok(!owner.status().members.find(m => m.name === 'Bob').away)
})

test('Остановка при живой очереди отклоняет ручные и автоматические команды, сохраняет проверки и связь', async t => {
  const { owner, join, play } = await setup(t)
  const a = await join('Павел')
  await play(owner, assign('ира', a))
  const before = owner.save()
  const known = a.status().view
  const prepared = { ...step, requestId: 'staged', revision: known.revision, sessionId: known.sessionId }
  assert.ok((await a.check(prepared)).ok)
  await pause(owner, true, 'Перерыв')
  assert.equal((await a.dispatch(prepared)).code, 'INTERMISSION')
  assert.equal((await a.dispatch(end)).code, 'INTERMISSION')
  assert.equal((await owner.dispatch({ kind: 'time', amount: 1 })).code, 'INTERMISSION')
  assert.ok((await a.check(prepared)).ok)
  await a.sendChat('/gm Подтверждаю')
  assert.equal(owner.status().chat.at(-1).text, 'Подтверждаю')
  assert.deepEqual(owner.save(), before)
  await pause(owner, false)
  assert.ok(!(await play(a, prepared)).paused)
  assert.equal((await a.dispatch(prepared)).duplicate, true)
  assert.equal(owner.status().view.entities.ира.fields.силы, 2)
  assert.equal(owner.status().view.revision, before.revision + 1)
})

// Only this test's proxy sockets are cut. Neither end of the forwarded TLS
// session is modified and no external address or fixed port is used.
async function relay(t, endpoint) {
  const sockets = new Set()
  const server = createServer(a => {
    const b = connect(endpoint)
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

test('Возврат по билету · остаются перерыв и личная отметка, пропадают старые сигналы и прежняя роль', async t => {
  const { owner, join, endpoint, play } = await setup(t)
  const proxy = await relay(t, endpoint)
  const a = await join('Алиса', proxy.port), b = await join('Марк')
  const id = a.status().me
  await play(owner, assign('ира', a))
  await away(a, true)
  await ping(a, 1, 0)
  await pause(owner, true, 'Пять минут')
  await until(() => b.status().pings.length === 1)
  proxy.cut()
  const broken = () => a.status().connection === 'disconnected' &&
    !owner.status().members.find(m => m.id === id)?.online
  await until(broken)
  await until(() => !b.status().pings.length)
  assert.equal(a.status().intermission, null)
  assert.deepEqual(a.status().pings, [])
  assert.equal(a.status().diagnostics.sessionId, null)
  const reconnected = await a.reconnect()
  assert.equal(reconnected.me, id)
  assert.equal(reconnected.intermission.text, 'Пять минут')
  assert.equal(reconnected.members.find(m => m.id === id).away, true)
  assert.deepEqual(reconnected.pings, [])
  await play(owner, lead(id))
  await pause(a, true, 'Короткий перерыв')
  proxy.cut()
  await until(() => broken() && b.status().gmId === owner.status().me)
  assert.equal(owner.status().intermission.text, 'Короткий перерыв')
  const returned = await a.reconnect()
  assert.equal(returned.view.role, 'player')
  assert.equal(returned.intermission.text, 'Короткий перерыв')
  await assert.rejects(pause(a, false), { code: 'FORBIDDEN' })
  await pause(owner, false)
  await a.leave()
  await until(() => owner.status().members.length === 2)
  const fresh = await join('Алиса')
  assert.notEqual(fresh.status().me, id)
  assert.equal(fresh.status().members.find(m => m.name === 'Алиса').away, false)
  assert.equal(fresh.status().intermission, null)
  assert.equal(fresh.status().diagnostics.canPing, false)
})

// Read the actual host packets, before client filtering or rendering.
async function observer(t, endpoint, name, modern) {
  const socket = connectTLS({ ...endpoint, minVersion: 'TLSv1.3', rejectUnauthorized: false })
  t.after(() => socket.destroy())
  const frames = []
  const send = channel(socket, snapshotLimit, async msg => {
    frames.push(msg)
    if (msg.type === 'hello') {
      const key = await roomKey(password, msg.salt)
      const fp = digest(socket.getPeerCertificate().raw)
      send({ type: 'auth', version: VERSION, proof: proof(key, 'client', fp, msg.challenge) })
    }
    if (msg.type === 'authorized')
      send({ type: 'enter', editions: true, delegation: true, pictures: pictureVersion,
        exchange: exchangeVersion, name, ...(modern && { presence: presenceVersion }) })
    if (msg.type === 'ping') send({ type: 'pong' })
  })
  const welcome = () => frames.find(m => m.type === 'welcome')
  await until(welcome)
  const { id, view } = welcome()
  async function ask(rpc, op, payload) {
    const start = frames.length
    send({ type: 'exchange', rpc, op, payload, sessionId: view.sessionId, user: 'gm', gm: true, from: 'gm' })
    const reply = () => frames.slice(start).find(m => m.rpc === rpc)
    await until(reply)
    return reply()
  }
  return { id, frames, ask }
}

test('Протокол TLS · прежний клиент и скрытые координаты не получают служебных пакетов', async t => {
  const { owner, endpoint, play } = await setup(t, expeditionBuild())
  const old = await observer(t, endpoint, 'Earlier', false)
  const spectator = await observer(t, endpoint, 'Viewer', true)
  const cell = { board: 'маяк', x: 64, y: 48 }
  await ping(owner, cell.x, cell.y)
  const id = owner.status().pings[0].id
  // A response on the same connection confirms that queued packets arrived.
  assert.equal((await spectator.ask('fake', 'room.break', { active: true })).code, 'FORBIDDEN')
  assert.equal((await old.ask('old', 'room.ping', cell)).code, 'UNAVAILABLE')
  assert.ok(!spectator.frames.some(m => m.type === 'presence'))
  assert.ok(!JSON.stringify(spectator.frames).includes(id))
  assert.equal((await spectator.ask('reject', 'room.ping', cell)).code, 'FORBIDDEN')
  await play(owner, { kind: 'assign', actor: 'ира', player: spectator.id })
  assert.equal((await spectator.ask('signal', 'room.ping', cell)).result.ok, true)
  const packet = spectator.frames.find(m => m.type === 'presence')
  assert.equal(packet.presence.pings.length, 1)
  assert.equal(packet.presence.pings[0].from, spectator.id)
  assert.equal(packet.presence.pings[0].name, 'Viewer')
  assert.ok(!JSON.stringify(spectator.frames).includes(id))
  assert.ok(!packet.view && !packet.members && !packet.extras && !packet.pictureRefs)
  assert.equal((await spectator.ask('signal', 'room.ping', cell)).code, 'DUPLICATE')
  await pause(owner, true, 'Wait')
  assert.equal((await old.ask('old2', 'room.away', { away: true })).code, 'UNAVAILABLE')
  assert.ok(!old.frames.some(m => m.type === 'presence' || m.presence?.pings))
  await pause(owner, false)
})
