import { createHash, createHmac, generateKeyPairSync, pbkdf2, randomBytes, sign, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { isIP } from 'node:net'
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

export function options({ host = '127.0.0.1', port = 47821, name, password } = {}, serving = false) {
  if (host === 'localhost') host = '127.0.0.1'
  if (typeof host !== 'string' || !isIP(host) || ['0.0.0.0', '::'].includes(host))
    throw Error('Укажите конкретный IP-адрес компьютера ведущего.')
  if (!Number.isInteger(port) || port < (serving ? 0 : 1) || port > 65535)
    throw Error('Проверьте номер порта.')
  if (typeof password !== 'string' || !password.trim() || password.length > 256)
    throw Error('Введите пароль комнаты (до 256 символов).')
  return { host, port, name: displayName(name ?? (serving ? 'Ведущий' : '')), password }
}

export function displayName(value) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : ''
  if (!name || name.length > 32 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name))
    throw Error('Имя должно содержать от 1 до 32 видимых символов.')
  return name
}

export function chatText(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000)
    throw Error('Сообщение должно содержать от 1 до 1000 символов.')
  return value.trim()
}

export const snapshotLimit = 64 * 1024 * 1024
export const commandLimit = 128 * 1024

// Состояния должны оставаться упорядоченными, даже когда большой портрет
// отправляется в несколько заходов. Уступаем цикл событий между фрагментами
// и ждём освобождения буфера TLS, не задерживая остальных участников.
const fragmentSize = 96 * 1024

function* packets(msg) {
  if (!msg.portraits || Object.values(msg.portraits).reduce((n, url) => n + url.length, 0) <= fragmentSize) {
    yield msg
    return
  }
  // При смене роли старый экран закрывается до передачи крупных картинок.
  // Клиент примет только изображения нового представления.
  if (msg.handoff) yield { ...msg, portraits: {} }
  for (const [id, url] of Object.entries(msg.portraits)) {
    for (let offset = 0; offset < url.length; offset += fragmentSize)
      yield { type: 'portrait', id, data: url.slice(offset, offset + fragmentSize) }
  }
  yield msg.handoff ? { type: 'art', sessionId: msg.view.sessionId } : { ...msg, portraits: {} }
}

export function orderedSender(socket, write) {
  const queue = []
  let busy = false, sketchTail = false, welcoming = false, delivered
  function flush() {
    if (socket.destroyed || !socket.writable) return
    while (queue.length) {
      const { value, done } = queue[0].next()
      if (done) {
        queue.shift()
        continue
      }
      // Несколько смен роли могут заменить друг друга до записи в TLS.
      if (value.handoff && delivered) value.previous = delivered
      if (!write(value)) return
      if (value.type === 'welcome') welcoming = false
      if (value.view) delivered = value.view.sessionId
      if (socket.writableNeedDrain) {
        socket.once('drain', flush)
        return
      }
      if (value.type === 'portrait') {
        setImmediate(flush)
        return
      }
    }
    busy = false
  }
  return msg => {
    if (msg.type === 'ended') {
      queue.length = 0
      return write(msg)
    }
    // Сбросить ещё не отправленные ответы, личные сообщения и остатки
    // изображений, но не прерывать сам вход в комнату.
    if (msg.handoff) queue.splice(welcoming ? 1 : 0)
    if (msg.type === 'welcome') welcoming = true
    // В конце очереди достаточно последнего полного рисунка получателя.
    // Через ответ, смену состояния или другую рамку объединять нельзя.
    if (msg.type === 'sketches' && sketchTail && queue.length) queue.pop()
    sketchTail = msg.type === 'sketches'
    if (queue.length >= 128) return socket.destroy()
    queue.push(packets(msg))
    if (!busy) {
      busy = true
      flush()
    }
  }
}

// Рамка — длина в байтах uint32 BE и UTF-8 JSON. Не резервируем память
// под заявленный размер до фактического поступления данных.
export function channel(socket, limit, receive) {
  const header = Buffer.alloc(4)
  let used = 0, remaining = 0, parts = []
  socket.setNoDelay(true)
  socket.setKeepAlive(true, 10000)
  socket.setTimeout(12000, () => socket.destroy())
  socket.on('error', () => socket.destroy())
  socket.on('data', data => {
    try {
      while (data.length && !socket.destroyed && !socket.writableEnded) {
        if (!remaining) {
          const n = data.copy(header, used, 0, Math.min(4 - used, data.length))
          data = data.subarray(n)
          used += n
          if (used < 4) return
          used = 0
          remaining = header.readUInt32BE()
          if (!remaining || remaining > limit) return socket.destroy()
        }
        const n = Math.min(remaining, data.length)
        if (n) parts.push(data.subarray(0, n))
        data = data.subarray(n)
        remaining -= n
        if (!remaining) {
          const msg = JSON.parse(Buffer.concat(parts).toString('utf8'))
          parts = []
          if (!msg || typeof msg.type !== 'string') return socket.destroy()
          receive(msg)
        }
      }
    } catch {
      socket.destroy()
    }
  })
  return function send(msg) {
    if (!socket.writable || socket.destroyed) return false
    const body = Buffer.from(JSON.stringify(msg))
    if (body.length > snapshotLimit || socket.writableLength + body.length > snapshotLimit * 2) {
      socket.destroy()
      return false
    }
    const size = Buffer.allocUnsafe(4)
    size.writeUInt32BE(body.length)
    socket.write(size)
    socket.write(body)
    return true
  }
}
