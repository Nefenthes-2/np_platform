import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { commandLimit, snapshotLimit } from '../src/channel.js'
import { createSketches, knownLine, knownStroke, receivedSketches } from '../src/sketches.js'
import { atlasBuild } from '../qa/atlas.js'
import { gameBuild } from '../qa/fixture.js'

const point = (x, y) => ({ x, y })
const ink = (from, via, to, shape = 'arrow') => ({ shape, color: '#88bbaa', from, via, to })
const add = (line, requestId) => ({ kind: 'sketch', board: 'маяк', op: 'add', requestId, line })
const host = '127.0.0.1', password = 'Локальные штрихи'
const slot = (status, id = status.me) => status.members.find(member => member.id === id)?.inkSlot

function table(t, build, onChange) {
  const runner = createRunnerService({ onChange })
  t.after(() => runner.close())
  if (build) runner.open(createSession(build), build)
  return runner
}

async function until(predicate) {
  const end = Date.now() + 8000
  while (!predicate()) {
    assert.ok(Date.now() < end, 'Нет ожидаемого обновления стола')
    await wait(10)
  }
}

test('Видимость по ломаной · обход тумана, скрытая середина, движение в обе стороны', () => {
  const tiles = [[1, 0, 1], [1, null, 2], [1, 1, 1]]
  const detour = ink(point(.5, 1.5), [point(.5, .5), point(2.5, .5)], point(2.5, 1.5))
  const hidden = ink(point(.5, .5), [point(.5, 1.5), point(2.5, 1.5)], point(2.5, .5))
  for (const [line, allowed] of [[detour, true], [hidden, false]]) {
    assert.equal(knownStroke(tiles, line.from, line.to), !allowed)
    assert.equal(knownLine(tiles, line), allowed)
    assert.equal(knownLine(tiles, { from: line.to, via: [...line.via].reverse(), to: line.from }), allowed)
  }
  // Невидимый участок только в первом или только в последнем отрезке.
  assert.equal(knownLine(tiles, { ...hidden, via: [point(.5, 1.5)] }), false)
  assert.equal(knownLine(tiles, { ...hidden, via: [point(2.5, 1.5)] }), false)
  // Прямая без via остаётся прежней.
  assert.equal(knownLine(tiles, { from: hidden.from, to: hidden.to }), true)
  const stroke = line => ({ ...line, id: 'a', owner: 'b' })
  assert.deepEqual(receivedSketches({ map: { tiles } }, [stroke(detour), stroke(hidden)]), [stroke(detour)])
})

test('Узел сетки · дробление прямой на отрезки не расширяет обзор в углу', () => {
  const center = point(1, 1)
  for (const a of [point(.5, .5), point(.5, 1.5), point(1.5, 1.5), point(1.5, .5)]) {
    const b = point(2 - a.x, 2 - a.y)
    for (let hidden = 0; hidden <= 4; hidden++) {
      const tiles = [[1, 1], [1, 1]]
      if (hidden < 4) tiles[Math.floor(hidden / 2)][hidden % 2] = null
      const visible = knownStroke(tiles, a, b)
      assert.equal(visible, hidden === 4)
      assert.equal(knownLine(tiles, ink(a, [center], b)), visible)
      assert.equal(knownLine(tiles, ink(a, [center, center], b)), visible)
    }
  }
})

test('Петли всех трёх форм · суммарная длина, независимость копий, повторы и удаление', t => {
  const gm = table(t, gameBuild())
  assert.equal(slot(gm.status()), 0)
  const saved = gm.save()
  const loop = ink(point(.56, .5), [point(.62, .5)], point(.56, .5))
  assert.equal(gm.dispatch(add({ ...loop, via: [point(.619, .5)] }, 'short')).code, 'INVALID')
  assert.equal(gm.dispatch(add(loop, 'limit')).ok, true)
  const original = ink(point(.5, .5), [point(.5, 1.5), point(2.5, 1.5)], point(.5, .5))
  for (const shape of ['line', 'arrow', 'inward']) {
    const line = { ...original, shape }
    const cmd = add(structuredClone(line), shape)
    assert.equal(gm.dispatch(cmd).ok, true)
    const savedLine = gm.status().sketches.at(-1)
    const reordered = { ...line, via: line.via.map(({ x, y }) => ({ y, x })) }
    assert.equal(gm.dispatch(add(reordered, shape)).duplicate, true)
    cmd.line.via[0].x++
    savedLine.via.length = 0
    assert.deepEqual(gm.status().sketches.at(-1).via, original.via)
    assert.equal(gm.dispatch(cmd).code, 'CONFLICT')
    assert.equal(gm.dispatch(add({ ...line, via: [...line.via].reverse() }, shape)).code, 'CONFLICT')
    assert.ok(gm.dispatch({ kind: 'sketch', board: 'маяк', op: 'remove', id: savedLine.id }).ok)
    assert.equal(gm.dispatch(add(line, shape)).duplicate, true)
    assert.deepEqual(gm.status().sketches.map(s => s.via), [loop.via])
  }
  assert.deepEqual(gm.save(), saved)
})

