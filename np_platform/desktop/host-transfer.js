import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { limits } from '../packages/project/index.js'
import { transferFiles, transferId, transferRoot } from './transfer-files.js'

const chunkSize = 48 * 1024
const warning = 'Передаются вся сборка, скрытый мир и Session Pack. Уже полученные данные нельзя отозвать.'
const messages = {
  offered: 'Владелец предложил передачу хоста. Игра продолжается.',
  preparing: 'Игра остановлена. Владелец готовит контрольную копию.',
  sending: 'Игра остановлена. Идёт передача и проверка копии.',
  committed: 'Передача хоста зафиксирована. Дождитесь нового приглашения.',
  uncertain: 'Результат передачи не подтверждён. Не запускайте стол. Вместе с другим участником сверьте контрольные копии.',
}

class TransferError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
    delete this.stack
  }
}

function fail(code, message) { throw new TransferError(code, message) }
const invalid = () => fail('INVALID', 'Проверьте параметры передачи хоста.')
const forbidden = () => fail('FORBIDDEN', 'У вас нет права на эту операцию.')
const unavailable = () => fail('UNAVAILABLE', 'Передача хоста недоступна на этом компьютере.')
const stale = () => fail('STALE', 'Предложение устарело или передача отменена. Договоритесь о новой передаче.')
const damaged = () => fail('DAMAGED', 'Контрольная копия не прошла проверку. Запросите новую передачу.')
const disk = () => fail('STORAGE', 'Проверьте место и права на запись в папку transfers в данных NP.')
const hex = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const size = n => Number.isSafeInteger(n) && n > 0 && n <= limits.fileBytes
const text = s => typeof s === 'string' && !!s.trim() && s.length <= 256 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(s)
const label = s => /\\|(?:^|[^\p{L}\p{N}])\//u.test(s) ? '…' : s
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const description = bytes => ({ size: bytes.length, checksum: digest(bytes) })

function fields(data, keys) {
  if (!data || ![null, Object.prototype].includes(Object.getPrototypeOf(data)) ||
      Object.keys(data).length !== keys.length || keys.some(k => !Object.hasOwn(data, k))) invalid()
}

// The receipt binds this attempt and the actual bytes, not just the two
// public checksums. Only an authenticated connection may carry the exchange.
function receipt(id, token, { buildId, revision }, { project, save }) {
  return createHash('sha256').update(JSON.stringify([id, token, buildId, revision, project.length, save.length]))
    .update(project).update(save).digest('hex')
}

function captured(capture) {
  let pair
  try { pair = capture() }
  catch { fail('FAILED', 'Не удалось создать контрольное сохранение. У владельца осталась исходная партия.') }
  if (!(pair?.project instanceof Uint8Array) || !(pair?.save instanceof Uint8Array)) damaged()
  if (!size(pair.project.length) || !size(pair.save.length))
    fail('LIMIT', 'Нужны два непустых файла до 48 МиБ каждый.')
  // Both formats are opaque. The two game controllers own packing and a
  // private trial restore (including party choices and any active excursion).
  return { project: Buffer.from(pair.project), save: Buffer.from(pair.save) }
}

function portion({ project, save }, start, end) {
  // A transport may consume or transfer the underlying ArrayBuffer. Return
  // exactly one independent piece, including the project/save boundary.
  const data = Buffer.alloc(end - start)
  if (start < project.length) project.copy(data, 0, start, Math.min(end, project.length))
  if (end > project.length)
    save.copy(data, Math.max(0, project.length - start), Math.max(0, start - project.length), end - project.length)
  return data
}

