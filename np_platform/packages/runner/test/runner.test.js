import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { channel, digest, proof, roomKey, snapshotLimit, VERSION } from '../src/channel.js'
import { gameBuild } from '../qa/fixture.js'

const host = '127.0.0.1', password = 'Латунная подзорная труба'
const walk = x => ({ kind: 'action', actor: 'ира', action: 'Шаг', args: { x, y: 1 } })
const give = { kind: 'action', actor: 'ира', action: 'Передать', args: { кому: 'лев' } }
const end = { kind: 'endTurn', actor: 'ира' }
const tune = { kind: 'action', actor: 'лев', action: 'Включить', args: { цель: 'щит' } }
const assign = (actor, player) => ({ kind: 'assign', actor, player })

async function until(predicate) {
  const end = Date.now() + 5000
  while (!predicate()) {
    if (Date.now() > end) assert.fail('Истекло время ожидания состояния.')
    await pause(10)
  }
}

function service(t, onChange) {
  const runner = createRunnerService({ onChange })
  t.after(() => runner.close())
  return runner
}

function open(t) {
  const gm = service(t)
  const build = gameBuild()
  gm.open(createSession(build), build)
  return gm
}

async function start(t) {
  const gm = open(t)
  const { endpoint } = await gm.host({ host, port: 0, password })
  return { gm, opts: { ...endpoint, password } }
}

async function play(runner, cmd) {
  const answer = await runner.dispatch(cmd)
  assert.ok(answer.ok, answer.message)
  return answer.view
}

// Реле не расшифровывает данные. Оно может оборвать оба плеча TCP или
// потерять ответ хоста после конкретного подтверждённого изменения мира.
async function relay(t, opts) {
  const pairs = new Set()
  let mute = false, downloaded = 0
  const server = createServer(client => {
    const remote = connect({ host, port: opts.port })
    pairs.add(client)
    pairs.add(remote)
    for (const [a, b] of [[client, remote], [remote, client]]) {
      a.on('data', data => {
        if (a === remote) downloaded += data.length
        if (a !== remote || !mute) b.write(data)
      })
      a.on('error', () => a.destroy())
      a.on('close', () => { pairs.delete(a); b.destroy() })
    }
  })
  server.listen(0, host)
  await once(server, 'listening')
  const cut = () => {
    for (const socket of pairs) socket.destroy()
    mute = false
  }
  t.after(() => { cut(); server.close() })
  return { cut, downloaded: () => downloaded, silence() { mute = true }, opts: { ...opts, port: server.address().port } }
}

test('Крупные портреты передаются при входе и не повторяются в командах, проверках и чате', async t => {
  const build = gameBuild()
  const bytes = 3 * 1024 * 1024
  build.assets.lamp.data = Buffer.alloc(bytes, 33).toString('base64')
  build.assets.lev = { mime: 'image/png', data: Buffer.alloc(bytes, 99).toString('base64') }
  build.ui.entities.лев.portrait = 'lev'
  const gm = service(t), client = service(t)
  gm.open(createSession(build), build)
  const { endpoint } = await gm.host({ host, port: 0, password })
  const cable = await relay(t, { ...endpoint, password })
  const begin = performance.now()
  let pulse = begin, longest = 0
  const clock = setInterval(() => {
    const now = performance.now()
    longest = Math.max(longest, now - pulse)
    pulse = now
  }, 10)
  t.after(() => clearInterval(clock))
  const { me, portraits } = await client.join({ ...cable.opts, name: 'Пилот' })
  assert.ok(portraits.lev.endsWith(build.assets.lev.data))
  assert.ok(portraits.lamp.endsWith(build.assets.lamp.data))
  const initial = cable.downloaded(), connected = performance.now()
  assert.ok(initial > 2 * bytes)
  await play(gm, assign('ира', me))
  await until(() => client.status().view.entities.ира.controlled)
  const checks = await Promise.all(Array.from({ length: 15 }, () => client.check(walk(1))))
  assert.ok(checks.every(r => r.ok))
  await play(client, walk(1))
  await client.sendChat('Вижу оба портрета.')
  const extra = cable.downloaded() - initial
  t.diagnostic('Максимальный интервал между тиками основного процесса ' + Math.round(longest) + ' мс.')
  t.diagnostic('Вход ' + Math.round(connected - begin) + ' мс, ' + initial + ' байт. Назначение, 15 проверок, ход и чат ' +
    Math.round(performance.now() - connected) + ' мс, ' + extra + ' байт.')
  assert.ok(extra < 65536)
  assert.deepEqual(client.status().portraits, portraits)
})

