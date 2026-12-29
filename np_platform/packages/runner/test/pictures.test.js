import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { setImmediate as tick, setTimeout as pause } from 'node:timers/promises'
import { describePicture, imageUrl, pictureCache, pictureCatalog, pictureLimits, pictureStream } from '../src/pictures.js'
import { pictureReader } from '../src/picture-reader.js'
import { pictureSource } from '../src/picture-source.js'

const asset = data => ({ mime: 'image/png', data })
const make = n => asset(Buffer.from([0, 0, n]).toString('base64'))
const ref = ({ mime, data }) => describePicture(mime, data)
const raw = asset => Buffer.from(asset.data, 'base64')
const view = (sessionId, background) => ({
  sessionId, revision: 7, role: 'player', entities: {}, map: { background },
})

test('Ограничение кэша по памяти и числу записей, вытеснение по давности использования', () => {
  const [a, b, c] = [1, 2, 3].map(make)
  const size = imageUrl(a).length
  for (const cache of [pictureCache(size * 2, 4), pictureCache(size * 3, 2)]) {
    cache.put(ref(a), a.data)
    cache.put(ref(b), b.data)
    assert.equal(cache.get(ref(a)), imageUrl(a))
    cache.put(ref(c), c.data)
    assert.equal(cache.get(ref(b)), undefined)
    assert.equal(cache.get(ref(a)), imageUrl(a))
    assert.equal(cache.get(ref(c)), imageUrl(c))
    cache.clear()
    assert.equal(cache.get(ref(c)), undefined)
  }
  const tiny = pictureCache(size - 1)
  assert.equal(tiny.put(ref(a), a.data), imageUrl(a))
  assert.equal(tiny.get(ref(a)), undefined)
})

test('Каталог не читает чужие ID и фон под туманом. Изменение байтов не переиспользует старое превью', () => {
  const catalog = pictureCatalog(), live = make(1)
  const assets = Object.create({ inherited: make(2) })
  Object.defineProperty(assets, 'hidden', { get() { assert.fail('Чтение закрытого изображения') } })
  assets.live = live
  catalog.load(assets)
  const masked = view('one', 'hidden')
  masked.map.fog = { rows: ['0'] }
  masked.entities = { seen: { portrait: 'live' }, lost: { portrait: 'inherited' } }
  assert.deepEqual(catalog.portraits(masked), { live: imageUrl(live) })
  const stream = pictureStream()
  const send = () => stream.frame({ view: masked, portraits: catalog.portraits(masked) })
  assert.ok(send().portraits.live)
  assert.equal(send().reuseArt, true)
  live.data = make(4).data
  assert.deepEqual(send().portraits, { live: imageUrl(live) })
  masked.sessionId = 'two'
  assert.deepEqual(send().portraits, { live: imageUrl(live) })
  delete masked.entities.seen
  assert.deepEqual(send().portraits, {})
  assert.equal(catalog.project(masked, 'hidden').size, 0)
})

