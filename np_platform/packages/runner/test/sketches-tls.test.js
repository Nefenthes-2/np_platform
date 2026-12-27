import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createServer, connect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { setTimeout as wait } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { openPractice } from '../../../desktop/practice.js'
import { createRunnerService } from '../index.js'
import { channel, digest, orderedSender, proof, roomKey, snapshotLimit, VERSION } from '../src/channel.js'
import { gameBuild } from '../qa/fixture.js'
import { atlasBuild } from '../qa/atlas.js'

const host = '127.0.0.1', password = 'Рисунки на маяке'
const query = (op, args = {}) => ({ kind: 'sketch', board: 'маяк', op, ...args })
function add(shape = 'line', color = '#ffe091', x = 0.5, y = 0.5, length = 2) {
  return query('add', { line: { shape, color, from: { x, y }, to: { x: x + length, y } } })
}
const assign = (actor, player) => ({ kind: 'assign', actor, player })

async function until(predicate) {
  const end = Date.now() + 8000
  while (!predicate()) {
    if (Date.now() > end) assert.fail('Истекло ожидание обновления стола.')
    await wait(5)
  }
}

function service(t) {
  const table = createRunnerService()
  t.after(() => table.close())
  return table
}

async function room(t, build = gameBuild()) {
  const gm = service(t)
  gm.open(createSession(build), build)
  const { endpoint } = await gm.host({ host, port: 0, password })
  async function join(name) {
    const guest = service(t)
    await guest.join({ ...endpoint, password, name })
    return guest
  }
  return { gm, endpoint, join }
}

async function send(table, cmd) {
  const reply = await table.dispatch(cmd)
  assert.ok(reply.ok, reply.message)
  return reply.view
}

test('Очередь TLS · при задержке объединяются лишь соседние рисунки до следующего ответа или состояния', () => {
  const socket = Object.assign(new EventEmitter(), { writable: true, writableNeedDrain: true })
  const messages = []
  const write = orderedSender(socket, msg => messages.push(msg))
  const draw = i => ({ type: 'sketches', sketches: [i] })
  const ack = { type: 'result', rpc: 'a', result: { ok: true } }
  const board = { type: 'state', view: { revision: 1 }, sketches: [] }
  write(draw(0))
  for (let i = 1; i <= 256; i++) write(draw(i))
  write(ack)
  write(draw(257))
  write(board)
  write(draw(258))
  write(draw(259))
  assert.deepEqual(messages, [draw(0)])
  socket.writableNeedDrain = false
  socket.emit('drain')
  assert.deepEqual(messages, [draw(0), draw(256), ack, draw(257), board, draw(259)])
})

test('TLS · у наблюдателя и ведущего общий слой. Права на удаление, повтор, поздний вход и смена сессии', async t => {
  const build = gameBuild()
  const gm = service(t)
  gm.open(createSession(build), build)
  const before = gm.save()
  await send(gm, add())
  const { endpoint } = await gm.host({ host, port: 0, password })
  const a = service(t), b = service(t)
  const start = await a.join({ ...endpoint, name: 'Ира', password })
  assert.equal(start.sketches[0].owner, 'gm')
  assert.equal(start.view.entities.ира.controlled, false)
  const first = { ...add('arrow', '#abcDEF'), requestId: 'совпадает' }
  const reply = await send(a, first)
  assert.deepEqual(reply, start.view)
  assert.equal((await a.dispatch(first)).duplicate, true)
  assert.equal((await a.dispatch({ ...add(), requestId: first.requestId })).code, 'CONFLICT')
  const late = await b.join({ ...endpoint, name: 'Лев', password })
  assert.deepEqual(late.sketches, a.status().sketches)
  await send(b, { ...add('inward'), requestId: first.requestId })
  await until(() => a.status().sketches.length === 3)
  const all = gm.status().sketches
  assert.deepEqual(all.map(s => s.owner), ['gm', start.me, late.me])
  assert.deepEqual(all.map(s => s.shape), ['line', 'arrow', 'inward'])
  assert.deepEqual(b.status().sketches, all)
  assert.deepEqual(a.status().sketches, all)
  const remove = query('remove', { id: all[1].id })
  assert.equal((await b.dispatch(remove)).code, 'FORBIDDEN')
  assert.equal((await a.dispatch(query('clearAll'))).code, 'FORBIDDEN')
  assert.equal((await a.dispatch({ ...add(), owner: 'gm' })).code, 'INVALID')
  assert.equal((await a.dispatch(query('remove', { id: all[0].id, role: 'gm' }))).code, 'INVALID')
  assert.equal((await b.check(add())).code, 'FORBIDDEN')
  assert.deepEqual(gm.status().sketches, all)
  await send(gm, query('clear'))
  await until(() => a.status().sketches.length === 2)
  await send(a, remove)
  assert.deepEqual(a.status().sketches, [all[2]])
  await send(gm, query('remove', { id: all[2].id }))
  await until(() => !a.status().sketches.length && !b.status().sketches.length)
  await send(a, add())
  await send(b, add())
  await send(a, query('clear'))
  assert.deepEqual(gm.status().sketches.map(s => s.owner), [late.me])
  await send(gm, query('clearAll'))
  await until(() => !b.status().sketches.length)
  assert.deepEqual(gm.save(), before)
  assert.deepEqual(b.status().chat, [])
  await send(b, add())
  const { view } = gm.replace(createSession(build), build, () => {})
  await until(() => [a, b].every(r => r.status().view?.sessionId === view.sessionId))
  for (const runner of [gm, a, b]) assert.deepEqual(runner.status().sketches, [])
  assert.equal((await a.dispatch({ ...first, sessionId: start.view.sessionId })).code, 'SESSION')
  await send(a, first)
  assert.equal(gm.leave().sketches[0].owner, start.me)
  await until(() => a.status().connection === 'offline')
  assert.deepEqual(a.status().sketches, [])
})

