import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { encodeImport, decodeImport, verifyPlainImport } from '../web/import-media.js'
import { decodeSave, encodeProject, decodeProject, encodeLegacyProject, readJSON } from '../packages/project/index.js'
import { asBytes, envelope } from '../packages/project/src/json.js'
import { examplePacks } from '../tools/pack-examples.js'

const png = await readFile(new URL('../web/portraits/bartender.png', import.meta.url))
const image = { data: png.toString('base64'), mime: 'image/png', name: 'Проба.png' }
const binary = async bytes => {
  const frame = Buffer.from(await encodeImport(bytes))
  assert.equal(frame.includes(image.data), false)
  assert.ok(frame.includes(png))
  assert.equal(frame.indexOf(png), frame.lastIndexOf(png))
  return frame
}

test('Старые карточки, карты и пакеты отделяют портреты и фоны от текста перед загрузкой', async () => {
  const portrait = { ...image, id: 'облик' }
  for (const payload of [
    { value: { template: { portrait } } },
    { map: { background: 'облик' }, assets: { облик: image } },
    { value: { assets: { облик: image } } },
  ]) {
    const source = Buffer.from(JSON.stringify(payload, null, 2))
    assert.throws(() => verifyPlainImport(source))
    const frame = await binary(source)
    assert.deepEqual(Buffer.from(await decodeImport(frame, readJSON)), source)
  }
})

test('Старый проект и JSON с повтором в дочернем пакете сохраняют ID, порядок, пробелы и все байты', async () => {
  const { source } = await examplePacks()
  source.assets.fixture = image
  source.packs[0].assets = { copy: image }
  const bytes = encodeLegacyProject(source)
  for (const raw of [bytes, Buffer.from('\uFEFF' + JSON.stringify(source, null, 2).replaceAll('\n', '\r\n') + '\r\n')]) {
    const frame = await binary(raw)
    const result = await decodeImport(frame, readJSON)
    assert.ok(raw.equals(result))
    assert.deepEqual(decodeProject(result), source)
    assert.throws(() => verifyPlainImport(raw))
  }
  const zip = encodeProject(source)
  assert.equal(await encodeImport(zip), undefined)
  assert.equal(verifyPlainImport(zip), zip)
})

test('Сохранение прежнего формата со своей библиотекой возвращается через обычную проверку NP Project', async () => {
  const build = { id: 'legacy' }
  const state = { version: 1, buildId: build.id, generatorLibrary: { assets: { editor: image } } }
  const bytes = asBytes(envelope('np-save', state), 'game.npsave')
  const result = await decodeImport(await binary(bytes), readJSON)
  assert.ok(bytes.equals(result))
  assert.deepEqual(decodeSave(result, build), state)
})

test('Двоичный импорт поддерживает экранирование JSON, не меняет обычные поля и не маскирует дубли', async () => {
  const example = { title: 'Кавычка " и табуляция\t', note: { data: 'авторская строка', mime: 'художник' },
    assets: { 'два "ключа"': { mime: image.mime, data: image.data } } }
  const body = JSON.stringify(example)
  const escaped = Buffer.from(body.replace('"assets"', '"\\u0061ssets"')
    .replaceAll('"data"', '"d\\u0061ta"').replace(image.data, image.data.replaceAll('/', '\\/')))
  const restored = await decodeImport(await binary(escaped), readJSON)
  assert.deepEqual(JSON.parse(Buffer.from(restored).toString()), example)
  const dup = Buffer.from('{"id":"a","id":"b",' + body.slice(1))
  const result = await decodeImport(await binary(dup), readJSON)
  assert.ok(dup.equals(result))
  assert.throws(() => decodeProject(result), { code: 'DUPLICATE' })
  const plain = Buffer.from(JSON.stringify({ notes: example, entities: { assets: { fields: { data: 'ok' } } } }))
  assert.equal(await encodeImport(plain), undefined)
})

test('Импорт отклоняет неверную строку, обрыв, подмену байтов, имён и числа мест для изображений', async () => {
  const raw = Buffer.from(JSON.stringify({ assets: { a: image } }))
  const broken = Buffer.from(raw)
  broken[broken.indexOf(image.data) + 32] = 32
  await assert.rejects(encodeImport(broken))
  const frame = await binary(raw)
  const end = 4 + frame.readUInt32BE()
  const wrong = Buffer.from(frame)
  wrong[wrong.indexOf(png) + 22] ^= 32
  await assert.rejects(decodeImport(wrong, readJSON))
  for (const packet of [frame.subarray(0, 3), frame.subarray(0, end), frame.subarray(0, end - 1),
    ...['{}', '{"assets":{"a":{"mime":"image/png","data":"text"}}}',
      '{"assets":{"a":{"mime":"image/jpeg","data":""}}}',
      '{"assets":{"a":{"mime":"image/png","data":""},"b":{"mime":"image/png","data":""}}}']
      .map(s => Buffer.concat([frame.subarray(0, end), Buffer.from(s)]))]) {
    await assert.rejects(decodeImport(packet, readJSON))
  }
})
