import test from 'node:test'
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { connect, createServer } from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { blankProject, buildProject } from '../../project/index.js'
import { packSound } from '../../../desktop/sound-set.js'
import { silentWave } from '../../../desktop/smoke-audio.js'
import { downloadClip, uploadFile } from '../../../desktop/music-transfer.js'
import { createRunnerService } from '../index.js'
import { gameBuild } from '../qa/fixture.js'
import { chunkSize, exchangeRequest } from '../src/exchange.js'
import { uploadLimit } from '../src/uploads.js'
import { channel, commandLimit } from '../src/channel.js'

const host = '127.0.0.1', password = 'Test audio room'
const wav = (n = 800, name = 'Тест.wav') =>
  Object.assign(new Blob([silentWave(n)], { type: 'audio/wav' }), { name })
const session = table => table.status().view.sessionId
const mix = table => table.status().extras?.music
const call = (table, op, payload) => table.exchange(op, payload, session(table))
const upload = (table, file, purpose = 'music') => uploadFile(table.exchange, file, purpose, session(table))
const get = (table, clip) => downloadClip(table.exchange, clip, session(table))
const change = (table, op, args) => call(table, 'music.' + op, { stamp: mix(table)?.stamp ?? 0, ...args })
const delegate = (table, player) => table.dispatch({ kind: 'delegate', player })
async function put(table, file, target = '', key = 'track') {
  const id = await upload(table, file)
  return change(table, 'set', { key, target, id })
}
async function wait(predicate) {
  const end = Date.now() + 10000
  while (!predicate()) {
    if (Date.now() > end) assert.fail('Изменение не дошло до места за столом.')
    await pause(5)
  }
}
function service(t, build, extensions) {
  const table = createRunnerService({ extensions })
  t.after(() => table.close())
  if (build) table.open(createSession(build), build)
  return table
}
async function network(t, build = gameBuild(), extensions) {
  const owner = service(t, build, extensions)
  const { endpoint } = await owner.host({ host, port: 0, password, name: 'Организатор' })
  async function seat(name, port = endpoint.port) {
    const table = service(t)
    await table.join({ host, port, password, name })
    return table
  }
  return { owner, seat, endpoint }
}

for (const map of [false, true]) {
  test('Пустой стол ' + (map ? 'с картой' : 'без карты') + ' · правило режима, общая музыка, пауза и очистка', async t => {
    const build = buildProject(blankProject(undefined, { map }))
    const table = service(t, build)
    const snapshot = table.save()
    assert.equal(mix(table), undefined)
    const common = wav(8000), fight = wav(1000)
    await put(table, common)
    const base = mix(table).active
    await put(table, fight, 'Fight')
    assert.deepEqual(mix(table).active, base)
    assert.equal(mix(table).clips.length, 2)
    assert.deepEqual(table.save(), snapshot)
    assert.equal((await get(table, base)).size, common.size)
    assert.ok(table.dispatch({ kind: 'mode', mode: 'Fight' }).ok)
    assert.equal(mix(table).active.size, fight.size)
    assert.equal(table.status().view.revision, 1)
    await change(table, 'play', { playing: false })
    assert.equal(mix(table).active, null)
    await change(table, 'play', { playing: true })
    await change(table, 'clear', { key: 'track', target: 'Fight' })
    assert.deepEqual(mix(table).active, base)
    await change(table, 'clear', { key: 'set' })
    assert.deepEqual(mix(table).clips, [])
    await assert.rejects(get(table, base), /недоступна/)
    table.open(createSession(build), build)
    assert.equal(mix(table), undefined)
  })
}

test('Много порций локально · карта не создаётся заново для каждой части записи', async t => {
  const build = gameBuild(), engine = createSession(build)
  let calls = 0
  const table = service(t)
  const { view } = table.open({ ...engine, view(user) { calls++; return engine.view(user) } }, build)
  const file = wav(1024 * 1024)
  const id = await uploadFile(table.exchange, file, 'music', view.sessionId)
  assert.ok(calls < 10, 'Проекция мира на каждую порцию при записи')
  await table.exchange('music.set', { id, key: 'track', target: '', stamp: 0 }, view.sessionId)
  const clip = mix(table).active
  calls = 0
  const bytes = await downloadClip(table.exchange, clip, view.sessionId)
  assert.equal(bytes.size, file.size)
  assert.equal(calls, 0)
  table.replace(createSession(build), build, () => {}, { keepLeader: true, workshop: true })
  await assert.rejects(table.exchange('music.chunk', { id: clip.id, offset: 0 }, view.sessionId), /изменился/)
})

