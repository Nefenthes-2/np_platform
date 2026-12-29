import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { gameBuild } from '../qa/fixture.js'
import { expeditionBuild } from '../qa/expedition.js'

const host = '127.0.0.1', password = 'Смена вахты'
const give = player => ({ kind: 'delegate', player })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const step = { kind: 'action', actor: 'ира', action: 'Шаг', args: { x: 1, y: 1 } }
const line = {
  kind: 'sketch', board: 'маяк', op: 'add',
  line: { shape: 'arrow', color: '#bdfbd2', from: { x: 0.5, y: 0.5 }, to: { x: 1.5, y: 0.5 } },
}

async function until(ready) {
  const end = Date.now() + 8000
  while (!ready()) {
    if (Date.now() > end) assert.fail('Участники не получили обновление стола.')
    await pause(5)
  }
}

async function room(t, build = gameBuild()) {
  const changes = []
  function table() {
    const runner = createRunnerService({ onChange: status => {
      if (status.view) changes.push(status)
    } })
    t.after(() => runner.close())
    return runner
  }
  const owner = table()
  owner.open(createSession(build), build)
  const { endpoint } = await owner.host({ host, port: 0, name: 'Портовый мастер', password })
  async function join(name, port = endpoint.port) {
    const client = table()
    await client.join({ host, port, name, password })
    return client
  }
  return { owner, join, endpoint, changes }
}

async function accepted(table, command) {
  const result = await table.dispatch(command)
  assert.equal(result.ok, true, result.message)
  return result.view
}

function privateDataAbsent(status) {
  assert.equal(status.view.role, 'player')
  assert.equal(status.view.entities.тайник, undefined)
  assert.equal(status.view.entities.ира.fields.секрет, undefined)
  assert.equal(status.view.assignments, undefined)
  assert.equal(status.requests, undefined)
  assert.equal(status.portraits.private, undefined)
  assert.doesNotMatch(JSON.stringify(status), /Запасная линза|eHl6|Секретная метка/)
}

async function roles(tables, leader) {
  const expected = leader.status().me
  await until(() => tables.every(t => t.status().gmId === expected))
  const [owner] = tables
  const { hostId, view } = owner.status()
  assert.equal(hostId, owner.status().me)
  for (const t of tables) {
    const s = t.status()
    assert.equal(s.hostId, hostId)
    assert.equal(s.view.sessionId, view.sessionId)
    assert.equal(s.connection, t === owner ? 'host' : 'client')
    assert.ok(s.members.some(m => m.id === s.me && m.online))
    if (t === leader) {
      assert.equal(s.view.role, 'gm')
      assert.equal(s.view.entities.ира.fields.секрет, 1743)
      assert.ok(s.portraits.private)
    } else privateDataAbsent(s)
  }
}