export function hostTransfer({ root, people, snapshot, capture, flush, notify, committed, timeoutMs = 120000 }) {
  const folder = transferRoot(root)
  const available = !!folder && [people, snapshot, capture, flush, committed].every(fn => typeof fn === 'function')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) invalid()
  let active, last, disposed = false, fixed = false

  function update() {
    try { notify?.() } catch { /* Status delivery cannot affect ownership. */ }
  }

  function cancel(row, message = 'Передача отменена. Исходная партия осталась у владельца.') {
    if (!row || row !== active || fixed) return
    active = undefined
    clearTimeout(row.timer)
    row.interrupt?.()
    if (row.offset) message += ' Уже переданные данные нельзя отозвать.'
    last = { id: row.id, from: row.from, to: row.to, message }
    if (!row.writing) discard(row)
    // The owner can cancel during the receiver's isolated trial restore.
    // Keep only enough to reject its one in-flight receipt conclusively.
    if (!row.writing && row.total && row.offset === row.total)
      last.refusal = { id: row.id, proof: row.proof, tokenHash: digest(row.token), sessionId: row.point.sessionId }
    if (!disposed) update()
  }

  function discard(row) {
    if (row.files && !row.files.discard() && last?.id === row.id) {
      last.message += ' Проверьте незавершённую копию в папке transfers в данных NP.'
      if (row.writing && !disposed) update()
    }
  }

  function extend(row) {
    clearTimeout(row.timer)
    row.expiresAt = Date.now() + timeoutMs
    row.timer = setTimeout(() => cancel(row, 'Время ожидания истекло. Партия осталась у владельца.'), timeoutMs)
    if (row.phase !== 'preparing') row.timer.unref()
  }

  function context() {
    const { sessionId, revision, buildId, title, version, gmId, hostId, stamp } = snapshot()
    if (![sessionId, buildId, title, version, gmId, hostId].every(text) || label(buildId) !== buildId || typeof stamp !== 'string' ||
        !Number.isSafeInteger(revision) || revision < 0) stale()
    const point = { sessionId, revision, buildId, title, version, gmId, hostId, stamp }
    const seats = new Map()
    for (const { id, name, gm, host, canHost } of people()) {
      if (!text(id) || label(id) !== id || !text(name) || seats.has(id) ||
          host !== (id === hostId) || gm !== (id === gmId)) stale()
      seats.set(id, { name, canHost })
    }
    if (!seats.has(hostId) || !seats.has(gmId)) stale()
    return { point, seats }
  }

  // A stale continuation can never finish, cancel or unfreeze a later offer.
  function current(row) {
    if (!row || row !== active || fixed || disposed) stale()
    try {
      const { point, seats } = context()
      if (row !== active || Date.now() >= row.expiresAt || Object.keys(point).some(k => row.point[k] !== point[k]) ||
          seats.get(row.from)?.name !== row.fromName || seats.get(row.to)?.name !== row.toName ||
          seats.get(row.to)?.canHost !== true) stale()
    } catch {
      cancel(row)
      stale()
    }
  }

  function status(userId) {
    if (active && !fixed) {
      try { current(active) } catch { /* Invalidated by a role or world change. */ }
    }
    const row = active
    if (!row) {
      if (!available || disposed) return { phase: 'idle', available: false, message: 'Передача хоста недоступна.' }
      return { phase: 'idle', ...(last && [last.from, last.to].includes(userId) && { message: last.message }) }
    }
    const { phase, id, from, to, fromName, toName, offset, total, expiresAt, point } = row
    const result = { phase, message: messages[phase] }
    if (disposed || userId !== from && userId !== to) return result
    if (phase === 'committed') result.message = userId === from
      ? 'Старый стол заблокирован. Контрольная копия осталась в папке transfers в данных NP.'
      : 'Прежний хост зафиксировал передачу. Перед запуском дождитесь подтверждения на своём компьютере.'
    return {
      ...result, id, from, to, fromName: label(fromName), toName: label(toName), warning,
      title: label(point.title), version: label(point.version), revision: point.revision,
      ...(fixed ? {} : { expiresAt }), ...(total && { sent: offset, size: total }),
    }
  }

  function offer(userId, data) {
    fields(data, ['to'])
    if (active) {
      try { current(active) } catch { /* The same owner can make a new offer. */ }
    }
    const { point, seats } = context()
    const from = point.hostId, { to } = data
    if (userId !== from) forbidden()
    if (active) fail('BUSY', 'Сначала завершите текущую передачу.')
    if (to === from || seats.get(to)?.canHost !== true)
      fail('UNAVAILABLE', 'Выберите другого участника в сети, который может открыть комнату на своём компьютере.')
    const id = randomUUID()
    active = { phase: 'offered', id, point, from, to, fromName: seats.get(from).name,
      toName: seats.get(to).name, offset: 0 }
    last = undefined
    extend(active)
    update()
    return { id }
  }

  async function accept(row) {
    if (row.phase !== 'offered') stale()
    row.phase = 'preparing'
    extend(row)
    update()
    try {
      current(row)
      const interrupted = new Promise(resolve => { row.interrupt = resolve })
      let flushed
      try { flushed = await Promise.race([flush(), interrupted]) }
      catch { fail('FLUSH', 'Не удалось завершить текущие записи. Партия осталась на прежнем столе.') }
      finally { delete row.interrupt }
      current(row)
      if (flushed === false) fail('FLUSH', 'Текущие записи не завершены. Передача отменена.')
      const pair = captured(capture)
      const { id, point: { buildId, revision } } = row
      const manifest = { format: 1, id, buildId, revision, project: description(pair.project), save: description(pair.save) }
      current(row)
      row.writing = true
      row.files = transferFiles(folder, id, false)
      await row.files.prepare(pair, manifest)
      current(row)
      // The final confirmation is not in the request. An echo of it, even
      // with the right ID and receipt, must never authorize the new table.
      const token = randomBytes(32).toString('hex'), confirmation = randomBytes(32).toString('hex')
      const proof = receipt(id, token, row.point, pair)
      Object.assign(row, { phase: 'sending', pair, token, proof, confirmation, total: pair.project.length + pair.save.length })
      extend(row)
      update()
      current(row)
      return { ...manifest, token, confirmationHash: digest(confirmation) }
    } catch (error) {
      cancel(row, error instanceof TransferError ? error.message :
        'Владельцу не удалось записать контрольную копию. Проверьте место и права на запись в папку transfers.')
      if (error instanceof TransferError) throw error
      disk()
    } finally {
      if (row !== active) discard(row)
      row.writing = false
    }
  }

  function chunk(row, { offset }) {
    if (offset !== row.offset || offset >= row.total) fail('ORDER', 'Запросите следующую порцию по порядку.')
    const end = Math.min(row.total, offset + chunkSize)
    const data = portion(row.pair, offset, end)
    row.offset = end
    extend(row)
    if (!offset || end === row.total) {
      update()
      current(row)
    }
    return { id: row.id, offset, data, done: end === row.total }
  }

  async function commit(row, proof) {
    if (row.offset !== row.total) fail('ORDER', 'Сначала получите весь комплект.')
    if (proof !== row.proof) damaged()
    row.writing = true
    try {
      await row.files.verify()
      current(row)
      // No await or application callback between authorization, durable
      // publication and the permanent fence on the old room.
      row.files.advance()
    } catch (error) {
      if (!row.files.published) {
        cancel(row, 'Владельцу не удалось зафиксировать копию. Исходная партия осталась на прежнем столе.')
        discard(row)
        // A correlated refusal is conclusive. A missing reply is not.
        return { id: row.id, committed: false, receipt: proof, code: error instanceof TransferError ? 'STALE' : 'STORAGE' }
      }
      row.phase = 'uncertain'
    } finally { row.writing = false }
    fixed = true
    clearTimeout(row.timer)
    const { confirmation } = row
    delete row.confirmation
    delete row.proof
    delete row.pair
    delete row.token
    delete row.files
    if (row.phase !== 'uncertain') {
      row.phase = 'committed'
      try { committed() }
      catch { update(); fail('UNCERTAIN', messages.uncertain) }
    }
    update()
    if (row.phase === 'uncertain') fail('UNCERTAIN', messages.uncertain)
    return { id: row.id, committed: true, receipt: proof, confirmation }
  }

  async function command(userId, op, data) {
    try {
      if (disposed || !available) unavailable()
      if (fixed) fail('COMMITTED', 'Старый стол заблокирован. Дождитесь нового приглашения.')
      if (op === 'offer') return offer(userId, data)
      const row = active
      current(row)
      if (userId !== row.to && !(op === 'cancel' && userId === row.from)) forbidden()
      if (data?.id !== row.id) stale()
      if (op === 'cancel' || op === 'accept') {
        fields(data, ['id'])
        if (op === 'accept') return await accept(row)
        cancel(row)
        return { id: row.id, cancelled: true }
      }
      if (op !== 'chunk' && op !== 'commit') invalid()
      fields(data, ['id', 'token', op === 'chunk' ? 'offset' : 'receipt'])
      if (row.phase !== 'sending' || row.writing || data.token !== row.token) stale()
      return op === 'chunk' ? chunk(row, data) : await commit(row, data.receipt)
    } catch (error) {
      const rejected = last?.refusal
      if (op === 'commit' && rejected && !disposed && !fixed && userId === last.to &&
          data?.id === rejected.id && data.receipt === rejected.proof && hex(data.token) &&
          digest(data.token) === rejected.tokenHash) {
        fields(data, ['id', 'token', 'receipt'])
        try {
          const { point, seats } = context()
          if (point.sessionId === rejected.sessionId && point.hostId === last.from && seats.has(userId)) {
            delete last.refusal
            return { id: rejected.id, committed: false, receipt: rejected.proof, code: 'STALE' }
          }
        } catch { stale() }
      }
      if (error instanceof TransferError) throw error
      fail('FAILED', 'Не удалось выполнить передачу хоста. Проверьте состояние комнаты.')
    }
  }

  return {
    status, command, frozen: () => fixed || !!active && active.phase !== 'offered',
    disconnect(id) {
      if (active && [active.from, active.to, active.point.gmId].includes(id))
        cancel(active, 'Участник отключился. Исходная партия осталась у владельца.')
    },
    clear() { cancel(active); last = undefined },
    dispose() { disposed = true; cancel(active); last = undefined },
  }
}

