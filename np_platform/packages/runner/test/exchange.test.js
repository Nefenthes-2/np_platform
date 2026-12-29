import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { gameBuild } from '../qa/fixture.js'
import { createRunnerService } from '../index.js'

const host = '127.0.0.1', password = 'Изолированный стол'
const set = value => ({ kind: 'set', actor: 'ира', field: 'секрет', value })
const assign = player => ({ kind: 'assign', actor: 'ира', player })
const hand = player => ({ kind: 'delegate', player })
const step = { kind: 'action', actor: 'ира', action: 'Шаг', args: { x: 1, y: 1 } }
const session = table => table.status().view.sessionId
const exchange = (table, op, data = {}) => table.exchange(op, data, session(table))

async function until(ready) {
  const end = Date.now() + 8000
  while (!ready()) {
    if (Date.now() > end) assert.fail('Изменение не дошло до получателя.')
    await pause(5)
  }
}

function service(t, extensions = {}, onChange) {
  const table = createRunnerService({ extensions, onChange })
  t.after(() => table.close())
  return table
}

async function start(t, extensions = {}, onChange) {
  const build = gameBuild()
  const owner = service(t, extensions, onChange)
  owner.open(createSession(build), build)
  assert.equal(owner.inRoom(), false)
  const { endpoint } = await owner.host({ host, port: 0, name: 'Организатор', password })
  assert.equal(owner.inRoom(), true)
  async function join(name, extensions, onChange, port = endpoint.port) {
    const client = service(t, extensions, onChange)
    await client.join({ host, port, name, password })
    assert.equal(client.inRoom(), true)
    return client
  }
  return { owner, join, endpoint, build }
}

test('Локальные правки. Событие после успеха ровно один раз до публикации. Сводка без изменения ревизии', async t => {
  const history = [], published = []
  let frozen = false, stamp = 1
  const table = service(t, {
    canHost: () => true,
    accepted(seat, cmd, answer, before) {
      history.push({ seat, cmd, answer, before })
      table.refreshExtras()
    },
    summary: (seat, view) => ({ stamp, accepted: history.length, revision: view.revision, role: seat.gm }),
    exchange: seat => seat,
    frozen: () => frozen,
  }, state => { if (state.view) published.push(state.extras) })
  assert.deepEqual(table.members(), [])
  const build = gameBuild()
  const { view } = table.open(createSession(build), build)
  const { sessionId } = view
  assert.deepEqual(table.members(), [{ id: 'gm', name: 'Ведущий', canHost: true, host: true, gm: true }])
  const who = { id: 'gm', name: 'Ведущий', host: true, gm: true, sessionId }
  assert.deepEqual(await exchange(table, 'who'), who)
  const request = { ...set(2026), requestId: 7, sessionId, revision: 0 }
  assert.equal(table.dispatch(request).ok, true)
  assert.equal(table.dispatch(request).duplicate, true)
  assert.equal(table.dispatch({ ...request, value: 42 }).code, 'CONFLICT')
  assert.equal(history.length, 1)
  assert.deepEqual(history[0].seat, who)
  assert.equal(history[0].before.entities.ира.fields.секрет, 1743)
  assert.equal(history[0].answer.view.entities.ира.fields.секрет, 2026)
  assert.deepEqual(published.map(s => [s.accepted, s.revision]), [[0, 0], [1, 1]])
  const snapshot = table.save()
  stamp++
  table.refreshExtras()
  assert.equal(published.at(-1).stamp, 2)
  assert.deepEqual(table.save(), snapshot)
  frozen = true
  assert.equal(table.dispatch({ kind: 'time', amount: 1 }).code, 'PAUSED')
  assert.equal(table.gmCommand(set(8), sessionId, 1).code, 'PAUSED')
  assert.ok(table.check(step).ok)
  assert.deepEqual(await exchange(table, 'who'), who)
  assert.deepEqual(table.save(), snapshot)
  frozen = false
  assert.equal(table.gmCommand(set(8), sessionId).ok, false)
  assert.equal(table.gmCommand(set(8), 'old', 1).code, 'SESSION')
  assert.equal(table.gmCommand(set(8), sessionId, 0).code, 'STALE')
  assert.equal(table.gmCommand({ ...set(8), requestId: 7 }, sessionId, 1).code, 'INVALID')
  assert.equal(table.gmCommand(hand('gm'), sessionId, 1).code, 'INVALID')
  const undone = table.gmCommand(set(1743), sessionId, 1)
  assert.equal(undone.view.entities.ира.fields.секрет, 1743)
  assert.equal(history.length, 2)
  assert.notEqual(history[1].cmd.requestId, 7)
  assert.equal(table.dispatch({ ...request, revision: 2, requestId: 8 }).ok, true)
  assert.equal(table.close().extras, null)
})