test('Ведущий → игрок → другой игрок → владелец. Одно полное представление, локальные файлы и личные данные', async t => {
  const { owner, join, changes } = await room(t)
  const a = await join('Аня'), b = await join('Лев')
  const tables = [owner, a, b]
  await roles(tables, owner)
  await accepted(owner, { kind: 'mark', x: 0, y: 0, text: 'Секретная метка', shared: false })
  await accepted(owner, { kind: 'pool', participants: ['ира'] })
  await until(() => b.status().pool.includes('ира'))
  await accepted(b, { kind: 'requestControl', actor: 'ира' })
  await accepted(owner, line)
  await owner.sendChat('Общий сигнал')
  await owner.sendChat('/w Аня Личное письмо')
  await b.sendChat('/gm Личный ответ')
  await until(() => owner.status().chat.length === 3 && a.status().chat.length === 2)
  const before = owner.save(), old = owner.status().view, key = owner.ownerGameId()
  assert.equal(typeof key, 'string')
  assert.notEqual(key, old.sessionId)
  const demoted = await accepted(owner, give(a.status().me))
  assert.equal(demoted.role, 'player')
  assert.notEqual(demoted.sessionId, old.sessionId)
  assert.equal(demoted.revision, old.revision)
  assert.notEqual(owner.status().me, 'gm')
  await roles(tables, a)
  assert.deepEqual(owner.save(), before)
  assert.equal(owner.ownerGameId(), key)
  assert.ok(!JSON.stringify(owner.status()).includes(key))
  assert.ok(!JSON.stringify(a.status()).includes(key))
  assert.deepEqual(owner.ownerView(), a.status().view)
  for (const table of tables) {
    const s = table.status()
    assert.deepEqual(s.chat.map(e => e.text), ['Общий сигнал'])
    assert.deepEqual(s.pool, [])
    assert.deepEqual(s.sketches, [])
    assert.equal(s.requested ?? null, null)
  }
  assert.deepEqual(a.status().requests, [])
  assert.throws(() => a.ownerView(), /ведущему/)
  assert.throws(() => a.ownerGameId(), /ведущему/)
  assert.throws(() => a.save(), /ведущему/)
  assert.throws(() => a.replace(null, null, null), /ведущему/)
  await assert.rejects(a.host({ host, port: 0, password }), /ведущему/)
  assert.equal((await owner.dispatch({ kind: 'pause', paused: true })).code, 'FORBIDDEN')
  assert.equal((await b.dispatch(give(b.status().me))).code, 'FORBIDDEN')

  await accepted(a, { kind: 'pool', participants: ['ира'] })
  await until(() => owner.status().pool.includes('ира'))
  await accepted(owner, { kind: 'requestControl', actor: 'ира' })
  const id = owner.status().me
  await until(() => a.status().requests?.[0]?.player === id)
  await accepted(a, { kind: 'declineControl', actor: 'ира', player: id })
  assert.match(owner.status().notice, /отклонил/)
  await accepted(owner, { kind: 'requestControl', actor: 'ира' })
  await accepted(a, assign('ира', id))
  assert.equal(a.status().view.assignments.ира, id)
  assert.equal(owner.status().view.entities.ира.controlled, true)
  assert.equal(owner.status().view.entities.ира.fields.код, 8197)
  const cost = await owner.check(step)
  assert.equal(cost.costs[0].amount, 2)
  await accepted(owner, step)
  assert.equal(owner.status().view.entities.ира.fields.силы, 2)
  await until(() => a.status().view.revision === owner.status().view.revision)
  await accepted(a, { kind: 'pause', paused: true })
  assert.equal((await owner.check(step)).ok, false)
  await accepted(a, { kind: 'pause', paused: false })

  await owner.sendChat('/gm Спросить наедине')
  await a.sendChat('/w "Портовый мастер" Ответ наедине')
  await b.sendChat('/gm Только для Ани')
  await a.sendChat('/w Лев Только для Льва')
  await until(() => b.status().chat.length === 3)
  assert.equal(owner.status().chat.length, 3)
  assert.equal(owner.status().chat[1].whisper.id, a.status().me)
  assert.equal(owner.status().chat[2].whisper.id, id)
  assert.doesNotMatch(JSON.stringify(owner.status()), /Только для/)
  assert.doesNotMatch(JSON.stringify(b.status()), /наедине/)
  const roll = { kind: 'gmRoll', formula: '2d6+3' }
  assert.equal((await a.sendChat(roll)).roll.values.length, 2)
  await assert.rejects(owner.sendChat(roll), /ведущему/)
  await assert.rejects(owner.sendChat('/w Лев Недоступно'), /ведущий/)
  assert.equal(a.status().chat.length, 5)
  await accepted(a, line)
  await until(() => owner.status().sketches.length === 1)
  assert.equal(owner.status().sketches[0].owner, a.status().me)
  assert.equal((await owner.dispatch({ kind: 'sketch', board: 'маяк', op: 'clearAll' })).code, 'FORBIDDEN')
  await accepted(a, { kind: 'sketch', board: 'маяк', op: 'clearAll' })
  assert.deepEqual(owner.status().sketches, [])

  const returned = await accepted(a, give(b.status().me))
  assert.equal(returned.role, 'player')
  assert.equal(returned.entities.тайник, undefined)
  await roles(tables, b)
  for (const s of tables.map(t => t.status())) assert.deepEqual(s.chat.map(e => e.text), ['Общий сигнал'])
  await accepted(b, give(b.status().hostId))
  await roles(tables, owner)
  assert.equal(owner.status().me, id)
  assert.equal(owner.ownerGameId(), key)
  for (const s of changes) if (s.view.role === 'player') privateDataAbsent(s)
})

