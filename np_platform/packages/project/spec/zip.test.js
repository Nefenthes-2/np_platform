import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { decodeProject, encodeProject, limits } from '../index.js'
import { readZip, writeZip } from '../src/zip.js'
import { sample } from './sample.js'

// Work on copies of the simple ZIP32 writer output. These fixtures exercise
// both local and directory checks without depending on an installed archiver.
function headers(bytes) {
  const end = bytes.length - 22
  let cursor = bytes.readUInt32LE(end + 16)
  const rows = []
  while (cursor < end) {
    const length = bytes.readUInt16LE(cursor + 28)
    const offset = bytes.readUInt32LE(cursor + 42)
    rows.push({ local: offset, central: cursor, length })
    cursor += 46 + length
  }
  return rows
}

function rename(zip, index, name) {
  const copy = Buffer.from(zip)
  const { local, central, length } = headers(copy)[index]
  assert.equal(Buffer.byteLength(name), length)
  copy.write(name, local + 30)
  copy.write(name, central + 46)
  return copy
}

function repack(files) {
  const index = JSON.parse(files.get('index.json'))
  index.files = {}
  for (const [name, bytes] of files) {
    if (name === 'index.json') continue
    index.files[name] = { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  }
  files.set('index.json', Buffer.from(JSON.stringify(index)))
  return writeZip(files)
}

test('PK-30. Путь вне assets, его псевдоним, дубль файла и ссылка отклоняются до извлечения', () => {
  const zip = encodeProject(sample())
  const files = readZip(zip, 'пример')
  const path = JSON.parse(files.get('project.json')).assets.аватар.path
  for (const prefix of ['../', 'C:/', '//', 'assets\\', 'Assets/', 'assets:', '/']) {
    assert.throws(() => decodeProject(rename(zip, 1, prefix + path.slice(prefix.length))), { code: 'PATH' })
  }
  const link = Buffer.from(zip)
  link.writeUInt32LE(0xa0000000, headers(link)[1].central + 38)
  assert.throws(() => decodeProject(link), { code: 'LINK' })
  files.set('assets/' + 'f'.repeat(64) + '.gif', files.get(path))
  assert.throws(() => decodeProject(rename(writeZip(files), 3, path)), { code: 'DUPLICATE' })
  assert.throws(() => decodeProject(repack(files)), { code: 'FORMAT' })
})

test('PK-30. Проверка двух заголовков, числа файлов, CRC и размеров до распаковки', () => {
  const zip = encodeProject(sample())
  const { local, central } = headers(zip)[1]
  function reject(change, code) {
    const copy = Buffer.from(zip)
    change(copy)
    assert.throws(() => decodeProject(copy), { code })
  }
  reject(copy => copy.writeUInt16LE(limits.assetCount + 3, copy.length - 12), 'LIMIT')
  reject(copy => copy.writeUInt32LE(limits.assetBytes + 1, central + 24), 'LIMIT')
  reject(copy => copy.writeUInt32LE(0, central + 42), 'ZIP')
  reject(copy => copy.writeUInt16LE(1, central + 8), 'ZIP')
  reject(copy => copy.writeUInt16LE(8, local + 8), 'ZIP')
  reject(copy => copy.write('X', local + 30), 'ZIP')
  reject(copy => copy[local + 14] ^= 0x80, 'ZIP')
  reject(copy => copy[local + 30 + headers(zip)[1].length] ^= 0x80, 'DAMAGED')
  assert.throws(() => decodeProject(zip.subarray(0, -1)), { code: 'ZIP' })
})

test('Проверяются и источники, и индекс, даже при согласованных контрольных суммах ZIP', () => {
  const zip = encodeProject(sample())
  const files = readZip(zip, 'пример')
  const root = JSON.parse(files.get('project.json'))
  const path = root.assets.аватар.path
  function edit(changes, code) {
    const manifest = structuredClone(root)
    const contents = new Map(files)
    changes(manifest, contents)
    contents.set('project.json', Buffer.from(JSON.stringify(manifest)))
    assert.throws(() => decodeProject(repack(contents)), { code })
  }
  for (const value of ['../аватар.gif', 'C:\\private.gif', '/папка/файл', path + '\0', 'https://example.invalid/a']) {
    edit(m => { m.assets.аватар.path = value }, 'PATH')
  }
  edit(m => { m.assets.аватар.mime = 'image/png' }, 'PATH')
  edit(m => { m.assets = sample().assets }, 'ASSET_DATA')
  edit((m, entries) => entries.delete(path), 'MISSING_ASSET')
  edit((m, entries) => entries.set(path, Buffer.from('данные другого документа')), 'DAMAGED')
  edit((m, entries) => {
    const bytes = Buffer.from('Текст вместо изображения')
    const name = 'assets/' + createHash('sha256').update(bytes).digest('hex') + '.gif'
    m.assets.аватар.path = name
    entries.delete(path)
    entries.set(name, bytes)
  }, 'ASSET_DATA')
  const change = mutate => {
    const index = JSON.parse(files.get('index.json'))
    mutate(index)
    return writeZip(new Map(files).set('index.json', Buffer.from(JSON.stringify(index))))
  }
  assert.throws(() => decodeProject(change(index => { delete index.files[path] })), { code: 'DAMAGED' })
  assert.throws(() => decodeProject(change(index => { index.files[path].size++ })), { code: 'DAMAGED' })
  assert.throws(() => decodeProject(change(index => { index.format++ })), { code: 'VERSION' })
  assert.throws(() => decodeProject(change(index => { index.kind = 'np-pack' })), { code: 'FORMAT' })
  const noFile = new Map(files)
  noFile.delete(path)
  assert.throws(() => decodeProject(writeZip(noFile)), { code: 'DAMAGED' })
})

// A normal DEFLATE-compressed manifest in a ZIP written by another tool.
function compressManifest(zip) {
  const [first, ...others] = headers(zip)
  const start = first.local + 30 + first.length
  const size = zip.readUInt32LE(first.local + 22)
  const compressed = deflateRawSync(zip.subarray(start, start + size))
  const delta = compressed.length - size
  const result = Buffer.concat([zip.subarray(0, start), compressed, zip.subarray(start + size)])
  result.writeUInt16LE(8, first.local + 8)
  result.writeUInt32LE(compressed.length, first.local + 18)
  result.writeUInt16LE(8, first.central + delta + 10)
  result.writeUInt32LE(compressed.length, first.central + delta + 20)
  for (const row of others) result.writeUInt32LE(row.local + delta, row.central + delta + 42)
  result.writeUInt32LE(first.central + delta, result.length - 6)
  return result
}

test('Сжатый манифест открывается только в пределах его заявленной длины', () => {
  const source = sample()
  const zip = compressManifest(encodeProject(source))
  assert.deepEqual(decodeProject(zip), source)
  const [{ local, central }] = headers(zip)
  zip.writeUInt32LE(100, local + 22)
  zip.writeUInt32LE(100, central + 24)
  assert.throws(() => decodeProject(zip), { code: 'LIMIT' })
})
