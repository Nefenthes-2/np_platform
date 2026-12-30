import { pictureIds } from '../packages/runner/src/picture-ids.js'
import { checkRef, mediaLimit, sha256, verifiedData, viewerScope } from './media.js'

// Only exact, uncompressed bodies from the local binary protocol. Fetch must
// finish the announced body before we make a file or a data URL available.
export async function mediaBytes(response, mime, ref) {
  const size = Number(response.headers.get('Content-Length'))
  const digest = response.headers.get('X-NP-SHA256')
  if (response.headers.get('Content-Type') !== mime || response.headers.has('Content-Encoding') ||
      !Number.isSafeInteger(size) || size <= 0 || size > mediaLimit || !/^[a-f0-9]{64}$/.test(digest) ||
      (ref && (ref.size !== size || ref.sha256 !== digest))) {
    await response.body?.cancel()
    throw Error('Неверные параметры передачи изображений.')
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  // An individual image is hashed by verifiedData immediately before caching.
  if (bytes.length !== size || (!ref && await sha256(bytes) !== digest))
    throw Error('Данные изображения изменились при передаче.')
  return bytes
}

function visibleRefs({ view, portraits }) {
  const known = pictureIds(view)
  const refs = new Map(), hashes = new Map()
  let total = 0
  for (const [id, ref] of Object.entries(portraits)) {
    checkRef(ref)
    if (!known.has(id) || refs.size >= 512) throw Error('Неизвестное изображение стола.')
    const prior = hashes.get(ref.sha256)
    if (prior ? prior.mime !== ref.mime || prior.size !== ref.size : (total += ref.size) > 24 * 1024 * 1024)
      throw Error('Неверный список изображений стола.')
    refs.set(id, ref)
    hashes.set(ref.sha256, ref)
  }
  return refs
}

// The cache retains verified content, never a grant or an old ID. A new frame
// rebuilds the public dictionary exclusively from the current visible set.
export function imageLoader({ read, update, report }) {
  const cache = new Map()
  let scope, active, used = 0

  function clear() {
    active?.abort()
    active = scope = undefined
    used = 0
    cache.clear()
  }

  function remember({ sha256: key, mime, size }, url) {
    if (cache.has(key)) {
      used -= cache.get(key).url.length
      cache.delete(key)
    }
    // At most 24 MiB of image bytes, including conversion and URL prefixes.
    while (cache.size >= 512 || used + url.length > 32 * 1024 * 1024 + 65536) {
      const oldest = cache.keys().next().value
      used -= cache.get(oldest).url.length
      cache.delete(oldest)
    }
    cache.set(key, { mime, size, url })
    used += url.length
  }

  function show(status, art) {
    const next = viewerScope(status)
    if (scope !== next) clear()
    scope = next
    active?.abort()
    const batch = active = new AbortController()
    const refs = visibleRefs(status)
    const ready = new Map(), missing = new Map()
    for (const [id, ref] of refs) {
      const key = ref.sha256
      const cached = cache.get(key)
      if (cached && cached.mime === ref.mime && cached.size === ref.size) {
        remember(ref, cached.url)
        ready.set(key, cached.url)
      } else if (!missing.has(key)) missing.set(key, { id, ref })
    }
    const portraits = () => Object.fromEntries([...refs].filter(([, ref]) => ready.has(ref.sha256))
      .map(([id, ref]) => [id, ready.get(ref.sha256)]))
    const queue = missing.values()
    let problem
    async function fetchPicture(id, ref) {
      const query = { id, sha256: ref.sha256, sessionId: status.view.sessionId, art }
      try {
        return await read(query, ref, batch.signal)
      } catch (error) {
        // A grant can be revoked after HTTP 200. Chromium then rejects the
        // truncated body with TypeError. Recheck that exact read once. Never
        // follow an ID to a new grant or retry a refusal or a hash failure.
        if (batch.signal.aborted || !(error instanceof TypeError)) throw error
        return read(query, ref, batch.signal)
      }
    }
    async function worker() {
      for (const { id, ref } of queue) {
        if (batch.signal.aborted) return
        try {
          const bytes = await fetchPicture(id, ref)
          if (batch.signal.aborted) return
          const data = await verifiedData(bytes, ref)
          if (batch.signal.aborted) return
          const url = 'data:' + ref.mime + ';base64,' + data
          remember(ref, url)
          ready.set(ref.sha256, url)
        } catch (error) {
          if (error.status === 410) batch.abort()
          if (!batch.signal.aborted)
            problem ??= error instanceof TypeError ? Error('Не удалось прочитать изображение.') : error
        }
      }
    }
    // Limit parallel connections so that long polling and commands can
    // continue. Never wait for images in the poll or replay an action.
    if (missing.size) void Promise.all([worker(), worker()]).then(() => {
      if (batch.signal.aborted) return
      update(art, portraits())
      if (problem) report(problem)
    })
    return portraits()
  }

  // Pin references only for the duration of a catalog transaction. Nothing is
  // added to the live cache until the bridge has rechecked the current role.
  function inventory() {
    return new Map([...cache].map(([key, { size, mime, url }]) =>
      [key, { size, mime, data: url.slice(url.indexOf(',') + 1) }]))
  }
  function commit(inventory) {
    for (const [sha256, ref] of inventory)
      if (!cache.has(sha256)) remember({ ...ref, sha256 }, 'data:' + ref.mime + ';base64,' + ref.data)
  }
  return { show, clear, inventory, commit }
}
