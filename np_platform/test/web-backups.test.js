import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { autosaves, defaults } from '../web/autosave.js'
import { backupStore } from '../web/backup-store.js'
import { launchRunner } from '../web/installation.js'
import { buildProject, decodeProject, decodeSave } from '../packages/project/index.js'
import { open, tab, room, roomPort, closed } from './web-client.js'

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'np-recovery-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}
async function owner(app, name) {
  const gm = tab(app, { owner: true })
  assert.ok((await gm.start()).recovery)
  if (name) await gm.send('example', name)
  return gm
}
const firstStep = { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 1, y: 1 } }
const crossing = x => ({ kind: 'action', actor: 'ira', action: 'Идти', args: { x, y: 2 } })
const end = { kind: 'endTurn', actor: 'ira' }

test('Фоновый режим и копии установки переживают перезапуск, обычная вкладка и гость не имеют доступа', async t => {
  const profile = await temp(t)
  const options = { profile, port: 0 }
  const first = await launchRunner(options)
  t.after(() => first.runner.close())
  const gm = await owner(first.runner, 'lighthouse')
  assert.deepEqual(await gm.list(), { items: [], options: defaults })
  await gm.mode(true)
  const config = { turns: true, travelSeconds: 10, keep: 3 }
  assert.deepEqual((await gm.policy(config)).options, config)
  for (const bad of [{ turns: 0 }, { travelSeconds: -1 }, { keep: 51 }, { keep: 0 }, { keep: 1.5 }])
    await gm.policy({ ...config, ...bad }, 400)
  await gm.dispatch(firstStep)
  assert.ok((await gm.dispatch(end)).result.ok)
  const after = await gm.list()
  assert.equal(after.items.length, 1)
  assert.equal(after.items[0].reason, 'turn')
  assert.equal(after.items[0].revision, 2)
  const bytes = await gm.send('save')
  const project = await gm.send('project')
  const id = after.items[0].id
  for (const guest of [tab(first.runner), tab(first.runner, { joinPort: 49113 })]) {
    const packet = await guest.start()
    assert.ok(!packet.recovery)
    await guest.list(403)
    await guest.policy(defaults, 403)
    await guest.recover(id, 403)
    assert.ok(!JSON.stringify(await guest.send('status')).includes(id))
  }
  await gm.stop((await gm.info()).nonce)
  await first.finished

  const second = await launchRunner(options)
  t.after(() => second.runner.close())
  assert.ok(!second.reused)
  const next = await owner(second.runner)
  assert.equal((await next.info()).background, true)
  const list = await next.list()
  assert.deepEqual(list.options, config)
  assert.deepEqual(list.items.map(s => s.reason), ['exit', 'turn'])
  await next.recover(id)
  assert.equal(next.view.turns.current, 'lev')
  assert.deepEqual(await next.send('save'), bytes)
  assert.deepEqual(await next.send('project'), project)
  assert.equal((await next.list()).items.length, 2)
  assert.ok((await next.dispatch({ kind: 'endTurn', actor: 'lev' })).result.ok)
  await next.send('endGame')
  assert.deepEqual((await next.list()).items.map(s => s.reason), ['exit', 'turn', 'exit'])
  await second.runner.close()
  await second.finished
})

test('Последний ход игрока в окне возврата записан на диск, права после загрузки не возобновляются сами', async t => {
  const store = backupStore(await temp(t))
  const app = await open(t, { returnWindowMs: 1800, backups: autosaves({ store }) })
  const gm = await owner(app, 'lighthouse')
  const port = await roomPort(), guest = tab(app, { joinPort: port })
  await gm.send('host', { ...room, port, name: 'Мастер' })
  await guest.start()
  const player = await guest.send('join', { ...room, port })
  await gm.dispatch({ kind: 'assign', actor: 'ira', player: player.status.me })
  await guest.send('status')
  const prior = gm.view.sessionId
  await gm.detach()
  assert.ok((await guest.dispatch(firstStep)).result.ok)
  const request = { ...end, sessionId: prior, revision: guest.view.revision, requestId: 'once' }
  assert.ok((await guest.dispatch(request)).result.ok)
  assert.ok((await guest.dispatch(request)).result.duplicate)
  await guest.send('sendChat', 'Это не игровой ход')
  await pause(2050)
  assert.equal((await guest.send('status')).status.message, 'Ведущий отключился. Ожидайте нового приглашения')
  const next = await owner(app)
  const { items } = await next.list()
  assert.deepEqual(items.map(i => [i.reason, i.room, i.revision]), [['disconnect', true, 3], ['turn', true, 3]])
  const pair = await store.read(items[0].id)
  assert.ok(!pair.save.includes(room.password))
  assert.equal(decodeSave(pair.save, buildProject(decodeProject(pair.project, 'x.npprj'))).revision, 3)
  await next.recover(items[0].id)
  assert.notEqual(next.view.sessionId, prior)
  assert.deepEqual(next.view.pending, ['ira'])
  assert.equal(next.view.entities.ira.fields.силы, 2)
  assert.equal(next.view.turns.current, 'lev')
  assert.equal(next.last.status.connection, 'local')
  await next.send('host', { ...room, name: 'Мастер', port, password: 'a-new-secret' })
  const rejoining = tab(app, { joinPort: port })
  await rejoining.start()
  const back = await rejoining.send('join', { ...room, port, password: 'a-new-secret' })
  assert.equal(!!back.status.view.entities.ira.controlled, false)
  await next.send('status')
  await next.dispatch({ kind: 'assign', actor: 'ira', player: back.status.me })
  assert.equal((await rejoining.send('status')).status.view.entities.ira.controlled, true)
})

