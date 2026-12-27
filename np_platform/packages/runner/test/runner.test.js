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
import { expeditionBuild } from '../qa/expedition.js'
import { atlasBuild } from '../qa/atlas.js'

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
  // Случайные challenge и UUID могут содержать 1743 или 1744. Исключаем
  // только служебные строки ожидаемой формы, сохраняя проверку всех данных игры.
  const wireData = JSON.stringify(messages, (key, value) => {
    if (typeof value !== 'string') return value
    if (['salt', 'challenge', 'proof', 'ticket'].includes(key) && /^[a-f0-9]{64}$/.test(value)) return '[hex]'
    if (['id', 'sessionId'].includes(key) && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)) return '[uuid]'
    return value
  })
  assert.doesNotMatch(wireData, /тайник|линза|секрет|174[34]|eHl6|private|receipts|assignments|world|script|seed|Латунная/)
  assert.equal(gm.status().view.revision, 2)
})

test('Карта 128×96 — туман ограничивает выдачу по TLS, включая портреты, пул и возобновление', async t => {
  const gm = service(t), guest = service(t), stranger = service(t)
  const build = expeditionBuild()
  gm.open(createSession(build), build)
  const { endpoint } = await gm.host({ host, port: 0, password })
  const cable = await relay(t, { ...endpoint, password })
  const opts = { ...endpoint, password }
  await play(gm, { kind: 'pool', participants: ['ира', 'лев'] })
  const empty = await guest.join({ ...cable.opts, name: 'Штурман' })
  const { me } = empty
  await stranger.join({ ...opts, name: 'Наблюдатель' })
  const hidden = status => {
    assert.deepEqual(status.portraits, {})
    assert.deepEqual(status.pool, [])
    assert.deepEqual(status.view.map.landscape.legend, {})
    assert.ok(status.view.map.tiles.every(row => row.every(v => v === null)))
    assert.ok(status.view.map.fog.rows.every(row => /^0{128}$/.test(row)))
    assert.doesNotMatch(JSON.stringify(status), /Дальняя наледь|Дальняя антенна|Калибратор|YW50ZW5uYQ|ZmFyYXlheQ/)
  }
  hidden(empty)
  assert.equal((await guest.dispatch({ kind: 'requestControl', actor: 'ира' })).ok, false)
  await play(gm, assign('ира', me))
  await until(() => guest.status().view.entities.ира?.controlled)
  const current = guest.status()
  assert.equal(current.view.map.fog.rows[48][64], '2')
  assert.equal(current.view.map.fog.rows[45][64], '0')
  assert.equal(current.view.map.landscape.rows[74][106], ' ')
  assert.deepEqual(current.pool, ['лев'])
  assert.deepEqual(Object.keys(current.portraits).sort(), ['lamp', 'lev', 'meter'])
  assert.doesNotMatch(JSON.stringify(current), /Дальняя наледь|Дальняя антенна|ZmFyYXlheQ|distant/)
  assert.equal((await guest.dispatch({ kind: 'place', actor: 'щит', x: 66, y: 47 })).code, 'FORBIDDEN')
  assert.equal((await guest.check({ kind: 'route', actor: 'ира', action: 'Шаг', args: { x: 101, y: 72 } })).ok, false)
  const move = (actor, x, y) => play(gm, { kind: 'place', actor, x, y })
  await move('ира', 80, 48)
  await until(() => !guest.status().portraits.meter)
  assert.equal(guest.status().view.map.fog.rows[48][68], '1')
  assert.equal(guest.status().view.entities.щит, undefined)
  assert.equal(guest.status().view.map.landscape.rows[48][68], 'E')
  await move('щит', 81, 48)
  await until(() => guest.status().portraits.meter)
  assert.equal(guest.status().view.entities.щит.position.x, 81)
  await move('щит', 100, 72)
  await until(() => !guest.status().portraits.meter)
  hidden(stranger.status())
  cable.cut()
  await until(() => guest.status().connection === 'disconnected')
  await play(gm, assign('ира', null))
  hidden(await guest.reconnect())
  assert.equal(gm.status().view.entities.щит.position.x, 100)
})

