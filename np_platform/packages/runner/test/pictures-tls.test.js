import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer, connect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { pictureBytes, pictureIndex, pictureLimits, pictureVersion } from '../src/pictures.js'
import { channel, digest, proof, roomKey, snapshotLimit, VERSION } from '../src/channel.js'
import { gameBuild } from '../qa/fixture.js'
import { atlasBuild } from '../qa/atlas.js'

const host = '127.0.0.1', password = 'Полигон изображений'
const give = player => ({ kind: 'delegate', player })
const setBoard = value => ({ kind: 'set', actor: 'компас', field: 'комната', value })
const url = asset => 'data:' + asset.mime + ';base64,' + asset.data

async function until(predicate) {
  const end = Date.now() + 12000
  while (!predicate()) {
    if (Date.now() > end) assert.fail('Изменение карты или прав не дошло до клиента.')
    await pause(5)
  }
}

function service(t, onChange) {
  const runner = createRunnerService({ onChange })
  t.after(() => runner.close())
  return runner
}

async function start(t, build) {
  const owner = service(t), session = createSession(build)
  owner.open(session, build)
  const { endpoint } = await owner.host({ host, port: 0, password })
  return { owner, endpoint, session }
}

function play(owner, cmd) {
  const reply = owner.dispatch(cmd)
  assert.ok(reply.ok, reply.message)
  return reply.view
}

// Реле считает реальные входящие байты TLS. Содержимое ему недоступно.
async function meter(t, endpoint) {
  let total = 0
  const connections = new Set()
  const server = createServer(client => {
    const remote = connect(endpoint)
    remote.on('data', data => { total += data.length })
    for (const [a, b] of [[client, remote], [remote, client]]) {
      connections.add(a)
      a.on('error', () => a.destroy())
      a.on('close', () => { connections.delete(a); b.destroy() })
      a.pipe(b)
    }
  })
  server.listen(0, host)
  await once(server, 'listening')
  const cut = () => { for (const socket of connections) socket.destroy() }
  t.after(() => { cut(); server.close() })
  return { port: server.address().port, bytes: () => total, cut }
}

test('PK-31. Туман, ленивая загрузка 4K, повтор карты и передача роли на ревизии 7', async t => {
  const build = atlasBuild()
  const river = await readFile(new URL('../../../examples/art/tidegate-river.png', import.meta.url))
  const court = await readFile(new URL('../../../examples/art/tidegate-court.jpg', import.meta.url))
  const courtData = court.toString('base64')
  let reads = 0
  build.assets.riverArt = { mime: 'image/png', data: river.toString('base64') }
  build.assets.courtArt = { mime: 'image/jpeg', get data() { reads++; return courtData } }
  build.scene.map.background = 'riverArt'
  const other = build.scene.atlas.boards.архив.map
  other.background = 'courtArt'
  delete other.fog
  const { owner, endpoint } = await start(t, build)
  const cable = await meter(t, endpoint)
  const seen = []
  const guest = service(t, s => seen.push({
    role: s.view?.role, board: s.view?.map?.board?.id, river: !!s.portraits.riverArt, court: !!s.portraits.courtArt,
  }))
  const initial = await guest.join({ host, port: cable.port, password, name: 'Штурман' })
  assert.deepEqual(initial.portraits, {})
  assert.equal(initial.view.map.background, undefined)
  assert.ok(owner.status().portraits.riverArt)
  play(owner, { kind: 'assign', actor: 'ира', player: initial.me })
  await until(() => guest.status().view.entities.ира?.controlled)
  assert.equal(reads, 0)
  assert.ok(!guest.status().portraits.riverArt)
  async function visit(fromGuest = false) {
    const before = cable.bytes()
    if (fromGuest) {
      // Как в Web, ответ действия «Войти» уже должен содержать новую картинку.
      const reply = await guest.dispatch({ kind: 'action', actor: 'ира', action: 'Дверь', args: {} })
      assert.ok(reply.ok, reply.message)
    } else {
      play(owner, setBoard('архив'))
      await until(() => guest.status().portraits.courtArt)
    }
    const s = guest.status()
    assert.equal(s.view.map.background, 'courtArt')
    assert.ok(s.portraits.courtArt === 'data:image/jpeg;base64,' + courtData)
    assert.equal(s.portraits.riverArt, undefined)
    return cable.bytes() - before
  }
  async function leave() {
    play(owner, setBoard('маяк'))
    await until(() => guest.status().view.map.board.id === 'маяк')
    assert.equal(guest.status().portraits.courtArt, undefined)
    assert.equal(guest.status().portraits.riverArt, undefined)
  }
  const first = await visit(true)
  assert.ok(first > court.length && first < court.length * 1.1)
  assert.ok(reads > 0)
  await leave()
  const second = await visit()
  assert.ok(second < court.length / 10)
  await leave()
  play(owner, { kind: 'time', amount: 1 })
  play(owner, { kind: 'time', amount: 1 })
  await until(() => guest.status().view.revision === 7)
  const old = guest.status().view.sessionId
  play(owner, give(initial.me))
  await until(() => guest.status().portraits.riverArt)
  assert.equal(guest.status().view.role, 'gm')
  assert.equal(guest.status().view.revision, 7)
  assert.notEqual(guest.status().view.sessionId, old)
  assert.equal(owner.status().portraits.riverArt, undefined)
  play(owner, give(owner.status().hostId))
  await until(() => guest.status().view.role === 'player')
  assert.equal(guest.status().view.revision, 7)
  assert.equal(guest.status().portraits.riverArt, undefined)
  const after = await visit()
  assert.ok(after > court.length && after < court.length * 1.1)
  assert.ok(!seen.some(s => s.role === 'player' && s.river || s.board !== 'архив' && s.court))
  t.diagnostic('Вход на карту, повтор, после смены роли в байтах TLS — ' + [first, second, after].join(', '))
})