test('В пути пишется только изменившийся мир, таймер настраивается и учитывает вход в бой', async t => {
  const store = backupStore(await temp(t))
  const app = await open(t, { backups: autosaves({ store, secondMs: 5 }) })
  const gm = await owner(app, 'crossing')
  await pause(210)
  assert.equal((await gm.list()).items.length, 0)
  await gm.dispatch(crossing(2))
  await pause(300)
  assert.deepEqual((await gm.list()).items.map(i => i.revision), [1])
  await gm.send('sendChat', 'Просто разговор')
  await pause(300)
  assert.equal((await gm.list()).items.length, 1)
  await gm.policy({ ...defaults, turns: false, travelSeconds: 0 })
  await gm.dispatch(crossing(3))
  await pause(250)
  assert.equal((await gm.list()).items.length, 1)
  await gm.policy({ ...defaults, turns: false })
  await pause(260)
  assert.deepEqual((await gm.list()).items.map(i => i.revision), [2, 1])
  await gm.dispatch(crossing(4))
  assert.equal(gm.view.mode.flow, 'turns')
  assert.equal((await gm.list()).items[0].revision, 3)
  assert.ok((await gm.dispatch(end)).result.ok)
  assert.equal((await gm.list()).items[0].revision, 3)
  await gm.send('endGame')
  assert.equal((await gm.list()).items[0].revision, 4)
})

test('Тренировка, анонимный ведущий и ход не по очереди не попадают в личную историю владельца', async t => {
  const store = backupStore(await temp(t))
  const app = await open(t, { backups: autosaves({ store }) })
  const gm = await owner(app)
  await gm.send('practice', 'outpost')
  await gm.dispatch(end)
  await gm.send('endGame')
  const simple = tab(app)
  await simple.start()
  await simple.send('example', 'lighthouse')
  await simple.dispatch(end)
  await simple.send('endGame')
  await gm.send('example', 'relay')
  assert.equal((await gm.dispatch({ kind: 'endTurn', actor: 'lev' })).result.ok, false)
  assert.equal((await gm.list()).items.length, 0)
  assert.ok((await gm.dispatch({ kind: 'endTeam', actor: 'ira' })).result.ok)
  assert.deepEqual((await gm.list()).items.map(i => i.revision), [1])
})

test('Неисправная либо чужая сборка не заменяет играющий стол, id не является путём', async t => {
  const store = backupStore(await temp(t))
  const app = await open(t, { backups: autosaves({ store }) })
  const gm = await owner(app, 'crossing')
  const project = await gm.send('project')
  await gm.send('example', 'lighthouse')
  await gm.dispatch(firstStep)
  const save = await gm.send('save')
  const sessionId = gm.view.sessionId
  const mismatch = await store.write({ project, save, name: 'Несовместимо', reason: 'manual', revision: 1, room: false })
  await gm.recover('../not-a-file', 400)
  await gm.recover(mismatch.id, 400)
  assert.equal((await gm.send('status')).status.view.sessionId, sessionId)
  assert.deepEqual(await gm.send('save'), save)
})

test('Сбой диска оставляет ведущего за столом, перед выходом сервер дожидается последней записи', async t => {
  const store = backupStore(await temp(t))
  let fail = true, resume
  const active = { ...store, write: async (...args) => {
    if (fail) throw Error('disk full')
    await new Promise(resolve => { resume = resolve })
    return store.write(...args)
  } }
  const app = await open(t, { backups: autosaves({ store: active }) })
  const gm = await owner(app, 'lighthouse')
  await gm.dispatch(firstStep)
  const bytes = await gm.send('save')
  await gm.stop((await gm.info()).nonce, 400)
  assert.match((await gm.send('status')).status.autosaveError, /автосохранение/)
  assert.deepEqual(await gm.send('save'), bytes)
  fail = false
  let done = false
  const shutdown = app.close().then(() => { done = true })
  await pause(120)
  assert.equal(done, false)
  resume()
  await shutdown
  const [copy] = await store.list()
  assert.deepEqual((await store.read(copy.id)).save, bytes)
})