test('По TLS до UI не отправляются скрытые фрагменты портретов, даже по запросу игрока', async t => {
  const gm = service(t), build = expeditionBuild()
  build.assets.distant.data = Buffer.alloc(250000, 119).toString('base64')
  gm.open(createSession(build), build)
  const { endpoint } = await gm.host({ host, port: 0, password })
  const messages = []
  const socket = tlsConnect({ ...endpoint, rejectUnauthorized: false })
  t.after(() => socket.destroy())
  const send = channel(socket, snapshotLimit, async msg => {
    messages.push(msg)
    if (msg.type === 'hello') {
      const key = await roomKey(password, msg.salt)
      send({ type: 'auth', version: VERSION, proof: proof(key, 'client', digest(socket.getPeerCertificate().raw), msg.challenge) })
    }
    if (msg.type === 'authorized') send({ type: 'enter', name: 'Наблюдатель' })
  })
  await until(() => messages.some(m => m.type === 'welcome'))
  const { id, view } = messages.find(m => m.type === 'welcome')
  assert.doesNotMatch(JSON.stringify(messages), /meter|lamp|private|distant|Калибратор|Дальняя антенна/)
  await play(gm, assign('ира', id))
  await until(() => messages.some(m => m.view?.revision === 1))
  const cmd = { sessionId: view.sessionId, revision: 1, requestId: 'переход', kind: 'place', actor: 'маячок', x: 65, y: 48 }
  send({ type: 'dispatch', rpc: 'one', cmd })
  await until(() => messages.some(m => m.rpc === 'one'))
  assert.equal(messages.at(-1).result.code, 'FORBIDDEN')
  assert.doesNotMatch(JSON.stringify(messages), /маячок|distant|d3d3d3d3d3d3|Дальняя наледь|Дальняя антенна/)
  assert.match(JSON.stringify(messages), /meter/)
  messages.length = 0
  await play(gm, assign('ира', null))
  await until(() => messages.some(m => m.view?.revision === 2))
  assert.doesNotMatch(JSON.stringify(messages), /meter|lamp|private|distant|Калибратор|Дальняя антенна/)
})

test('Связанные доски по TLS переключают рельеф, туман, права и портреты в одной сессии', async t => {
  const gm = service(t), guest = service(t), build = atlasBuild()
  gm.open(createSession(build), build)
  const { endpoint } = await gm.host({ host, port:0, password })
  const { me } = await guest.join({ ...endpoint, name:'Дозорный', password })
  await play(gm, assign('ира', me))
  await until(() => guest.status().view.entities.ира?.controlled)
  const first = guest.status()
  assert.deepEqual(first.view.map.board, { id:'маяк', label:build.name })
  assert.doesNotMatch(JSON.stringify(first),/архив|Старый паркет|Читальный зал|Номер полки|c2hlbGY=/)
  assert.ok(first.portraits.meter)
  assert.equal(first.view.entities.табличка, undefined)
  assert.equal(gm.status().view.entities.табличка.position, undefined)
  assert.equal((await guest.dispatch({kind:'set',actor:'компас',field:'комната',value:'архив'})).ok,false)
  await play(gm, {kind:'place',actor:'ира',x:72,y:48})
  await until(() => guest.status().view.entities.ира.position.x === 72)
  assert.equal(guest.status().view.map.fog.rows[48][64],'1')
  const before = guest.status().view
  const command = {kind:'action',actor:'ира',action:'Дверь',args:{}}
  const hall = await play(guest,command)
  assert.deepEqual(hall.map.board,{id:'архив',label:'Читальный зал'})
  assert.equal(hall.sessionId, first.view.sessionId)
  assert.equal(hall.map.tiles.length,56)
  assert.equal(hall.map.fog.rows[48][64],'0')
  assert.equal(hall.map.tiles[48][64],null)
  assert.equal(hall.entities.щит,undefined)
  assert.ok(hall.entities.табличка)
  assert.equal(gm.status().view.entities.щит.position,undefined)
  assert.ok(guest.status().portraits.sign)
  assert.ok(!guest.status().portraits.meter)
  assert.doesNotMatch(JSON.stringify(guest.status()),/Калибратор|YW50ZW5uYQ/)
  const late = await guest.dispatch({...command,revision:before.revision})
  assert.equal(late.ok,false)
  const snapshot = gm.save()
  const restored = createSession(build,{state:snapshot})
  assert.equal(restored.view('gm').map.board.id,'архив')
  const write = value => ({kind:'set',actor:'компас',field:'комната',value})
  assert.equal((await gm.dispatch(write('пусто'))).ok,false)
  assert.equal(gm.status().view.revision,hall.revision)
  await play(gm,write('маяк'))
  await until(() => guest.status().view.map.board.id === 'маяк')
  const back = guest.status()
  assert.ok(back.portraits.meter && !back.portraits.sign)
  assert.equal(back.view.map.fog.rows[48][64],'1')
  assert.equal(back.view.map.tiles[48][64],1)
  assert.equal(back.view.entities.ира.position.x,72)
  assert.equal(back.view.entities.ира.controlled,true)
})