test('Передача защищена от подмены, гонки, отложенных ответов и повтора старого конверта', async t => {
  const { owner, join } = await room(t)
  const a = await join('Анна'), b = await join('Борис')
  const tables = [owner, a, b]
  const { sessionId, revision } = owner.status().view
  const cmd = { ...give(a.status().me), sessionId, revision, requestId: 'передача' }
  for (const fields of [{ player: 'нет' }, { player: owner.status().me }, { revision: 1 }, { requestId: -1 },
    { sessionId: 'старая' }, { player: null }, { who: 'gm' }, { role: 'gm' }])
    assert.equal((await owner.dispatch({ ...cmd, ...fields })).ok, false)
  assert.equal((await a.dispatch({ ...cmd, player: b.status().me })).code, 'FORBIDDEN')
  await accepted(owner, cmd)
  await roles(tables, a)
  assert.equal(owner.dispatch(cmd).code, 'SESSION')
  assert.equal(owner.dispatch(give(b.status().me)).code, 'FORBIDDEN')
  for (const kind of ['save', 'ownerView', 'close', 'host', 'excursion', 'replaceTrip', 'applyEdition']) {
    assert.equal((await a.dispatch({ kind })).ok, false)
  }
  const previous = a.status().view
  const old = { ...give(b.status().me), sessionId: previous.sessionId, revision, requestId: 'гонка' }
  const pending = Promise.allSettled([
    a.dispatch(old), a.sendChat({ kind: 'gmRoll', formula: 'd20' }), b.sendChat('/gm Чужая эпоха'),
  ])
  const reclaim = owner.dispatch(give(owner.status().hostId))
  assert.equal(reclaim.ok, true)
  const [hand, roll, whisper] = await pending
  assert.equal(hand.status, 'fulfilled')
  assert.equal(hand.value.ok, false)
  assert.equal(roll.status, 'rejected')
  assert.equal(whisper.status, 'rejected')
  await roles(tables, owner)
  assert.deepEqual(owner.status().chat, [])
  await accepted(owner, give(a.status().me))
  await roles(tables, a)
  assert.equal((await a.dispatch(old)).code, 'SESSION')
  const replay = await a.dispatch({ kind: 'time', amount: 1, sessionId: previous.sessionId, revision, requestId: 'поздно' })
  assert.equal(replay.code, 'SESSION')
  assert.equal(a.status().view.time, 0)
  assert.equal(a.status().view.revision, revision)
  const local = owner.leave()
  assert.equal(local.connection, 'local')
  assert.equal(local.view.role, 'gm')
  assert.notEqual(local.view.sessionId, a.status().view.sessionId)
  await until(() => a.status().connection === 'offline' && b.status().connection === 'offline')
})

async function relay(t, port) {
  const sockets = new Set()
  const server = createServer(client => {
    const target = connect({ host, port })
    for (const [a, b] of [[client, target], [target, client]]) {
      sockets.add(a)
      a.on('error', () => a.destroy())
      a.on('close', () => { sockets.delete(a); b.destroy() })
      a.pipe(b)
    }
  })
  server.listen(0, host)
  await once(server, 'listening')
  const cut = () => { for (const s of sockets) s.destroy() }
  t.after(() => { cut(); server.close() })
  return { cut, port: server.address().port }
}

test('При разрыве TLS и явном выходе ведущего роль возвращается владельцу. Билет восстанавливает только игрока', async t => {
  const { owner, join, endpoint } = await room(t)
  const socket = await relay(t, endpoint.port)
  const a = await join('Анна', socket.port), b = await join('Борис')
  const id = a.status().me
  await accepted(owner, assign('лев', id))
  await accepted(owner, give(id))
  await roles([owner, a, b], a)
  await a.sendChat('/w Борис Только пока я ведущая')
  await until(() => b.status().chat.length === 1)
  const prior = a.status().view.sessionId
  socket.cut()
  await until(() => a.status().connection === 'disconnected' && owner.status().view.role === 'gm')
  await roles([owner, b], owner)
  assert.equal(a.status().view, null)
  assert.deepEqual(a.status().portraits, {})
  assert.deepEqual(b.status().chat, [])
  assert.notEqual(owner.status().view.sessionId, prior)
  assert.equal(owner.dispatch(give(id)).code, 'UNAVAILABLE')
  const again = await a.reconnect()
  assert.equal(again.me, id)
  privateDataAbsent(again)
  assert.equal(again.view.entities.лев.controlled, true)
  assert.deepEqual(again.chat, [])
  assert.equal(again.recovery, null)
  await accepted(owner, give(id))
  await roles([owner, a, b], a)
  a.leave()
  await until(() => owner.status().view.role === 'gm')
  await roles([owner, b], owner)
  assert.ok(!owner.status().members.some(member => member.id === id))
})