test('Потеря браузера без pagehide не блокирует финальный снимок и автоостановку', async t => {
  const store = backupStore(await temp(t))
  const app = await open(t, { idleMs: 120, returnWindowMs: 160, heartbeatMs: 580, backups: autosaves({ store }) })
  const gm = tab(app)
  await gm.send('start', { ticket: app.ownerURL().split('=')[1], watch: true })
  await gm.send('example', 'crossing')
  await gm.dispatch(crossing(2))
  await closed(app)
  assert.deepEqual((await store.list()).map(i => [i.reason,i.revision]), [['disconnect',1]])
})

test('Вылазка и возврат обновляют копию в пути, исходный проект подходит к обоим состояниям', async t => {
  const store = backupStore(await temp(t))
  const app = await open(t, { backups: autosaves({ store, secondMs: 6 }) })
  const gm = await owner(app, 'crossing')
  const project = await gm.send('project')
  await gm.dispatch(crossing(2))
  const options = { grid: 'square', biome: 'ruins', size: 'small', seed: 'Крепость', density: 62, fog: true, actors: ['ira','lev'] }
  assert.ok((await gm.dispatch({ kind: 'excursion', options }, 'trip')).result.ok)
  const during = await gm.send('save')
  await pause(360)
  const first = (await gm.list()).items[0]
  assert.deepEqual((await store.read(first.id)).project, project)
  assert.deepEqual((await store.read(first.id)).save, during)
  assert.ok((await gm.dispatch({ kind: 'returnTrip' }, 'back')).result.ok)
  const after = await gm.send('save')
  await pause(360)
  const second = (await gm.list()).items[0]
  assert.notEqual(first.id, second.id)
  assert.deepEqual((await store.read(second.id)).save, after)
  const other = await owner(app)
  await other.recover(first.id)
  assert.ok(other.last.status.excursion)
  assert.ok((await other.dispatch({ kind: 'returnTrip' }, 'return-again')).result.ok)
  assert.deepEqual(await other.send('save'), after)
})

test('Ошибка записи при потере вкладки сохраняет живую партию владельца и возможность скачать её', async t => {
  const store = backupStore(await temp(t))
  let full = true
  const backups = autosaves({ store: { ...store, write: (...args) => {
    if (full) throw Error('disk full')
    return store.write(...args)
  } } })
  const app = await open(t, { backups, idleMs: 100, returnWindowMs: 120 })
  const gm = await owner(app, 'lighthouse')
  await gm.dispatch(firstStep)
  const before = await gm.send('save')
  await gm.detach()
  await pause(310)
  const returned = await owner(app)
  assert.ok(returned.last.resumed)
  assert.match(returned.last.status.autosaveError, /автосохранение/)
  assert.deepEqual(await returned.send('save'), before)
  full = false
  await returned.stop((await returned.info()).nonce)
  await closed(app)
  const [backup] = await store.list()
  assert.deepEqual((await store.read(backup.id)).save, before)
})

test('Ход гостя во время записи не теряется при остановке с подтверждением', async t => {
  const store = backupStore(await temp(t))
  let finish
  const gate = new Promise(resolve => { finish = resolve })
  let signal
  const started = new Promise(resolve => { signal = resolve })
  const backups = autosaves({ store: { ...store, write: async (...args) => {
    signal()
    await gate
    return store.write(...args)
  } } })
  const app = await open(t, { backups })
  const gm = await owner(app, 'lighthouse')
  const port = await roomPort(), guest = tab(app, { joinPort: port })
  await gm.send('host', { ...room, port, name: 'Мастер' })
  await guest.start()
  const player = await guest.send('join', { ...room, port })
  await gm.dispatch({ kind: 'assign', actor: 'ira', player: player.status.me })
  await guest.send('status')
  const stopping = gm.stop((await gm.info()).nonce, 409)
  try {
    await started
    assert.ok((await guest.dispatch(firstStep)).result.ok)
  } finally { finish() }
  await stopping
  const latest = (await gm.send('status')).status.view
  assert.equal(latest.entities.ira.fields.силы, 2)
  await gm.stop((await gm.info()).nonce)
  await closed(app)
  assert.equal((await store.list())[0].revision, latest.revision)
})
