import { createHash, createHmac, generateKeyPairSync, pbkdf2, randomBytes, sign, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { createServer, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'

export const VERSION = 1
export const nonce = () => randomBytes(32).toString('hex')
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const roomKey = (password, salt) => promisify(pbkdf2)(password, salt, 310000, 32, 'sha256')
export const proof = (key, side, fingerprint, challenge) =>
  createHmac('sha256', key).update(JSON.stringify(['NP Runner', VERSION, side, fingerprint, challenge])).digest('hex')
export const validHex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const matches = (expected, supplied) => validHex(supplied) && timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))

// Одноразовый X.509 на время жизни комнаты. DER нужен только для упаковки
// открытого ключа в сертификат TLS. Ключи и подпись создаёт node:crypto.
function der(tag, ...parts) {
  const body = Buffer.concat(parts)
  const n = body.length
  const size = n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255]
  return Buffer.concat([Buffer.from([tag, ...size]), body])
}

export function certificate() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const signature = Buffer.from('300a06082a8648ce3d040302', 'hex') // ecdsa-with-SHA256
  const cn = der(48, der(49, der(48, Buffer.from('0603550403', 'hex'), der(12, Buffer.from('NP Runner')))))
  const date = delta => der(24, Buffer.from(new Date(Date.now() + delta).toISOString().replace(/\D/g, '').slice(0, 14) + 'Z'))
  const tbs = der(48, der(2, Buffer.from([1]), randomBytes(15)), signature, cn,
    der(48, date(-86400000), date(30 * 86400000)), cn,
    publicKey.export({ type: 'spki', format: 'der' }))
  const raw = der(48, tbs, signature, der(3, Buffer.from([0]), sign('sha256', tbs, privateKey)))
  const cert = '-----BEGIN CERTIFICATE-----\n' + raw.toString('base64').match(/.{1,64}/g).join('\n') +
    '\n-----END CERTIFICATE-----\n'
  return { cert, key: privateKey.export({ type: 'pkcs8', format: 'pem' }), fingerprint: digest(raw) }
}

export function addresses() {
  const all = Object.values(networkInterfaces()).flat().filter(a => a && !a.internal && !a.scopeid)
  return [...new Set(['127.0.0.1', ...all.map(a => a.address), '::1'])]
}

function binding({ host = '127.0.0.1', port = 47821 } = {}, serving) {
  if (host === 'localhost') host = '127.0.0.1'
  if (typeof host !== 'string' || !isIP(host) || ['0.0.0.0', '::'].includes(host))
    throw Error('Укажите конкретный IP-адрес компьютера ведущего.')
  if (!Number.isInteger(port) || port < (serving ? 0 : 1) || port > 65535)
    throw Error('Проверьте номер порта.')
  return { host, port }
}

export function options(opts = {}, serving = false) {
  const { name, password } = opts
  const endpoint = binding(opts, serving)
  if (typeof password !== 'string' || !password.trim() || password.length > 256)
    throw Error('Введите пароль комнаты (до 256 символов).')
  return { ...endpoint, name: displayName(name ?? (serving ? 'Ведущий' : '')), password }
}

export function hostError(error) {
  if (error.code === 'EADDRINUSE') return Error('Порт уже занят. Укажите другой порт.')
  if (error.code === 'EADDRNOTAVAIL') return Error('Адрес недоступен. Проверьте сеть или VPN.')
  if (error.code === 'EACCES') return Error('Нет разрешения на использование этого порта.')
  return error
}

// Проба доступна и будущему владельцу, пока он подключён к исходной игре.
// Приём игры, проверка пароля и чтение данных здесь не запускаются.
export async function probeHost({ host, port = 0 } = {}) {
  const address = binding({ host, port }, true)
  const server = createServer({ pauseOnConnect: true }, socket => socket.destroy())
  return new Promise((resolve, reject) => {
    server.once('error', error => reject(hostError(error)))
    server.listen({ ...address, exclusive: true }, () => {
      const checked = { host: address.host, port: server.address().port }
      server.close(error => error ? reject(hostError(error)) : resolve(checked))
    })
  })
}

