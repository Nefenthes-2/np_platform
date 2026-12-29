// Shared by the HTTP server and the browser. The legacy data field exists
// locally only. No path, marker or field name supplied by a peer is executed.
export const mediaType = 'application/x-np-media'
export const mediaVersion = '1'
export const mediaLimit = 48 * 1024 * 1024
const single = 8 * 1024 * 1024, total = 24 * 1024 * 1024, count = 512
const utf8 = new TextEncoder()
const text = new TextDecoder('utf-8', { fatal: true })
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const mimeOK = mime => typeof mime === 'string' && /^image\/(?:png|jpeg|gif|webp)$/.test(mime)

export function mediaRequest(method) {
  return ['generators', 'detour', 'generatorExport'].includes(method)
}

// A change of map invalidates requests, but alone does not revoke a viewer's
// cache. A new seat, role, assignment or session starts with an empty cache.
export function viewerScope({ view, me, connection, hostId, gmId }) {
  const assigned = view?.role === 'player'
    ? Object.values(view.entities).filter(row => row.assigned).map(row => row.id).sort() : []
  return JSON.stringify([view?.sessionId, view?.role, me, connection, hostId, gmId, assigned])
}

function requireMedia(valid) {
  if (!valid) throw Error('Повреждены данные изображения или превышен лимит передачи.')
}

