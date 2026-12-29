import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { decodeGenerator } from '../desktop/generator-file.js'
import { serveRunner } from '../web/server.js'
import { encodeImport, sourceType } from '../web/import-media.js'
import { mediaRequest, mediaType, mediaVersion, sha256, encodeMedia, decodeMedia } from '../web/media.js'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { exportProject } from '../packages/project/index.js'
import { createRunnerService } from '../packages/runner/index.js'
import { checkWebModules } from '../tools/web-modules.mjs'

test('Браузер может загрузить все модули стола, включая журнал и управление движением', async t => {
  const files = await checkWebModules(await open(t))
  assert.ok(files.has('/packages/runner/ui/travel-log.js'))
  assert.ok(files.has('/packages/runner/ui/actions.js'))
  assert.ok(files.has('/packages/shared/generator-editor.js'))
  assert.ok(![...files].some(path => path.startsWith('/packages/maker/')))
  assert.ok(files.has('/packages/project/generators.js'))
})

async function open(t, options) {
  const app = await serveRunner(options)
  t.after(() => app.close())
  return app.url
}

function tab(url, joinPort = null) {
  let token, marker, seq, art, page, last
  async function send(method, value = null, extra = {}) {
    const file = Buffer.isBuffer(value)
    const framed = mediaRequest(method)
    const source = file && await encodeImport(value)
    const body = framed ? await encodeMedia(method, value) : file ? source || value : JSON.stringify(value)
    const headers = {
      Origin: new URL(url).origin,
      'X-NP-Client': 'runner-v1',
      'Content-Type': framed ? mediaType : source ? sourceType : file ? 'application/octet-stream' : 'application/json',
      'X-NP-Media': mediaVersion,
      ...(page ? { 'X-NP-Page': page } : {}),
      ...(framed || file ? { 'X-NP-SHA256': await sha256(body) } : {}),
      ...(token ? { 'X-NP-Session': token, 'X-NP-Before': marker, 'X-NP-Art': art } : {}), ...extra,
    }
    const result = await fetch(url + 'api/' + method, { method: 'POST', headers, body, signal: AbortSignal.timeout(6000) })
    if (!result.ok) throw Error(result.status + ' ' + (await result.json()).error)
    if (method === 'save') return Buffer.from(await result.arrayBuffer())
    if (method === 'generatorExport') return Buffer.from(await decodeMedia('npgen', new Uint8Array(await result.arrayBuffer())))
    const packet = result.headers.get('content-type') === mediaType
      ? await decodeMedia('result', new Uint8Array(await result.arrayBuffer())) : await result.json()
    if (packet.token) { token = packet.token; page = packet.page }
    if (packet.status && (seq == null || seq <= packet.seq)) {
      marker = packet.marker
      seq = packet.seq
      art = packet.art
      last = packet.status
    }
    return packet
  }
  return {
    send, start: () => send('start', { joinPort }), sync: () => send('sync', { since: seq }),
    get marker() { return marker }, get view() { return last.view }, get page() { return page },
    command(requestId, data) {
      return { sessionId: last.view.sessionId, revision: last.view.revision, requestId, ...data }
    },
  }
}

const room = { host: '127.0.0.1', name: 'Лев', password: 'local-example-only' }
const step = { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 1, y: 1 } }

async function freePort() {
  const server = createServer().listen(0, room.host)
  await once(server, 'listening')
  const { port } = server.address()
  const closed = once(server, 'close')
  server.close()
  await closed
  return port
}

test('Веб и настольная игра обмениваются проектом и сохранениями без потери хода', async t => {
  const gm = tab(await open(t))
  await gm.start()
  const folder = await mkdtemp(join(tmpdir(), 'np-web-transfer-'))
  const desktop = gameController()
  t.after(async () => { desktop.close(); await rm(folder, { recursive: true, force: true }) })
  const doc = await example('lighthouse', async name => ({
    name, mime: 'image/png', data: (await readFile(new URL('../web/portraits/' + name, import.meta.url))).toString('base64'),
  }))
  const project = join(folder, 'Маяк.npprj')
  await exportProject(project, doc)
  desktop.play(doc)
  const illustrated = await gm.send('example', 'lighthouse')
  assert.equal(illustrated.status.view.entities.ira.fields.силы, 4)
  assert.deepEqual(Object.keys(illustrated.status.portraits).sort(), ['ira', 'lev', 'panel'])
  const walk = gm.command(1, step)
  assert.equal((await gm.send('check', walk)).result.ok, true)
  const after = await gm.send('dispatch', walk)
  assert.equal(after.status.view.entities.ira.fields.силы, 2)
  assert.equal(after.status.portraits, undefined)
  const bytes = await gm.send('save')
  assert.equal(desktop.restore(bytes).view.entities.ira.fields.силы, 2)
  desktop.table.dispatch({ ...step, args: { x: 2, y: 1 } })
  const file = join(folder, 'Ход Иры.npsave')
  await desktop.save(file)
  await gm.send('npprj', await readFile(project))
  await gm.send('restore', await readFile(file))
  assert.equal(gm.view.entities.ira.fields.силы, 1)
  assert.equal(gm.view.entities.ira.position.x, 2)
  assert.equal(gm.view.turns.current, 'ira')
})