test('Сетевой стол · реальные бинарные порции, роли, закрытые имена, смена режима и отзыв загрузки', async t => {
  const { owner, seat } = await network(t)
  const a = await seat('Лада'), b = await seat('Илья')
  const result = await put(owner, wav(79000, 'Скрытый файл.wav'))
  await wait(() => mix(a)?.stamp === result.stamp && mix(b)?.stamp === result.stamp)
  assert.deepEqual(Buffer.from(await (await get(b, mix(b).active)).arrayBuffer()), silentWave(79000))
  assert.doesNotMatch(JSON.stringify(b.status().extras), /Скрытый|target|clips|Buffer|base64,/)
  await assert.rejects(upload(b, wav()), /только ведущий/)
  await assert.rejects(change(b, 'play', { playing: false, gm: true, host: true }), /только ведущий/)
  const old = mix(b).active
  assert.ok(delegate(owner, a.status().me).ok)
  await wait(() => a.status().view.role === 'gm' && session(b) === session(owner))
  assert.equal(mix(owner).clips, undefined)
  assert.equal(mix(a).clips[0].label, 'Скрытый файл.wav')
  await assert.rejects(change(owner, 'clear', { key: 'set' }), /только ведущий/)
  const file = wav(60000, 'Неактивная.wav')
  await put(a, file, 'Travel')
  await wait(() => mix(b).stamp === 2)
  const hidden = mix(a).clips.find(clip => clip.target === 'Travel')
  assert.deepEqual(mix(b).active, old)
  assert.ok(!JSON.stringify(b.status()).includes(hidden.id))
  await assert.rejects(get(b, hidden), /недоступна/)
  await assert.rejects(get(owner, hidden), /недоступна/)
  assert.ok((await a.dispatch({ kind: 'mode', mode: 'Travel' })).ok)
  await wait(() => mix(b).active?.id === hidden.id)
  assert.deepEqual(Buffer.from(await (await get(b, hidden)).arrayBuffer()), silentWave(60000))
  await assert.rejects(get(b, old), /недоступна/)
  await change(a, 'play', { playing: false })
  await wait(() => mix(b).active === null)
  await assert.rejects(get(b, hidden), /недоступна/)
  const id = await upload(a, wav())
  const priorSession = session(a)
  assert.ok(delegate(owner, owner.status().hostId).ok)
  await wait(() => session(a) !== priorSession)
  await assert.rejects(change(owner, 'set', { id, key: 'track', target: '' }), /прервана/)
  await assert.rejects(a.exchange('music.chunk', { id: old.id, offset: 0 }, priorSession), /изменился/)
  await put(owner, wav(), 'Travel')
  assert.equal(mix(owner).playing, false)
  await change(owner, 'play', { playing: true })
  assert.equal(mix(owner).active.size, wav().size)
})

test('Озвучка · слышимость, отзыв назначения и новая строка с прежним ID', async t => {
  const build = gameBuild()
  build.script.types.Щит.fields.фраза = { type: 'String', default: 'Реплика' }
  build.ui.entities.щит = { label: 'Оракул', greeting: { field: 'фраза', range: 1 } }
  const { owner, seat } = await network(t, build)
  const a = await seat('Лев'), b = await seat('Свидетель')
  const assign = player => assert.ok(owner.dispatch({ kind: 'assign', actor: 'лев', player }).ok)
  assign(a.status().me)
  await put(owner, wav(800, 'Скрытое имя.wav'), 'щит', 'voice')
  await wait(() => mix(a)?.voices && mix(b))
  const clip = mix(a).voices[0]
  assert.equal(clip.target, 'щит')
  assert.equal(mix(b).voices, undefined)
  assert.equal((await get(a, clip)).size, wav().size)
  await assert.rejects(get(b, clip), /недоступна/)
  assert.doesNotMatch(JSON.stringify(a.status().extras), /Скрытое имя/)
  assign(null)
  await wait(() => !mix(a).voices)
  await assert.rejects(get(a, clip), /недоступна/)
  assign(a.status().me)
  await wait(() => mix(a).voices)
  assert.ok(owner.dispatch({ kind: 'set', actor: 'щит', field: 'фраза', value: 'Смена текста' }).ok)
  await wait(() => !mix(a).voices)
  await assert.rejects(get(a, clip), /недоступна/)
})

