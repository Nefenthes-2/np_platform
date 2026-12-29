import { randomUUID } from 'node:crypto'
import { validHex } from './channel.js'
import { describePicture, pictureCache, pictureIds, pictureKey, pictureLimits, pictureMime, portraitSet } from './pictures.js'

function requireImage(ok) {
  if (!ok) throw Error('Некорректное изображение комнаты.')
}

function readRefs(raw, visible) {
  requireImage(raw && typeof raw === 'object' && !Array.isArray(raw))
  const refs = new Map(), unique = new Map()
  let total = 0
  for (const [id, ref] of Object.entries(raw)) {
    requireImage(refs.size < pictureLimits.count && visible.has(id) && pictureMime(ref?.mime) &&
      validHex(ref.sha256) && Number.isInteger(ref.size) && ref.size > 0 && ref.size <= pictureLimits.file)
    const prior = unique.get(ref.sha256)
    if (prior) requireImage(prior.mime === ref.mime && prior.size === ref.size)
    else {
      unique.set(ref.sha256, ref)
      total += ref.size
      requireImage(total <= pictureLimits.total)
    }
    refs.set(id, { mime: ref.mime, size: ref.size, sha256: ref.sha256 })
  }
  return refs
}

// Кэш живёт только на одном подключении в одной игровой сессии. Внешний
// словарь строится заново по явным разрешённым ссылкам, включая совпадающие
// картинки разных объектов. Сам хеш не создаёт право на показ.
export function pictureReader(send, timeout = () => {}, timeoutMs = 25000) {
  const cache = pictureCache()
  const declined = new Set()
  let session, refs = new Map(), active
  let ready, resolveReady, deadline

  function settle() {
    clearTimeout(deadline)
    resolveReady?.()
    ready = resolveReady = deadline = undefined
  }

  // Не удерживаем подтверждение уже выполненного действия бесконечно,
  // если соединение живо, но выдача изображений перестала продвигаться.
  function whenReady() {
    if (!active || ready) return ready
    ready = new Promise(resolve => { resolveReady = resolve })
    return ready
  }

  function expire() {
    // Живые ping не должны оставлять клиента в вечном ожидании.
    for (const [id, ref] of refs) if (!cache.get(ref)) declined.add(id)
    active = undefined
    settle()
    timeout()
  }

  function clear() {
    settle()
    cache.clear()
    refs.clear()
    declined.clear()
    session = active = undefined
  }

  function verified(ref, data) {
    requireImage(Buffer.isBuffer(data))
    const actual = describePicture(ref.mime, data)
    requireImage(actual && actual.size === ref.size && actual.sha256 === ref.sha256)
    cache.put(ref, data)
  }

  function portraits() {
    const result = []
    let missing
    for (const [id, ref] of refs) {
      const url = cache.get(ref)
      if (url) result.push([id, url, ref])
      else if (!declined.has(id)) missing ??= { id, ref }
    }
    if (!active && missing) {
      const { id, ref } = missing
      const rpc = randomUUID()
      active = { id, rpc, ref, offset: 0, parts: [] }
      requireImage(send({ type: 'picture', rpc, sessionId: session, id, sha256: ref.sha256 }))
      clearTimeout(deadline)
      deadline = setTimeout(expire, timeoutMs).unref()
    }
    if (!active) settle()
    return portraitSet(result)
  }

  function frame(view, { pictureRefs, pictureData, data }) {
    if (session !== view.sessionId) {
      clear()
      session = view.sessionId
      requireImage(pictureRefs !== undefined)
    }
    const visible = pictureIds(view)
    if (pictureRefs !== undefined) {
      refs = readRefs(pictureRefs, visible)
      declined.clear()
    } else {
      for (const id of refs.keys()) requireImage(visible.has(id))
    }
    if (active) {
      const now = refs.get(active.id)
      if (!now || pictureKey(now) !== pictureKey(active.ref)) active = undefined
    }
    if (pictureData !== undefined || data !== undefined) {
      requireImage(pictureRefs && Array.isArray(pictureData) && pictureData.length &&
        pictureData.length <= refs.size && Buffer.isBuffer(data) && data.length <= pictureLimits.inline)
      const byHash = new Map(Array.from(refs.values(), ref => [ref.sha256, ref]))
      let start = 0
      for (const sha256 of pictureData) {
        const ref = byHash.get(sha256)
        requireImage(ref && start + ref.size <= data.length)
        byHash.delete(sha256)
        verified(ref, data.subarray(start, start + ref.size))
        start += ref.size
      }
      requireImage(start === data.length)
    }
    return portraits()
  }

  function receive(msg) {
    // Ответ на уже отменённый запрос не дополняет новое изображение,
    // даже если у картинок или игровых ревизий совпадают номера.
    if (!active || active.rpc !== msg.rpc) return
    if (msg.ok === false) {
      declined.add(active.id)
      active = undefined
      return portraits()
    }
    const length = active.ref.size
    requireImage(msg.ok === true && msg.sessionId === session && active.offset === msg.offset &&
      Buffer.isBuffer(msg.data) && msg.data.length === Math.min(pictureLimits.chunk, length - active.offset))
    deadline?.refresh()
    active.parts.push(msg.data)
    active.offset += msg.data.length
    if (active.offset < length) return
    verified(active.ref, Buffer.concat(active.parts, length))
    active = undefined
    return portraits()
  }

  return { frame, receive, clear, whenReady, get pending() { return !!active } }
}