test('Локально — цена, отказ, передача, сохранение посреди хода и повторное открытие', async t => {
  const gm = open(t)
  assert.equal(gm.status().connection, 'local')
  assert.equal(gm.status().view.entities.тайник.label, 'Запасная линза')
  assert.deepEqual(gm.check(walk(1)).costs, [{ id: 'ира', field: 'силы', amount: 2 }])
  await play(gm, walk(1))
  assert.equal(gm.dispatch(walk(3)).ok, false)
  assert.equal(gm.status().view.entities.ира.fields.силы, 2)
  for (const cmd of [walk(2), give, end, tune]) await play(gm, cmd)
  const state = JSON.parse(JSON.stringify(gm.save()))
  gm.close()
  const build = gameBuild()
  const current = gm.open(createSession(build, { state }), build).view
  assert.equal(current.turns.current, 'лев')
  assert.equal(current.entities.лев.fields.силы, 2)
  assert.equal(current.entities.ключ.fields.owner, 'лев')
  assert.equal(current.entities.щит.fields.готовность, 1)
  assert.equal((await play(gm, tune)).entities.щит.fields.свет, true)
  assert.equal(gm.dispatch(tune).ok, false)
})

test('Выбывание — фигуры остаются на карте, последнего можно вернуть из прежнего снимка', async t => {
  const gm = open(t)
  await play(gm, assign('ира', 'local:Ира'))
  const save = gm.save()
  const next = await play(gm, { kind: 'remove', actor: 'ира' })
  assert.equal(next.turns.current, 'лев')
  assert.deepEqual(next.assignments, {})
  assert.deepEqual(next.entities.ира.position, { x: 0, y: 1 })
  const last = await play(gm, { kind: 'remove', actor: 'лев' })
  assert.equal(last.turns.current, null)
  assert.deepEqual(last.turns.order, [])
  assert.deepEqual(last.entities.лев.actions, [])
  assert.equal(gm.dispatch({ kind: 'skip' }).ok, false)
  const build = gameBuild()
  const restored = gm.open(createSession(build, { state: save }), build)
  assert.deepEqual(restored.view.turns.order, ['ира', 'лев'])
  assert.deepEqual(restored.view.pending, ['ира'])
})

test('Гость TLS проверяет клетки одной пачкой, идёт до зоны и возвращается из боя один раз', async t => {
  const gm = service(t), guest = service(t)
  const build = gameBuild()
  build.scene.mode = 'Travel'
  build.scene.modes = {
    Travel: { flow: 'free', to: ['Fight'], movement: ['Шаг'], stepStart: null },
    Fight: { flow: 'turns', to: ['Travel'], movement: ['Шаг'] },
  }
  build.scene.zones = [{ mode: 'Fight', cells: [{ x: 1, y: 1 }], participants: ['ира'] }]
  gm.open(createSession(build), build)
  const { endpoint } = await gm.host({ host, port: 0, password })
  const { me } = await guest.join({ ...endpoint, name: 'Пилот', password })
  const cells = { kind: 'cells', actor: 'ира', action: 'Шаг', cells: [{ x: 1, y: 1 }, { x: 2, y: 0 }] }
  const route = { ...walk(2), kind: 'route' }
  const mode = { kind: 'mode', mode: 'Fight', actor: 'ира' }
  const waitSync = async () => {
    const { revision } = gm.status().view
    await until(() => guest.status().view.revision === revision)
  }
  assert.equal((await guest.check(route)).ok, false)
  assert.equal((await guest.check(cells)).ok, false)
  assert.equal((await guest.dispatch(cells)).code, 'FORBIDDEN')
  assert.equal((await guest.dispatch({ kind: 'pause', paused: true })).code, 'FORBIDDEN')
  await play(gm, assign('ира', me))
  await play(gm, assign('лев', me))
  await play(gm, { kind: 'pause', paused: true })
  await waitSync()
  assert.ok(guest.status().view.paused)
  assert.equal((await guest.check(cells)).code, 'PAUSED')
  assert.equal((await guest.dispatch(route)).ok, false)
  await play(gm, { kind: 'pause', paused: false })
  await play(gm, { kind: 'modeAccess', allowed: false })
  await waitSync()
  assert.deepEqual(guest.status().view.modes, [])
  assert.equal((await guest.dispatch(mode)).ok, false)
  await play(gm, { kind: 'modeAccess', allowed: true })
  await waitSync()
  assert.equal((await guest.dispatch({ ...mode, participants: ['ира'] })).code, 'FORBIDDEN')
  const { revision } = guest.status().view
  const options = await guest.check(cells)
  assert.equal(options.revision, revision)
  assert.deepEqual(options.cells, [{ x: 1, y: 1, costs: [{ id: 'ира', field: 'силы', amount: 2 }] }])
  const path = await guest.check(route)
  assert.deepEqual(path.path, [{ x: 1, y: 1 }])
  assert.equal(path.revision, revision)
  assert.equal(gm.status().view.revision, revision)
  assert.doesNotMatch(JSON.stringify(path), /тайник|секрет|receipts|zones|world|seed|script/)
  const confirmed = { ...route, revision, requestId: 'переход' }
  const now = await play(guest, confirmed)
  assert.equal(now.mode.id, 'Fight')
  assert.equal(now.entities.ира.position.x, 1)
  assert.equal(now.entities.ира.fields.силы, 2)
  assert.equal(now.entities.лев.controlled, false)
  assert.equal(now.entities.лев.assigned, true)
  assert.equal((await guest.dispatch(confirmed)).duplicate, true)
  assert.equal(gm.status().view.revision, revision + 1)
  const again = await play(guest, { ...mode, mode: 'Travel' })
  assert.equal(again.mode.id, 'Travel')
  assert.equal(again.entities.лев.controlled, true)
  assert.equal(again.entities.ира.fields.силы, 2)
})