test('Одинаковые байты двух ID идут один раз. Замена одного ID, обрыв и другая комната', async t => {
  const build = gameBuild()
  const original = Buffer.alloc(550000, 76).toString('base64')
  build.assets.lamp.data = original
  build.assets.other = { mime: 'image/png', data: original }
  build.ui.entities.лев.portrait = 'other'
  const { owner, endpoint } = await start(t, build)
  const guest = service(t), cable = await meter(t, endpoint)
  const joined = await guest.join({ host, port: cable.port, password, name: 'Ира' })
  const sourceSize = Buffer.byteLength(original, 'base64')
  assert.ok(cable.bytes() > sourceSize && cable.bytes() < 1.2 * sourceSize)
  assert.ok(joined.portraits.lamp === url(build.assets.other) && joined.portraits.other === joined.portraits.lamp)
  build.assets.lamp.data = Buffer.alloc(450000, 19).toString('base64')
  const replacement = url(build.assets.lamp)
  play(owner, { kind: 'time', amount: 1 })
  await until(() => guest.status().portraits.lamp === replacement)
  assert.ok(guest.status().portraits.other === joined.portraits.other)
  assert.ok(owner.status().portraits.lamp === replacement)
  cable.cut()
  await until(() => guest.status().connection === 'disconnected')
  assert.deepEqual(guest.status().portraits, {})
  play(owner, { kind: 'hide', actor: 'ира', hidden: true })
  const before = cable.bytes(), fresh = await guest.reconnect()
  assert.equal(fresh.portraits.lamp, undefined)
  assert.ok(fresh.portraits.other === joined.portraits.other)
  assert.ok(cable.bytes() - before > sourceSize && cable.bytes() - before < 1.2 * sourceSize)
  guest.leave()
  assert.deepEqual(guest.status().portraits, {})
  const next = await start(t, gameBuild())
  const again = await guest.join({ ...next.endpoint, password, name: 'Ира' })
  assert.deepEqual(again.portraits, { lamp: 'data:image/png;base64,YWJj' })
})

