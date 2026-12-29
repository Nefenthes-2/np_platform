import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { example } from '../desktop/examples.js'
import { encodeGenerator } from '../desktop/generator-file.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { encodeImport, sourceType } from '../web/import-media.js'
import { encodeLegacyProject, encodeProject } from '../packages/project/index.js'
import { browserTable } from '../web/table.js'
import { mediaVersion, mediaType, encodeMedia, decodeMedia } from '../web/media.js'
import { open, room, roomPort } from './web-client.js'

const hash = data => createHash('sha256').update(data).digest('hex')
const png = await readFile(new URL('../examples/art/tidegate-river.png', import.meta.url))
const jpeg = await readFile(new URL('../examples/art/tidegate-court.jpg', import.meta.url))
const walk = { kind: 'route', actor: 'ira', action: 'Идти', args: { x: 20, y: 8 } }
const enter = { kind: 'action', actor: 'ira', action: 'Войти', args: {} }
const portrait = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })
const gate = () => example('tidegate', portrait, new URL('../web/portraits/', import.meta.url))
const json = 'application/json', binary = 'application/octet-stream'
const query = ({ art, status }, id, sha256 = status.portraits[id]?.sha256) =>
  ({ id, sha256, sessionId: status.view.sessionId, art })

// Keep the raw HTTP assertions independent of the UI bridge. In particular
// do not silently restore data URLs before checking a status or a header.
function seat(app) {
  let token, page, last, serial = 0
  const origin = new URL(app.url).origin
  async function post(name, arg, extra = {}) {
    const data = arg instanceof Uint8Array
    const headers = { origin, 'X-NP-Client': 'runner-v1', 'X-NP-Media': mediaVersion,
      'Content-Type': data ? binary : json,
      ...(token && { 'X-NP-Page': page, 'X-NP-Session': token, 'X-NP-Before': last.marker }),
      ...(data && { 'X-NP-SHA256': hash(arg) }), ...extra }
    for (const key of Object.keys(headers)) if (headers[key] === null) delete headers[key]
    return fetch(app.url + 'api/' + name, { method: 'POST', headers,
      body: data ? arg : JSON.stringify(arg ?? null), signal: AbortSignal.timeout(14000) })
  }
  async function send(name, arg, extra) {
    const response = await post(name, arg, extra)
    assert.equal(response.headers.get('x-np-media'), mediaVersion)
    assert.match(response.headers.get('content-type'), /^application\/json/)
    const text = await response.text()
    assert.doesNotMatch(text, /;base64,|data:image\/|iVBORw0KGgo|\/9j\/4AAQ/)
    const packet = JSON.parse(text)
    assert.equal(response.status, 200, packet.error)
    if (packet.token) { token = packet.token; page = packet.page }
    if (packet.status) last = packet
    return packet
  }
  async function dispatch(cmd) {
    const { sessionId, revision } = last.status.view
    const packet = await send('dispatch', { sessionId, revision, requestId: ++serial, ...cmd })
    assert.ok(packet.result.ok, packet.result.message)
    return packet
  }
  async function until(ready) {
    const end = Date.now() + 10000
    while (!ready(last.status)) {
      assert.ok(Date.now() < end, 'Нет ожидаемого обновления проекции')
      await send('sync', { since: last.seq })
    }
    return last
  }
  return { post, send, dispatch, until, get last() { return last }, get page() { return page } }
}

async function denied(response, status = 403) {
  assert.equal(response.status, status)
  assert.match(response.headers.get('content-type'), /^application\/json/)
  assert.equal(response.headers.get('x-np-sha256'), null)
  const error = await response.json()
  assert.deepEqual(Object.keys(error), ['error'])
  assert.doesNotMatch(error.error, /Art|\.jpg|\.png|[a-f0-9]{64}|base64/)
}

async function exact(response, data, mime) {
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-np-media'), mediaVersion)
  assert.equal(response.headers.get('content-type'), mime)
  assert.equal(response.headers.get('content-length'), String(data.length))
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('x-np-sha256'), hash(data))
  assert.equal(response.headers.get('content-disposition'), null)
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(data))
}

async function revokeDuring(response, revoke) {
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  let received = (await reader.read()).value.length
  await revoke()
  await assert.rejects(async () => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      received += value.length
    }
  }, { name: 'TypeError' })
  assert.ok(received > 0 && received < Number(response.headers.get('content-length')))
}

