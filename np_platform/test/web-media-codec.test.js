import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setImmediate as tick, setTimeout as pause } from 'node:timers/promises'
import { encodeGenerator, decodeGenerator } from '../desktop/generator-file.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { readJSON } from '../packages/project/index.js'
import { encodeMedia, decodeMedia, mediaType, mediaVersion, verifiedData } from '../web/media.js'
import { imageLoader, mediaBytes } from '../web/media-client.js'

const bytes = await readFile(new URL('../web/portraits/ira.png', import.meta.url))
const asset = { data: bytes.toString('base64'), mime: 'image/png', name: 'Портрет.png' }
const hash = data => createHash('sha256').update(data).digest('hex')
const ref = { size: bytes.length, sha256: hash(bytes), mime: asset.mime }

function split(packet) {
  const raw = Buffer.from(packet)
  const start = 4 + raw.readUInt32BE(0)
  return { header: JSON.parse(raw.toString('utf8', 4, start)), body: raw.subarray(start) }
}

function modify(packet, edit) {
  const { header, body } = split(packet)
  edit(header)
  const json = Buffer.from(JSON.stringify(header))
  const length = Buffer.alloc(4)
  length.writeUInt32BE(json.length)
  return Buffer.concat([length, json, body])
}

test('PK-41 · исходный порядок полей, два ID, одна копия байтов, точный файл .npgen', async () => {
  const template = presetGenerator('forest')
  template.backgrounds = [{ asset: 'file.1', weight: 1 }, { asset: 'constructor', weight: 2 }]
  const assets = { 'file.1': asset, constructor: { ...asset, name: 'Второй.png' } }
  const value = { template, assets }
  const expected = structuredClone(value)
  for (const [method, source] of [
    ['generatorExport', value], ['detour', { options: { template }, assets }],
    ['generators', { op: 'write', payload: { templates: [template], assets } }],
    ['result', { result: value, status: { portraits: { other: ref } } }],
  ]) {
    const frame = await encodeMedia(method, source)
    const { header, body } = split(frame)
    assert.equal(header.version, mediaVersion)
    assert.deepEqual(header.refs, [ref, ref])
    assert.doesNotMatch(JSON.stringify(header), /base64|data:image|iVBOR/)
    assert.deepEqual(body, bytes)
    assert.deepEqual(await decodeMedia(method, frame, readJSON), source)
  }
  assert.deepEqual(value, expected)
  const file = encodeGenerator(value)
  const frame = await encodeMedia('npgen', file)
  assert.deepEqual(split(frame).header.file, { size: file.length, sha256: hash(file) })
  assert.deepEqual(split(frame).body, bytes)
  const restored = Buffer.from(await decodeMedia('npgen', frame))
  assert.deepEqual(restored, file)
  assert.deepEqual(decodeGenerator(restored), expected)
  await assert.rejects(decodeMedia('npgen', modify(frame, h => { h.body.value.template.name = 'Иное' })))
  await assert.rejects(decodeMedia('npgen', modify(frame, h => { h.file.size++ })))
})

test('PK-43 · размеры, SHA, порядок, подпись, версия и попытка подменить данные текстом', async () => {
  const file = await readFile(new URL('../web/portraits/lev.png', import.meta.url))
  const source = { assets: { a: asset, b: { ...asset, data: file } } }
  const packet = Buffer.from(await encodeMedia('detour', source))
  const { header, body } = split(packet)
  assert.deepEqual(body, Buffer.concat([bytes, file]))
  const head = packet.subarray(0, packet.length - body.length)
  const bad = Buffer.from(packet)
  bad[bad.length - 1] ^= 1
  for (const data of [
    bad, packet.subarray(0, 3), packet.subarray(0, -1), Buffer.concat([packet, Buffer.of(1)]),
    Buffer.concat([head, file, bytes]), Buffer.of(255, 255, 255, 255, 0),
    modify(packet, h => { h.refs.reverse() }),
    modify(packet, h => { h.refs[0].size = -1 }),
    modify(packet, h => { h.refs[0].size = 8 * 1024 * 1024 + 1 }),
    modify(packet, h => { h.refs[1].size = 1.5 }),
    modify(packet, h => { h.refs[0].sha256 = 'f'.repeat(64) }),
    modify(packet, h => { h.refs[0].mime = h.body.assets.a.mime = 'image/gif' }),
    modify(packet, h => { h.body.assets.a.data = 'text' }),
    modify(packet, h => { h.refs = [] }),
  ]) await assert.rejects(decodeMedia('detour', data, readJSON))
  await assert.rejects(decodeMedia('detour', modify(packet, h => { h.version = '0' })), /Обновите/)
  await assert.rejects(verifiedData(bytes, { ...ref, mime: 'image/svg+xml' }))
  await assert.rejects(encodeMedia('detour', { assets: { x: { ...asset, data: new Uint8Array(8 * 1024 * 1024 + 1) } } }))
  assert.equal(header.refs[0].size, bytes.length)
})