test('PK-26. Реальный автор и сводка для каждого места. Удалённая отмена видна ГМу, бывший ГМ теряет закрытые данные', async t => {
  const commits = [], changes = [], resets = []
  let stamp = 0
  const { owner, join, build } = await start(t, {
    canHost: () => true,
    summary(seat, view) {
      return { seat, stamp, role: view.role, changes: commits.length,
        ...(view.entities.ира?.fields.секрет && { secret: view.entities.ира.fields.секрет }),
        ...(seat.gm && { report: 'Закрытый отчёт' }) }
    },
    exchange: seat => seat,
    reset() { resets.push('смена') },
    accepted(seat, command, answer, before) { commits.push({ seat, command, answer, before }) },
  })
  const a = await join('Анна', { canHost: () => true }, s => { if (s.view) changes.push(s) })
  const b = await join('Борис')
  const id = a.status().me
  const forged = { name: 'Организатор', id: 'gm', user: 'gm', role: 'gm', gm: true, seat: { host: true } }
  assert.deepEqual(await exchange(a, 'who', forged), { id, name: 'Анна', host: false, gm: false, sessionId: session(a) })
  assert.deepEqual(a.members(), [])
  assert.throws(() => a.gmCommand(set(1), session(a), 0), /ведущему/)
  assert.equal(a.status().extras.secret, undefined)
  assert.equal(b.status().extras.seat.id, b.status().me)
  assert.ok(a.status().addresses.includes(host))
  assert.equal(b.status().addresses, undefined)
  assert.deepEqual(owner.members().map(p => [p.name, p.canHost]), [
    ['Организатор', true], ['Анна', true], ['Борис', false],
  ])
  const old = session(a)
  assert.ok(owner.dispatch(hand(id)).ok)
  await until(() => a.status().view.role === 'gm' && session(b) === session(a))
  assert.equal(resets.length, 1)
  const physical = owner.status()
  assert.notEqual(physical.me, 'gm')
  assert.equal(physical.hostId, physical.me)
  assert.equal(physical.extras.secret, undefined)
  assert.equal(physical.extras.seat.host, true)
  assert.equal(physical.extras.seat.gm, false)
  assert.deepEqual((await exchange(owner, 'who')), physical.extras.seat)
  assert.equal(a.status().extras.secret, 1743)
  assert.equal(a.status().extras.seat.host, false)
  assert.equal(a.status().extras.seat.gm, true)
  assert.equal(a.status().extras.seat.id, id)
  await assert.rejects(a.exchange('old', {}, old), { code: 'SESSION' })

  const cmd = { ...set(909), requestId: 'пользователь-1', revision: 0 }
  assert.ok((await a.dispatch(cmd)).ok)
  assert.ok((await a.dispatch(cmd)).duplicate)
  assert.equal(commits.length, 1)
  assert.equal(commits[0].seat.name, 'Анна')
  assert.equal(commits[0].before.entities.ира.fields.секрет, 1743)
  assert.equal(commits[0].answer.view.entities.ира.fields.секрет, 909)
  assert.equal(a.status().extras.changes, 1)
  const undone = owner.gmCommand(set(1743), session(a), 1)
  assert.ok(undone.ok)
  await until(() => a.status().extras.secret === 1743 && b.status().view.revision === 2)
  assert.equal(commits[1].seat.id, id)
  assert.equal(commits[1].before.entities.ира.fields.секрет, 909)
  assert.notEqual(commits[1].command.requestId, cmd.requestId)
  assert.ok((await a.dispatch({ ...assign(physical.me), requestId: 'пользователь-2' })).ok)
  await until(() => owner.status().view.entities.ира.controlled)
  assert.ok(owner.dispatch(step).ok)
  await until(() => a.status().view.revision === 4)
  assert.ok((await a.dispatch(assign(b.status().me))).ok)
  await until(() => b.status().view.entities.ира.controlled)
  assert.ok((await b.dispatch({ ...step, args: { x: 2, y: 1 } })).ok)
  assert.deepEqual(commits.slice(2).map(c => [c.seat.name, c.seat.gm, c.seat.host, c.before]), [
    ['Анна', true, false, undefined], ['Организатор', false, true, undefined],
    ['Анна', true, false, undefined], ['Борис', false, false, undefined],
  ])
  assert.equal(commits.at(-1).answer.view.entities.ира.fields.секрет, undefined)
  stamp++
  owner.refreshExtras()
  await until(() => [a, b].every(p => p.status().extras.stamp === stamp))
  assert.equal(b.status().extras.secret, undefined)
  assert.equal(owner.status().extras.changes, commits.length)
  const previous = session(a)
  const next = createSession(build, { state: owner.save() })
  const committed = owner.replace(next, build, () => { stamp++ }, { keepLeader: true })
  await until(() => [a, b].every(p => session(p) === committed.view.sessionId))
  assert.notEqual(session(a), previous)
  assert.equal(a.status().extras.seat.gm, true)
  assert.equal(a.status().extras.stamp, stamp)
  assert.equal(resets.length, 2)
  assert.ok(owner.dispatch(hand(owner.status().hostId)).ok)
  await until(() => a.status().view.role === 'player')
  assert.equal(a.status().extras.report, undefined)
  assert.equal(a.status().extras.secret, undefined)
  assert.ok(changes.every(s => s.extras.seat.id === id && s.extras.seat.sessionId === s.view.sessionId &&
    s.extras.role === s.view.role && (s.view.role === 'gm' || !s.extras.report && !s.extras.secret)))
  assert.equal(a.leave().extras, null)
})