test('Открытие новой игры отменяет ожидающий вход и запуск прежней комнаты', async t => {
  const sockets = new Set()
  const server = createServer(socket => sockets.add(socket))
  server.listen(0, host)
  await once(server, 'listening')
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  const runner = service(t)
  const waiting = assert.rejects(runner.join({ host, port: server.address().port, password, name: 'Ира' }), /отменено/)
  await until(() => sockets.size === 1)
  const build = gameBuild()
  runner.open(createSession(build), build)
  await waiting
  const hosting = assert.rejects(runner.host({ host, port: 0, password }), /отменено/)
  const next = runner.open(createSession(build), build)
  await hosting
  assert.equal(next.connection, 'local')
  assert.deepEqual(runner.status(), next)
})

test('Вход — пароль, занятое имя, конфликт портов, общий чат и явный выход', async t => {
  const { gm, opts } = await start(t)
  const first = service(t), second = service(t)
  await assert.rejects(first.join({ ...opts, name: 'Ира', password: 'чужой' }), /пароль/)
  assert.equal(first.status().connection, 'offline')
  await assert.rejects(open(t).host(opts), /занят/)
  await first.join({ ...opts, name: 'Ира' })
  await assert.rejects(second.join({ ...opts, name: 'ИРА' }), /занято/)
  await second.join({ ...opts, name: 'Лев' })
  await first.sendChat('<img src=x> Привет, Лев!')
  await gm.sendChat('Первый ход')
  await until(() => second.status().chat.length === 2)
  assert.deepEqual(second.status().chat, gm.status().chat)
  assert.equal(second.status().members.length, 3)
  assert.throws(() => first.save(), /ведущему/)
  await assert.rejects(first.sendChat(' '.repeat(1001)))
  first.leave()
  await until(() => gm.status().members.length === 2)
  assert.equal(gm.leave().connection, 'local')
  await until(() => second.status().connection === 'offline')
  assert.match(second.status().message, /завершил/)
})