// Проверки до фильтрации на клиенте. Запрос не использует API UI.
// Соединение устанавливается только с собственной временной комнатой.
async function rawClient(t, endpoint, pictures = pictureVersion) {
  const socket = tlsConnect({ ...endpoint, minVersion: 'TLSv1.3', rejectUnauthorized: false })
  t.after(() => socket.destroy())
  const frames = [], decrypted = []
  socket.on('data', chunk => decrypted.push(chunk))
  let serial = 0
  const send = channel(socket, snapshotLimit, async msg => {
    frames.push(msg)
    if (msg.type === 'hello') {
      const key = await roomKey(password, msg.salt)
      const fingerprint = digest(socket.getPeerCertificate().raw)
      send({ type: 'auth', version: VERSION, proof: proof(key, 'client', fingerprint, msg.challenge) })
    }
    if (msg.type === 'authorized')
      send({ type: 'enter', name: 'Палуба ' + pictures, editions: true, delegation: true, pictures })
  })
  const latest = () => frames.findLast(frame => frame.view)
  await until(() => latest())
  async function ask(fields) {
    const rpc = String(++serial)
    send({ type: 'picture', rpc, sessionId: latest().view.sessionId, ...fields })
    const response = () => frames.find(f => f.rpc === rpc)
    await until(response)
    return response()
  }
  async function denied(fields) {
    const response = await ask(fields)
    assert.deepEqual(response, { type: 'picture', rpc: String(serial), ok: false })
  }
  return { frames, latest, ask, denied, wire: () => Buffer.concat(decrypted) }
}

test('Прямой запрос TLS проверяет сеанс, обзор и актуальные байты. Совпадающий хеш прав не даёт', async t => {
  const build = gameBuild()
  const sha256 = digest(Buffer.from(build.assets.lamp.data, 'base64'))
  const fogHash = digest(Buffer.from('Закрытый рельеф'))
  build.assets.lamp.name = 'мастерская/оригиналы/фон.png'
  build.assets.private = { ...build.assets.lamp }
  build.scene.map.fog = { radius: 2 }
  build.scene.map.background = 'secretFloor'
  build.assets.secretFloor = { mime: 'image/png', data: Buffer.from('Закрытый рельеф').toString('base64') }
  const { owner, endpoint, session } = await start(t, build)
  const { frames, latest, ask, denied } = await rawClient(t, endpoint)
  const { id, view } = latest()
  assert.deepEqual(latest().pictureRefs, {})
  const publicId = { id: 'lamp', sha256 }
  await denied(publicId)
  play(owner, { kind: 'assign', actor: 'ира', player: id })
  await until(() => latest().view.revision === 1)
  assert.deepEqual(latest().pictureRefs.lamp, { mime: 'image/png', sha256, size: 3 })
  const success = await ask(publicId)
  assert.equal(success.ok, true)
  assert.deepEqual(success.data, Buffer.from(build.assets.lamp.data, 'base64'))
  await denied({ sha256 })
  await denied({ id: 'private', sha256, role: 'gm', user: 'gm' })
  await denied({ id: 'secretFloor', sha256: fogHash, who: 'gm' })
  await denied({ id: 'нет', sha256 })
  await denied({ id: '__proto__', sha256 })
  await denied({ id: 'lamp', sha256: fogHash })
  await denied({ id: 'lamp', sessionId: view.sessionId })
  assert.doesNotMatch(JSON.stringify(frames), /мастерская|оригиналы|secretFloor|private|Закрытый рельеф/)
  assert.ok(!JSON.stringify(frames).includes(fogHash))

  // Источник сменился без рассылки состояния. Даже ещё открытая ссылка
  // не даёт права получить содержимое старого файла или его замены.
  build.assets.lamp.data = 'REVG'
  await denied(publicId)
  await denied({ id: 'lamp', sha256: digest(Buffer.from('DEF')) })
  build.assets.lamp.data = 'YWJj'
  // Контрольный вызов Engine меняет видимость в промежутке между кадрами.
  const hidden = session.dispatch('gm', {
    kind: 'hide', actor: 'ира', hidden: true, sessionId: view.sessionId, revision: 1, requestId: 'проверка',
  })
  assert.equal(hidden.ok, true)
  assert.equal(latest().view.revision, 1)
  await denied(publicId)
  play(owner, { kind: 'hide', actor: 'ира', hidden: false })
  for (let i = 0; i < 4; i++) play(owner, { kind: 'time', amount: 1 })
  await until(() => latest().view.revision === 7)
  play(owner, give(id))
  await until(() => latest().view.role === 'gm')
  const former = latest().view
  assert.equal(former.revision, 7)
  assert.equal((await ask({ id: 'secretFloor', sha256: fogHash })).ok, true)
  await denied({ ...publicId, sessionId: view.sessionId })
  play(owner, give(owner.status().hostId))
  await until(() => latest().view.role === 'player')
  assert.equal(latest().view.revision, 7)
  assert.equal(latest().pictureRefs.secretFloor, undefined)
  await denied({ ...publicId, sessionId: former.sessionId })
  await denied({ id: 'secretFloor', sha256: fogHash })
  assert.equal((await ask(publicId)).ok, true)
})