test('Невалидная via отклоняется целиком на хосте и при приёме, без повторного использования части пути', t => {
  const gm = table(t, gameBuild())
  const { view } = gm.status()
  const p = point(2, 1)
  for (const via of [null, undefined, {}, '', [], [null], Array(2), [p, [2, 1]], [{ ...p, extra: true }],
    [point(Infinity, 1)], [point(2, NaN)], [point(2, '1')], [point(-.001, 1)], [point(5, 1)], [point(2, 3)],
    Object.assign([p], { extra: 'x' }), Array(127).fill(p)]) {
    const line = ink(point(.5, .5), via, point(3.5, .5))
    assert.equal(gm.dispatch(add(line, 10)).code, 'INVALID')
    assert.deepEqual(receivedSketches(view, [{ ...line, id: 'a', owner: 'gm' }]), [])
  }
  assert.deepEqual(gm.status().sketches, [])
  assert.equal(gm.dispatch(add(ink(point(.5, .5), Array(126).fill(p), point(3.5, .5)), 10)).ok, true)
})

test('Полная доска из 128 кривых по 128 точек укладывается в рамки протокола 1', () => {
  const view = { scene: 'маяк', sessionId: 'таблица', revision: 1, map: { tiles: [[1, 1], [1, 1]] } }
  const uuid = '01234567-89ab-cdef-0123-456789abcdef'
  let n = 0
  const board = createSketches(() => uuid.slice(0, -3) + String(++n).padStart(3, '0'))
  const via = Array.from({ length: 126 }, (_, i) => point((i + 1) / 100, i % 2 ? .111 : 1.999))
  const line = ink(point(.001, .5), via, point(1.999, 1.999))
  const command = { ...add(line, uuid), sessionId: view.sessionId, revision: view.revision }
  const size = value => Buffer.byteLength(JSON.stringify(value))
  assert.ok(size({ type: 'dispatch', rpc: uuid, cmd: command }) < commandLimit)
  for (let i = 0; i < 128; i++) {
    const who = uuid.slice(0, -1) + Math.floor(i / 32)
    assert.ok(board.dispatch(who, view, { ...command, requestId: i }).ok)
  }
  const sketches = board.visible(view)
  assert.equal(sketches.length, 128)
  const frame = { type: 'sketches', sessionId: view.sessionId, revision: view.revision, board: view.scene, sketches }
  assert.ok(size(frame) > commandLimit && size(frame) < snapshotLimit)
  assert.deepEqual(receivedSketches(view, JSON.parse(JSON.stringify(frame)).sketches), sketches)
})