test('При заморозке остановлены команды мира и лобби, движение, передача роли и вход. Чтение и отмена доступны', async t => {
  let frozen = false
  const { owner, join } = await start(t, {
    frozen: () => frozen,
    exchange: (seat, op) => ({ op, id: seat.id }),
    summary: () => ({ frozen }),
  })
  const a = await join('Аня')
  assert.ok(owner.dispatch(assign(a.status().me)).ok)
  await until(() => a.status().view.entities.ира.controlled)
  const before = owner.save()
  frozen = true
  owner.refreshExtras()
  await until(() => a.status().extras.frozen)
  const sketch = { kind: 'sketch', board: 'маяк', op: 'clearAll' }
  for (const command of [set(42), hand(a.status().me), { kind: 'pool', participants: ['лев'] },
    { kind: 'mode', mode: 'Travel' }, sketch]) assert.equal(owner.dispatch(command).code, 'PAUSED')
  for (const command of [step, { kind: 'requestControl', actor: 'лев' }, sketch])
    assert.equal((await a.dispatch(command)).code, 'PAUSED')
  assert.equal(owner.gmCommand(set(1), session(owner), 1).code, 'PAUSED')
  await assert.rejects(join('Другой'), /передача хоста/)
  assert.equal(owner.members().length, 2)
  assert.ok((await a.check(step)).ok)
  assert.equal((await exchange(a, 'cancel')).op, 'cancel')
  assert.deepEqual(owner.save(), before)
  frozen = false
  assert.ok((await a.dispatch(step)).ok)
})

async function relay(t, endpoint) {
  const links = new Set()
  const server = createServer(client => {
    const remote = connect(endpoint)
    for (const [a, b] of [[client, remote], [remote, client]]) {
      links.add(a)
      a.on('error', () => a.destroy())
      a.on('close', () => { links.delete(a); b.destroy() })
      a.pipe(b)
    }
  })
  server.listen(0, host)
  await once(server, 'listening')
  const cut = () => { for (const socket of links) socket.destroy() }
  t.after(() => { cut(); server.close() })
  return { cut, port: server.address().port }
}