test('PK-43. Старый клиент получает только текстовый стол и предложение обновить NP Runner', async t => {
  const build = gameBuild()
  const { owner, endpoint } = await start(t, build)
  const guests = await Promise.all([0, 1, 3].map(version => rawClient(t, endpoint, version)))
  for (const { latest } of guests) {
    assert.deepEqual(latest().portraits, {})
    assert.equal(latest().pictureRefs, undefined)
    assert.match(latest().notice, /без изображений.*обновите NP Runner/)
  }
  build.assets.lamp = { mime: 'image/webp', data: 'eXk=' }
  play(owner, { kind: 'time', amount: 1 })
  for (const { latest, denied, frames } of guests) {
    await until(() => latest().view.revision === 1)
    assert.deepEqual(latest().portraits, {})
    await denied({ id: 'lamp', sha256: digest(Buffer.from('yy')) })
    assert.ok(!frames.some(f => f.data || f.pictureRefs || f.pictureData))
    assert.doesNotMatch(JSON.stringify(frames), /data:image|YWJj|eXk=/)
  }
})

// Сверяем границы и данные независимо от разбора рамки в channel().
// Вход — исходный поток данного участника после завершения TLS.
function unpack(bytes) {
  const packets = []
  while (bytes.length) {
    const word = bytes.readUInt32BE()
    const size = word & 0x7fffffff
    const binary = word >= 0x80000000
    const blob = binary ? bytes.readUInt32BE(4) : 0
    assert.ok(size + 4 <= bytes.length && (binary ? blob > 0 && blob <= pictureLimits.chunk : true))
    const json = bytes.toString('utf8', binary ? 8 : 4, size + 4 - blob)
    const meta = JSON.parse(json)
    assert.ok(!Object.hasOwn(meta, 'data'))
    assert.doesNotMatch(json, /data:image|;base64,|"type":"Buffer"|"portraits":|"type":"portrait"/)
    packets.push({ meta, json, body: bytes.subarray(size + 4 - blob, size + 4) })
    bytes = bytes.subarray(size + 4)
  }
  return packets
}

test('PK-40. Вход, шаг, доска 4K и передача роли. Каждая полезная нагрузка TLS совпадает с исходными байтами', async t => {
  const build = atlasBuild()
  const court = await readFile(new URL('../../../examples/art/tidegate-court.jpg', import.meta.url))
  const floor = build.scene.atlas.boards.архив.map
  floor.background = 'courtArt'
  delete floor.fog
  build.assets.courtArt = { mime: 'image/jpeg', data: court.toString('base64') }
  const sources = new Map()
  for (const { data } of Object.values(build.assets)) {
    const raw = Buffer.from(data, 'base64')
    sources.set(digest(raw), raw)
  }
  const { owner, endpoint } = await start(t, build)
  const { frames, latest, wire, ask } = await rawClient(t, endpoint)
  const { id } = latest()
  assert.equal(frames[0].pictures, pictureVersion)
  play(owner, { kind: 'assign', actor: 'ира', player: id })
  await until(() => latest().view.revision === 1)
  assert.ok(latest().pictureData.includes(digest(Buffer.from('abc'))))
  play(owner, { kind: 'action', actor: 'ира', action: 'Шаг', args: { x: 65, y: 48 } })
  await until(() => latest().view.revision === 2)
  assert.equal(latest().pictureData, undefined)
  play(owner, setBoard('архив'))
  await until(() => latest().view.revision === 3)
  const ref = latest().pictureRefs.courtArt
  assert.equal(digest(court), ref.sha256)
  const { rpc } = await ask({ id: 'courtArt', sha256: ref.sha256 })
  await until(() => frames.some(m => m.rpc === rpc && m.offset + m.data?.length === court.length))
  const before = unpack(wire())
  const hidden = digest(Buffer.from(build.assets.private.data, 'base64'))
  assert.ok(before.every(p => !p.json.includes(hidden)))
  play(owner, give(id))
  await until(() => latest().view.role === 'gm')
  assert.equal(latest().pictureRefs.private.sha256, hidden)
  play(owner, give(owner.status().hostId))
  await until(() => latest().view.role === 'player')
  assert.equal(latest().pictureRefs.private, undefined)

  let offset = 0
  const prefix = court.subarray(0, 60)
  for (const { meta, json, body } of unpack(wire())) {
    for (const encoded of [prefix.toString('base64'), prefix.toString('hex'), Array.from(prefix).join(',')])
      assert.ok(!json.includes(encoded))
    if (meta.pictureData) {
      const expected = Buffer.concat(meta.pictureData.map(hash => sources.get(hash)))
      assert.ok(body.equals(expected))
    } else if (meta.type === 'picture') {
      assert.equal(meta.rpc, rpc)
      assert.equal(meta.offset, offset)
      assert.ok(body.equals(court.subarray(offset, offset + pictureLimits.chunk)))
      offset += body.length
    } else assert.equal(body.length, 0)
  }
  assert.equal(offset, court.length)
})