function header(reply, id) {
  const { format, buildId, revision, project, save, token, confirmationHash } = reply ?? {}
  if (format !== 1 || reply.id !== id || !hex(token) || !hex(confirmationHash) || !text(buildId) || label(buildId) !== buildId ||
      !Number.isSafeInteger(revision) || revision < 0 ||
      !size(project?.size) || !hex(project.checksum) || !size(save?.size) || !hex(save.checksum)) damaged()
  const info = file => ({ size: file.size, checksum: file.checksum })
  return { token, confirmationHash, manifest: { format, id, buildId, revision, project: info(project), save: info(save) } }
}

async function download(request, manifest, token, report) {
  const { id } = manifest
  const project = Buffer.alloc(manifest.project.size), save = Buffer.alloc(manifest.save.size)
  const total = project.length + save.length
  for (let offset = 0; offset < total;) {
    const piece = await request('chunk', { id, token, offset })
    const end = Math.min(total, offset + chunkSize)
    if (piece?.id !== id || piece.offset !== offset || piece.done !== (end === total) ||
        !(piece.data instanceof Uint8Array) || piece.data.byteLength !== end - offset) damaged()
    if (offset < project.length) project.set(piece.data.subarray(0, project.length - offset), offset)
    if (end > project.length)
      save.set(piece.data.subarray(Math.max(0, project.length - offset)), Math.max(0, offset - project.length))
    offset = end
    report('sending', offset)
  }
  if (digest(project) !== manifest.project.checksum || digest(save) !== manifest.save.checksum) damaged()
  return { project, save }
}

