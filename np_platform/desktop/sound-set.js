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

function songs(list) {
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

export function packSound(name, clips) {
  const names = clips.map(({ key, id, file, label }) => describe(key, id, label, file.type, file.size))
  songs(names)
  const data = new TextEncoder().encode(JSON.stringify({ version: 1, name, clips: names }))
  if (data.length > maxHeader) throw Error('Укоротите названия файлов в наборе.')
  const info = new Uint8Array(prefix)
  info.set(magic)
  new DataView(info.buffer).setUint32(magic.length, data.length)
  return new Blob([info, data, ...clips.map(c => c.file)], { type: 'application/octet-stream' })
}

export async function unpackSound(blob, campaign) {
  if (blob.size < prefix || blob.size > prefix + maxHeader + maxBytes) invalid()
  const info = new Uint8Array(await blob.slice(0, prefix).arrayBuffer())
  if (info.length !== prefix || !magic.every((b, i) => info[i] === b)) invalid()
  const length = new DataView(info.buffer).getUint32(magic.length)
  if (length > maxHeader || length + prefix >= blob.size) invalid()
  let data
  try {
    data = JSON.parse(await blob.slice(prefix, prefix + length).text())
  } catch { invalid() }
  if (data?.version !== 1 || typeof data.name !== 'string') invalid()
  if (data.name !== campaign) throw Error('Этот набор подготовлен для другой кампании.')
  let offset = prefix + length
  if (songs(data.clips) + offset !== blob.size) invalid()
  return data.clips.map(({ key, id, label, mime, size }) => {
    const file = blob.slice(offset, offset + size, mime)
    offset += size
    return { key, id, label, file }
  })
}
