import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { gameBuild } from '../qa/fixture.js'

const offline = 'Ведущий отключился. Ожидайте нового приглашения'
const ended = 'Ведущий завершил сетевую партию.'

function service(t, onChange) {
  const runner = createRunnerService({ onChange })
  t.after(() => runner.close())
  return runner
}

function open(runner) {
  const build = gameBuild()
  return runner.open(createSession(build), build)
}

async function room(t) {
  const gm = service(t)
  open(gm)
  const password = 'Тестовая комната'
  const { endpoint } = await gm.host({ host: '127.0.0.1', port: 0, password })
  return { gm, options: { ...endpoint, password } }
}

async function until(ready) {
  const deadline = Date.now() + 5000
  while (!ready()) {
    if (Date.now() >= deadline) assert.fail('Не получено ожидаемое состояние комнаты.')
    await pause(10)
  }
}

test('TLS — отсутствие ведущего завершает вход обоих игроков, сохраняя их локальные столы', async t => {
  const { gm, options } = await room(t)
  const updates = []
  const a = service(t, status => updates.push(status)), b = service(t)
  const own = open(b)
  await a.join({ ...options, name: 'Ира' })
  await b.join({ ...options, name: 'Лев' })
  const step = gm.dispatch({ kind: 'action', actor: 'ира', action: 'Шаг', args: { x: 1, y: 1 } })
  assert.equal(step.ok, true, step.message)
  const before = gm.save()

  assert.equal(gm.leave('hostOffline').connection, 'local')
  assert.deepEqual(gm.save(), before)
  await until(() => a.status().connection === 'offline' && b.status().connection === 'local')
  assert.equal(updates.at(-1).message, offline)
  assert.equal(a.status().view, null)
  assert.equal(a.status().endpoint, null)
  assert.deepEqual(a.status().members, [])
  assert.deepEqual(a.status().portraits, {})
  assert.equal(b.status().message, offline)
  assert.equal(b.status().view.sessionId, own.view.sessionId)
  for (const guest of [a, b]) await assert.rejects(guest.reconnect(), /Нет прерванного подключения/)
})

test('TLS — игрок не задаёт причину закрытия комнаты для остальных', async t => {
  const { gm, options } = await room(t)
  const a = service(t), b = service(t)
  await a.join({ ...options, name: 'Ира' })
  await b.join({ ...options, name: 'Лев' })
  const denied = await a.dispatch({ kind: 'leave', reason: 'hostOffline' })
  assert.equal(denied.code, 'FORBIDDEN')
  assert.equal(a.leave('hostOffline').message, '')
  await until(() => gm.status().members.length === 2)
  assert.equal(gm.status().connection, 'host')
  assert.equal(b.status().connection, 'client')
  await b.sendChat('Продолжаем')
  assert.equal(gm.status().chat.at(-1).text, 'Продолжаем')

  gm.leave()
  await until(() => b.status().connection === 'offline')
  assert.equal(b.status().message, ended)
})

test('TLS — close и неизвестная причина оставляют обычное сообщение', async t => {
  for (const closing of [true, false]) {
    const { gm, options } = await room(t)
    const player = service(t)
    await player.join({ ...options, name: 'Ира' })
    const state = closing ? gm.close() : gm.leave('произвольная строка')
    assert.equal(state.connection, closing ? 'offline' : 'local')
    await until(() => player.status().connection === 'offline')
    assert.equal(player.status().message, ended)
  }
})