export function displayName(value) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : ''
  if (!name || name.length > 32 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name))
    throw Error('Имя должно содержать от 1 до 32 видимых символов.')
  if (mediaText(name)) throw Error('Укажите имя без встроенных медиафайлов.')
  return name
}

export function chatText(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000)
    throw Error('Сообщение должно содержать от 1 до 1000 символов.')
  if (mediaText(value)) throw Error('Медиафайлы нельзя отправлять в тексте сообщения.')
  return value.trim()
}

export const snapshotLimit = 64 * 1024 * 1024
export const commandLimit = 128 * 1024

// Порядок сообщений сохраняется при заполненном буфере TLS. Порции
// изображений готовит отправитель по мере освобождения этого буфера.
export function orderedSender(socket, write) {
  const queue = []
  let busy = false, delivered, currentSignals
  function flush() {
    if (socket.destroyed || !socket.writable) return
    while (queue.length) {
      const value = queue.shift()
      // Несколько смен роли могут заменить друг друга до записи в TLS.
      if (value.handoff && delivered) value.previous = delivered
      // Пока TLS ждал drain, клетка могла уйти в туман или сигнал мог
      // истечь. Не посылаем координаты из старого кадра без текущего права.
      const frame = value.presence
      if (frame?.pings?.length) {
        const now = Date.now()
        const pings = frame.pings.filter(p => p.expiresAt > now &&
          (currentSignals === frame.pings || currentSignals.some(latest => latest.id === p.id)))
        value.presence = { ...frame, now, pings }
      }
      if (!write(value)) return
      if (value.view) delivered = value.view.sessionId
      if (socket.writableNeedDrain) {
        socket.once('drain', flush)
        return
      }
    }
    busy = false
  }
  return msg => {
    if (msg.type === 'ended') {
      // Положительное подтверждение переноса нельзя вытеснить конечной
      // рамкой даже во время drain. Остатки файлов и другие ответы удаляем.
      if (msg.reason === 'transferred') {
        for (const waiting of queue)
          if (waiting.type === 'result' && waiting.exchange === 'move.commit') write(waiting)
      }
      queue.length = 0
      return write(msg)
    }
    // Отзываем неотправленные ответы, личные сообщения и остатки
    // изображений. Само подтверждение входа остаётся первым.
    if (msg.presence?.pings) currentSignals = msg.presence.pings
    if (msg.handoff) queue.splice(queue[0]?.type === 'welcome' ? 1 : 0)
    else if (msg.type === 'edition') {
      for (let i = queue.length - 1; i >= 0; i--) {
        const { type, exchange } = queue[i]
        if (type === 'extras' || type === 'picture' || type === 'paper' || type === 'presence' || queue[i].result?.sheet ||
            (exchange && ['result', 'error'].includes(type)))
          queue.splice(i, 1)
      }
    }
    if (['sketches', 'paper', 'presence'].includes(msg.type) && queue.at(-1)?.type === msg.type) queue.pop()
    if (queue.length >= 128) return socket.destroy()
    queue.push(msg)
    if (!busy) {
      busy = true
      flush()
    }
  }
}

const binaryFlag = 0x80000000
export const binaryLimit = 96 * 1024