test('PK-31 · browserTable выдаёт метаданные видимого набора и читает байты только текущей доски', async t => {
  const table = browserTable({})
  t.after(() => table.close())
  await table.call('example', 'tidegate', table.snapshot().marker)
  const first = table.snapshot()
  assert.deepEqual(first.status.portraits.riverArt, { mime: 'image/png', size: png.length, sha256: hash(png) })
  assert.equal(first.status.portraits.courtArt, undefined)
  const river = query(first, 'riverArt')
  assert.ok(table.readImage(river).data.equals(png))
  assert.equal(table.readImage(query(first, 'courtArt', hash(jpeg))), undefined)
  assert.equal(table.snapshot(first.art).status.portraits, undefined)
  const action = (cmd, requestId) => table.call('dispatch', { ...cmd, sessionId: river.sessionId,
    revision: table.snapshot().status.view.revision, requestId })
  assert.ok((await action(walk, 1)).ok)
  assert.equal(table.art, first.art)
  assert.ok((await action(enter, 2)).ok)
  const court = table.snapshot()
  assert.equal(court.status.view.map.grid, 'hex')
  assert.equal(court.status.portraits.riverArt, undefined)
  assert.equal(table.readImage(river), undefined)
  assert.equal(table.readImage({ ...river, art: court.art }), undefined)
  assert.ok(table.readImage(query(court, 'courtArt')).data.equals(jpeg))
})

test('PK-41 · HTTP, MIME, новая вкладка, F5, старый номер страницы, версия протокола и загрузка legacy', async t => {
  const app = await open(t), gm = seat(app), other = seat(app)
  await denied(await gm.post('start', {}, { 'X-NP-Media': '99' }), 415)
  await gm.send('start')
  const first = await gm.send('example', 'tidegate')
  const river = query(first, 'riverArt')
  await exact(await gm.post('image', river), png, 'image/png')
  await denied(await other.post('image', river), 410)
  await other.send('start')
  await other.send('example', 'lighthouse')
  await denied(await other.post('image', river))
  for (const changed of [{ sessionId: 'old' }, { art: first.art + 1 }, { id: 'toString' },
    { sha256: hash(jpeg) }, { id: 'courtArt', sha256: hash(jpeg) }])
    await denied(await gm.post('image', { ...river, ...changed }))
  await denied(await gm.post('image', river, { 'X-NP-Page': null }), 410)
  await denied(await gm.post('image', river, { 'X-NP-Media': null }), 415)
  await denied(await gm.post('image', river, { origin: 'https://other.invalid' }))
  const page = gm.page
  await gm.send('detach', { page })
  await denied(await gm.post('image', river), 410)
  const resumed = await gm.send('start')
  assert.equal(resumed.status.view.sessionId, river.sessionId)
  await denied(await gm.post('image', river, { 'X-NP-Page': page }), 410)
  await exact(await gm.post('image', query(resumed, 'riverArt')), png, 'image/png')
  await revokeDuring(await gm.post('image', river), () => gm.send('start'))
  await gm.dispatch(walk)
  const court = await gm.dispatch(enter)
  await denied(await gm.post('image', river), 410)
  await exact(await gm.post('image', query(court, 'courtArt')), jpeg, 'image/jpeg')
  const source = encodeLegacyProject(await gate())
  const upload = Buffer.from(await encodeImport(source))
  assert.ok(upload.includes(png) && upload.includes(jpeg))
  assert.equal(upload.includes(png.toString('base64')), false)
  await denied(await gm.post('npprj', source), 400)
  const framed = { 'Content-Type': sourceType }
  await denied(await gm.post('npprj', upload, { ...framed, 'X-NP-Media': null }), 415)
  await denied(await gm.post('npprj', upload, { ...framed, 'X-NP-SHA256': hash(png) }), 400)
  const changed = Buffer.from(upload)
  changed[changed.indexOf(jpeg) + 32] ^= 32
  await denied(await gm.post('npprj', changed, framed), 400)
  assert.equal((await gm.send('status')).status.view.sessionId, court.status.view.sessionId)
  const legacy = await gm.send('npprj', upload, framed)
  await denied(await gm.post('image', { ...river, art: legacy.art }))
  await exact(await gm.post('image', query(legacy, 'riverArt')), png, 'image/png')
  for (const path of ['web/portraits/ira.png', 'examples/art/tidegate-court.jpg', 'api/image'])
    assert.equal((await fetch(app.url + path)).status, 404)
})