export async function sha256(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function checkRef(ref) {
  requireMedia(object(ref) && mimeOK(ref.mime) && Number.isSafeInteger(ref.size) &&
    ref.size > 0 && ref.size <= single && typeof ref.sha256 === 'string' && /^[a-f0-9]{64}$/.test(ref.sha256))
}

// Keep MIME validation independent of the filename. The Project validator
// performs the full check of dimensions and structure before accepting an edit.
function matches(bytes, mime) {
  const starts = (offset, ...values) => values.every((v, i) => bytes[offset + i] === v)
  switch (mime) {
    case 'image/png': return starts(0, 137, 80, 78, 71, 13, 10, 26, 10)
    case 'image/jpeg': return starts(0, 255, 216, 255)
    case 'image/gif': return starts(0, 71, 73, 70, 56) && [55, 57].includes(bytes[4]) && bytes[5] === 97
    case 'image/webp': return starts(0, 82, 73, 70, 70) && starts(8, 87, 69, 66, 80)
  }
}

// Decode only local, previously accepted assets. File input is already binary.
function bytesOf(data) {
  if (data instanceof Uint8Array) return data
  requireMedia(typeof data === 'string' && data.length <= 4 * Math.ceil(single / 3) && data.length % 4 === 0)
  if (typeof Buffer !== 'undefined') return Buffer.from(data, 'base64')
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data)
  const bin = atob(data), bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

export async function verifiedData(bytes, ref) {
  checkRef(ref)
  requireMedia(bytes instanceof Uint8Array && bytes.length === ref.size && matches(bytes, ref.mime) &&
    await sha256(bytes) === ref.sha256)
  return localData(bytes)
}

function localData(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('base64')
  if (bytes.toBase64) return bytes.toBase64()
  const parts = []
  for (let i = 0; i < bytes.length; i += 24576)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
  return parts.join('')
}

// Only these schema locations carry media. null preserves the exact key order
// for the checksum of a .npgen, including assets authored with data first.
function slots(method, value) {
  const key = method === 'generators' ? 'payload' : method === 'result' ? 'result' : method === 'npgen' ? 'value' : null
  requireMedia(object(value) && (key || method === 'generatorExport' || method === 'detour' || method === 'source'))
  if (method === 'source') requireMedia(Object.keys(value).length === 1 && object(value.assets))
  const body = { ...value }, images = []
  if (key && body[key] === undefined) return { body, images }
  if (key) requireMedia(object(body[key]))
  const fields = key ? (body[key] = { ...body[key] }) : body
  function slot(image) {
    requireMedia(object(image) && mimeOK(image.mime) && Object.hasOwn(image, 'data') && images.length < count)
    const copy = { ...image }
    images.push(copy)
    return copy
  }
  if (Object.hasOwn(fields, 'asset')) fields.asset = slot(fields.asset)
  if (Object.hasOwn(fields, 'assets')) {
    requireMedia(object(fields.assets))
    fields.assets = Object.fromEntries(Object.entries(fields.assets).map(([id, image]) => [id, slot(image)]))
  }
  return { body, images }
}

// Big-endian header length, UTF-8 header, then each distinct image in
// first-reference order. The receiver never writes through arbitrary JSON paths.
export async function encodeMedia(method, value, known) {
  let file
  if (method === 'npgen') {
    requireMedia(value instanceof Uint8Array && value.length <= mediaLimit)
    file = { size: value.length, sha256: await sha256(value) }
    value = JSON.parse(text.decode(value))
    requireMedia(value?.kind === 'np-generator' && value.format === 1)
  }
  const { body, images } = slots(method, value)
  const refs = [], files = new Map()
  let size = 0
  for (const image of images) {
    const bytes = bytesOf(image.data)
    requireMedia(bytes.length > 0 && bytes.length <= single && (size += bytes.length) <= total && matches(bytes, image.mime))
    // Never repair noncanonical input while converting a legacy document.
    if (method === 'source') requireMedia(localData(bytes) === image.data)
    const hash = await sha256(bytes)
    const reuse = method === 'result' && known?.has(hash)
    refs.push({ mime: image.mime, size: bytes.length, sha256: hash, ...(reuse && { reuse: true }) })
    if (!reuse && !files.has(hash)) files.set(hash, bytes)
    image.data = null
  }
  // Only an explicit GM catalog can reuse the browser's verified images.
  // A file export must always remain independently reconstructible.
  const have = method === 'generators' && body.op === 'catalog' && known?.size ? [...known.keys()] : undefined
  const header = utf8.encode(JSON.stringify({ version: mediaVersion, body, refs, file, have }))
  const length = 4 + header.length + Array.from(files.values()).reduce((n, bytes) => n + bytes.length, 0)
  requireMedia(length <= mediaLimit)
  const packet = new Uint8Array(length)
  new DataView(packet.buffer).setUint32(0, header.length)
  packet.set(header, 4)
  let offset = 4 + header.length
  for (const bytes of files.values()) {
    packet.set(bytes, offset)
    offset += bytes.length
  }
  return packet
}

export async function decodeMedia(method, packet, parse = JSON.parse, known) {
  requireMedia(packet instanceof Uint8Array && packet.length >= 4 && packet.length <= mediaLimit)
  let offset = 4 + new DataView(packet.buffer, packet.byteOffset, 4).getUint32(0)
  requireMedia(offset <= packet.length)
  const header = parse(text.decode(packet.subarray(4, offset)))
  if (header?.version !== mediaVersion) throw Error('Обновите NP Runner Web для двоичной передачи изображений.')
  const { refs, file, have } = header
  const { body, images } = slots(method, header.body)
  requireMedia(Array.isArray(refs) && refs.length === images.length)
  if (have !== undefined) {
    requireMedia(method === 'generators' && body.op === 'catalog' && Array.isArray(have) && have.length <= count)
    for (const hash of have) {
      requireMedia(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))
      known?.add(hash)
    }
  }
  const seen = new Map()
  let size = 0
  for (const [i, image] of images.entries()) {
    const ref = refs[i]
    checkRef(ref)
    requireMedia(image.data === null && ref.mime === image.mime && (size += ref.size) <= total)
    const prior = seen.get(ref.sha256)
    if (ref.reuse !== undefined) {
      requireMedia(method === 'result' && ref.reuse === true)
      const cached = known?.get(ref.sha256)
      requireMedia(cached && cached.size === ref.size && cached.mime === ref.mime)
      image.data = cached.data
    } else if (prior) {
      requireMedia(prior.mime === ref.mime && prior.size === ref.size)
      image.data = prior.data
    } else {
      requireMedia(offset + ref.size <= packet.length)
      image.data = await verifiedData(packet.subarray(offset, offset + ref.size), ref)
      offset += ref.size
      seen.set(ref.sha256, { ...ref, data: image.data })
    }
  }
  requireMedia(offset === packet.length)
  if (method !== 'npgen') {
    requireMedia(file === undefined)
    if (method === 'result' && known) for (const [hash, entry] of seen) known.set(hash, entry)
    return body
  }
  requireMedia(body.kind === 'np-generator' && body.format === 1 && Number.isSafeInteger(file?.size) &&
    file.size > 0 && file.size <= mediaLimit)
  const bytes = utf8.encode(JSON.stringify(body) + '\n')
  requireMedia(bytes.length === file.size && await sha256(bytes) === file.sha256)
  return bytes
}