test('Переподключение с тем же билетом заново согласует canHost. Локальная проба порта освобождает его до ответа', async t => {
  const events = []
  let canHost = true, player, resets = 0
  const { owner, join, endpoint } = await start(t, {
    summary: seat => ({ id: seat.id, gm: seat.gm }),
    exchange: seat => seat,
    disconnect(id) { events.push(id) },
    reset() { events.push('reset') },
  })
  const cable = await relay(t, endpoint)
  const guest = await join('Гость', {
    canHost: () => canHost,
    reset() { resets++ },
  }, undefined, cable.port)
  player = guest.status().me
  const person = () => owner.members().find(p => p.id === player)
  assert.equal(person().canHost, true)
  assert.ok(guest.status().addresses.includes(host))
  assert.equal(owner.status().addresses.length, 0)
  assert.ok(owner.status().members.every(p => p.addresses === undefined))
  const prior = guest.status()
  const probe = await guest.probeHost({ host, port: 0 })
  assert.equal(probe.host, host)
  assert.ok(probe.port > 0)
  assert.deepEqual(await guest.probeHost(probe), probe)
  await assert.rejects(guest.probeHost(endpoint), /занят|разрешения/)
  await assert.rejects(guest.probeHost({ host: '0.0.0.0', port: 0 }), /конкретный/)
  await assert.rejects(guest.probeHost({ host, port: 65536 }), /порт/)
  assert.deepEqual(guest.status(), prior)
  assert.ok(owner.dispatch(hand(player)).ok)
  await until(() => guest.status().view?.role === 'gm')
  assert.equal(resets, 1)
  canHost = false
  cable.cut()
  await until(() => guest.status().connection === 'disconnected' && !person())
  assert.equal(owner.status().view.role, 'gm')
  assert.deepEqual(events, ['reset', player, 'reset'])
  assert.equal(guest.status().extras, null)
  assert.equal(guest.inRoom(), false)
  assert.equal(guest.status().addresses, undefined)
  assert.equal(resets, 2)
  const again = await guest.reconnect()
  assert.equal(again.me, player)
  assert.equal(again.view.role, 'player')
  assert.equal(again.extras.gm, false)
  assert.equal(again.addresses, undefined)
  assert.equal(person().canHost, false)
  cable.cut()
  await until(() => guest.status().connection === 'disconnected' && !person())
  canHost = true
  const returned = await guest.reconnect()
  assert.equal(returned.me, player)
  assert.equal(person().canHost, true)
  assert.ok(returned.addresses.includes(host))
  assert.deepEqual((await exchange(guest, 'who')).id, player)
  guest.leave()
  await until(() => !person())
  assert.deepEqual(events.slice(-2), [player, player])
})

test('Ожидающие служебные ответы утрачивают силу при смене роли, редакции и подключения', async t => {
  const pending = [], observed = []
  const { owner, join, build } = await start(t, {
    summary: seat => seat.gm ? { note: 'Только ГМ' } : {},
    exchange(seat, op) {
      if (op === 'check') return seat.gm
      return new Promise(resolve => pending.push(() => resolve({
        role: seat.gm, note: 'Закрытый ответ', ...(op === 'report.chunk' && { data: Buffer.from('Закрытый файл') }),
      })))
    },
  })
  const a = await join('Гость', {}, s => observed.push(s.extras))
  const id = a.status().me
  assert.ok(owner.dispatch(hand(id)).ok)
  await until(() => a.status().view.role === 'gm')
  const file = assert.rejects(exchange(a, 'report.chunk'), { code: 'SESSION' })
  const local = assert.rejects(exchange(owner, 'later'), { code: 'SESSION' })
  await until(() => pending.length === 2)
  assert.ok(owner.dispatch(hand(owner.status().hostId)).ok)
  for (const resolve of pending.splice(0)) resolve()
  await Promise.all([file, local])
  assert.equal(await exchange(a, 'check'), false)
  const late = assert.rejects(exchange(a, 'later'), { code: 'SESSION' })
  await until(() => pending.length === 1)
  const old = session(a)
  assert.throws(() => owner.replace(createSession(build), build, () => { throw Error('Запись отменена') }), /отменена/)
  assert.equal(session(owner), old)
  owner.replace(createSession(build), build, () => {})
  await late
  pending.shift()()
  assert.notEqual(session(a), old)
  assert.equal(await exchange(a, 'check'), false)
  const lost = assert.rejects(exchange(a, 'later'))
  await until(() => pending.length === 1)
  a.leave()
  pending.shift()()
  await lost
  assert.equal(a.status().extras, null)
  assert.doesNotMatch(JSON.stringify(observed), /Закрытый/)
})