test('Приватный запрос свободной фигуры, решение ведущего, конкурирующий запрос и скрытие', async t => {
  const { gm, opts } = await start(t)
  const first = service(t), second = service(t)
  const a = await first.join({ ...opts, name: 'Кира' })
  const b = await second.join({ ...opts, name: 'Борис' })
  const ask = actor => ({ kind: 'requestControl', actor })
  const offer = (...participants) => ({ kind: 'pool', participants })
  assert.deepEqual(a.pool, [])
  assert.equal((await first.dispatch(ask('лев'))).ok, false)
  assert.equal((await first.dispatch(offer('лев'))).ok, false)
  assert.equal(gm.dispatch(offer('тайник')).ok, false)
  await play(gm, offer('лев', 'ира'))
  await until(() => first.status().pool.length === 2 && second.status().pool.length === 2)
  assert.equal((await first.dispatch(ask('щит'))).ok, false)
  await play(first, { ...ask('лев'), player: b.me })
  assert.deepEqual(gm.status().requests, [{ player: a.me, actor: 'лев' }])
  assert.equal(first.status().requested, 'лев')
  assert.equal(second.status().requested, null)
  assert.equal(second.status().requests, undefined)
  assert.equal(second.status().chat.length, 0)
  assert.equal(first.status().view.entities.лев.controlled, false)
  const decline = { kind: 'declineControl', actor: 'лев', player: a.me }
  assert.equal((await second.dispatch(decline)).ok, false)
  await play(gm, decline)
  await until(() => first.status().notice.includes('отклонил'))
  await play(first, ask('ира'))
  await play(first, ask(null))
  assert.deepEqual(gm.status().requests, [])
  await play(first, ask('ира'))
  await play(second, ask('ира'))
  assert.equal(gm.status().view.revision, 0)
  await play(gm, assign('ира', b.me))
  await until(() => second.status().view.entities.ира.controlled && first.status().requested === null)
  assert.deepEqual(gm.status().requests, [])
  assert.equal(first.status().view.entities.ира.fields.код, undefined)
  assert.equal((await first.dispatch(ask('ира'))).ok, false)
  await play(first, ask('лев'))
  await play(gm, { kind: 'hide', actor: 'лев', hidden: true })
  await until(() => !first.status().view.entities.лев)
  assert.deepEqual(first.status().pool, [])
  assert.equal(first.status().requested, null)
  assert.equal(gm.dispatch(offer('лев')).ok, false)
})

test('Сетевой «Маяк» — два игрока, потеря ответа № 7, возврат, дубль и конфликт', async t => {
  const { gm, opts } = await start(t)
  const cable = await relay(t, opts)
  const ira = service(t), lev = service(t)
  const a = await ira.join({ ...cable.opts, name: 'А' })
  const b = await lev.join({ ...cable.opts, name: 'Б' })
  assert.deepEqual(a.portraits, { lamp: 'data:image/png;base64,YWJj' })
  assert.equal((await ira.dispatch(walk(1))).ok, false)
  await play(gm, assign('ира', a.me))
  await play(gm, assign('лев', b.me))
  await until(() => lev.status().view.revision === 2 && ira.status().view.revision === 2)
  assert.equal(ira.status().view.entities.ира.fields.код, 8197)
  assert.equal(lev.status().view.entities.ира.fields.код, undefined)
  assert.equal((await lev.check(tune)).code, 'TURN')
  assert.equal((await lev.dispatch(walk(1))).ok, false)
  assert.equal((await ira.dispatch(assign('лев', a.me))).ok, false)
  assert.equal((await ira.dispatch({ kind: 'remove', actor: 'лев' })).ok, false)
  assert.equal((await ira.dispatch({ ...walk(1), role: 'gm' })).ok, false)
  assert.equal((await ira.check(walk(1))).costs[0].amount, 2)
  for (const cmd of [walk(1), walk(2), give, end]) await play(ira, cmd)
  await until(() => lev.status().view.turns.current === 'лев')
  const { sessionId, revision } = lev.status().view
  const cmd = { sessionId, revision, requestId: 7, ...tune }
  cable.silence()
  const pending = assert.rejects(lev.dispatch(cmd))
  await until(() => gm.status().view.revision === revision + 1)
  cable.cut()
  await pending
  await until(() => [ira, lev].every(r => r.status().connection === 'disconnected'))
  assert.equal(lev.status().view, null)
  assert.throws(() => lev.dispatch(tune), /связи/)
  assert.throws(() => lev.check(tune), /связи/)
  await assert.rejects(lev.sendChat('тест'))
  await gm.sendChat('После обрыва')
  const [aa, bb] = await Promise.all([ira.reconnect(), lev.reconnect()])
  assert.equal(aa.me, a.me)
  assert.equal(bb.me, b.me)
  assert.deepEqual(bb.recovery, { requestId: 7, ok: true })
  assert.equal(bb.chat.at(-1).text, 'После обрыва')
  assert.ok((await lev.dispatch(cmd)).duplicate)
  assert.equal((await lev.dispatch({ ...cmd, actor: 'ира' })).code, 'CONFLICT')
  assert.equal((await lev.dispatch({ ...cmd, requestId: 8 })).code, 'STALE')
  assert.equal(gm.status().view.entities.щит.fields.готовность, 1)
  assert.equal(gm.status().view.entities.лев.fields.силы, 2)
  assert.equal(bb.view.journal.filter(e => e.action === 'Включить').length, 1)
  assert.equal((await play(lev, tune)).entities.щит.fields.свет, true)
})