test('Ведущий · набор применяется целиком, неудача не стирает предыдущий, мастерская сохраняет музыку', async t => {
  const build = gameBuild()
  const owner = service(t, build)
  const set = name => packSound(name, [
    { key: 'track', id: '', label: 'Общая.wav', file: wav(900) },
    { key: 'track', id: 'Fight', label: 'Режим.wav', file: wav(56000) },
  ])
  await put(owner, set(build.name), '', 'set')
  const before = mix(owner)
  assert.equal(before.active.size, wav(56000).size)
  const invalidNames = packSound(build.name, [
    { key: 'voice', id: 'data:audio/wav;base64,AAAA', label: 'Голос.wav', file: wav(100) },
  ])
  for (const bad of [set('Другая партия'), set(build.name).slice(0, -2), invalidNames]) {
    await assert.rejects(put(owner, bad, '', 'set'), /другой кампании|повреждён/)
    assert.deepEqual(mix(owner), before)
  }
  const txt = Object.assign(new Blob(['#EXTM3U\n'], { type: 'audio/wav' }), { name: 'bad.wav' })
  await assert.rejects(put(owner, txt), /не распознана/)
  await assert.rejects(change(owner, 'clear', { key: 'set', stamp: 0 }), /изменилась/)
  const id = await upload(owner, wav())
  const prior = session(owner)
  owner.replace(createSession(build), build, () => {}, { keepLeader: true, workshop: true })
  assert.notEqual(session(owner), prior)
  assert.deepEqual(mix(owner), before)
  await assert.rejects(change(owner, 'set', { key: 'track', target: '', id }), /прервана/)
  assert.deepEqual(mix(owner), before)
})

test('Импорт · делегированный ГМ, подлинное место, одноразовое получение, строгие границы и отмена', async t => {
  let frozen = false
  const { owner, seat } = await network(t, gameBuild(), {
    frozen: () => frozen,
    exchange(author, op, { id }) {
      assert.equal(op, 'test.import')
      const file = owner.takeUpload(author, id, 'import')
      assert.deepEqual(file.data, silentWave(60000))
      return { size: file.data.length, name: file.name, author: author.id }
    },
  })
  const a = await seat('ГМ')
  assert.ok(delegate(owner, a.status().me).ok)
  await wait(() => a.status().view.role === 'gm')
  const begin = { name: 'Проба.wav', size: chunkSize + 1, purpose: 'import' }
  for (const extra of [{ name: '../a' }, { size: uploadLimit + 1 }, { size: 0 }, { purpose: 'other' }])
    await assert.rejects(call(a, 'upload.begin', { ...begin, ...extra }), /имя|размер/i)
  const { id } = await call(a, 'upload.begin', begin)
  await assert.rejects(call(a, 'upload.begin', begin), /Дождитесь/)
  const data = Buffer.alloc(chunkSize)
  await assert.rejects(call(a, 'upload.chunk', { id, data, offset: 1 }), /порядок/)
  await assert.rejects(call(a, 'upload.chunk', { id, data: data.subarray(1), offset: 0 }), /размер/)
  assert.deepEqual(await call(a, 'upload.chunk', { id, offset: 0, data }), { offset: chunkSize })
  await assert.rejects(call(a, 'upload.chunk', { id, data, offset: 0 }), /порядок/)
  await assert.rejects(call(a, 'test.import', { id }), /прервана/)
  await call(a, 'upload.cancel', { id })
  const file = wav(60000, 'Импорт.wav')
  const complete = await upload(a, file, 'import')
  await assert.rejects(change(a, 'set', { key: 'track', target: '', id: complete }), /прервана/)
  const result = await call(a, 'test.import', { id: complete, gm: false })
  assert.deepEqual(result, { size: file.size, name: file.name, author: a.status().me })
  await assert.rejects(call(a, 'test.import', { id: complete }), /прервана/)
  frozen = true
  await assert.rejects(upload(a, file), /передача хоста/)
  frozen = false
  const controller = new AbortController()
  await assert.rejects(uploadFile(a.exchange, file, 'import', session(a),
    { signal: controller.signal, onProgress: () => controller.abort() }), /abort/i)
  const again = await upload(a, file, 'import')
  assert.equal((await call(a, 'test.import', { id: again })).size, file.size)
})