test('TLS · видимый обход стены, скрытая петля и отзыв обзора без частичных рисунков', async t => {
  const gm = table(t, atlasBuild())
  const { endpoint } = await gm.host({ host, port: 0, password })
  const updates = []
  const guest = table(t, null, s => updates.push(s))
  const { me } = await guest.join({ ...endpoint, name: 'Штурман', password })
  assert.ok(gm.dispatch({ kind: 'assign', actor: 'ира', player: me }).ok)
  await until(() => guest.status().view?.revision === 1)
  const { tiles } = guest.status().view.map
  assert.deepEqual(tiles[45].slice(63, 66), [1, null, 1])
  const a = point(63.5, 45.5), b = point(65.5, 45.5), c = point(63.5, 46.5), d = point(65.5, 46.5)
  const detour = ink(a, [c, d], b)
  const hidden = ink(c, [a, b], c, 'inward')
  assert.ok((await guest.dispatch(add(detour, 1))).ok)
  assert.equal((await guest.dispatch(add(hidden, 2))).code, 'INVALID')
  assert.equal((await guest.dispatch(add({ ...detour, via: [c, point(64.5, 46.1), d] }, 1))).code, 'CONFLICT')
  const visible = guest.status().sketches
  assert.deepEqual(visible[0], { id: visible[0].id, owner: me, ...detour })
  updates.length = 0
  assert.ok(gm.dispatch(add(hidden, 2)).ok)
  // Чат идёт по тому же упорядоченному каналу после отправки скрытой линии.
  await gm.sendChat('Проверка очереди')
  await until(() => guest.status().chat.length === 1)
  assert.equal(updates.length, 1)
  assert.deepEqual(updates[0].sketches, visible)
  assert.ok(gm.dispatch({ kind: 'place', actor: 'ира', x: 65, y: 45 }).ok)
  await until(() => guest.status().view.revision === 2)
  assert.deepEqual(guest.status().sketches, gm.status().sketches)
  assert.equal(guest.status().sketches.length, 2)
  assert.ok(gm.dispatch({ kind: 'assign', actor: 'ира', player: null }).ok)
  await until(() => guest.status().view.revision === 3)
  assert.deepEqual(guest.status().sketches, [])
})

test('TLS · 24 места, возвращение с кривой и прежним цветом, повторное занятие свободного места', async t => {
  const gm = table(t, gameBuild())
  const { endpoint } = await gm.host({ host, port: 0, password })
  // Разрываем только собственный тестовый канал, не меняя протокол Runner.
  let disconnect
  const relay = createServer(client => {
    const remote = connect(endpoint)
    client.pipe(remote).pipe(client)
    disconnect = () => { client.destroy(); remote.destroy() }
    for (const socket of [client, remote]) {
      socket.on('error', disconnect)
      socket.once('close', disconnect)
    }
  })
  relay.listen(0, host)
  await once(relay, 'listening')
  t.after(() => { disconnect?.(); relay.close() })
  const join = async (name, port = endpoint.port) => {
    const guest = table(t)
    await guest.join({ host, port, password, name })
    return guest
  }
  const left = await join('Первый')
  const returning = await join('Второй', relay.address().port)
  const before = returning.status()
  assert.equal(slot(before, 'gm'), 0)
  assert.equal(slot(before), 2)
  const via = Array.from({ length: 126 }, (_, i) => point((i + 1) / 100, i % 2 ? .111 : 1.999))
  const cmd = add(ink(point(.1, .2), via, point(.1, .2)), 'петля')
  assert.ok((await returning.dispatch(cmd)).ok)
  assert.deepEqual(gm.status().sketches[0].via, via)
  disconnect()
  await until(() => returning.status().connection === 'disconnected' &&
    gm.status().members.some(m => m.id === before.me && !m.online))
  left.leave()
  await until(() => gm.status().members.length === 2)
  assert.equal(slot(gm.status(), before.me), 2)
  const first = await join('Сменщик')
  assert.equal(slot(first.status()), 1)
  const peers = [first]
  for (let i = 3; i <= 24; i += 4) {
    const group = Array.from({ length: Math.min(4, 25 - i) }, (_, n) => join('Игрок ' + (i + n)))
    peers.push(...await Promise.all(group))
  }
  const full = gm.status().members
  assert.deepEqual(full.map(m => m.inkSlot).sort((a, b) => a - b), Array.from({ length: 25 }, (_, i) => i))
  await assert.rejects(join('Лишний'), /нет свободных мест/)
  const back = await returning.reconnect()
  assert.equal(back.me, before.me)
  assert.equal(slot(back), 2)
  assert.deepEqual(back.sketches, gm.status().sketches)
  assert.equal((await returning.dispatch(cmd)).duplicate, true)
  assert.equal(gm.status().sketches.length, 1)
  await until(() => peers.every(p => p.status().members.find(m => m.id === before.me)?.online))
  for (const p of peers) assert.deepEqual(p.status().members, back.members)
  assert.deepEqual(gm.status().members, back.members)
})