test('PK-41 · каталог повторно использует только проверенное содержимое с теми же MIME и длиной', async () => {
  const cached = new Map([[ref.sha256, { mime: ref.mime, size: ref.size, data: asset.data }]])
  const query = await encodeMedia('generators', { op: 'catalog' }, cached)
  const have = new Set()
  await decodeMedia('generators', query, readJSON, have)
  assert.deepEqual([...have], [ref.sha256])
  const answer = { result: { assets: { ira: asset } } }
  const packet = await encodeMedia('result', answer, have)
  assert.equal(split(packet).body.length, 0)
  assert.deepEqual(await decodeMedia('result', packet, JSON.parse, cached), answer)
  await assert.rejects(decodeMedia('result', packet, JSON.parse, new Map()))
  await assert.rejects(decodeMedia('result', modify(packet, h => { h.refs[0].size++ }), JSON.parse, cached))
  const write = await encodeMedia('generators', { op: 'write', payload: answer.result }, cached)
  assert.deepEqual(split(write).body, bytes)
  await assert.rejects(decodeMedia('generators', modify(write, h => { h.refs[0].reuse = true }), readJSON))
  await assert.rejects(decodeMedia('generators', modify(query, h => { h.body.op = 'reset' }), readJSON))
})

test('PK-43 · браузер сверяет HTTP-заголовки и тело до открытия файла', async () => {
  const frame = await encodeMedia('result', { result: { id: 'key', asset } })
  const headers = { 'Content-Type': mediaType, 'Content-Length': String(frame.length), 'X-NP-SHA256': hash(frame) }
  const receive = (body, extra) => mediaBytes(new Response(body, { headers: { ...headers, ...extra } }), mediaType)
  assert.deepEqual(await receive(frame), frame)
  for (const overrides of [
    { 'Content-Type': 'application/json' }, { 'Content-Length': '0' }, { 'Content-Length': '8000000000' },
    { 'Content-Encoding': 'gzip' }, { 'X-NP-SHA256': '0'.repeat(64) },
  ]) await assert.rejects(receive(frame, overrides))
  await assert.rejects(receive(frame.subarray(0, -1)))
  const changed = frame.slice()
  changed[changed.length - 2] ^= 1
  await assert.rejects(receive(changed))
})

function frame(board, refs, role = 'gm', sessionId = 'a') {
  const entities = Object.fromEntries(Object.keys(refs).map(id => [id, { id, portrait: id }]))
  return { connection: 'host', me: 'gm', gmId: role === 'gm' ? 'gm' : 'peer',
    view: { sessionId, role, entities, map: { board: { id: board } } }, portraits: refs }
}

test('PK-31 · кэш по содержимому, возврат на карту, смена роли и опоздавший ответ', async () => {
  const reads = [], updates = [], errors = []
  let release, blocked
  const loader = imageLoader({
    async read(query, _, signal) {
      reads.push(query)
      if (query.art === 4) {
        blocked = signal
        await new Promise(resolve => { release = resolve })
      }
      return bytes
    },
    update(version, portraits) { updates.push([version, Object.keys(portraits)]) },
    report(error) { errors.push(error) },
  })
  async function settled() {
    for (let i = 0; i < 2000 && !updates.length; i++) await pause(1)
    assert.ok(updates.length)
    return updates.shift()
  }
  assert.deepEqual(loader.show(frame('river', { ira: ref, friend: ref }), 1), {})
  assert.deepEqual(await settled(), [1, ['ira', 'friend']])
  assert.equal(reads.length, 1)
  assert.deepEqual(loader.show(frame('court', {}), 2), {})
  assert.deepEqual(loader.show(frame('river', { ira: ref }), 3), { ira: 'data:image/png;base64,' + asset.data })
  assert.equal(reads.length, 1)
  assert.deepEqual(loader.show(frame('river', { ira: ref }, 'gm', 'b'), 4), {})
  assert.deepEqual(loader.show(frame('river', {}, 'player', 'b'), 5), {})
  assert.equal(blocked.aborted, true)
  release()
  await tick()
  assert.deepEqual(updates, [])
  assert.deepEqual(loader.show(frame('river', { ira: ref }, 'player', 'b'), 6), {})
  assert.deepEqual(await settled(), [6, ['ira']])
  assert.deepEqual(reads.map(q => q.art), [1, 4, 6])
  assert.deepEqual(errors, [])
  loader.clear()
})

test('Оборванный портрет проверяется по прежнему допуску, отзыв и подмена не дают запись в кэш', async () => {
  const dropped = () => { throw TypeError('Failed to fetch') }
  const gone = status => { throw Object.assign(Error('stale'), { status }) }
  for (const [responses, outcome] of [
    [[dropped, () => gone(410)], 'retired'],
    [[dropped, () => bytes], 'restored'],
    [[dropped, dropped], 'reported'],
    [[() => gone(403)], 'reported'],
    [[() => bytes.subarray(1)], 'reported'],
  ]) {
    const reads = [], updates = [], errors = []
    let settle
    const finished = new Promise(resolve => { settle = resolve })
    const loader = imageLoader({
      async read(query, _, signal) {
        signal.addEventListener('abort', () => settle(), { once: true })
        reads.push({ ...query })
        return responses[reads.length - 1]()
      },
      update(version, portraits) { updates.push([version, Object.keys(portraits)]); settle() },
      report(error) { errors.push(error.message) },
    })
    loader.show(frame('court', { ira: ref }), 8)
    await finished
    assert.equal(reads.length, responses.length)
    for (const read of reads) assert.deepEqual(read, { id: 'ira', sha256: ref.sha256, sessionId: 'a', art: 8 })
    assert.deepEqual(updates, outcome === 'retired' ? [] : [[8, outcome === 'restored' ? ['ira'] : []]])
    assert.equal(errors.length, outcome === 'reported' ? 1 : 0)
    assert.ok(!errors.includes('Failed to fetch'))
    assert.equal(loader.inventory().size, outcome === 'restored' ? 1 : 0)
    loader.clear()
  }
})