// Внешний ключ data зарезервирован для байтов. В метаданных нет текстовых
// портретов, Buffer.toJSON() или явного содержимого медиа.
export const mediaText = json => /data:(?:image|audio|video)\/[a-z0-9.+-]+(?:;[a-z0-9-]+=[^,;"\\]*)*;base64,/i.test(json)

function envelope(msg, binary) {
  if (!msg || typeof msg.type !== 'string' || Object.hasOwn(msg, 'data') ||
      msg.type === 'portrait' || msg.type === 'art' ||
      (msg.portraits && Object.keys(msg.portraits).length)) return false
  if (msg.pictureData !== undefined)
    return binary && Array.isArray(msg.pictureData) && ['welcome', 'state', 'edition', 'result'].includes(msg.type)
  if (msg.type === 'picture') return binary === (msg.ok === true)
  if (msg.type === 'exchange' && msg.op === 'upload.chunk')
    return binary && !Object.hasOwn(msg.payload ?? {}, 'data')
  return !binary || msg.type === 'result'
}

// В обычной рамке uint32 BE задаёт длину UTF-8 JSON. Старший бит
// обозначает расширение с ещё одним uint32 BE (число сырых байтов).
// Младшие 31 бит задают размер всего тела после первого слова.
// Только явно согласованная загрузка допускает байты от клиента. Игровые
// команды и остальные параметры обмена по-прежнему только текстовые.
export function channel(socket, limit, receive, { binary = true, uploads, invalid = () => {} } = {}) {
  const header = Buffer.alloc(8)
  let used = 0, need = 4, remaining = 0, raw = 0, parts = []
  socket.setNoDelay(true)
  socket.setKeepAlive(true, 10000)
  socket.setTimeout(12000, () => socket.destroy())
  socket.on('error', () => socket.destroy())
  function reject() {
    invalid()
    socket.destroy()
    return false
  }
  socket.on('data', data => {
    try {
      while (data.length && !socket.destroyed && !socket.writableEnded) {
        if (!remaining) {
          const n = data.copy(header, used, 0, Math.min(need - used, data.length))
          data = data.subarray(n)
          used += n
          if (used < need) return
          const word = header.readUInt32BE()
          const size = word & 0x7fffffff
          if (!size || size > limit) return reject()
          if (word >= binaryFlag && need === 4) {
            if ((!binary && !uploads?.()) || size < 7) return reject()
            need = 8
            continue
          }
          if (need === 8) {
            raw = header.readUInt32BE(4)
            if (!raw || raw > binaryLimit || raw + 4 >= size) return reject()
          }
          remaining = size - (need - 4)
          need = 4
          used = 0
        }
        const n = Math.min(remaining, data.length)
        if (n) parts.push(data.subarray(0, n))
        data = data.subarray(n)
        remaining -= n
        if (!remaining) {
          const body = parts.length === 1 ? parts[0] : Buffer.concat(parts)
          parts = []
          const end = body.length - raw
          const json = body.toString('utf8', 0, end)
          const msg = JSON.parse(json)
          if (mediaText(json) || !envelope(msg, raw !== 0)) return reject()
          if (!binary && json.includes('\\') && mediaText(JSON.stringify(msg))) return reject()
          if (raw && !binary && (!uploads?.() || msg.type !== 'exchange' || msg.op !== 'upload.chunk')) return reject()
          if (raw) msg.data = body.subarray(end)
          raw = 0
          receive(msg)
        }
      }
    } catch {
      reject()
    }
  })
  return function send(msg) {
    if (!socket.writable || socket.destroyed) return false
    const { data, ...fields } = msg
    const raw = data !== undefined
    if (raw && (!Buffer.isBuffer(data) || !data.length || data.length > binaryLimit)) return reject()
    if (!envelope(fields, raw) || Buffer.isBuffer(fields.result?.data)) return reject()
    const json = JSON.stringify(fields)
    if (mediaText(json)) return reject()
    const body = Buffer.from(json)
    const size = body.length + (raw ? 4 + data.length : 0)
    if (size > snapshotLimit || socket.writableLength + size > snapshotLimit * 2) return reject()
    const prefix = Buffer.allocUnsafe(raw ? 8 : 4)
    prefix.writeUInt32BE(size + (raw ? binaryFlag : 0))
    if (raw) prefix.writeUInt32BE(data.length, 4)
    socket.write(prefix)
    socket.write(body)
    if (raw) socket.write(data)
    return true
  }
}
