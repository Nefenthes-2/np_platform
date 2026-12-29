import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createRunnerService } from '../packages/runner/index.js'
import { buildProject, decodeProject, decodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { autosaves } from '../web/autosave.js'
import { browserTable } from '../web/table.js'

async function waitFor(done) {
  const end = Date.now() + 5000
  while (!done()) {
    if (Date.now() > end) assert.fail('Timed out waiting for the local table')
    await delay(10)
  }
}

async function start(t, story, write) {
  const copies = []
  const backups = autosaves({ store: { write: pair => write ? write(pair, copies) : copies.push(pair) }, secondMs: 20 })
  const table = browserTable({ backups })
  const host = '127.0.0.1'
  const probe = createServer().listen(0, host)
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise(done => probe.close(done))
  const password = 'Test-43019'
  const guest = createRunnerService()
  t.after(() => { guest.close(); table.close() })
  const get = () => table.snapshot().status
  const call = (method, command) => table.call(method, command, table.snapshot().marker)
  await call('example', story)
  await call('host', { host, port, password, name: 'Ольга' })
  const { me } = await guest.join({ host, port, password, name: 'Иван' })
  const dispatch = async body => {
    const { sessionId, revision } = get().view
    return call('dispatch', { sessionId, revision, requestId: randomUUID(), ...body })
  }
  async function give() {
    assert.ok((await dispatch({ kind: 'delegate', player: me })).ok)
    await waitFor(() => guest.status().view?.role === 'gm')
    assert.ok(table.canSave)
    assert.equal(get().view.role, 'player')
    assert.equal(get().view.worldTools, undefined)
    assert.equal(get().view.assignments, undefined)
    assert.equal(get().ownerView, undefined)
  }
  function restore(index) {
    const pair = copies[index]
    const build = buildProject(decodeProject(pair.project, 'saved.npprj'))
    const state = decodeSave(pair.save, build)
    return createSession(build, { state }).view('gm')
  }
  return { copies, backups, table, guest, get, give, dispatch, restore }
}

test('Сетевой ведущий · копия каждого хода на устройстве владельца и закрытые изменения', async t => {
  const { guest, table, copies, backups, give, get, dispatch, restore } = await start(t, 'lighthouse')
  await give()
  const lead = async cmd => {
    const result = await guest.dispatch(cmd)
    assert.ok(result.ok, result.message)
    assert.equal(result.view.role, 'gm')
    return result.view
  }
  const created = (await lead({ kind: 'stamp', source: 'ira', count: 2, hidden: true })).worldTools.created
  assert.ok(get().view.entities[created[0]] == null)
  await lead({ kind: 'assign', player: get().me, actor: 'ira' })
  assert.equal((await dispatch({ kind: 'batch', op: 'show', actors: created })).code, 'FORBIDDEN')
  assert.ok((await dispatch({ kind: 'endTurn', actor: 'ira' })).ok)
  await waitFor(() => guest.status().view.turns.current === 'lev')
  await lead({ kind: 'endTurn', actor: 'lev' })
  await backups.drain()
  assert.deepEqual(copies.map(c => [c.revision, c.reason, c.room]), [[3, 'turn', true], [4, 'turn', true]])
  assert.equal(restore(0).turns.current, 'lev')
  assert.equal(restore(1).turns.current, 'ira')
  assert.deepEqual(restore(0).worldTools.created, created)
  assert.ok(restore(1).entities[created[0]].hidden)
  const data = table.download(table.snapshot().marker)
  assert.deepEqual(data, copies[1].save)
  assert.ok((await dispatch({ kind: 'delegate', player: get().hostId })).ok)
  assert.equal(get().view.role, 'gm')
  assert.equal(copies.length, 2)
})

test('Передача роли не теряет ожидающее сохранение Travel и сама не создаёт лишний снимок', async t => {
  const { guest, copies, backups, give, get, dispatch, restore } = await start(t, 'crossing')
  assert.ok((await dispatch({ kind: 'paint', cost: 1, cells: [{ x: 5, y: 0 }] })).ok)
  await give()
  await waitFor(() => copies.length > 0)
  assert.equal(copies[0].reason, 'travel')
  assert.equal(restore(0).map.tiles[0][5], 1)
  assert.ok((await guest.dispatch({ kind: 'paint', cost: 2, cells: [{ x: 5, y: 0 }] })).ok)
  guest.close()
  await waitFor(() => get().view.role === 'gm')
  await waitFor(() => copies.length >= 2)
  await backups.drain()
  assert.equal(copies.length, 2)
  assert.equal(restore(1).map.tiles[0][5], 2)
  assert.equal(restore(1).revision, 2)
})

test('Ошибка записи во время передачи роли · предупреждение и повтор остаются у владельца', async t => {
  let fail
  const { table, backups, give, get, dispatch, copies, restore } = await start(t, 'crossing', (pair, list) => {
    if (fail) return list.push(pair)
    return new Promise((resolve, reject) => { fail = reject })
  })
  assert.ok((await dispatch({ kind: 'paint', cost: 1, cells: [{ x: 5, y: 0 }] })).ok)
  const pending = table.archive('travel')
  await waitFor(() => fail)
  await give()
  fail(Error('Write interrupted'))
  await assert.rejects(pending, /автосохранение/)
  assert.match(get().autosaveError, /Скачайте/)
  await waitFor(() => copies.length > 0)
  await backups.drain()
  assert.equal(get().autosaveError, undefined)
  assert.equal(restore(0).map.tiles[0][5], 1)
  assert.equal(restore(0).revision, 1)
  assert.equal(get().view.role, 'player')
})

test('Вкладка владельца · чат переживает новый ход, но отвергает старого адресата при смене ведущего', async t => {
  const { table, guest, get, give, dispatch } = await start(t, 'lighthouse')
  const before = table.snapshot().marker
  await give()
  const after = table.snapshot().marker
  assert.notEqual(before, after)
  await assert.rejects(table.call('sendChat', '/gm Только прежнему', before), /адресата/)
  await assert.rejects(table.call('sendChat', '/gm Без сессии'), /адресата/)
  assert.equal(guest.status().chat.length, 0)
  assert.ok((await guest.dispatch({ kind: 'endTurn', actor: 'ira' })).ok)
  await waitFor(() => get().view.turns.current === 'lev')
  await table.call('sendChat', '/gm Всё верно', after)
  await waitFor(() => guest.status().chat.length)
  assert.deepEqual(guest.status().chat.map(e => e.text), ['Всё верно'])
  assert.ok((await dispatch({ kind: 'delegate', player: get().me })).ok)
  await assert.rejects(table.call('sendChat', 'Устаревший текст', after), /адресата/)
  assert.deepEqual(get().chat, [])
})