test('Кисти и смена сборки по TLS. Команды мира доступны только действующему ведущему', async t => {
  const { owner, join } = await room(t)
  const a = await join('Анна'), b = await join('Борис')
  const tables = [owner, a, b]
  await accepted(owner, give(a.status().me))
  await roles(tables, a)
  async function brush(cmd) {
    const before = owner.save()
    assert.equal((await a.check(cmd)).ok, true)
    assert.deepEqual(owner.save(), before)
    for (const guest of [owner, b]) {
      assert.equal((await guest.check(cmd)).code, 'FORBIDDEN')
      assert.equal((await guest.dispatch(cmd)).code, 'FORBIDDEN')
    }
    const view = await accepted(a, cmd)
    assert.deepEqual(owner.ownerView(), view)
    for (const guest of [owner, b]) assert.equal(guest.status().view.worldTools, undefined)
    return view
  }
  const cells = [{ x: 2, y: 2 }]
  const { sessionId, revision } = a.status().view
  const paint = { kind: 'paint', cells, cost: 3, requestId: 'покрытие', sessionId, revision }
  const painted = await brush(paint)
  assert.equal(painted.map.tiles[2][2], 3)
  assert.equal((await a.dispatch(paint)).duplicate, true)
  const copied = await brush({ kind: 'stamp', source: 'щит', cells })
  const actors = copied.worldTools.created
  assert.equal(actors.length, 1)
  const ready = await brush({ kind: 'batch', actors, op: 'set', field: 'готовность', value: 1 })
  assert.equal(ready.entities[actors[0]].fields.готовность, 1)
  const undone = await brush({ kind: 'undoBrush' })
  assert.equal(undone.entities[actors[0]].fields.готовность, 0)
  const fresh = createSession(gameBuild(), { state: owner.save() })
  assert.deepEqual(fresh.view('gm').worldTools, undone.worldTools)
  const key = owner.ownerGameId()
  const replaced = owner.replace(fresh, gameBuild(), () => {})
  assert.notEqual(owner.ownerGameId(), key)
  assert.equal(replaced.view.role, 'player')
  await until(() => tables.every(t => t.status().view?.sessionId === replaced.view.sessionId))
  await roles(tables, a)
  assert.equal((await a.dispatch({ ...paint, sessionId: undone.sessionId })).code, 'SESSION')
  await accepted(a, { kind: 'set', actor: 'щит', field: 'готовность', value: 2 })
  assert.equal(owner.ownerView().entities.щит.fields.свет, true)
})

test('Выход игрока сразу снимает его заявку у удалённого ведущего', async t => {
  const { owner, join } = await room(t)
  const a = await join('Анна'), b = await join('Борис')
  const id = b.status().me
  await accepted(owner, give(a.status().me))
  await roles([owner, a, b], a)
  await accepted(a, { kind: 'pool', participants: ['лев'] })
  await until(() => b.status().pool.includes('лев'))
  await accepted(b, { kind: 'requestControl', actor: 'лев' })
  await until(() => a.status().requests?.[0]?.player === id)
  b.leave()
  await until(() => !a.status().members.some(member => member.id === id))
  assert.deepEqual(a.status().requests, [])
  assert.equal(owner.status().requests, undefined)
  assert.equal(a.status().view.revision, 0)
})

test('Туман на карте 128×96. После передачи даже видимость владельца ограничивается его героем', async t => {
  const { owner, join } = await room(t, expeditionBuild())
  const a = await join('Лоцман')
  const unseen = s => {
    assert.equal(s.view.role, 'player')
    assert.deepEqual(s.portraits, {})
    assert.deepEqual(s.pool, [])
    assert.deepEqual(s.view.map.landscape.legend, {})
    assert.ok(s.view.map.tiles.every(row => row.every(cell => cell === null)))
    assert.doesNotMatch(JSON.stringify(s), /Дальняя антенна|Запасная линза|Калибратор|ZmFyYXlheQ|дальняя наледь/iu)
  }
  unseen(a.status())
  await accepted(owner, give(a.status().me))
  await until(() => a.status().view.role === 'gm')
  unseen(owner.status())
  assert.ok(a.status().portraits.distant)
  await accepted(a, assign('ира', owner.status().me))
  await accepted(a, { kind: 'pool', participants: ['лев'] })
  assert.deepEqual(owner.status().pool, ['лев'])
  assert.deepEqual(Object.keys(owner.status().portraits).sort(), ['lamp', 'lev', 'meter'])
  await accepted(owner, { kind: 'requestControl', actor: 'лев' })
  assert.equal(owner.status().requested, 'лев')
  await accepted(a, { kind: 'place', actor: 'ира', x: 80, y: 48 })
  const limited = owner.status()
  assert.equal(limited.view.entities.лев, undefined)
  assert.deepEqual(limited.pool, [])
  assert.equal(limited.requested, null)
  assert.deepEqual(Object.keys(limited.portraits), ['lamp'])
  assert.equal(limited.view.map.fog.rows[48][68], '1')
  assert.equal(limited.view.map.fog.rows[74][106], '0')
  await accepted(owner, give(owner.status().hostId))
  await until(() => a.status().view.role === 'player')
  unseen(a.status())
  assert.ok(owner.status().portraits.distant)
})

