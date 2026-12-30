import { randomUUID } from 'node:crypto'
import { chunkSize, expired, paused } from './exchange.js'

// Одна незавершённая передача у действующего ведущего. В памяти только
// уже полученные блоки. Файлы не распаковываем и не пишем на диск.
export const uploadVersion = 1
export const uploadLimit = 161 * 1024 * 1024
const idle = 120000
const deny = (message, code = 'INVALID') => { throw Object.assign(Error(message), { expose: true, code }) }
const invalid = () => deny('Проверьте имя и размер передаваемого файла.')
const unavailable = () => deny('Загрузка прервана. Выберите файл заново.', 'EXPIRED')

export function createUploads(frozen) {
  let slot, timer
  function cancel(id) {
    if (id !== undefined && slot?.owner !== id) return
    clearTimeout(timer)
    slot = timer = undefined
  }

  function authorize(seat) {
    if (!seat?.gm) deny('Загружать файлы может только ведущий.', 'FORBIDDEN')
    if (frozen()) deny(paused().message, 'PAUSED')
  }

  function check(seat, id) {
    authorize(seat)
    if (!slot || slot.id !== id || slot.owner !== seat.id) unavailable()
    if (slot.sessionId !== seat.sessionId) throw expired()
  }

  function take(seat, id, purpose) {
    check(seat, id)
    if (slot.purpose !== purpose || slot.offset !== slot.size) unavailable()
    const { name, mime, chunks, size } = slot
    cancel()
    return { name, mime, data: chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size) }
  }

  function exchange(seat, op, payload) {
    authorize(seat)
    if (op === 'upload.begin') {
      const { name, mime = '', purpose, size } = payload
      if (!['music', 'import'].includes(purpose) ||
          typeof name !== 'string' || !name.trim() || name.length > 255 ||
          /[\\/:|\p{Cc}\p{Cf}]/u.test(name) || name === '.' || name === '..' ||
          typeof mime !== 'string' || mime.length > 127 || /[^\x20-\x7e]/.test(mime) ||
          !Number.isSafeInteger(size) || size <= 0) invalid()
      if (size > uploadLimit) deny('Размер файла превышает 161 МиБ.', 'LIMIT')
      if (slot) deny('Дождитесь завершения загрузки или отмените её.', 'BUSY')
      slot = { id: randomUUID(), sessionId: seat.sessionId, owner: seat.id,
        name, mime, purpose, size, offset: 0, chunks: [] }
      timer = setTimeout(cancel, idle)
      timer.unref()
      return { id: slot.id, chunkSize }
    }
    check(seat, payload.id)
    if (op === 'upload.cancel') {
      cancel()
      return { ok: true }
    }
    if (op !== 'upload.chunk') invalid()
    const { offset, data } = payload
    if (offset !== slot.offset || !Buffer.isBuffer(data) ||
        data.length !== Math.min(chunkSize, slot.size - offset) || !data.length)
      deny('Нарушен порядок или размер частей файла. Загрузите файл заново.')
    // exchangeRequest уже отделил блок от исходного буфера.
    slot.chunks.push(data)
    slot.offset += data.length
    timer.refresh()
    return { offset: slot.offset }
  }

  return { exchange, take, cancel }
}