test('Устаревший выбор проекта и чужое сохранение не уничтожают сыгранный ход', async t => {
  const gm = tab(await open(t))
  await gm.start()
  await gm.send('example', 'workshop')
  const other = await gm.send('save')
  await gm.send('example', 'lighthouse')
  const before = gm.marker
  await gm.send('dispatch', gm.command(1, step))
  await assert.rejects(gm.send('example', 'barfight', { 'X-NP-Before': before }), /Стол изменился/)
  await assert.rejects(gm.send('restore', other), /другой сборке/)
  await assert.rejects(gm.send('npprj', Buffer.from('{"id": 1, "id": 2}')), /дважды/)
  const again = await gm.send('status')
  assert.equal(again.status.view.entities.ira.fields.силы, 2)
  assert.equal(again.status.view.revision, 1)
})

test('Игрок из второй вкладки не получает запись ведущего, управляет Ирой и возвращается без второго списания', async t => {
  const url = await open(t)
  const gm = tab(url), port = await freePort()
  const player = tab(url, port)
  await gm.start()
  await gm.send('example', 'lighthouse')
  await gm.send('host', { ...room, port })
  await player.start()
  const entry = await player.send('join', { ...room, port, name: 'Анна' })
  assert.doesNotMatch(JSON.stringify(entry), /записка|запасная линза|receipts|seed|password/)
  assert.equal(entry.status.view.role, 'player')
  await assert.rejects(player.send('save'), /ведущ/)
  await assert.rejects(player.send('example', 'barfight'), /комнаты игрока/)
  assert.equal((await player.send('dispatch', player.command(1, step))).result.ok, false)
  const waiting = player.sync()
  await gm.send('dispatch', gm.command(1, { kind: 'assign', actor: 'ira', player: entry.status.me }))
  const granted = await waiting
  assert.equal(granted.status.view.entities.ira.controlled, true)
  const move = player.command(2, step)
  assert.equal((await player.send('dispatch', move)).result.ok, true)
  const resume = await player.start()
  assert.equal(resume.status.me, entry.status.me)
  assert.equal((await player.send('dispatch', move)).result.duplicate, true)
  assert.equal((await gm.send('status')).status.view.entities.ira.fields.силы, 2)
  await player.send('sendChat', 'Ход принят')
  assert.equal((await gm.send('status')).status.chat.at(-1).text, 'Ход принят')
  await player.send('leave')
  await gm.send('leave')
})

test('Перезагрузка вкладки сохраняет комнату, после окна возврата сервер освобождает порт', async t => {
  // Two real HTTP requests must finish inside the reload window even when
  // the other suites are packing maps. The normal server allows 20 seconds.
  const returnWindowMs = 1500
  const gm = tab(await open(t, { returnWindowMs }))
  await gm.start()
  await gm.send('example', 'lighthouse')
  const port = await freePort()
  await gm.send('host', { ...room, port })
  const page = gm.page
  await gm.send('detach', { page })
  await gm.start()
  assert.equal(gm.page, page + 1)
  await gm.send('detach', { page })
  await pause(returnWindowMs + 150)
  assert.equal((await gm.send('status')).status.connection, 'host')
  await gm.send('detach', { page: gm.page })
  await pause(returnWindowMs + 150)
  await assert.rejects(gm.send('status'), /410/)
  const probe = createServer().listen(port, room.host)
  await once(probe, 'listening')
  probe.close()
})

