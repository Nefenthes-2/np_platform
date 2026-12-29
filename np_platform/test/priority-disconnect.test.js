import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { buildProject, decodeSave } from '../packages/project/index.js'
import { examplePacks } from '../tools/pack-examples.js'

const host = '127.0.0.1'
const status = game => game.table.status()
const view = game => status(game).view
const ask = (game, op, data, sessionId = view(game).sessionId) => game.exchange(op, data, sessionId)

async function until(check, reason) {
  const end = Date.now() + 8000
  while (!check()) {
    if (Date.now() >= end) assert.fail(reason)
    await wait(10)
  }
}

async function play(game, command) {
  const result = await game.table.dispatch(command)
  assert.ok(result.ok, result.message)
  return result.view
}

// Только соединение ведущего проходит через этот порт. Разрываем поток
// без команды выхода, сохраняя TLS между самим клиентом и хостом.
async function relay(t, port) {
  const sockets = new Set()
  const server = createServer(client => {
    const room = connect({ host, port })
    for (const [from, to] of [[client, room], [room, client]]) {
      sockets.add(from)
      from.on('error', () => from.destroy())
      from.on('close', () => { sockets.delete(from); to.destroy() })
      from.pipe(to)
    }
  })
  const cut = () => { for (const socket of sockets) socket.destroy() }
  server.listen(0, host)
  await once(server, 'listening')
  t.after(() => { cut(); return new Promise(resolve => server.close(resolve)) })
  return { cut, port: server.address().port }
}

test('PK-39. Обрыв TLS до согласия владельца отменяет заявку даже при возврате того же ведущего', { timeout: 60000 }, async t => {
  const { source } = await examplePacks()
  const basis = buildProject(source)
  const owner = gameController(), leader = gameController(), player = gameController()
  t.after(() => { player.close(); leader.close(); owner.close() })
  owner.play(source, { seed: 808 })
  const password = randomUUID()
  const { endpoint } = await owner.table.host({ host, port: 0, name: 'Владелец', password })
  const link = await relay(t, endpoint.port)
  const { me } = await leader.table.join({ ...endpoint, port: link.port, name: 'Ведущий', password })
  await player.table.join({ ...endpoint, name: 'Игрок', password })

  const choices = { settings: { 'light-lens': { priority: 20 } } }
  const approve = (id, sessionId) => ask(owner, 'packs.answer', { id, approve: true }, sessionId)
  const delegated = () => [owner, leader, player].every(game =>
    status(game).gmId === me && view(game)?.sessionId === view(owner).sessionId)
  async function propose() {
    await play(owner, { kind: 'delegate', player: me })
    await until(delegated, 'Не завершилась передача ведения')
    const { id } = await ask(leader, 'packs.preview', choices)
    assert.equal((await ask(leader, 'packs.confirm', { id })).pending, true)
    assert.equal(status(owner).extras.packs.approval?.id, id)
    assert.equal(status(player).extras.packs.approval, undefined)
    return id
  }

  const assign = { kind: 'assign', actor: 'lev', player: status(player).me }
  await play(owner, assign)
  for (const x of [1, 2]) await play(owner, { kind: 'action', actor: 'ira', action: 'Шаг', args: { x, y: 1 } })
  await play(owner, { kind: 'action', actor: 'ira', action: 'Передать', args: { target: 'lev' } })
  await play(owner, { kind: 'endTurn', actor: 'ira' })
  await until(() => view(player).turns.current === 'lev', 'У игрока не начался ход Льва')
  const tune = { kind: 'action', actor: 'lev', action: 'Настроить', args: { target: 'panel' } }
  const half = await play(player, tune)
  assert.equal(half.entities.lev.fields.силы, 2)
  assert.equal(half.entities.panel.fields.процент, 50)
  const edit = { kind: 'set', actor: 'ira', field: 'подготовка', value: 3 }
  await play(owner, edit)
  const original = owner.download()
  const unchanged = () => assert.ok(owner.download().equals(original), 'Сохранение изменилось без согласия владельца')
  const stale = await propose()
  const oldSession = view(owner).sessionId
  unchanged()

  link.cut()
  await until(() => status(leader).connection === 'disconnected' && view(owner).role === 'gm' &&
    view(player).sessionId === view(owner).sessionId, 'Ведение не вернулось владельцу после разрыва')
  assert.notEqual(view(owner).sessionId, oldSession)
  assert.equal(status(owner).extras.packs.approval, undefined)
  assert.equal(view(leader), null)
  assert.equal(view(player).entities.lev.controlled, true)
  await assert.rejects(approve(stale, oldSession), /Стол изменился/)
  await assert.rejects(approve(stale), /Партия изменилась/)
  unchanged()

  const returned = await leader.table.reconnect()
  assert.equal(returned.me, me)
  assert.equal(returned.view.role, 'player')
  assert.equal(returned.extras.packs.enabled, false)
  assert.equal(returned.extras.changes, undefined)
  assert.equal((await leader.table.dispatch({ ...edit, value: 4 })).code, 'FORBIDDEN')
  await assert.rejects(ask(leader, 'packs.preview', choices), /недоступна для вашей роли/)
  assert.equal(view(owner).entities.lev.fields.ценаНастройки, 2)
  unchanged()

  const fresh = await propose()
  assert.notEqual(fresh, stale)
  // Старый ID с действующим sessionId не может подтвердить или снять новую заявку.
  await assert.rejects(approve(stale), /Партия изменилась/)
  assert.equal(status(owner).extras.packs.approval?.id, fresh)
  unchanged()
  const prior = view(owner).sessionId
  assert.equal((await approve(fresh)).ok, true)
  await until(() => view(owner).sessionId !== prior && delegated(), 'Не применился новый приоритет')
  assert.equal(status(owner).extras.packs.approval, undefined)
  const before = decodeSave(original, basis), after = decodeSave(owner.download(), basis)
  assert.deepEqual(after.packChoices.choices, choices)
  for (const key of ['world', 'turns', 'assignments', 'journal', 'revision'])
    assert.deepEqual(after[key], before[key], key)
  assert.deepEqual(after.sessionChanges.changes, before.sessionChanges.changes)
  assert.deepEqual(after.sessionHistory.events, before.sessionHistory.events)
  assert.equal(view(leader).entities.key.fields.owner, 'lev')
  assert.equal(view(leader).entities.lev.fields.ценаНастройки, 1)

  // После переноса на новую сборку ведущий подтверждает назначение.
  await play(leader, assign)
  await until(() => view(player).entities.lev.controlled, 'Лев не вернулся под управление игрока')
  const win = await play(player, tune)
  assert.equal(win.entities.lev.fields.силы, 1)
  assert.equal(win.entities.panel.fields.свет, true)
})
