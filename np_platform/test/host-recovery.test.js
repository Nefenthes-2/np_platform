import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { example } from '../desktop/examples.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { buildProject, decodeProject, decodeSave, encodeProject } from '../packages/project/index.js'
import { autosaves, defaults } from '../web/autosave.js'
import { backupStore } from '../web/backup-store.js'
import { decodeMedia, encodeMedia, mediaType, mediaVersion, sha256 } from '../web/media.js'
import { serveRunner } from '../web/server.js'
import { room, roomPort, tab } from './web-client.js'

const walk = x => ({ kind: 'route', action: 'Идти', actor: 'ira', args: { x, y: 2 } })
const damage = value => ({ kind: 'set', actor: 'ira', field: 'урон', value })
const assign = player => ({ kind: 'assign', actor: 'ira', player })
const end = actor => ({ kind: 'endTurn', actor })
const archive = root => backupStore(join(root, 'autosaves'))

async function until(read, ok, reason) {
  const end = Date.now() + 12000
  do {
    const value = await read()
    if (ok(value)) return value
    await pause(15)
  } while (Date.now() < end)
  assert.fail(reason)
}

// Владелец и подключившиеся вкладки работают на разных Web-серверах.
// Иначе при исчезновении хоста погибли бы и сами наблюдаемые клиенты.
async function lab(t) {
  const temp = await realpath(tmpdir())
  const root = await mkdtemp(join(temp, 'NP-recovery-'))
  const cleanup = []
  t.after(async () => {
    try {
      const closed = await Promise.allSettled(cleanup.reverse().map(async close => close()))
      for (const result of closed) if (result.status === 'rejected') throw result.reason
    } finally {
      const resolved = await realpath(root)
      assert.equal(dirname(resolved), temp)
      assert.equal(resolved, root)
      assert.match(basename(root), /^NP-recovery-[a-zA-Z0-9]+$/)
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    }
  })
  async function profile(name) {
    const path = join(root, name)
    await mkdir(path)
    return path
  }
  async function web(desktopPort, storageRoot, backups) {
    if (storageRoot) backups ??= autosaves({ store: archive(storageRoot) })
    const app = await serveRunner({ port: 0, desktopPort, storageRoot, backups })
    cleanup.push(() => app.close())
    return app
  }
  async function separateHost(desktopPort, storageRoot) {
    const key = randomUUID()
    const peer = fork(new URL('../tools/qa/recovery-peer.mjs', import.meta.url), [], {
      execArgv: ['--preserve-symlinks'], windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    const exit = once(peer, 'exit')
    cleanup.push(async () => {
      if (peer.connected) peer.disconnect()
      await exit
    })
    const ready = once(peer, 'message', { signal: AbortSignal.timeout(15000) })
    peer.send({ kind: 'start', key, storageRoot, desktopPort })
    const [{ url, ownerURL }] = await Promise.race([ready, exit.then(() => {
      throw Error('Тестовый сервер завершился до запуска.')
    })])
    return {
      url, ownerURL: () => ownerURL,
      async interrupt() {
        peer.send({ kind: 'interrupt', key })
        const stopped = await Promise.race([exit, pause(10000, null, { ref: false })])
        assert.deepEqual(stopped, [73, null], 'Ожидался добровольный выход тестового процесса')
      },
    }
  }
  return { profile, web, separateHost }
}

// Используем обычную страницу, идентификатор документа и двоичный HTTP.
// Копии скачиваем с вкладки адресата, не из папки сервера.
async function seat(app, options) {
  const client = tab(app, options)
  const { token } = await client.start()
  async function post(method, body, code) {
    const generator = method === 'generators'
    const headers = {
      origin: new URL(app.url).origin, 'x-np-client': 'runner-v1', 'x-np-session': token,
      'x-np-before': client.last.marker, 'x-np-page': String(client.page), 'x-np-media': mediaVersion,
      'content-type': generator ? mediaType : 'application/json',
    }
    if (generator) headers['x-np-sha256'] = await sha256(body)
    const response = await fetch(app.url + 'api/' + method, {
      method: 'POST', headers, body, signal: AbortSignal.timeout(15000),
    })
    const bytes = Buffer.from(await response.arrayBuffer())
    const type = response.headers.get('content-type')
    const json = type.startsWith('application/json') ? JSON.parse(bytes.toString()) : null
    assert.equal(response.status, code, method + ' ' + (json?.error ?? ''))
    if (code !== 200) { assert.ok(json.error); return }
    if (json) return json.result
    assert.equal(response.headers.get('x-np-sha256'), await sha256(bytes))
    assert.equal(Number(response.headers.get('content-length')), bytes.length)
    assert.equal(type, generator ? mediaType : 'application/octet-stream')
    return generator ? (await decodeMedia('result', bytes)).result : bytes
  }
  return Object.assign(client, {
    exchange(op, payload = {}, code = 200) {
      return post('exchange', JSON.stringify({ op, payload, sessionId: client.view.sessionId }), code)
    },
    async generators(op = 'catalog', payload) {
      const result = await post('generators', await encodeMedia('generators', { op, payload }), 200)
      await client.send('status')
      return result
    },
    poll(predicate) {
      return until(async () => (await client.send('status')).status, predicate, 'Вкладка не получила состояние стола')
    },
    async play(command) {
      const { result } = await client.dispatch(command, randomUUID())
      assert.ok(result.ok && !result.duplicate, result.message || command.kind)
      return client.view
    },
  })
}

async function startRoom(lab, app, options, project) {
  const host = await seat(app, { owner: true })
  await host.send('npprj', project)
  await host.send('host', options)
  const clients = await lab.web(options.port)
  async function connect(name) {
    const client = await seat(clients, { joinPort: options.port })
    await client.send('join', { ...options, name })
    return client
  }
  const gm = await connect('Инна'), player = await connect('Антон')
  const playerId = player.last.status.me
  await host.play(assign(playerId))
  await player.poll(s => s.view.entities.ira.controlled)
  return { host, gm, player, playerId }
}

async function handoff({ host, gm, player, playerId }) {
  const id = gm.last.status.me
  const previous = host.view.sessionId
  await host.play({ kind: 'delegate', player: id })
  assert.equal(host.view.role, 'player')
  assert.equal(host.view.assignments, undefined)
  assert.notEqual(host.view.sessionId, previous)
  const leading = await gm.poll(s => s.view.role === 'gm')
  assert.equal(leading.gmId, id)
  assert.equal(leading.view.assignments.ira, playerId)
  assert.equal(leading.view.sessionId, host.view.sessionId)
  const playing = await player.poll(s => s.gmId === id)
  assert.ok(playing.view.entities.ira.controlled)
  assert.equal(playing.view.sessionId, host.view.sessionId)
  await gm.list(403)
  // При успешном скачивании tab.send возвращает Buffer без JSON-пакета.
  for (const file of ['save', 'project']) assert.ok((await gm.send(file, null, 400)).error)
}

async function campaign() {
  const doc = await example('crossing')
  doc.campaign.ui.parameters = [{ id: 'ira', field: 'урон' }]
  return encodeProject(doc)
}

async function localRoom() {
  return { ...room, port: await roomPort(), password: randomUUID() }
}

test('PK-17 · передача ведения в пути сохраняет отложенную запись на стороне владельца', async t => {
  const env = await lab(t)
  const root = await env.profile('host'), store = archive(root)
  const options = await localRoom()
  const backups = autosaves({ store, secondMs: 100, options: { ...defaults, travelSeconds: 0 } })
  const app = await env.web(options.port, root, backups)
  const group = await startRoom(env, app, options, await campaign())
  const { host, gm, player } = group
  const step = await player.play(walk(2))
  assert.equal(step.mode.flow, 'free')
  await host.poll(s => s.view.revision === step.revision)
  const original = { sessionId: step.sessionId, revision: step.revision, requestId: randomUUID(), ...walk(3) }
  assert.ok((await player.send('check', original)).result.ok)
  // Запускаем штатный таймер изменившегося Travel. После передачи до
  // первой копии не должно быть ни одной новой принятой команды.
  assert.deepEqual((await host.policy({ ...defaults, travelSeconds: 10 })).items, [])
  await handoff(group)
  assert.deepEqual((await host.list()).items, [])
  assert.equal(gm.view.revision, step.revision)
  assert.deepEqual(gm.view.turns, step.turns)
  assert.equal(gm.view.entities.ira.position.x, 2)
  assert.equal((await player.send('dispatch', original)).result.code, 'SESSION')
  const { items } = await until(() => host.list(), data => data.items.length, 'Пропала ожидающая копия Travel')
  assert.deepEqual(items.map(c => [c.reason, c.revision, c.room]), [['travel', step.revision, true]])
  const first = await store.read(items[0].id)
  const build = buildProject(decodeProject(first.project, 'campaign.npprj'))
  assert.equal(decodeSave(first.save, build).revision, step.revision)
  assert.ok(first.save.equals(await host.send('save')))
  assert.equal(gm.last.status.extras.copies.offers.length, 0)
  assert.equal(player.view.entities.ira.position.x, 2)
  await gm.play(damage(3))
  await player.poll(s => s.view.revision === gm.view.revision)
  assert.equal((await player.play(walk(3))).entities.ira.position.x, 3)
  const next = await until(() => host.list(), data => data.items[0]?.revision === player.view.revision,
    'Не записано изменение после смены ведущего')
  assert.equal(next.items.length, 2)
  const save = decodeSave((await store.read(next.items[0].id)).save, build)
  assert.equal(save.sessionChanges.changes.length, 1)
  assert.equal(save.sessionChanges.changes[0].author, 'Инна')
  assert.equal(host.view.role, 'player')
})

const note = 'Спуск под мостом'
const background = await readFile(new URL('../web/portraits/goblin.png', import.meta.url))
const template = { ...presetGenerator('ruins'), name: 'Подземная переправа',
  backgrounds: [{ asset: 'underpass', weight: 1 }] }

async function customize(host) {
  const { stamp } = await host.generators()
  const image = { name: 'Сторож.png', mime: 'image/png', data: background.toString('base64') }
  const changed = await host.generators('write', { stamp, templates: [template], assets: { underpass: image } })
  assert.ok(changed.customized)
  assert.equal(host.last.status.extras.changes.count, 1)
}

async function grantPair({ host, gm, player }) {
  const pair = {}
  for (const kind of ['project', 'save']) {
    const to = gm.last.status.me
    const { id: requestId } = await gm.exchange('copy.request', { kind })
    const details = { kind, to, requestId }
    await gm.exchange('copy.preview', details, 400)
    const preview = await host.exchange('copy.preview', details)
    assert.equal(preview.toName, 'Инна')
    assert.equal(preview.revision, gm.view.revision)
    assert.match(preview.warning, kind === 'project' ? /секреты/ : /Session Pack/)
    const grant = await host.exchange('copy.grant', { id: preview.id, persistent: false })
    await player.exchange('copy.receive', grant, 400)
    pair[kind] = await gm.exchange('copy.receive', grant)
    assert.ok(Buffer.isBuffer(pair[kind]))
    await gm.exchange('copy.receive', grant, 400)
  }
  return pair
}

async function lost(client) {
  const { sessionId, revision } = client.view
  const current = await client.poll(s => s.connection === 'disconnected')
  assert.match(current.message, /Связь с ведущим потеряна/)
  assert.equal(current.view, null)
  assert.equal(current.gmId, null)
  assert.equal(current.hostId, null)
  assert.equal(current.extras, null)
  assert.deepEqual(current.chat, [])
  assert.deepEqual(current.members, [])
  assert.deepEqual(current.portraits, {})
  await client.send('dispatch', { ...damage(2), requestId: randomUUID(), sessionId, revision }, 400)
  assert.ok((await client.send('save', null, 400)).error)
  await client.list(403)
  assert.equal((await client.send('status')).status.connection, 'disconnected')
}

// Эта последовательность завершается только после подтверждения обоих
// сохранений. Последняя правка в бою не завершает ход и не попадает на диск.
async function interruptGame(env, root) {
  const options = await localRoom()
  const server = await env.separateHost(options.port, root)
  const project = await campaign()
  const group = await startRoom(env, server, options, project)
  const { host, gm, player } = group
  await host.policy({ ...defaults, travelSeconds: 0 })
  await customize(host)
  await handoff(group)
  await gm.play({ kind: 'mark', x: 0, y: 0, text: note, shared: false })
  await gm.play(damage(3))
  await player.poll(s => s.view.revision === gm.view.revision)
  const before = await player.play(walk(2))
  await gm.poll(s => s.view.revision === before.revision)
  assert.equal(before.mode.id, 'Travel')
  assert.equal(before.entities.ira.position.x, 2)
  assert.ok((await gm.exchange('changes.checkpoint')).pending)
  const requested = await host.poll(s => s.extras.checkpoint)
  assert.equal(requested.view.map.marks, undefined)
  assert.equal(requested.extras.changes, undefined)
  await host.exchange('changes.answer', { id: requested.extras.checkpoint.id, approve: true })
  const pair = await grantPair(group)
  const downloads = await env.profile('downloads')
  await writeFile(join(downloads, 'bridge.npprj'), pair.project, { flag: 'wx' })
  await writeFile(join(downloads, 'bridge.npsave'), pair.save, { flag: 'wx' })
  assert.ok(project.equals(pair.project))
  const basis = buildProject(decodeProject(pair.project, 'bridge.npprj'))
  const state = decodeSave(pair.save, basis)
  assert.equal(state.revision, before.revision)
  assert.equal(state.sessionChanges.changes.length, 2)
  assert.deepEqual(state.generatorLibrary.templates, [template])
  assert.ok(Buffer.from(state.generatorLibrary.assets.underpass.data, 'base64').equals(background))

  await gm.play(damage(4))
  await player.poll(s => s.view.revision === gm.view.revision)
  const fight = await player.play(walk(4))
  assert.equal(fight.turns.current, 'ira')
  const after = await player.play(end('ira'))
  assert.equal(after.mode.id, 'Fight')
  assert.equal(after.entities.ira.position.x, 4)
  assert.equal(after.turns.current, 'lev')
  await gm.poll(s => s.view.revision === after.revision)
  const { items } = await host.list()
  assert.deepEqual(items.map(c => [c.reason, c.revision, c.room]),
    [['turn', after.revision, true], ['manual', before.revision, true]])
  const [last, earlier] = items
  const chat = 'Разговор до разрыва'
  await gm.send('sendChat', chat)
  await player.poll(s => s.chat.some(row => row.text === chat))
  const unsaved = await gm.play(damage(2))
  assert.equal(unsaved.revision, after.revision + 1)
  assert.equal(unsaved.entities.ira.fields.урон, 2)
  await host.poll(s => s.view.revision === unsaved.revision)
  assert.equal(host.last.status.connection, 'host')
  assert.equal(host.last.status.gmId, gm.last.status.me)
  await server.interrupt()
  await Promise.all([lost(gm), lost(player)])

  const store = archive(root)
  assert.deepEqual(await store.list(), items)
  assert.ok((await store.read(earlier.id)).save.equals(pair.save))
  const latest = await store.read(last.id)
  const saved = decodeSave(latest.save, basis)
  assert.equal(saved.revision, after.revision)
  for (const file of [state, saved, decodeProject(pair.project, 'bridge.npprj')]) {
    const json = JSON.stringify(file)
    assert.ok(!json.includes(options.password) && !json.includes(chat))
  }
  return { before, after, downloads, earlier, last, playerId: group.playerId }
}

async function checkRestored(host, snapshot, value) {
  const { view } = host
  assert.equal(host.last.status.connection, 'local')
  assert.equal(view.role, 'gm')
  assert.notEqual(view.sessionId, snapshot.sessionId)
  assert.equal(view.revision, snapshot.revision)
  assert.equal(view.mode.id, snapshot.mode.id)
  assert.deepEqual(view.turns, snapshot.turns)
  assert.deepEqual(view.entities.ira.position, snapshot.entities.ira.position)
  assert.equal(view.entities.ira.fields.урон, value)
  assert.deepEqual(view.pending, ['ira'])
  assert.deepEqual(view.map.marks, [{ x: 0, y: 0, text: note, shared: false }])
  assert.deepEqual(host.last.status.chat, [])
  const stale = await host.send('dispatch', {
    ...damage(2), requestId: randomUUID(), sessionId: snapshot.sessionId, revision: snapshot.revision,
  })
  assert.equal(stale.result.code, 'SESSION')
  const { items } = await host.exchange('changes.list')
  assert.equal(items.length, 2)
  const change = items.find(row => row.kind === 'parameter')
  assert.equal(change.author, 'Инна')
  assert.equal(change.after, value)
  assert.equal(items.filter(row => row.kind === 'library').length, 1)
  const catalog = await host.generators()
  assert.ok(catalog.customized)
  assert.deepEqual(catalog.templates, [template])
  assert.ok(Buffer.from(catalog.assets.underpass.data, 'base64').equals(background))
}

async function requireNewRights(app, host, options, oldId) {
  await host.send('host', options)
  const former = await seat(app, { joinPort: options.port })
  const rejoined = await former.send('join', { ...options, name: 'Инна' })
  assert.equal(rejoined.status.view.role, 'player')
  assert.deepEqual(rejoined.status.extras.copies.offers, [])
  await former.exchange('changes.list', {}, 400)
  const player = await seat(app, { joinPort: options.port })
  const { status } = await player.send('join', { ...options, name: 'Антон' })
  assert.notEqual(status.me, oldId)
  assert.equal(host.view.assignments.ira, oldId)
  assert.equal(status.gmId, host.last.status.me)
  assert.equal(status.view.role, 'player')
  assert.ok(!status.view.entities.ira.controlled && !status.view.entities.ira.assigned)
  assert.equal(status.view.map.marks, undefined)
  assert.deepEqual(status.extras.copies.offers, [])
  const fight = host.view.mode.id === 'Fight'
  if (fight) {
    await host.play(end('lev'))
    await player.poll(s => s.view.turns.current === 'ira')
  }
  const command = fight ? end('ira') : walk(3)
  const prior = host.view.revision
  assert.equal((await player.dispatch(command, randomUUID())).result.ok, false)
  assert.equal((await host.send('status')).status.view.revision, prior)
  await host.play(assign(status.me))
  assert.deepEqual(host.view.pending, [])
  await player.poll(s => s.view.entities.ira.controlled)
  assert.equal((await player.play(command)).revision, prior + 2)
}

// Отдельная копия тестового профиля. Оригинальные снимки не меняем.
async function damagedProfile(env, source, { last, earlier, before }) {
  const root = await env.profile('damaged')
  const folder = join(root, 'autosaves')
  await mkdir(folder)
  const newest = 'np-runner-' + last.id + '.npbackup'
  for (const name of await readdir(join(source, 'autosaves'))) {
    const bytes = await readFile(join(source, 'autosaves', name))
    if (name === newest) bytes[bytes.length - 1] ^= 1
    await writeFile(join(folder, name), bytes, { flag: 'wx' })
  }
  const app = await env.web(await roomPort(), root)
  const host = await seat(app, { owner: true })
  assert.deepEqual((await host.list()).items, [earlier])
  await host.recover(last.id, 400)
  assert.equal(host.view, null)
  await host.recover(earlier.id)
  await checkRestored(host, before, 3)
}

test('PK-25 · после выхода процесса хоста нет нового ведущего. Три независимых пути восстановления', async t => {
  const env = await lab(t)
  const root = await env.profile('original')
  const state = await interruptGame(env, root)
  const { before, after, downloads, earlier, last, playerId } = state

  await t.test('Предыдущий исправный снимок при повреждении последнего', async () => {
    await damagedProfile(env, root, state)
  })
  await t.test('Повторный запуск владельца и последнее автосохранение после хода Иры', async () => {
    const opts = await localRoom()
    const app = await env.web(opts.port, root)
    const host = await seat(app, { owner: true })
    assert.deepEqual((await host.list()).items, [last, earlier])
    await host.recover(last.id)
    await checkRestored(host, after, 4)
    await requireNewRights(app, host, opts, playerId)
  })
  await t.test('Заранее выданная пара в пустом профиле без каталога автосохранений', async () => {
    const opts = await localRoom()
    const app = await env.web(opts.port, await env.profile('recipient'))
    const host = await seat(app, { owner: true })
    assert.deepEqual((await host.list()).items, [])
    await host.send('npprj', await readFile(join(downloads, 'bridge.npprj')))
    assert.equal(host.view.revision, 0)
    await host.send('restore', await readFile(join(downloads, 'bridge.npsave')))
    await checkRestored(host, before, 3)
    await requireNewRights(app, host, opts, playerId)
  })
})
