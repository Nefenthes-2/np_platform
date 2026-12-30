import { mediaText } from './channel.js'

// Возможности этого транспорта согласуются независимо от версии Engine.
export const exchangeVersion = 1
export const chunkSize = 48 * 1024
const portions = new Set(['copy.chunk', 'move.chunk', 'report.chunk', 'music.chunk'])
const isRecord = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value))
const metaLimit = 12 * 1024 * 1024

function failure(code, message) {
  return Object.assign(Error(message), { code, expose: true })
}
const invalid = () => failure('INVALID', 'Проверьте название операции и параметры обмена.')
const corrupt = () => failure('INVALID', 'Получены некорректные данные обмена.')
const limited = () => failure('LIMIT', 'Слишком много запросов обмена. Дождитесь ответа и повторите.')
export const expired = () => failure('SESSION', 'Стол изменился. Откройте окно обмена заново.')
export const unavailable = () => failure('UNAVAILABLE', 'Обмен недоступен. Обновите NP Runner у хоста и игрока.')
export const paused = () => ({ ok: false, code: 'PAUSED',
  message: 'Идёт передача хоста. Игровые команды временно приостановлены.' })

// Проверяем дерево до JSON.stringify, чтобы вложенный Buffer не превратился
// в массив чисел. Вход и выход локального вызова имеют те же границы, что RPC.
function copyJSON(value, limit, error) {
  let left = limit
  function visit(item, depth) {
    if (depth > 48 || --left < 0) throw error()
    if (item == null || typeof item === 'boolean' || Number.isFinite(item)) return
    if (typeof item === 'string') {
      left -= item.length
      if (left < 0) throw error()
      return
    }
    if (Array.isArray(item)) {
      // Разреженный локальный массив может занимать гигабайты после сериализации.
      if (item.length > left) throw error()
    } else if (!isRecord(item) || item.type === 'Buffer' && Array.isArray(item.data)) throw error()
    if (typeof item.toJSON === 'function') throw error()
    for (const key of Object.keys(item)) {
      if (key === '__proto__') throw error()
      left -= key.length
      visit(item[key], depth + 1)
    }
  }
  visit(value, 0)
  const json = JSON.stringify(value)
  if (!json || Buffer.byteLength(json) > limit || mediaText(json)) throw error()
  return JSON.parse(json)
}

export function exchangeRequest(op, payload, sessionId, current) {
  if (typeof sessionId !== 'string' || !sessionId || sessionId !== current) throw expired()
  if (typeof op !== 'string' || !op.trim() || op.length > 64 || /[\p{Cc}\p{Cf}]/u.test(op) ||
      mediaText(op) || !isRecord(payload)) throw invalid()
  if (op === 'upload.chunk') {
    const { data, ...fields } = payload
    if (!(data instanceof Uint8Array) || !data.byteLength || data.byteLength > chunkSize) throw invalid()
    return { op, payload: { ...copyJSON(fields, 4096, invalid), data: Buffer.from(data) }, sessionId }
  }
  return { op, payload: copyJSON(payload, portions.has(op) ? 4096 : 112 * 1024, invalid), sessionId }
}

export function exchangeSummary(value) {
  return isRecord(value) ? copyJSON(value, metaLimit, corrupt) : null
}

// На проводе только корневое data имеет специальное значение. В прикладном
// результате data возвращается в объект рядом с offset, done и другими полями.
function block(data) {
  if (!Buffer.isBuffer(data) || data.length === 0 || data.length > chunkSize) throw corrupt()
  const bytes = Buffer.alloc(data.length)
  data.copy(bytes)
  return bytes
}

function encode(op, answer) {
  if (!portions.has(op)) return { result: copyJSON(answer ?? null, metaLimit, corrupt) }
  if (!isRecord(answer)) throw corrupt()
  const { data, ...fields } = answer
  return { result: copyJSON(fields, 4096, corrupt), data: block(data) }
}

