import { ensure, key, record, reference, text } from './checks.js'
import { limits } from './json.js'

// Никакой распаковки по name или ID. Имя остаётся переносимой подписью.
function safeName(name) {
  return !/[\\:*?"<>|\u0000-\u001f]/u.test(name) &&
    name.split('/').every(part => part && !/[. ]$/.test(part))
}

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const ascii = (buf, start, n) => buf.toString('latin1', start, start + n)

// Читаем размеры до передачи данных интерфейсу. Полное декодирование выполняет
// приложение, здесь задача — отсечь другой формат и чрезмерный размер холста.
function dimensions(data, mime) {
  if (mime === 'image/png' && data.length >= 45 && data.subarray(0, 8).equals(png) &&
      data.readUInt32BE(8) === 13 && ascii(data, 12, 4) === 'IHDR' &&
      ascii(data, data.length - 8, 4) === 'IEND') {
    return [data.readUInt32BE(16), data.readUInt32BE(20)]
  }
  if (mime === 'image/gif' && data.length >= 14 &&
      ['GIF87a', 'GIF89a'].includes(ascii(data, 0, 6)) && data.at(-1) === 0x3b) {
    return [data.readUInt16LE(6), data.readUInt16LE(8)]
  }
  if (mime === 'image/jpeg' && data.length >= 12 &&
      data.readUInt16BE() === 0xffd8 && data.readUInt16BE(data.length - 2) === 0xffd9) {
    let i = 2
    while (i + 9 <= data.length && data[i] === 255) {
      while (data[i] === 255) i++
      if (i + 8 > data.length) break
      const tag = data[i++]
      const len = data.readUInt16BE(i)
      if (len < 2 || i + len > data.length || tag === 0xda) break
      if (len >= 8 && tag >= 0xc0 && tag <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(tag)) {
        return [data.readUInt16BE(i + 5), data.readUInt16BE(i + 3)]
      }
      i += len
    }
  }
  if (mime === 'image/webp' && data.length >= 25 && ascii(data, 0, 4) === 'RIFF' &&
      data.readUInt32LE(4) + 8 === data.length && ascii(data, 8, 4) === 'WEBP') {
    switch (ascii(data, 12, 4)) {
      case 'VP8X':
        if (data.length >= 30) return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1]
        break
      case 'VP8L': {
        if (data[20] !== 0x2f) break
        const packed = data.readUInt32LE(21)
        return [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1]
      }
      case 'VP8 ':
        if (data.length >= 30 && data.readUIntBE(23, 3) === 0x9d012a)
          return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff]
    }
  }
  return []
}

export function checkAssets(assets, cover, root = 'assets') {
  const entries = Object.entries(record(assets, root))
  ensure(entries.length <= limits.assetCount, 'LIMIT', root, 'слишком много изображений')
  let size = 0
  for (const [id, asset] of entries) {
    const path = root + '.' + id
    key(id, path)
    record(asset, path, ['name', 'mime', 'data'])
    const { name, mime, data } = asset
    text(name, path + '.name')
    ensure(safeName(name), 'ASSET_NAME', path + '.name', 'нужно относительное имя без перехода к родительской папке')
    ensure(['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mime),
      'ASSET_TYPE', path + '.mime', 'поддерживаются PNG, JPEG, GIF и WebP')
    const at = path + '.data'
    ensure(typeof data === 'string' && data.length && data.length % 4 === 0,
      'ASSET_DATA', at, 'требуется изображение в base64')
    ensure(data.length <= 4 * Math.ceil(limits.assetBytes / 3), 'LIMIT', at, 'изображение больше 8 МиБ')
    const bytes = Buffer.from(data, 'base64')
    size += bytes.length
    ensure(bytes.length <= limits.assetBytes && size <= limits.allAssetsBytes,
      'LIMIT', at, 'допускается 8 МиБ на изображение и 24 МиБ на все материалы')
    ensure(bytes.toString('base64') === data, 'ASSET_DATA', at, 'ошибка кодировки base64')
    const [width, height] = dimensions(bytes, mime)
    ensure(width > 0 && height > 0, 'ASSET_DATA', at, 'изображение повреждено или не соответствует MIME')
    ensure(width <= 8192 && height <= 8192 && width * height <= 16777216,
      'LIMIT', at, 'слишком большой размер изображения в пикселях')
  }
  if (cover !== undefined) reference(assets, cover, 'cover')
}
