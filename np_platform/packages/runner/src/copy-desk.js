import { createHash, randomUUID } from 'node:crypto'

const MiB = 1024 * 1024
const chunkSize = 48 * 1024
const limits = { file: 48 * MiB, total: 128 * MiB, previews: 4, offers: 72, streams: 8, history: 100 }
const extensions = { project: '.npprj', save: '.npsave', pack: '.nppack' }
const warnings = {
  project: 'Получатель увидит правила, ресурсы и секреты автора. Текущее состояние партии в проект не входит.',
  save: 'Сохранение раскрывает скрытые данные мира, журнал и весь встроенный Session Pack. Для загрузки нужна точная сборка проекта. При постоянном доступе можно получать новые сохранения со всеми последующими правками.',
  pack: 'Проверьте выбранные правки и необходимые ресурсы на наличие секретов. Журнал и текущее состояние мира в пакет не входят. Постоянный доступ охватывает и будущие значения выбранных правок.',
}

class CopyError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
    // У прикладной ошибки на границе с клиентом нет пути к исходнику.
    delete this.stack
  }
}

const fail = (code, message) => { throw new CopyError(code, message) }
const invalid = () => fail('INVALID', 'Проверьте параметры выдачи копии.')
const unavailable = () => fail('UNAVAILABLE', 'Запрос или передача уже недоступны. Обновите список.')
const stale = () => fail('STALE', 'Подтверждение устарело. Откройте предпросмотр заново.')
const forbidden = () => fail('FORBIDDEN', 'У вас нет права на эту операцию.')
const failed = () => fail('FAILED', 'Не удалось подготовить копию. Проверьте материал и выбранные правки.')
const full = () => fail('LIMIT', 'Достигнут предел выдачи копий. Завершите или отзовите другую передачу.')
const text = (value, max = 256) => typeof value === 'string' && value.length <= max && !!value.trim() &&
  !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)

function fields(data, allowed) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(data)) ||
      Object.keys(data).some(k => !allowed.includes(k))) invalid()
}

function list(values, reject) {
  if (!Array.isArray(values) || values.length > 512) reject()
  for (const value of values) if (!text(value, 1024)) reject()
  if (Buffer.byteLength(JSON.stringify(values)) > 65536) reject()
  return [...values]
}

function material({ kind, keys }, canSelect) {
  if (typeof kind !== 'string' || !Object.hasOwn(extensions, kind)) invalid()
  if (keys === undefined) return { kind }
  if (!canSelect) forbidden()
  if (kind !== 'pack') invalid()
  const selected = list(keys, invalid)
  if (!selected.length || new Set(selected).size !== selected.length) invalid()
  return { kind, keys: selected }
}