export function exchangeAnswer(op, { result, data }) {
  if (!portions.has(op)) {
    if (data !== undefined || result === undefined) throw corrupt()
    return result
  }
  if (!isRecord(result) || Object.hasOwn(result, 'data')) throw corrupt()
  return { ...result, data: block(data) }
}

// Метод вызывается только после проверки места. Не передаём по сети текст
// внутренней ошибки, имя файла, стек или содержимое неудачного ответа.
export function publicError(error) {
  if (error instanceof Error && error.expose === true && typeof error.message === 'string' &&
      error.message.trim() && !mediaText(error.message)) {
    const code = typeof error.code === 'string' && /^[A-Z_]{1,32}$/.test(error.code) ? error.code : 'REJECTED'
    return { code, message: error.message.slice(0, 512) }
  }
  return { code: 'UNAVAILABLE', message: 'Не удалось выполнить операцию. Проверьте права и состояние комнаты.' }
}

export async function exchangeCall(handlers, seat, request, valid) {
  if (typeof handlers.exchange !== 'function') throw unavailable()
  if (!valid()) throw expired()
  try {
    const answer = await handlers.exchange(seat, request.op, request.payload)
    if (!valid()) throw expired()
    return encode(request.op, answer)
  } catch (error) {
    if (!valid()) throw expired()
    throw error
  }
}

// У каждого нового TLS-соединения собственные счётчики и история запросов.
// Вернувшийся участник не наследует ожидающий ответ с прежнего сокета.
export function exchangeServer({ handlers, rate, seat, connected, send, workshops }) {
  // A full sound set may be followed immediately by playback. Inbound
  // bytes must not consume the receiver's allowance for pulling that track.
  const commands = rate(32, 12), blocks = rate(4096, 1024), uploads = rate(4096, 1024)
  const recent = new Set()
  let generation = handlers.generation, requests = new Set()

  return async function receive({ rpc, op, payload, sessionId, data }) {
    // Старое ожидание может завершиться после новой редакции или вовсе
    // не завершиться. Оно не занимает слоты новой сессии даже на том же TLS.
    if (generation !== handlers.generation) {
      generation = handlers.generation
      requests = new Set()
      recent.clear()
    }
    const pending = requests, scope = generation
    if (pending.has(rpc)) return
    const author = seat()
    const valid = () => {
      if (handlers.generation !== scope || !connected()) return false
      const now = seat()
      return author.id === now.id && author.sessionId === now.sessionId &&
        author.gm === now.gm && author.host === now.host
    }
    try {
      const allowance = op === 'upload.chunk' ? uploads : portions.has(op) ? blocks : commands
      if (pending.size >= 8 || !allowance()) throw limited()
      if (recent.has(rpc)) throw failure('DUPLICATE', 'Запрос уже обработан.')
      if (op === 'upload.chunk') {
        if (!isRecord(payload) || Object.hasOwn(payload, 'data') || !Buffer.isBuffer(data)) throw invalid()
        payload = { ...payload, data }
      } else if (data !== undefined) throw invalid()
      const request = exchangeRequest(op, payload, sessionId, author.sessionId)
      recent.add(rpc)
      if (recent.size > 4096) recent.delete(recent.values().next().value)
      pending.add(rpc)
      // Only a live GM request gets this capability. No token, seat or RPC
      // from the request body can acknowledge somebody else's replacement.
      if (op === 'workshop.apply' && author.gm && !author.host)
        workshops?.set(author, { rpc, valid })
      const reply = await exchangeCall(handlers, author, request, valid)
      if (valid()) send({ type: 'result', rpc, exchange: op, sessionId, ...reply })
    } catch (error) {
      if (valid()) send({ type: 'error', rpc, sessionId: author.sessionId, exchange: true, ...publicError(error) })
    } finally {
      workshops?.delete(author)
      pending.delete(rpc)
    }
  }
}
