// A local sound set contains one small JSON directory followed by unmodified
// media bytes. It never contains fetch URLs or an extraction path.
const magic = new TextEncoder().encode('NP-AUDIO\n')
const prefix = magic.length + 4
const maxHeader = 256 * 1024
const maxBytes = 160 * 1024 * 1024
const maxEntries = 256
const kinds = ['track', 'voice']
const validText = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max &&
  !/[\u0000-\u001f]/u.test(s)
const invalid = () => { throw Error('Набор звука повреждён или имеет неизвестный формат.') }

function describe(key, id, label, mime, size) {
  if (!kinds.includes(key) || !(key === 'track' && id === '' || validText(id, 256))) invalid()
  if (!validText(label, 255) || /[\\/]/u.test(label)) invalid()
  if (typeof mime !== 'string' || !/^audio\/[a-z0-9.+-]{1,60}$/i.test(mime)) invalid()
  if (!Number.isSafeInteger(size) || size <= 0 || size > maxBytes) invalid()
  return { key, id, label, mime, size }
}

export function validateClips(list) {
  if (!Array.isArray(list) || !list.length || list.length > maxEntries)
    throw Error('В одном наборе допускается от 1 до 256 записей.')
  const seen = new Set()
  let total = 0
  for (const clip of list) {
    if (!clip || typeof clip !== 'object') invalid()
    const { key, id, label, mime, size } = clip
    describe(key, id, label, mime, size)
    const target = key + '/' + id
    if (seen.has(target)) invalid()
    seen.add(target)
    total += size
  }
  if (total > maxBytes) throw Error('Набор звука больше 160 МиБ. Сохраните меньше записей.')
  return total
}

export function directoryBytes(name, names) {
  validateClips(names)
  const data = new TextEncoder().encode(JSON.stringify({ version: 1, name, clips: names }))
  if (data.length > maxHeader) throw Error('Укоротите названия файлов в наборе.')
  return data
}

export function packSound(name, clips) {
  const names = clips.map(({ key, id, file, label }) => describe(key, id, label, file.type, file.size))
  const data = directoryBytes(name, names)
  const info = new Uint8Array(prefix)
  info.set(magic)
  new DataView(info.buffer).setUint32(magic.length, data.length)
  return new Blob([info, data, ...clips.map(c => c.file)], { type: 'application/octet-stream' })
}

// Read and validate just the directory before touching any audio data.
// The host and the browser use the same bounds, including the total file size.
function headerSize(info, size) {
  if (size < prefix || size > prefix + maxHeader + maxBytes ||
      info.length < prefix || !magic.every((b, i) => info[i] === b)) invalid()
  const length = new DataView(info.buffer, info.byteOffset, prefix).getUint32(magic.length)
  if (length > maxHeader || length + prefix >= size) invalid()
  return prefix + length
}

export function soundDirectory(bytes, campaign, size = bytes.length) {
  const end = headerSize(bytes, size)
  if (bytes.length < end) invalid()
  let data
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(prefix, end))) }
  catch { invalid() }
  if (data?.version !== 1 || typeof data.name !== 'string') invalid()
  if (data.name !== campaign) throw Error('Этот набор подготовлен для другой кампании.')
  if (validateClips(data.clips) + end !== size) invalid()
  let offset = end
  return data.clips.map(({ key, id, label, mime, size }) => {
    const row = { key, id, label, mime, size, offset }
    offset += size
    return row
  })
}

export async function unpackSound(blob, campaign) {
  const info = new Uint8Array(await blob.slice(0, prefix).arrayBuffer())
  const end = headerSize(info, blob.size)
  const directory = new Uint8Array(await blob.slice(0, end).arrayBuffer())
  return soundDirectory(directory, campaign, blob.size).map(({ key, id, label, mime, size, offset }) =>
    ({ key, id, label, file: blob.slice(offset, offset + size, mime) }))
}

export function withinEarshot(view) {
  const people = Object.values(view?.entities ?? {})
  const listeners = people.filter(e => (e.assigned || e.controlled) && e.position)
  const lines = []
  for (const e of people) {
    if (!e.position || !e.greeting) continue
    const text = e.fields[e.greeting.field]
    if (typeof text !== 'string' || !text.trim()) continue
    const { x, y } = e.position
    if (listeners.some(p => p !== e &&
      Math.max(Math.abs(p.position.x-x),Math.abs(p.position.y-y)) <= e.greeting.range)) {
      lines.push({ id:e.id, name:e.label, text })
    }
  }
  return lines
}