function fileName(name, kind) {
  const suffix = extensions[kind]
  return text(name, 255) && name.trim() === name && name.toLowerCase().endsWith(suffix) &&
    !!name.slice(0, -suffix.length).replace(/[. ]/g, '') && !/[<>:"/\\|?*\p{Cf}]/u.test(name) &&
    !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *\./iu.test(name)
}

function preparedFile(file, { kind, keys }) {
  const { bytes, name, items: labels = keys ?? [] } = file ?? {}
  if (!Buffer.isBuffer(bytes) || !bytes.length || !fileName(name, kind)) failed()
  if (bytes.length > limits.file) fail('LIMIT', 'Размер копии превышает 48 МиБ.')
  const items = list(labels, failed)
  if (kind === 'pack' && (!items.length || keys && keys.length !== items.length)) failed()
  return { bytes, name, items }
}

const sameRoom = (a, b) => a.sessionId === b.sessionId && a.buildId === b.buildId &&
  a.hostId === b.hostId && a.gmId === b.gmId && a.version === b.version && a.title === b.title
const current = (row, now) => row.revision === now.revision && row.stamp === now.stamp
const selection = row => row.keys ? { keys: [...row.keys] } : {}
const empty = () => ({ requests: [], offers: [], history: [] })

// Списки полей явные. В частности, token видит только вызвавший begin,
// а закрытые названия правок не попадают даже в статус получателя.
function summary(row, owner) {
  const { id, to, toName, kind, name, size, title, version, revision } = row
  return { id, to, toName, kind, name, size, title, version, revision,
    ...(owner && { buildId: row.buildId, items: [...row.items], ...selection(row) }) }
}

export function copyDesk({ produce, people, snapshot, notify = () => {} }) {
  const requests = new Map(), previews = new Map(), offers = new Map(), history = []
  let last, disposed = false, dirty = false, generation = 0

  function flush() {
    if (!dirty) return
    dirty = false
    // Уведомление не может отменить уже выданную порцию или вернуть право.
    try { notify() } catch {}
  }

  function log(row, result, by, byName) {
    const { to, toName, kind, revision, persistent = false } = row
    history.unshift({ at: Date.now(), by, byName, to, toName, kind, result, revision, persistent })
    if (history.length > limits.history) history.pop()
    dirty = true
  }

  function removeRequest(id) {
    requests.delete(id)
    for (const row of previews.values()) if (row.requestId === id) previews.delete(row.id)
  }

  function invalidate(result, target) {
    generation++
    for (const entries of [requests, previews, offers]) {
      for (const row of entries.values()) {
        if (target !== undefined && row.to !== target) continue
        entries.delete(row.id)
        if (entries !== previews) {
          if (result === 'cleared') log(row, result, last.hostId, last.hostName)
          else log(row, result, row.to, row.toName)
        }
      }
    }
  }

  // Дополнительная сверка при каждой порции. Номер места владельца берём
  // из комнаты, поскольку при передаче роли он может смениться с «gm» на UUID.
  function context() {
    if (disposed) unavailable()
    let now, members
    try {
      const { sessionId, revision, buildId, title, version, gmId, hostId, stamp } = snapshot()
      if (![sessionId, buildId, title, version, gmId, hostId].every(v => text(v)) ||
          !Number.isSafeInteger(revision) || revision < 0 || typeof stamp !== 'string') unavailable()
      now = { sessionId, revision, buildId, title, version, gmId, hostId, stamp }
      members = new Map()
      for (const { id, name } of people()) {
        if (!text(id) || !text(name) || members.has(id)) unavailable()
        members.set(id, name)
      }
      if (!members.has(hostId) || !members.has(gmId)) unavailable()
      now.hostName = members.get(hostId)
    } catch {
      invalidate('cleared')
      unavailable()
    }
    if (last && (!sameRoom(last, now) || now.revision < last.revision)) {
      invalidate('cleared')
      if (last.hostId !== now.hostId) history.length = 0
    }
    last = now
    for (const rows of [requests, previews, offers]) {
      for (const row of rows.values()) {
        if (members.get(row.to) !== row.toName) invalidate('disconnected', row.to)
        else if (rows === previews && !current(row, now)) previews.delete(row.id)
      }
    }
    return { now, members }
  }

  function status(userId) {
    const result = empty()
    if (disposed) return result
    try {
      const { now, members } = context()
      if (!members.has(userId)) return result
      const owner = userId === now.hostId
      for (const row of requests.values()) {
        if (owner || row.to === userId) result.requests.push({
          id: row.id, from: row.to, fromName: row.toName, kind: row.kind, at: row.at,
          ...(owner && selection(row)),
        })
      }
      for (const row of offers.values()) {
        if (owner || row.to === userId) result.offers.push({
          ...summary(row, owner), at: row.at, persistent: row.persistent, active: !!row.stream,
        })
      }
      if (owner) result.history = history.map(entry => ({ ...entry }))
      return result
    } catch { return empty() }
    finally { flush() }
  }

  // Предпросмотр можно повторить. Подтверждённый снимок ради новой
  // выдачи не вытесняем. У потока и предложения один и тот же буфер.
  function reserve(size, replacing) {
    let used = size
    for (const row of offers.values()) if (row !== replacing) used += row.size
    if (used > limits.total) full()
    for (const row of previews.values()) used += row.size
    for (const row of previews.values()) {
      if (used <= limits.total && (replacing || previews.size < limits.previews)) break
      previews.delete(row.id)
      used -= row.size
    }
  }

  function generate(row, now) {
    const before = generation
    let file
    try { file = preparedFile(produce({ kind: row.kind, ...selection(row) }), row) }
    catch (error) {
      if (row.persistent) log(row, 'failed', row.to, row.toName)
      else log(row, 'failed', now.hostId, now.hostName)
      if (error instanceof CopyError) throw error
      failed()
    }
    const after = context()
    if (before !== generation || !current(now, after.now) || after.members.get(row.to) !== row.toName ||
        row.persistent && offers.get(row.id) !== row) stale()
    // Выделяем память только после проверки бюджета. Упаковщик может
    // повторно использовать или изменить собственный буфер после возврата.
    reserve(file.bytes.length, row.persistent ? row : null)
    const bytes = Buffer.from(file.bytes)
    return { bytes, name: file.name, items: file.items, size: bytes.length,
      checksum: createHash('sha256').update(bytes).digest('hex'), revision: now.revision, stamp: now.stamp }
  }

  function run(userId, op, data) {
    const { now, members } = context()
    const userName = members.get(userId), owner = userId === now.hostId
    if (!userName) forbidden()
    if (op === 'request') {
      if (owner) forbidden()
      fields(data, ['kind', 'keys'])
      const chosen = material(data, userId === now.gmId)
      for (const row of requests.values()) {
        if (row.to === userId && row.kind === chosen.kind)
          fail('INVALID', 'Запрос на этот материал уже отправлен.')
      }
      if (requests.size >= limits.offers) full()
      const row = { ...chosen, id: randomUUID(), at: Date.now(), to: userId, toName: userName, revision: now.revision }
      requests.set(row.id, row)
      log(row, 'requested', userId, userName)
      return { id: row.id }
    }
    if (op === 'preview') {
      if (!owner) forbidden()
      fields(data, ['to', 'kind', 'keys', 'requestId'])
      const { to, requestId } = data, toName = members.get(to)
      if (!toName || to === userId) unavailable()
      const chosen = material(data, true)
      if (requestId !== undefined) {
        const request = requests.get(requestId)
        if (!request || request.to !== to || request.kind !== chosen.kind) unavailable()
        if (request.keys) {
          if (chosen.keys && (chosen.keys.length !== request.keys.length ||
              chosen.keys.some(key => !request.keys.includes(key)))) invalid()
          chosen.keys = [...request.keys]
        }
      }
      const row = { ...chosen, id: randomUUID(), to, toName, requestId,
        title: now.title, version: now.version, buildId: now.buildId, revision: now.revision }
      Object.assign(row, generate(row, now))
      previews.set(row.id, row)
      return { ...summary(row, true), ...(requestId && { requestId }), warning: warnings[row.kind] }
    }
    if (op === 'grant') {
      if (!owner) forbidden()
      fields(data, ['id', 'persistent'])
      const { id, persistent = false } = data
      if (typeof persistent !== 'boolean') invalid()
      const row = previews.get(id)
      if (!row || row.requestId && !requests.has(row.requestId)) stale()
      if (persistent && row.kind === 'pack' && !row.keys)
        fail('INVALID', 'Для постоянной выдачи пакета выберите конкретные правки.')
      if (offers.size >= limits.offers) full()
      previews.delete(id)
      if (row.requestId) removeRequest(row.requestId)
      const offer = { ...row, id: randomUUID(), persistent, at: Date.now() }
      offers.set(offer.id, offer)
      log(offer, 'granted', userId, userName)
      return { id: offer.id }
    }
    if (op === 'decline' || op === 'revoke') {
      fields(data, ['id'])
      if (op === 'revoke' && !owner) forbidden()
      const request = owner && op === 'decline'
      const row = (request ? requests : offers).get(data.id)
      if (!row || !owner && row.to !== userId) unavailable()
      if (request) removeRequest(row.id)
      else offers.delete(row.id)
      log(row, op === 'revoke' ? 'revoked' : 'declined', userId, userName)
      return { ok: true }
    }
    if (op === 'begin') {
      fields(data, ['id'])
      const row = offers.get(data.id)
      if (!row || row.to !== userId) unavailable()
      const streams = [...offers.values()].filter(o => o.stream)
      if (streams.some(o => o.to === userId)) fail('BUSY', 'Сначала завершите текущую передачу.')
      if (streams.length >= limits.streams) full()
      // Новое состояние разрешено только для постоянной выдачи, только
      // при явном начале и с исходным набором ключей. Начатый поток неизменен.
      if (row.persistent && row.kind !== 'project' && !current(row, now))
        Object.assign(row, generate(row, now))
      row.stream = { token: randomUUID(), offset: 0 }
      log(row, 'started', userId, userName)
      return { token: row.stream.token, name: row.name, size: row.size, checksum: row.checksum }
    }
    if (op !== 'chunk' && op !== 'cancel') invalid()
    fields(data, op === 'chunk' ? ['token', 'offset'] : ['token'])
    const row = [...offers.values()].find(o => o.to === userId && o.stream && o.stream.token === data.token)
    if (!row) unavailable()
    let result = { ok: true }
    if (op === 'chunk') {
      const { offset } = row.stream
      if (data.offset !== offset) fail('ORDER', 'Запросите следующую порцию по порядку.')
      const end = Math.min(row.size, offset + chunkSize)
      result = { data: Buffer.from(row.bytes.subarray(offset, end)), done: end === row.size }
      row.stream.offset = end
      if (!result.done) return result
    }
    delete row.stream
    if (!row.persistent) offers.delete(row.id)
    log(row, op === 'chunk' ? 'sent' : 'cancelled', userId, userName)
    return result
  }

  return {
    status,
    command(userId, op, data) {
      try { return run(userId, op, data) }
      catch (error) {
        if (error instanceof CopyError) throw error
        failed()
      }
      finally { flush() }
    },
    disconnect(id) {
      if (id === undefined) return
      invalidate('disconnected', id === last?.hostId || id === last?.gmId ? undefined : id)
      flush()
    },
    clear() {
      invalidate('cleared')
      flush()
    },
    dispose() {
      disposed = true
      requests.clear()
      previews.clear()
      offers.clear()
      history.length = 0
      last = undefined
      dirty = false
    },
  }
}