test('Отзыв и скрытие во время обрыва — нет старых полей, материалов и прав', async t => {
  const { gm, opts } = await start(t)
  const cable = await relay(t, opts)
  const client = service(t)
  const { me } = await client.join({ ...cable.opts, name: 'Боцман' })
  await play(gm, assign('ира', me))
  await until(() => client.status().view.entities.ира.controlled)
  const original = { ...walk(1), requestId: 'первый' }
  await play(client, original)
  cable.cut()
  await until(() => client.status().connection === 'disconnected')
  await play(gm, assign('ира', null))
  await play(gm, { kind: 'hide', actor: 'ира', hidden: true })
  const state = await client.reconnect()
  assert.equal(state.view.entities.ира, undefined)
  assert.deepEqual(state.portraits, {})
  assert.equal(state.view.journal.length, 0)
  assert.equal((await client.dispatch(walk(2))).ok, false)
  assert.equal((await client.check(walk(2))).ok, false)
  await play(gm, { kind: 'hide', actor: 'ира', hidden: false })
  await until(() => client.status().portraits.lamp)
  assert.equal(client.status().view.entities.ира.controlled, false)
  assert.equal(client.status().view.entities.ира.fields.код, undefined)
  gm.open(createSession(gameBuild()), gameBuild())
  await until(() => client.status().connection === 'offline')
})

test('Протокол — версия до входа и проверка фактических JSON на сокете до клиентского UI', async t => {
  const { gm, opts } = await start(t)
  const messages = []
  function wire(version, identity = {}) {
    const socket = tlsConnect({ host, port: opts.port, rejectUnauthorized: false })
    t.after(() => socket.destroy())
    const send = channel(socket, snapshotLimit, async msg => {
      messages.push(msg)
      if (msg.type === 'hello') {
        const key = await roomKey(password, msg.salt)
        send({ type: 'auth', version, proof: proof(key, 'client', digest(socket.getPeerCertificate().raw), msg.challenge) })
      }
      if (msg.type === 'authorized') send({ type: 'enter', name: 'Наблюдатель', role: 'gm', ...identity })
    })
    return send
  }
  wire(VERSION + 1)
  await until(() => messages.some(m => m.type === 'reject'))
  assert.match(messages.at(-1).message, /версия/)
  assert.equal(gm.status().members.length, 1)
  const send = wire(VERSION)
  await until(() => messages.some(m => m.type === 'welcome'))
  const { id, ticket, view } = messages.at(-1)
  assert.equal(view.role, 'player')
  assert.ok(!JSON.stringify(gm.status()).includes(ticket))
  assert.ok(!JSON.stringify(gm.save()).includes(ticket))
  wire(VERSION, { id, ticket: '0'.repeat(64) })
  await until(() => messages.filter(m => m.type === 'reject').length === 2)
  assert.equal(messages.filter(m => m.type === 'welcome').length, 1)
  assert.ok(gm.status().members.find(member => member.id === id).online)
  await play(gm, assign('ира', id))
  await play(gm, { kind: 'set', actor: 'ира', field: 'секрет', value: 1744 })
  const cmd = { ...give, args: { кому: 'тайник' }, sessionId: view.sessionId, revision: 2, requestId: 1 }
  send({ type: 'check', rpc: 'a', cmd })
  send({ type: 'dispatch', rpc: 'b', cmd, who: 'gm' })
  send({ type: 'dispatch', rpc: 'c', cmd: { ...cmd, kind: 'set' } })
  await until(() => messages.some(m => m.rpc === 'c'))
  assert.ok(messages.filter(m => m.rpc).every(m => m.result.ok === false))
  assert.doesNotMatch(JSON.stringify(messages), /тайник|линза|секрет|174[34]|eHl6|private|receipts|assignments|world|script|seed|Латунная/)
  assert.equal(gm.status().view.revision, 2)
})