test('PK-31/41 · туман на гексах и передача роли в обе стороны через настоящий TLS-стол', async t => {
  const app = await open(t), gm = seat(app), guest = seat(app), port = await roomPort()
  const doc = await gate()
  doc.campaign.scene.atlas.boards.court.map.fog = { radius: 5 }
  await gm.send('start')
  await gm.send('npprj', encodeProject(doc))
  await gm.send('host', { ...room, port })
  await guest.send('start', { joinPort: port })
  const joined = await guest.send('join', { ...room, port, name: 'Ольга' })
  const player = joined.status.me
  const first = await guest.until(s => s.portraits.riverArt)
  const river = query(first, 'riverArt')
  await exact(await guest.post('image', river), png, 'image/png')
  await gm.dispatch({ kind: 'assign', actor: 'ira', player })
  await guest.until(s => s.view.entities.ira?.assigned)
  await denied(await guest.post('image', river), 410)
  await gm.dispatch(walk)
  const home = await gm.dispatch(enter)
  const remote = await guest.until(s => s.view.map.board.id === 'court')
  assert.equal(remote.status.view.map.grid, 'hex')
  assert.ok(remote.status.view.map.fog)
  assert.doesNotMatch(JSON.stringify(remote), /courtArt|riverArt/)
  assert.ok(!JSON.stringify(remote).includes(hash(jpeg)))
  const court = query(home, 'courtArt')
  await exact(await gm.post('image', court), jpeg, 'image/jpeg')
  await denied(await guest.post('image', query(remote, 'courtArt', court.sha256)))
  await denied(await guest.post('image', river), 410)
  await revokeDuring(await gm.post('image', court), () => gm.dispatch({ kind: 'delegate', player }))
  const owner = gm.last
  assert.equal(owner.status.view.role, 'player')
  await denied(await gm.post('image', court), 410)
  await denied(await gm.post('image', query(owner, 'courtArt', court.sha256)))
  const leader = await guest.until(s => s.view.role === 'gm' && s.portraits.courtArt)
  const privateImage = query(leader, 'courtArt')
  await exact(await guest.post('image', privateImage), jpeg, 'image/jpeg')
  const payload = await encodeMedia('generators', { op: 'catalog' })
  for (const tab of [gm, guest])
    await denied(await tab.post('generators', payload, { 'Content-Type': mediaType }))
  await gm.dispatch({ kind: 'delegate', player: owner.status.hostId })
  const again = await guest.until(s => s.view.role === 'player')
  await denied(await guest.post('image', privateImage), 410)
  await denied(await guest.post('image', query(again, 'courtArt', court.sha256)))
  await exact(await gm.post('image', query(gm.last, 'courtArt')), jpeg, 'image/jpeg')
})

test('PK-41/43 · каталог и экспорт без текстовых медиа, повреждение запроса не меняет библиотеку', async t => {
  const gm = seat(await open(t))
  await gm.send('start')
  const initial = await gm.send('example', 'crossing')
  const send = async (method, body, extra) => gm.post(method, body, { 'Content-Type': mediaType, ...extra })
  const read = async (r, kind) => {
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('content-type'), mediaType)
    const raw = Buffer.from(await r.arrayBuffer())
    assert.equal(hash(raw), r.headers.get('x-np-sha256'))
    assert.equal(raw.length, Number(r.headers.get('content-length')))
    assert.doesNotMatch(raw.toString('utf8', 4, 4 + raw.readUInt32BE(0)), /base64|data:image|iVBORw0KGgo|\/9j\/4AAQ/)
    return decodeMedia(kind, raw)
  }
  const catalog = await encodeMedia('generators', { op: 'catalog' })
  const before = (await read(await send('generators', catalog), 'result')).result
  assert.equal(before.assets.ira.data, (await readFile(new URL('../web/portraits/ira.png', import.meta.url))).toString('base64'))
  const template = presetGenerator('blank')
  template.backgrounds = [{ asset: 'own', weight: 1 }]
  const payload = { template, assets: { own: { name: 'Фон.jpg', mime: 'image/jpeg', data: jpeg.toString('base64') } } }
  const exported = await read(await send('generatorExport', await encodeMedia('generatorExport', payload)), 'npgen')
  assert.ok(encodeGenerator(payload).equals(exported))
  assert.deepEqual((await read(await gm.post('generatorImport', await encodeImport(exported), { 'Content-Type': sourceType }), 'result')).result, payload)
  const write = await encodeMedia('generators', { op: 'write', payload: {
    stamp: before.stamp, assets: payload.assets, templates: [template],
  } })
  assert.ok(Buffer.from(write.subarray(-jpeg.length)).equals(jpeg))
  await denied(await gm.post('generators', { op: 'catalog' }), 415)
  await denied(await send('generators', write, { 'X-NP-SHA256': '0'.repeat(64) }), 400)
  await denied(await send('generators', write.subarray(0, -1)), 400)
  write[write.length - 1] ^= 1
  await denied(await send('generators', write), 400)
  assert.equal((await gm.send('status')).marker, initial.marker)
  const after = (await read(await send('generators', catalog), 'result')).result
  assert.equal(after.stamp, before.stamp)
  assert.deepEqual(after.templates, before.templates)
})

test('PK-42 · проверенное скачивание владельцем и закрытие потока при смене документа', async t => {
  const gm = seat(await open(t))
  await gm.send('start')
  await gm.send('example', 'tidegate')
  for (const method of ['project', 'save']) {
    const response = await gm.post(method)
    assert.equal(response.status, 200)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(response.headers.get('content-type'), binary)
    assert.equal(response.headers.get('x-np-sha256'), hash(bytes))
    assert.equal(response.headers.get('content-length'), String(bytes.length))
    if (method === 'project') {
      assert.ok(bytes.includes(png) && bytes.includes(jpeg))
      assert.equal(bytes.includes(png.toString('base64')), false)
    }
  }
  await revokeDuring(await gm.post('project'), () => gm.send('start'))
})