export async function receiveTransfer({ root, id, exchange, verify, progress }) {
  if (!transferId(id) || typeof exchange !== 'function' || typeof verify !== 'function') invalid()
  const folder = transferRoot(root)
  let files, uncertain = false, confirmed = false, size = 0, received = 0

  function report(phase, bytes = received) {
    received = bytes
    try { progress?.({ id, phase, received, size }) } catch { /* No effect on the protocol. */ }
  }

  async function request(op, data) {
    try {
      const result = await exchange(op, data)
      if (result?.ok === false) stale()
      return result
    } catch (error) {
      if (error instanceof TransferError) throw error
      fail('DISCONNECTED', 'Нет ответа владельца. Проверьте соединение и запросите новое предложение.')
    }
  }

  try {
    // Reserve a new private destination before accepting. Another attempt,
    // even one using the same offer ID, cannot replace a prior receipt.
    if (!folder) unavailable()
    files = transferFiles(folder, id, true)
    report('preparing')
    const { token, confirmationHash, manifest } = header(await request('accept', { id }), id)
    size = manifest.project.size + manifest.save.size
    const pair = await download(request, manifest, token, report)
    report('verifying')
    await files.prepare(pair, manifest)
    try {
      const outcome = await verify({ project: Buffer.from(pair.project), save: Buffer.from(pair.save) })
      if (outcome === false || outcome?.ok === false) damaged()
    } catch {
      fail('VERIFY', 'Не удалось восстановить партию или подготовить новую комнату. Передача отменена.')
    }
    await files.verify()
    const proof = receipt(id, token, manifest, pair)
    // Persist uncertainty BEFORE making the only request that could fence
    // the old room. No timeout, reconnect or retry implies success.
    files.advance()
    report('committing')
    uncertain = true
    const answer = await request('commit', { id, token, receipt: proof })
    if (answer?.id !== id || answer.receipt !== proof) damaged()
    if (answer.committed === false && answer.confirmation === undefined && ['STALE', 'STORAGE'].includes(answer.code)) {
      uncertain = false
      if (answer.code === 'STORAGE') fail('STORAGE', 'Владелец не смог зафиксировать копию. Исходная партия осталась у него.')
      stale()
    }
    if (answer.committed !== true || !hex(answer.confirmation) || digest(answer.confirmation) !== confirmationHash) damaged()
    confirmed = true
    await files.verify()
    files.advance()
    report('committed')
    return pair
  } catch (error) {
    if (uncertain) {
      report('uncertain')
      if (confirmed) fail('UNCERTAIN', 'Прежний хост подтвердил передачу, но локальная проверка не завершена. Не запускайте стол. Сверьте обе копии в папках transfers.')
      fail('UNCERTAIN', messages.uncertain + ' Копия оставлена в папке transfers в данных NP.')
    }
    const removed = !files || files.discard()
    if (files || error?.code !== 'EEXIST') {
      try { await exchange('cancel', { id }) } catch { /* The host also cancels on disconnect or expiry. */ }
    }
    report('cancelled')
    if (!removed) fail('CLEANUP', 'Передача отменена. Проверьте незавершённую копию в папке transfers в данных NP.')
    if (error instanceof TransferError) throw error
    disk()
  }
}