test('Роль, карта или доступ изменились посреди передачи. Старый фрагмент не заканчивает новую картинку', async () => {
  const bytes = asset(Buffer.alloc(220000, 7).toString('base64'))
  const catalog = pictureCatalog()
  catalog.load({ a: bytes, b: bytes })
  const socket = Object.assign(new EventEmitter(), { writable: true })
  let current = view('one', 'a')
  const requests = [], packets = []
  const source = pictureSource({ enabled: true, socket, catalog, viewOf: () => current,
    budget: () => true, send: msg => packets.push(msg) })
  const reader = pictureReader(msg => requests.push(msg))
  const frame = () => reader.frame(current, source.frame(current))
  assert.deepEqual(frame(), {})
  assert.equal(requests[0].id, 'a')
  source.request(requests[0])
  const first = packets[0]
  assert.ok(Buffer.isBuffer(first.data))
  assert.equal(first.data.length, pictureLimits.chunk)
  assert.equal(reader.receive(first), undefined)
  const waiting = reader.whenReady()
  current = view('one')
  assert.deepEqual(frame(), {})
  await waiting
  await tick()
  assert.equal(packets.length, 1)
  assert.equal(reader.pending, false)
  current = view('one', 'b')
  assert.deepEqual(frame(), {})
  assert.equal(requests[1].id, 'b')
  source.request(requests[1])
  assert.equal(reader.receive(first), undefined)
  let result
  for (let i = 1; i < 10 && !result; i++) {
    await tick()
    result = reader.receive(packets[i])
  }
  assert.ok(result.b === imageUrl(bytes))
  assert.equal(result.a, undefined)
  current = view('one', 'a')
  assert.ok(frame().a === result.b)
  assert.equal(requests.length, 2)
  current = view('two', 'a')
  assert.deepEqual(frame(), {})
  assert.equal(requests.length, 3)
  assert.equal(requests[2].sessionId, 'two')
  const released = reader.whenReady()
  reader.clear()
  source.clear()
  await released
  assert.equal(reader.receive(first), undefined)
})

test('Повреждённые или незапрошенные данные не создают превью', () => {
  const scene = view('one', 'a'), good = make(7)
  const spec = ref(good), pictureRefs = { a: spec }
  for (const packet of [
    { pictureRefs: { b: spec } },
    { pictureRefs: { a: { ...spec, mime: 'image/svg+xml' } } },
    { pictureRefs: { a: { ...spec, size: pictureLimits.file + 1 } } },
    { pictureRefs, pictureData: [spec.sha256], data: raw(make(8)) },
    { pictureRefs, pictureData: [spec.sha256], data: good.data },
    { pictureRefs, pictureData: [spec.sha256], data: Buffer.alloc(2) },
    { pictureRefs, pictureData: [spec.sha256], data: Buffer.concat([raw(good), Buffer.alloc(1)]) },
    { pictureRefs, pictureData: [ref(make(8)).sha256], data: raw(make(8)) },
    { pictureRefs, pictureData: { [spec.sha256]: good.data } },
  ]) assert.throws(() => pictureReader(() => true).frame(scene, packet), /изображение/)
  for (const invalid of [{ offset: 1 }, { sessionId: 'old' }, { data: raw(make(8)) },
    { data: Buffer.alloc(0) }, { data: raw(good).subarray(1) }, { data: good.data }]) {
    const requests = [], reader = pictureReader(msg => requests.push(msg))
    assert.deepEqual(reader.frame(scene, { pictureRefs }), {})
    assert.throws(() => reader.receive({
      rpc: requests[0].rpc, offset: 0, ok: true, sessionId: 'one', data: raw(good), ...invalid,
    }), /изображение/)
    reader.clear()
  }
})

test('PK-43. При остановке выдачи завершаем ожидание. Просроченный остаток не меняет статус', async () => {
  const first = make(9), figure = view('one', 'a'), packets = []
  let expired = 0
  const reader = pictureReader(msg => packets.push(msg), () => expired++, 10)
  const refs = { pictureRefs: { a: ref(first) } }
  assert.deepEqual(reader.frame(figure, refs), {})
  const waiting = reader.whenReady()
  await pause(40)
  assert.equal(expired, 1)
  assert.equal(reader.pending, false)
  await waiting
  const reply = { rpc: packets[0].rpc, sessionId: 'one', offset: 0, ok: true, data: raw(first) }
  assert.equal(reader.receive(reply), undefined)
  assert.deepEqual(reader.frame(figure, {}), {})
  assert.equal(packets.length, 1)
  assert.deepEqual(reader.frame(figure, refs), {})
  assert.notEqual(packets[1].rpc, packets[0].rpc)
  assert.deepEqual(reader.receive({ ...reply, rpc: packets[1].rpc }), { a: imageUrl(first) })
  reader.clear()
})