test('/gm, /w и общий чат доступны по удостоверению участника после повторного подключения двух TLS-клиентов', async t => {
  const { gm,opts } = await start(t)
  const a = service(t), b = service(t)
  const first = await relay(t,opts), second = await relay(t,opts)
  const { me } = await a.join({...first.opts,name:'Кира Речная'})
  await b.join({...second.opts,name:'Другой участник'})
  await gm.sendChat('/w "Кира Речная" Тайный знак')
  await a.sendChat('/gm Знак принят')
  await b.sendChat('/gm Второй ответ')
  await assert.rejects(a.sendChat('/mg Опечатка'),/не отправлено/)
  await assert.rejects(a.sendChat('/w "Другой участник" Ошибка'),/ведущий/)
  await assert.rejects(gm.sendChat('/gm Недоступно'),/игроку/)
  await b.sendChat('Для всех')
  await until(() => a.status().chat.at(-1)?.text === 'Для всех')
  const texts = service => service.status().chat.map(e => e.text)
  const verify = () => {
    assert.deepEqual(texts(a), ['Тайный знак','Знак принят','Для всех'])
    assert.deepEqual(texts(b), ['Второй ответ','Для всех'])
    assert.deepEqual(texts(gm), ['Тайный знак','Знак принят','Второй ответ','Для всех'])
    const answer = gm.status().chat[1]
    assert.equal(answer.whisper.id,'gm')
    assert.equal(answer.from,me)
    assert.deepEqual(a.status().chat[1],answer)
    assert.doesNotMatch(JSON.stringify(b.status()),/Знак принят|Тайный знак|Опечатка/)
  }
  verify()
  first.cut()
  second.cut()
  await until(() => a.status().connection === 'disconnected' && b.status().connection === 'disconnected')
  await a.reconnect()
  await b.reconnect()
  await until(() => a.status().members.filter(m => m.online).length === 3)
  verify()
  a.leave()
  await until(() => gm.status().members.length === 2)
  const replacement = service(t)
  await replacement.join({...opts,name:'Кира Речная'})
  assert.deepEqual(texts(replacement),['Для всех'])
})

test('Отметки и статусы по TLS учитывают владельца доски, поле зрения, сохранение и возвращение', async t => {
  const gm = service(t), guest = service(t), build = atlasBuild()
  build.script.types.Техник.statuses = { Дозор: {duration:3} }
  gm.open(createSession(build),build)
  const { endpoint } = await gm.host({host, port:0, password})
  const cable = await relay(t, { ...endpoint, password })
  const { me } = await guest.join({...cable.opts,name:'Смотритель'})
  const control = await play(gm,assign('ира',me))
  assert.deepEqual(control.entities.ира.availableStatuses, ['Дозор'])
  const mark = (x,text,shared) => ({kind:'mark',x,y:48,text,shared})
  const wait = () => until(() => guest.status().view.revision === gm.status().view.revision)
  const read = () => guest.status().view.map.marks
  await play(gm,mark(64,'  Осмотрено  ',true))
  await play(gm,mark(65,'Только для ведущего',false))
  await play(gm,mark(90,'На дальнем берегу',true))
  await wait()
  assert.deepEqual(read(),[{x:64,y:48,text:'Осмотрено',shared:true}])
  assert.doesNotMatch(JSON.stringify(guest.status()),/Только для ведущего|дальнем берегу|availableStatuses|Дозор/)
  assert.doesNotMatch(JSON.stringify(guest.status().view.journal), /Осмотрено/)
  assert.equal((await guest.dispatch(mark(64,'',false))).ok,false)
  assert.equal((await guest.dispatch({kind:'apply',actor:'ира',status:'Дозор'})).ok,false)
  const applied = await play(gm,{kind:'apply',actor:'ира',status:'Дозор'})
  assert.equal(applied.entities.ира.statuses.Дозор.remaining,3)
  await play(gm,{kind:'place',actor:'ира',x:90,y:48})
  await wait()
  assert.equal(guest.status().view.map.fog.rows[48][64],'1')
  assert.deepEqual(read(),[{x:90,y:48,text:'На дальнем берегу',shared:true}])
  assert.doesNotMatch(JSON.stringify(guest.status()),/Осмотрено|Только для ведущего|availableStatuses/)
  await play(gm,{kind:'place',actor:'ира',x:64,y:48})
  await wait()
  const door = {kind:'action',actor:'ира',action:'Дверь',args:{}}
  const hall = await play(guest,door)
  assert.equal(hall.map.marks,undefined)
  await play(gm,mark(64,'На полке',true))
  await wait()
  assert.deepEqual(read(),[{x:64,y:48,text:'На полке',shared:true}])
  cable.cut()
  await until(() => guest.status().connection === 'disconnected')
  await play(gm,mark(64,'На полке',false))
  await guest.reconnect()
  assert.doesNotMatch(JSON.stringify(guest.status()),/полке|Осмотрено|дальнем берегу|Только для ведущего/)
  const restore = createSession(build,{state:gm.save()})
  assert.deepEqual(restore.view('gm').map.marks,[{x:64,y:48,text:'На полке',shared:false}])
  assert.equal(restore.view(me).map.marks,undefined)
  await play(guest,door)
  assert.deepEqual(read(),[{x:64,y:48,text:'Осмотрено',shared:true}])
  await play(gm,mark(64,'',false))
  await wait()
  assert.equal(read(),undefined)
  assert.equal(build.scene.map.marks,undefined)
})
