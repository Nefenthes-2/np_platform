// NP uses a narrow ZIP32 profile. No filename is extracted to the filesystem.
// Preflight the entire directory and all local headers before inflating a member.
import { inflateRawSync } from 'node:zlib'
import { ensure, ProjectError } from './checks.js'
import { limits } from './json.js'
import { assetPath } from './assets.js'

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50
const utf8 = 0x800
const countLimit = limits.assetCount + 2
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0)
  return i
})

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
  return (crc ^ 0xffffffff) >>> 0
}

export function isZip(bytes) {
  return bytes[0] === 0x50 && bytes[1] === 0x4b
}

function memberLimit(name) {
  if (name === 'index.json') return 256 * 1024
  if (name === 'project.json' || name === 'pack.json' || name === 'save.json') return limits.fileBytes
  ensure(assetPath.test(name), 'PATH', name, 'в архиве допустимы только манифест, индекс и файлы ресурсов')
  return limits.assetBytes
}

// Stored members, fixed timestamps. Identical sources produce identical bytes.
export function writeZip(files) {
  ensure(files.size <= countLimit, 'LIMIT', 'ZIP', 'слишком много файлов')
  const parts = [], directory = []
  let offset = 0, centralSize = 0
  for (const [name, data] of files) {
    ensure(data.length > 0 && data.length <= memberLimit(name), 'LIMIT', name, 'проверьте размер файла')
    const label = Buffer.from(name)
    const local = Buffer.alloc(30 + label.length)
    local.writeUInt32LE(LOCAL)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(utf8, 6)
    local.writeUInt16LE(33, 12) // 1980-01-01
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(label.length, 26)
    label.copy(local, 30)
    const central = Buffer.alloc(46 + label.length)
    central.writeUInt32LE(CENTRAL)
    central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4, 30)
    central.writeUInt32LE(offset, 42)
    label.copy(central, 46)
    directory.push(central)
    parts.push(local, data)
    offset += local.length + data.length
    centralSize += central.length
    ensure(offset + centralSize + 22 <= limits.fileBytes, 'LIMIT', name, 'архив больше 48 МиБ')
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(END)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, ...directory, end])
}

function directoryOf(data, label) {
  const valid = (ok, detail = 'нарушена структура архива ZIP') => ensure(ok, 'ZIP', label, detail)
  const end = data.length - 22
  valid(end >= 0 && data.readUInt32LE(end) === END && data.readUInt16LE(end + 20) === 0)
  const count = data.readUInt16LE(end + 10)
  ensure(count <= countLimit, 'LIMIT', label, 'слишком много записей ZIP')
  valid(count >= 2 && !data.readUInt32LE(end + 4) && data.readUInt16LE(end + 8) === count)
  const start = data.readUInt32LE(end + 16)
  valid(start + data.readUInt32LE(end + 12) === end)
  const files = [], names = new Set()
  let cursor = start, expanded = 0, images = 0
  for (let i = 0; i < count; i++) {
    valid(cursor + 46 <= end && data.readUInt32LE(cursor) === CENTRAL)
    const required = data.readUInt16LE(cursor + 6)
    const flags = data.readUInt16LE(cursor + 8)
    const method = data.readUInt16LE(cursor + 10)
    const crc = data.readUInt32LE(cursor + 16)
    const packed = data.readUInt32LE(cursor + 20)
    const size = data.readUInt32LE(cursor + 24)
    const length = data.readUInt16LE(cursor + 28)
    const attrs = data.readUInt32LE(cursor + 38)
    const offset = data.readUInt32LE(cursor + 42)
    valid(length > 0 && length <= 128 && cursor + 46 + length <= end)
    // Canonical names are ASCII only. No path aliases, alternate Unicode
    // names, streams, absolute paths, directories or platform separators.
    const name = data.toString('latin1', cursor + 46, cursor + 46 + length)
    ensure(!names.has(name), 'DUPLICATE', name, 'путь в архиве указан дважды')
    names.add(name)
    const max = memberLimit(name)
    expanded += size
    if (name.startsWith('assets/')) images += size
    ensure(size > 0 && size <= max && expanded <= limits.fileBytes && images <= limits.allAssetsBytes,
      'LIMIT', name, 'слишком большой размер после распаковки')
    const mode = attrs >>> 28
    ensure((mode === 0 || mode === 8) && !(attrs & 0x410), 'LINK', name, 'допускаются только обычные файлы')
    valid(required <= 20 && (method === 0 || method === 8) && !(flags & ~(utf8 | (method === 8 ? 6 : 0))) &&
      !data.readUInt16LE(cursor + 30) && !data.readUInt16LE(cursor + 32) && !data.readUInt16LE(cursor + 34),
    'нужен простой ZIP без шифрования, внешних ссылок и дополнительных полей')
    valid(packed > 0 && (method !== 0 || packed === size))
    files.push({ name, length, offset, required, flags, method, crc, packed, size })
    cursor += 46 + length
  }
  valid(cursor === end)
  let next = 0
  for (const member of files.sort((a, b) => a.offset - b.offset)) {
    const { name, length, offset, required, flags, method, crc, packed, size } = member
    const first = offset + 30 + length
    valid(offset === next && first + packed <= start && data.readUInt32LE(offset) === LOCAL)
    valid(data.readUInt16LE(offset + 4) === required && data.readUInt16LE(offset + 6) === flags &&
      data.readUInt16LE(offset + 8) === method && data.readUInt32LE(offset + 14) === crc &&
      data.readUInt32LE(offset + 18) === packed && data.readUInt32LE(offset + 22) === size &&
      data.readUInt16LE(offset + 26) === length && !data.readUInt16LE(offset + 28) &&
      data.toString('latin1', offset + 30, first) === name,
    'локальная запись расходится с каталогом ZIP')
    member.start = first
    next = first + packed
  }
  valid(next === start)
  return files
}

export function readZip(bytes, label) {
  ensure(bytes instanceof Uint8Array, 'FORMAT', label, 'ожидался двоичный файл ZIP')
  ensure(bytes.byteLength <= limits.fileBytes, 'LIMIT', label, 'архив больше 48 МиБ')
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const files = new Map()
  for (const { name, start, packed, size, method, crc } of directoryOf(data, label)) {
    let member = data.subarray(start, start + packed)
    if (method === 8) {
      let result
      try { result = inflateRawSync(member, { maxOutputLength: size, info: true }) }
      catch (error) {
        throw new ProjectError(error.code === 'ERR_BUFFER_TOO_LARGE' ? 'LIMIT' : 'DAMAGED', name,
          'ошибка распаковки или превышен заявленный размер', error)
      }
      ensure(result.engine.bytesWritten === packed, 'ZIP', name, 'лишние данные в потоке ZIP')
      member = result.buffer
    }
    ensure(member.length === size && crc32(member) === crc, 'DAMAGED', name, 'повреждена запись ZIP')
    files.set(name, member)
  }
  return files
}