test('Комната · повторный вход по TLS при обрыве, возврат роли и очистка незавершённого файла', async t => {
  const { owner, endpoint, seat } = await network(t)
  const links = new Set()
  const server = createServer(client => {
    const other = connect(endpoint)
    for (const [a, b] of [[client, other], [other, client]]) {
      links.add(a)
      a.on('error', () => a.destroy())
      a.on('close', () => { links.delete(a); b.destroy() })
      a.pipe(b)
    }
  })
  const cut = () => { for (const socket of links) socket.destroy() }
  server.listen(0, host)
  await once(server, 'listening')
  t.after(() => { cut(); server.close() })
  const guest = await seat('Мария', server.address().port)
  await put(owner, wav(50000))
  const before = mix(owner).active
  const me = guest.status().me
  assert.ok(delegate(owner, me).ok)
  await wait(() => guest.status().view.role === 'gm')
  const id = await upload(guest, wav())
  cut()
  await wait(() => guest.status().connection === 'disconnected' && owner.status().view.role === 'gm')
  assert.equal(guest.status().extras, null)
  await assert.rejects(change(owner, 'set', { id, key: 'track', target: '' }), /прервана/)
  await guest.reconnect()
  assert.equal(guest.status().me, me)
  assert.equal(guest.status().view.role, 'player')
  assert.equal(mix(guest).clips, undefined)
  assert.deepEqual(mix(guest).active, before)
  assert.equal((await get(guest, before)).size, before.size)
})

test('Провод · двоичная загрузка не допускает текст, превышение лимита или другую команду', () => {
  const op = 'upload.chunk'
  for (const data of ['', 'data:audio/wav;base64,AAAA', [], new Uint8Array(), Buffer.alloc(chunkSize + 1),
    { type: 'Buffer', data: [1, 2] }])
    assert.throws(() => exchangeRequest(op, { id: 'file', offset: 0, data }, 'a', 'a'))
  assert.throws(() => exchangeRequest('other', { data: Buffer.from([1]) }, 'a', 'a'))
  const chunks = []
  function socket() {
    return Object.assign(new EventEmitter(), { writable: true, writableLength: 0,
      setNoDelay() {}, setKeepAlive() {}, setTimeout() {}, write(b) { chunks.push(b) },
      destroy() { this.destroyed = true } })
  }
  const send = channel(socket(), commandLimit, () => {})
  const bytes = silentWave(811)
  assert.ok(send({ type: 'exchange', rpc: 'test', op, sessionId: 'session', payload: { id: 'file', offset: 0 }, data: bytes }))
  const wire = Buffer.concat(chunks)
  assert.ok(wire.readUInt32BE() >= 0x80000000)
  assert.equal(wire.readUInt32BE(4), bytes.length)
  assert.deepEqual(wire.subarray(-bytes.length), bytes)
  assert.doesNotMatch(wire.toString('utf8', 8, wire.length - bytes.length), /"data":|Buffer|base64/)
  for (const enabled of [false, true]) {
    const reader = socket(), frames = []
    channel(reader, commandLimit, msg => frames.push(msg), { binary: false, uploads: () => enabled })
    for (let i = 0; i < wire.length; i += 17) reader.emit('data', wire.subarray(i, i + 17))
    if (enabled) assert.deepEqual(frames[0].data, bytes)
    else assert.equal(reader.destroyed, true)
  }
})