test('TLS до UI · не отправляем скрытую середину, проверяем отправителя и отзываем видимость', async t => {
  const { gm, endpoint } = await room(t, atlasBuild())
  // Между видимыми концами (63,45) и (65,45) тень стены (64,46).
  const hidden = add('inward', '#b91c88', 63.5, 45.5)
  const wall = add('arrow', '#997744', 63.5, 46.5)
  await send(gm, hidden)
  const secret = gm.status().sketches[0].id
  const messages = []
  const socket = tlsConnect({ ...endpoint, minVersion: 'TLSv1.3', rejectUnauthorized: false })
  t.after(() => socket.destroy())
  const write = channel(socket, snapshotLimit, async msg => {
    messages.push(msg)
    if (msg.type === 'hello') {
      const key = await roomKey(password, msg.salt)
      const fingerprint = digest(socket.getPeerCertificate().raw)
      write({ type: 'auth', version: VERSION, proof: proof(key, 'client', fingerprint, msg.challenge) })
    }
    if (msg.type === 'authorized') write({ type: 'enter', name: 'Штурман', role: 'gm' })
  })
  await until(() => messages.some(m => m.type === 'welcome'))
  const { id, view, sketches } = messages.find(m => m.type === 'welcome')
  assert.deepEqual(sketches, [])
  await send(gm, assign('ира', id))
  await until(() => messages.some(m => m.view?.revision === 1))
  const { tiles } = messages.at(-1).view.map
  assert.deepEqual(tiles[45].slice(63, 66), [1, null, 1])
  assert.equal(tiles[46][64], 0)
  const issue = async (rpc, cmd) => {
    write({ type: 'dispatch', rpc, who: 'gm',
      cmd: { ...cmd, sessionId: view.sessionId, revision: 1, requestId: rpc } })
    await until(() => messages.some(m => m.rpc === rpc))
    return messages.find(m => m.rpc === rpc).result
  }
  assert.equal((await issue('hidden', hidden)).ok, false)
  assert.equal((await issue('unknown', add('line', '#ff0088', 106, 74))).ok, false)
  assert.equal((await issue('extra', { ...wall, line: { ...wall.line, owner: 'gm' } })).ok, false)
  assert.equal((await issue('nested', { ...wall, line: { ...wall.line, from: { ...wall.line.from, note: 'скрытая строка' } } })).ok, false)
  assert.equal((await issue('role', query('clearAll'))).code, 'FORBIDDEN')
  assert.equal((await issue('wall', wall)).ok, true)
  const delta = messages.find(m => m.type === 'sketches')
  assert.equal(delta.view, undefined)
  assert.equal(delta.sketches.length, 1)
  assert.deepEqual(delta.sketches[0], { id: gm.status().sketches[1].id, owner: id, ...wall.line })
  await send(gm, add('line', '#0155cc', 104.5, 74.5))
  await send(gm, { kind: 'place', actor: 'ира', x: 80, y: 48 })
  await until(() => messages.some(m => m.view?.revision === 2))
  assert.equal(messages.filter(m => m.type === 'sketches').length, 1)
  assert.equal(messages.at(-1).view.map.fog.rows[46][64], '1')
  assert.deepEqual(messages.at(-1).sketches, delta.sketches)
  assert.doesNotMatch(JSON.stringify(messages), /#b91c88|#0155cc|скрытая строка/)
  assert.ok(!JSON.stringify(messages).includes(secret))
  await send(gm, { kind: 'place', actor: 'ира', x: 65, y: 45 })
  await until(() => messages.some(m => m.view?.revision === 3))
  assert.deepEqual(messages.at(-1).sketches, gm.status().sketches.slice(0, 2))
  await send(gm, assign('ира', null))
  await until(() => messages.some(m => m.view?.revision === 4))
  assert.deepEqual(messages.at(-1).sketches, [])
  assert.doesNotMatch(JSON.stringify(messages.at(-1)), /#b91c88|#997744|#0155cc/)
})

test('TLS · штрихи разведанной памяти и разных досок с одинаковыми координатами остаются раздельными', async t => {
  const { gm, join } = await room(t, atlasBuild())
  const guest = await join('Дозорный')
  await send(gm, assign('ира', guest.status().me))
  await until(() => guest.status().view.revision === 1)
  await send(gm, { kind: 'place', actor: 'ира', x: 72, y: 48 })
  await until(() => guest.status().view.revision === 2)
  assert.equal(guest.status().view.map.fog.rows[48][64], '1')
  await send(guest, add('arrow', '#11cc44', 64.5, 48.5, 1))
  await send(guest, add('line', '#337799', 72.5, 48.5))
  const home = guest.status().sketches
  const door = { kind: 'action', actor: 'ира', action: 'Дверь', args: {} }
  await send(guest, door)
  assert.equal(guest.status().view.map.board.id, 'архив')
  assert.deepEqual(guest.status().sketches, [])
  assert.deepEqual(gm.status().sketches, [])
  assert.equal((await guest.dispatch(query('clear'))).code, 'BOARD')
  assert.equal((await guest.dispatch({ ...add('line', '#101010', 64.5, 48.5), board: 'архив' })).ok, false)
  await send(guest, { ...add('inward', '#225577', 72.5, 48.5), board: 'архив' })
  const hall = guest.status().sketches
  assert.equal(hall.length, 1)
  assert.equal((await guest.dispatch(query('remove', { board: 'архив', id: home[1].id }))).code, 'FORBIDDEN')
  await send(guest, door)
  assert.deepEqual(guest.status().sketches, home)
  await send(gm, query('clearAll'))
  await until(() => !guest.status().sketches.length)
  await send(guest, door)
  assert.deepEqual(guest.status().sketches, hall)
})

test('Travel по TLS · чужой шаг не отменяет добавление. Доступ проверяется по текущей карте автора', async t => {
  const build = atlasBuild()
  build.scene.map.fog.memory = false
  const { gm, join } = await room(t, build)
  const [ira, lev] = await Promise.all([join('Ира'), join('Лев')])
  await send(gm, assign('ира', ira.status().me))
  await send(gm, assign('лев', lev.status().me))
  await until(() => [ira, lev].every(r => r.status().view.revision === 2))
  const { sessionId, revision, map } = ira.status().view
  const stroke = { ...add('arrow', '#11cc44', 62.5, 48.5), requestId: 'пока шли', sessionId, revision }
  assert.ok(map.tiles[48].slice(62, 65).every(v => v != null))
  await send(lev, { kind: 'action', actor: 'лев', action: 'Шаг', args: { x: 62, y: 50 } })
  const afterStep = gm.save()
  assert.equal(afterStep.revision, 3)
  const reply = await send(ira, stroke)
  assert.equal(reply.revision, 3)
  await until(() => lev.status().sketches.length === 1)
  const [drawn] = ira.status().sketches
  assert.deepEqual(lev.status().sketches, [drawn])
  assert.equal((await ira.dispatch(stroke)).duplicate, true)
  assert.equal((await ira.dispatch({ ...stroke, requestId: 'будущее', revision: 4 })).code, 'STALE')
  assert.equal((await ira.dispatch(query('remove', { revision, id: drawn.id }))).code, 'STALE')
  assert.equal((await ira.dispatch(query('clear', { revision }))).code, 'STALE')
  assert.equal((await ira.dispatch({ kind: 'mode', mode: 'Fight', actor: 'ира', revision })).code, 'STALE')
  assert.deepEqual(gm.status().sketches, [drawn])
  assert.deepEqual(gm.save(), afterStep)

  await send(gm, { kind: 'place', actor: 'ира', x: 65, y: 45 })
  await until(() => ira.status().view.revision === 4)
  const shaded = { ...add('inward', '#bb1133', 63.5, 45.5), revision: 4, requestId: 'тень' }
  assert.ok(ira.status().view.map.tiles[45].slice(63, 66).every(v => v != null))
  await send(gm, { kind: 'place', actor: 'ира', x: 64, y: 48 })
  await until(() => ira.status().view.revision === 5)
  assert.deepEqual(ira.status().view.map.tiles[45].slice(63, 66), [1, null, 1])
  assert.equal((await ira.dispatch(shaded)).code, 'INVALID')
  assert.deepEqual(gm.status().sketches, [drawn])
  await send(ira, { kind: 'action', actor: 'ира', action: 'Дверь', args: {} })
  assert.equal((await ira.dispatch({ ...stroke, requestId: 'другая карта' })).code, 'BOARD')
  assert.deepEqual(gm.status().sketches, [])
})

test('Тренировка использует обычного игрока. Смена хода сохраняет рисунок', async t => {
  const updates = []
  const practice = await openPractice(gameBuild(), { seed: 1, change: s => updates.push(s) })
  t.after(() => practice.close())
  const guest = practice.table
  const start = guest.status()
  assert.ok(start.practice)
  await send(guest, add('inward'))
  assert.equal(updates.at(-1).sketches[0].owner, start.me)
  assert.deepEqual(guest.status().view, start.view)
  assert.equal((await guest.dispatch(query('clearAll'))).code, 'FORBIDDEN')
  const after = await send(guest, { kind: 'endTurn', actor: 'ира' })
  assert.equal(after.turns.current, 'лев')
  assert.equal(guest.status().sketches.length, 1)
  await send(guest, query('clear'))
  assert.deepEqual(guest.status().sketches, [])
})

test('TLS · endTeam проверяет весь остаток команды в Engine. Рисование не занимает подтверждение хода', async t => {
  const build = gameBuild()
  build.scene.mode = 'Fight'
  build.scene.participants.push('щит')
  build.scene.modes = { Fight: { flow: 'turns', teams: [
    { label: 'Дозор', members: ['ира', 'лев'] }, { label: 'Пост', members: ['щит'] },
  ] } }
  const { gm, join } = await room(t, build)
  const guest = await join('Дозорный')
  const { me } = guest.status()
  await send(gm, assign('ира', me))
  await until(() => guest.status().view.revision === 1)
  const finish = { kind: 'endTeam', actor: 'ира', requestId: 'передача', revision: 2 }
  assert.equal((await guest.dispatch({ ...finish, revision: 1 })).code, 'CONTROL')
  assert.equal((await guest.check(finish)).code, 'FORBIDDEN')
  await send(gm, assign('лев', me))
  await until(() => guest.status().view.revision === 2)
  assert.equal(guest.status().view.turns.team.canEnd, true)
  const [ink, passed] = await Promise.all([send(guest, add()), send(guest, finish)])
  assert.equal(ink.revision, 2)
  assert.equal(passed.revision, 3)
  assert.equal(passed.turns.current, 'щит')
  assert.equal(passed.journal.at(-1).kind, 'endTeam')
  assert.equal((await guest.dispatch(finish)).duplicate, true)
  assert.equal(gm.status().view.revision, 3)
  assert.deepEqual(gm.status().sketches, guest.status().sketches)
})

// Пропускаем зашифрованные команды на отдельный временный стол. Ответ
// можно задержать до разрыва, не вмешиваясь в протокол комнаты.
async function relay(t, endpoint) {
  let muted = false
  const sockets = new Set()
  const server = createServer(client => {
    const remote = connect(endpoint)
    for (const [a, b] of [[client, remote], [remote, client]]) {
      sockets.add(a)
      a.on('data', data => { if (!muted || a === client) b.write(data) })
      a.on('error', () => a.destroy())
      a.on('close', () => { sockets.delete(a); b.destroy() })
    }
  })
  server.listen(0, host)
  await once(server, 'listening')
  function cut() {
    for (const socket of sockets) socket.destroy()
    muted = false
  }
  t.after(() => { cut(); server.close() })
  return { port: server.address().port, mute() { muted = true }, cut }
}

test('TLS · потеря подтверждения, повтор и актуальный туман при возвращении', async t => {
  const { gm, endpoint } = await room(t, atlasBuild())
  const cable = await relay(t, endpoint)
  const guest = service(t)
  const { me } = await guest.join({ host, port: cable.port, name: 'Штурман', password })
  await send(gm, assign('ира', me))
  await until(() => guest.status().view.revision === 1)
  const stroke = { ...add('arrow', '#11bbaa', 64.5, 48.5), requestId: 7, revision: 1 }
  cable.mute()
  const lost = assert.rejects(guest.dispatch(stroke))
  await until(() => gm.status().sketches.length === 1)
  cable.cut()
  await lost
  await until(() => guest.status().connection === 'disconnected')
  assert.deepEqual(guest.status().sketches, [])
  const back = await guest.reconnect()
  assert.equal(back.me, me)
  assert.deepEqual(back.recovery, { requestId: 7, ok: true })
  assert.deepEqual(back.sketches, gm.status().sketches)
  assert.equal((await guest.dispatch(stroke)).duplicate, true)
  assert.equal(gm.status().sketches.length, 1)

  cable.mute()
  const step = { kind: 'action', actor: 'ира', action: 'Шаг', args: { x: 65, y: 48 }, requestId: 8 }
  const action = assert.rejects(guest.dispatch(step))
  const drawing = assert.rejects(guest.dispatch({ ...stroke, requestId: 9, revision: 2 }))
  await until(() => gm.status().sketches.length === 2)
  cable.cut()
  await Promise.all([action, drawing])
  await until(() => guest.status().connection === 'disconnected')
  await send(gm, assign('ира', null))
  const unassigned = await guest.reconnect()
  assert.deepEqual(unassigned.recovery, { requestId: 8, ok: true })
  assert.deepEqual(unassigned.sketches, [])
  await send(gm, assign('ира', me))
  await until(() => guest.status().sketches.length === 2)
  await send(guest, query('clear'))
  assert.deepEqual(gm.status().sketches, [])
})

test('TLS · четыре автора заполняют доску. Лимиты на человека и на общую доску не вытесняют старые линии', async t => {
  const { gm, join } = await room(t)
  const clients = await Promise.all(['Ира', 'Лев', 'Ян', 'Нина'].map(join))
  const before = gm.save()
  const fill = guest => Promise.all(Array.from({ length: 32 }, (_, requestId) =>
    send(guest, { ...add(), requestId })))
  await Promise.all(clients.map(fill))
  await until(() => clients.every(c => c.status().sketches.length === 128))
  const full = gm.status().sketches
  assert.equal(new Set(full.map(s => s.id)).size, 128)
  for (const c of clients) {
    assert.deepEqual(c.status().sketches, full)
    assert.equal((await c.dispatch(add())).code, 'LIMIT')
  }
  assert.equal(gm.dispatch(add()).code, 'LIMIT')
  assert.deepEqual(gm.status().sketches, full)
  const clearedOwner = clients[0].status().me
  await send(clients[0], query('clear'))
  assert.equal(gm.status().sketches.length, 96)
  await send(gm, add('inward'))
  await until(() => clients.every(c => c.status().sketches.length === 97))
  const now = gm.status().sketches
  assert.deepEqual(now.slice(0, -1), full.filter(s => s.owner !== clearedOwner))
  assert.equal(now.at(-1).owner, 'gm')
  assert.deepEqual(gm.save(), before)
})

test('TLS · новый вход с тем же именем не даёт прав на рисунок прежнего участника', async t => {
  const { gm, join } = await room(t)
  const guest = await join('Пилот')
  await send(guest, add())
  const [stroke] = guest.status().sketches
  guest.leave()
  await until(() => gm.status().members.length === 1)
  const next = await join('Пилот')
  assert.notEqual(next.status().me, stroke.owner)
  assert.equal((await next.dispatch(query('remove', { id: stroke.id }))).code, 'FORBIDDEN')
  await send(next, query('clear'))
  assert.deepEqual(gm.status().sketches, [stroke])
})
