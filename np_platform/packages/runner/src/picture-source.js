import { encodedLength, pictureId, pictureKey, pictureLimits } from './pictures.js'

// Большая картинка может быть открыта нескольким игрокам одновременно.
// В памяти на соединение держим только одну двоичную порцию исходника.
// При строковом локальном адаптере начало порции кратно трём байтам.
function block(data, offset, end) {
  if (Buffer.isBuffer(data)) return data.subarray(offset, end)
  return Buffer.from(data.slice(encodedLength(offset), encodedLength(end)), 'base64')
}

// Один источник на TLS-соединение. Ссылки действительны только для последней
// проекции этого участника. Доступ к изображению проверяется заново по ID.
export function pictureSource({ enabled, catalog, viewOf, send, socket, budget }) {
  const offered = new Set()
  let session, refs = new Map(), active

  function cancel() {
    if (!active) return
    clearImmediate(active.next)
    socket.off('drain', pump)
    active = undefined
  }

  function clear() {
    cancel()
    session = undefined
    refs.clear()
    offered.clear()
  }

  function frame(view) {
    // Старый клиент продолжает играть без медиа. Не читаем даже каталог.
    if (!enabled) return { portraits: {} }
    const switching = session !== view.sessionId
    if (switching) clear()
    session = view.sessionId
    const pictures = catalog.project(view)
    const next = new Map(), inline = new Map()
    let changed = switching || refs.size !== pictures.size, space = pictureLimits.inline
    for (const [id, { ref, data }] of pictures) {
      next.set(id, ref)
      const prior = refs.get(id)
      if (prior && pictureKey(prior) === pictureKey(ref)) continue
      changed = true
      if (ref.size <= space && !offered.has(ref.sha256)) {
        inline.set(ref.sha256, block(data, 0, ref.size))
        space -= ref.size
        offered.add(ref.sha256)
        if (offered.size > pictureLimits.count) offered.delete(offered.keys().next().value)
      }
    }
    refs = next
    if (active) {
      const ref = refs.get(active.id)
      if (!ref || pictureKey(ref) !== active.key) cancel()
    }
    if (!changed) return {}
    return { pictureRefs: Object.fromEntries(refs),
      ...(inline.size && { pictureData: [...inline.keys()], data: Buffer.concat([...inline.values()]) }) }
  }

  function pump() {
    if (!active) return
    if (socket.destroyed || !socket.writable) return cancel()
    if (socket.writableNeedDrain) return void socket.once('drain', pump)
    // Новый кадр отменяет выдачу до следующего фрагмента, если пропали
    // полномочия, ID, карта, сессия или изменилось содержимое объекта.
    const { rpc, data, offset, size } = active
    const end = Math.min(offset + pictureLimits.chunk, size)
    const part = block(data, offset, end)
    if (send({ type: 'picture', rpc, ok: true, sessionId: session, offset, data: part }) === false) return cancel()
    active.offset = end
    if (end === size) return cancel()
    active.next = setImmediate(pump)
  }

  function request({ rpc, sessionId, id, sha256 }) {
    if (typeof rpc !== 'string' || !rpc || rpc.length > 64) return socket.destroy()
    const deny = () => send({ type: 'picture', rpc, ok: false })
    if (!enabled || active || sessionId !== session || !pictureId(id) ||
        typeof sha256 !== 'string' || refs.get(id)?.sha256 !== sha256) return deny()
    if (!budget(Math.max(65536, refs.get(id).size))) return deny()
    const view = viewOf()
    if (view.sessionId !== sessionId) return deny()
    const picture = catalog.project(view, id).get(id)
    const key = pictureKey(refs.get(id))
    if (!picture || pictureKey(picture.ref) !== key) return deny()
    active = { rpc, id, key, offset: 0, data: picture.data, size: picture.ref.size }
    pump()
  }

  return { frame, request, clear }
}