test('Права на ошибку выдаёт хост. Неверный ввод и текстовые блоки не попадают в обработчик или в ответ', async t => {
  const calls = []
  const { owner, join } = await start(t, {
    exchange(seat, op) {
      calls.push(op)
      if (op === 'private') throw Error('C:/private/secret.npsave')
      if (op === 'visible') throw Object.assign(Error('Выдача отозвана'), { code: 'DENIED', expose: true })
      if (op === 'copy.chunk') return { data: 'YWJj' }
      if (op === 'move.chunk') return { data: Buffer.alloc(49153) }
      if (op === 'report.chunk') return { data: Buffer.alloc(0) }
      if (op === 'hidden') return { nested: { data: Buffer.from('abc') } }
      if (op === 'serialized') return { asset: Buffer.from('abc').toJSON() }
      if (op === 'inline') return { data: 'data:image/png;base64,YWJj' }
      return { seat, op }
    },
  })
  const a = await join('Аня')
  for (const table of [owner, a]) {
    const current = session(table)
    for (const args of [
      ['x', {}], ['x', {}, 'старая'], ['x', [], current], ['x', null, current], [false, {}, current],
      ['x'.repeat(65), {}, current], [' ', {}, current], ['x', { data: Buffer.from('abc') }, current],
      ['x', { value: Buffer.from('abc').toJSON() }, current], ['x', { data: new Array(140000) }, current],
      ['x', { value: 'x'.repeat(120000) }, current], ['move.chunk', { value: 'a'.repeat(4096) }, current],
    ]) await assert.rejects(table.exchange(...args))
  }
  assert.equal(calls.length, 0)
  await assert.rejects(exchange(a, 'private'), error =>
    !/secret|private|npsave/.test(error.stack) && error.code === 'UNAVAILABLE')
  await assert.rejects(exchange(a, 'visible'), { code: 'DENIED', message: 'Выдача отозвана' })
  for (const op of ['copy.chunk', 'move.chunk', 'report.chunk', 'hidden', 'serialized', 'inline'])
    await assert.rejects(exchange(a, op), { code: 'INVALID' })
  assert.equal((await exchange(a, 'x')).seat.name, 'Аня')
  assert.equal(a.status().connection, 'client')
})

test('У восьми ожидающих запросов прежней роли нет права блокировать новый сеанс', async t => {
  const waiting = []
  const { owner, join } = await start(t, {
    exchange(seat, op) {
      if (op === 'wait') return new Promise(resolve => waiting.push(resolve))
      return seat.gm
    },
  })
  const a = await join('Анна')
  const former = Promise.all(Array.from({ length: 8 }, () => assert.rejects(exchange(a, 'wait'), { code: 'SESSION' })))
  await until(() => waiting.length === 8)
  try {
    assert.ok(owner.dispatch(hand(a.status().me)).ok)
    await former
    assert.equal(await exchange(a, 'who'), true)
  } finally { for (const resolve of waiting) resolve('Старое значение') }
  assert.equal(await exchange(a, 'who'), true)
})

test('Уведомления при смене редакции публикуются после commit, включая явный refreshExtras внутри него', async t => {
  let stamp = 1
  const publications = []
  const { owner, join, build } = await start(t, { summary: () => ({ stamp }) }, s => {
    if (s.view) publications.push([s.view.sessionId, s.extras.stamp])
  })
  const guest = await join('Участник')
  const old = session(owner)
  publications.length = 0
  owner.replace(createSession(build), build, () => {
    stamp = 2
    owner.refreshExtras()
  })
  const current = session(owner)
  assert.notEqual(current, old)
  assert.deepEqual(publications, [[current, 2]])
  await until(() => session(guest) === current)
  assert.equal(guest.status().extras.stamp, 2)
})