test('Текущий статус вкладки ограничивает бинарную выдачу по ID, включая одинаковую сумму у закрытого портрета', async t => {
  const build = gameBuild()
  build.assets.private = { ...build.assets.lamp }
  const { owner, endpoint } = await start(t, build)
  const client = service(t)
  const { me } = await client.join({ ...endpoint, password, name: 'Штурман' })
  const sha = digest(Buffer.from('abc'))
  const status = () => client.status()
  assert.deepEqual(pictureIndex(status()), { lamp: { mime: 'image/png', size: 3, sha256: sha } })
  assert.deepEqual(pictureBytes(status(), 'lamp', sha), { mime: 'image/png', data: Buffer.from('abc') })
  assert.equal(pictureBytes(status(), 'private', sha), undefined)
  assert.equal(pictureBytes(status(), 'lamp', digest(Buffer.from('other'))), undefined)
  play(owner, give(me))
  await until(() => status().view.role === 'gm')
  assert.deepEqual(pictureBytes(status(), 'private', sha).data, Buffer.from('abc'))
  play(owner, give(owner.status().hostId))
  await until(() => status().view.role === 'player')
  assert.equal(pictureBytes(status(), 'private', sha), undefined)
  const copy = structuredClone(status())
  assert.deepEqual(pictureBytes(copy, 'lamp', sha).data, Buffer.from('abc'))
  const modified = status()
  const index = pictureIndex(modified)
  index.lamp.sha256 = 'подмена'
  assert.equal(pictureIndex(status()).lamp.sha256, sha)
  modified.portraits.lamp = 'data:image/png;base64,REVG'
  assert.equal(pictureBytes(modified, 'lamp', sha), undefined)
  assert.equal(pictureIndex(status()).lamp.sha256, sha)
  const forged = status()
  forged.portraits.private = forged.portraits.lamp
  assert.equal(pictureBytes(forged, 'private', sha), undefined)
  assert.ok(!('private' in pictureIndex(forged)))
  client.leave()
  assert.deepEqual(pictureIndex(status()), {})
  assert.equal(pictureBytes(status(), 'lamp', sha), undefined)
})

test('Вставленная медиастрока отклоняется до рассылки. Стол остаётся подключён', async t => {
  const { owner, endpoint } = await start(t, gameBuild())
  const guest = service(t)
  await guest.join({ ...endpoint, name: 'Штурман', password })
  const value = 'data:image/png;base64,REVG'
  for (const runner of [owner, guest]) await assert.rejects(runner.sendChat(value), /Медиафайлы/)
  assert.equal(owner.dispatch({ kind: 'mark', x: 1, y: 1, text: value, shared: true }).code, 'INVALID')
  await assert.rejects(guest.dispatch({ kind: 'action', actor: 'ира', action: 'Шаг', args: { x: value } }), /Медиафайлы/)
  assert.ok((await guest.sendChat('Снова на связи')).ok)
  assert.deepEqual(owner.status().chat.map(e => e.text), ['Снова на связи'])
  assert.equal(owner.status().view.revision, 0)
  assert.equal(guest.status().connection, 'client')
})