test('Командный этап. Передача роли сохраняет текущий ход и права обычного игрока', async t => {
  const build = gameBuild()
  build.scene.modes = { Fight: { flow: 'turns', teams: [
    { label: 'Первая вахта', members: ['ира'] }, { label: 'Вторая вахта', members: ['лев'] },
  ] } }
  const { owner, join } = await room(t, build)
  const a = await join('Лоцман')
  await accepted(owner, give(a.status().me))
  await roles([owner, a], a)
  assert.equal(a.status().view.turns.team.canEnd, true)
  assert.equal(owner.status().view.turns.team.canEnd, false)
  assert.equal(owner.dispatch({ kind: 'endTeam', actor: 'ира' }).code, 'CONTROL')
  await accepted(a, assign('лев', owner.status().me))
  await accepted(a, { kind: 'endTeam', actor: 'ира' })
  assert.equal(owner.status().view.turns.team.label, 'Вторая вахта')
  assert.equal(owner.status().view.turns.team.canEnd, true)
  await accepted(owner, { kind: 'endTeam', actor: 'лев' })
  await until(() => a.status().view.turns.round === 2)
  await accepted(a, give(a.status().hostId))
  await roles([owner, a], owner)
  assert.equal(owner.status().view.turns.current, 'ира')
  assert.equal(owner.status().view.turns.round, 2)
  assert.equal(a.status().view.turns.team.canEnd, false)
})

test('Возврат роли прямо из onChange отсекает старый ответ владельца и TLS-клиента', async t => {
  let onState
  const owner = createRunnerService({ onChange: status => onState?.(status) })
  const guest = createRunnerService()
  t.after(() => { onState = null; guest.close(); owner.close() })
  const build = gameBuild()
  owner.open(createSession(build), build)
  const { endpoint } = await owner.host({ host, port: 0, password })
  const { me } = await guest.join({ ...endpoint, name: 'Лоцман', password })

  const roll = owner.sendChat({ kind: 'gmRoll', formula: '2d6' })
  onState = status => {
    if (!status.view.paused) return
    onState = null
    assert.equal(owner.dispatch(give(me)).ok, true)
  }
  const local = owner.dispatch({ kind: 'pause', paused: true })
  assert.equal(local.ok, true)
  assert.equal(local.view.role, 'player')
  assert.deepEqual(local.view, owner.status().view)
  await assert.rejects(roll, /Сессия сменилась/)
  await roles([owner, guest], guest)

  // Ответ на снятие паузы и смена роли могут попасть в одно чтение TLS.
  // Они также могут прийти раздельно. При возврате команды её представление
  // должно соответствовать роли, уже полученной клиентом к этому моменту.
  onState = status => {
    if (status.view.paused) return
    onState = null
    assert.equal(owner.dispatch(give(status.hostId)).ok, true)
  }
  const remote = await guest.dispatch({ kind: 'pause', paused: false })
  assert.equal(remote.ok, true)
  assert.deepEqual(remote.view, guest.status().view)
  await roles([owner, guest], owner)
  assert.equal(owner.ownerView().revision, 2)
  assert.equal(owner.ownerView().paused, false)
})

test('Позднее сообщение с экрана игрока не уходит другому ведущему даже после возврата роли', async t => {
  const { owner, join } = await room(t)
  const first = await join('Вера'), second = await join('Саша')
  const original = second.status().view.sessionId
  await accepted(owner, give(first.status().me))
  await until(() => first.status().view.role === 'gm' && second.status().gmId === first.status().me)
  const current = second.status().view.sessionId
  assert.notEqual(current, original)
  await assert.rejects(second.sendChat('/gm Текст для прежнего', original), /адресата/)
  await assert.rejects(owner.sendChat('/gm От владельца', original), /адресата/)
  await assert.rejects(first.sendChat({ kind: 'gmRoll', formula: '1d6' }, original), /адресата/)
  await accepted(first, assign('ира', second.status().me))
  await second.sendChat('/gm Для Веры', current)
  await until(() => first.status().chat.some(entry => entry.text === 'Для Веры'))
  assert.deepEqual(first.status().chat.map(e => e.text), ['Для Веры'])
  assert.deepEqual(owner.status().chat, [])
  await accepted(owner, give(owner.status().me))
  await until(() => second.status().gmId === owner.status().me)
  await assert.rejects(second.sendChat('/gm Назад', original), /адресата/)
  await assert.rejects(second.sendChat('/gm Ещё Вере', current), /адресата/)
  assert.deepEqual(owner.status().chat, [])
})