test('Доступ страницы ограничен ресурсами Runner, своим столом и локальными комнатами', async t => {
  const url = await open(t)
  const a = tab(url), b = tab(url)
  for (const name of ['desktop/main.js', 'packages/maker/view.js', 'web/server.js', 'examples/lighthouse.json'])
    assert.equal((await fetch(url + name)).status, 404)
  assert.equal((await fetch(url + 'packages/runner/view.js')).status, 200)
  await assert.rejects(a.send('start', {}, { Origin: 'https://other.invalid' }), /403/)
  await assert.rejects(a.send('status'), /410/)
  await a.start()
  await a.send('example', 'barfight')
  await b.start()
  assert.equal(b.view, null)
  await assert.rejects(b.send('join', { ...room, host: '192.0.2.1', port: 47821 }), /адрес 127/)
  await assert.rejects(a.send('host', { ...room, host: '0.0.0.0', port: 47821 }), /адрес 127/)
  await assert.rejects(b.send('join', { ...room, port: 1025 }), /Комната не найдена/)
  assert.equal((await b.send('status')).status.view, null)
})

test('Шаблон стола и большой фон передаются только через операции ведущего, сохранение из Web читается в Windows', async t => {
  const url = await open(t), gm = tab(url), port = await freePort(), player = tab(url, port)
  await gm.start()
  await gm.send('example', 'crossing')
  const manage = async (op, payload) => (await gm.send('generators', { op, payload })).result
  const { stamp } = await manage('catalog'), original = gm.marker
  const template = presetGenerator('forest')
  const data = (await readFile(new URL('../web/portraits/bartender.png', import.meta.url))).toString('base64')
  const { id, asset } = await manage('image', { asset: { name: 'пол.png', mime: 'image/png', data } })
  template.backgrounds.push({ asset: id, weight: 12 })
  const packet = { template, assets: { [id]: asset } }
  const bytes = await gm.send('generatorExport', packet)
  assert.deepEqual(decodeGenerator(bytes), packet)
  assert.deepEqual((await gm.send('generatorImport', bytes)).result, packet)
  await manage('write', { stamp, templates: [template], assets: packet.assets })
  assert.notEqual(gm.marker, original)
  assert.equal((await gm.send('status')).status.editedGenerators, true)
  await assert.rejects(manage('reset', { stamp }), /заново/)
  await assert.rejects(gm.send('example', 'arena', { 'X-NP-Before': original }), /изменился/)
  await assert.rejects(gm.send('dispatch', gm.command(1, { kind: 'action', assets: { invalid: 'x'.repeat(140000) } })), /лимит/)
  await assert.rejects(gm.send('detour', gm.command(2, { kind: 'action', assets: packet.assets })), /ведущий/)
  const save = await gm.send('save')
  const other = gameController()
  t.after(() => other.close())
  other.play(await example('crossing', (name, buffer) => ({ name, mime: 'image/png', data: buffer.toString('base64') }),
    new URL('../web/portraits/', import.meta.url)))
  other.restore(save)
  assert.deepEqual(other.generators('catalog').templates, [template])
  assert.equal(other.generators('catalog').assets[id].data, data)
  await gm.send('host', { ...room, port })
  await player.start()
  const entry = await player.send('join', { ...room, port, name: 'Лана' })
  await gm.send('dispatch', gm.command(3, { kind: 'assign', actor: 'ira', player: entry.status.me }))
  for (const [op, arg] of [['generatorImport', bytes], ['generatorExport', packet],
    ['generators', { op: 'catalog' }], ['detour', {}]]) {
    await assert.rejects(player.send(op, arg), /403/)
  }
  const launch = gm.command('trip-4', { kind: 'excursion', assets: packet.assets,
    options: { grid: 'square', template, seed: 'закрытый вариант', actors: ['ira'] } })
  const opened = await gm.send('detour', launch)
  assert.equal(opened.result.ok, true, opened.result.message)
  assert.equal(opened.status.excursion.background, id)
  const guest = await player.send('status')
  assert.equal(guest.status.view.role, 'player')
  assert.equal(guest.status.excursion, undefined)
  assert.ok(!JSON.stringify(guest).includes('закрытый вариант'))
  assert.ok(!JSON.stringify(guest).includes(id))
  assert.equal((await gm.send('detour', launch)).result.code, 'STALE')
  assert.equal((await gm.send('dispatch', gm.command('trip-5', { kind: 'returnTrip' }))).result.ok, true)
})

test('Обычный настольный клиент входит к ведущему в браузере', async t => {
  const gm = tab(await open(t))
  const player = createRunnerService()
  t.after(() => player.close())
  await gm.start()
  await gm.send('example', 'lighthouse')
  const port = await freePort()
  await gm.send('host', { ...room, port })
  const joined = await player.join({ ...room, port, name: 'Ирина' })
  assert.equal(joined.view.entities.ira.fields.силы, 4)
  await player.sendChat('Связь есть')
  assert.equal((await gm.send('status')).status.chat.at(-1).text, 'Связь есть')
  assert.doesNotMatch(JSON.stringify(joined), /записка|запасная линза/)
})
