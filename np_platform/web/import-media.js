import { mediaLimit, encodeMedia, decodeMedia } from './media.js'

// A user may import an old JSON project, save, entity or generator. Extract its
// images before the HTTP request. Keep the original text around the values
// so the Project reader still sees duplicate keys, numeric tokens and order.
export const sourceType = 'application/x-np-source'
export const isSourceDocument = name => /\.(?:npent|npprj|nppack|json)$/i.test(name)
export { mediaLimit }
export const sourceLimit = mediaLimit + 192 * 1024 // bounded index for 512 images
const utf8 = new TextDecoder('utf-8', { fatal: true })
const encode = new TextEncoder()
const verify = valid => {
  if (!valid) throw Error('Повреждены изображения в импортируемом файле.')
}

function locations(bytes) {
  verify(bytes instanceof Uint8Array && bytes.length <= mediaLimit)
  if (bytes[0] === 80 && bytes[1] === 75) return [] // ZIP already has binary entries
  const images = [], parents = []
  let current, key
  function section() {
    if (!current) return 'root'
    if (current.kind === 'root' && key === 'value') return 'content'
    if (current.kind === 'content' && key === 'template') return 'template'
    if (current.kind === 'template' && key === 'portrait') return 'image'
    if (current.kind === 'packs') return 'pack'
    if (current.kind === 'assets') return 'image'
    if (current.kind === 'root' || current.kind === 'content') {
      if (key === 'generatorLibrary' || key === 'packs') return key
    }
    if (key === 'assets' && ['root', 'content', 'pack', 'generatorLibrary'].includes(current.kind)) return key
  }
  // Scan only structural ASCII and the short names above. Strings other
  // than image data and field names never need to be decoded in the browser.
  for (let i = 0; i < bytes.length;) {
    const byte = bytes[i++]
    if (byte === 123 || byte === 91) { // { [
      verify(parents.length < 130)
      const kind = section()
      parents.push(current)
      current = { kind }
      key = undefined
    } else if (byte === 125 || byte === 93) { // } ]
      if (current?.kind === 'image' && current.data) {
        verify(images.length < 512 && current.mime)
        images.push(current)
      }
      current = parents.pop()
      key = undefined
    } else if (byte === 34) {
      const start = i
      while (i < bytes.length && bytes[i] !== 34) i += bytes[i] === 92 ? 2 : 1
      verify(i < bytes.length)
      const end = i++
      while ([32, 9, 10, 13].includes(bytes[i])) i++
      if (bytes[i] === 58) {
        key = end - start <= 96 ? JSON.parse(utf8.decode(bytes.subarray(start - 1, end + 1))) : undefined
      } else if (current?.kind === 'image' && (key === 'mime' || key === 'data')) {
        verify(!current[key])
        if (key === 'data') current.data = { start, end }
        else {
          verify(end - start <= 96)
          current.mime = JSON.parse(utf8.decode(bytes.subarray(start - 1, end + 1)))
        }
      }
    } else if (byte === 44) key = undefined
  }
  return images
}

function replace(bytes, slots, values) {
  let length = bytes.length
  for (const [i, { data: { start, end } }] of slots.entries()) length += values[i].length - (end - start)
  verify(length > 0 && length <= mediaLimit)
  const result = new Uint8Array(length)
  let src = 0, dest = 0
  for (const [i, { data: { start, end } }] of slots.entries()) {
    result.set(bytes.subarray(src, start), dest)
    dest += start - src
    if (values[i]) dest += encode.encodeInto(values[i], result.subarray(dest)).written
    src = end
  }
  result.set(bytes.subarray(src), dest)
  return result
}

// The length prefix delimits the ordinary binary media packet. The suffix is
// the source with empty data strings. No JSON paths or offsets cross the wire.
export async function encodeImport(bytes) {
  const slots = locations(bytes)
  if (!slots.length) return undefined
  const assets = {}
  for (const [i, { mime, data: { start, end } }] of slots.entries()) {
    const data = JSON.parse(utf8.decode(bytes.subarray(start - 1, end + 1)))
    assets[i] = { mime, data }
  }
  const packet = await encodeMedia('source', { assets })
  const stripped = replace(bytes, slots, slots.map(() => ''))
  verify(4 + packet.length + stripped.length <= sourceLimit)
  const frame = new Uint8Array(4 + packet.length + stripped.length)
  new DataView(frame.buffer).setUint32(0, packet.length)
  frame.set(packet, 4)
  frame.set(stripped, 4 + packet.length)
  return frame
}

export function verifyPlainImport(bytes) {
  verify(locations(bytes).length === 0)
  return bytes
}

export async function decodeImport(bytes, parse) {
  verify(bytes instanceof Uint8Array && bytes.length > 8 && bytes.length <= sourceLimit)
  const end = 4 + new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0)
  verify(end < bytes.length)
  const stripped = bytes.subarray(end)
  const slots = locations(stripped)
  verify(slots.length && slots.every(s => s.data.start === s.data.end))
  const { assets } = await decodeMedia('source', bytes.subarray(4, end), parse)
  verify(assets && Object.keys(assets).length === slots.length)
  return replace(stripped, slots, slots.map(({ mime }, i) => {
    verify(assets[i]?.mime === mime)
    return assets[i].data
  }))
}
