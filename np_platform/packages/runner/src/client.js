import { connect } from 'node:tls'
import { randomUUID } from 'node:crypto'
import { VERSION, channel, commandLimit, digest, matches, proof, roomKey, snapshotLimit, validHex } from './channel.js'
import { receivedSketches, sketchBoard } from './sketches.js'

function networkError(code) {
  switch (code) {
    case 'ECONNREFUSED': return 'Комната закрыта или порт не принимает подключения.'
    case 'ENETUNREACH':
    case 'EHOSTUNREACH': return 'Нет маршрута до ведущего. Проверьте сеть или VPN.'
    default: return 'Нет ответа от ведущего. Проверьте адрес, порт и подключение к сети.'
  }
}

export function enterRoom({ host, port, password, name }, previous, callbacks, signal) {
  return new Promise((resolve, reject) => {
    // Сертификат для одной комнаты самоподписанный. До передачи имени
    // проверяем доказательство знания пароля, привязанное к сертификату.
    // Для повторного входа дополнительно требуем тот же сертификат.
    const socket = connect({ host, port, rejectUnauthorized: false, minVersion: 'TLSv1.3', signal })
    const pending = new Map()
    const fragments = new Map()
    let received = 0, fragmentCount = 0
    let step = 'hello', reason, link, key, fingerprint, challenge
    let leaving = false, ended = false
    const timeout = setTimeout(() => socket.destroy(), 12000)
    function fail(message) {
      reason = message
      socket.destroy()
    }
    function finish() {
      clearTimeout(timeout)
      const error = Error(reason ?? networkError())
      if (!link) return reject(error)
      for (const wait of pending.values()) {
        clearTimeout(wait.timer)
        wait.reject(error)
      }
      pending.clear()
      if (!leaving) callbacks.lost(link, ended, error.message)
    }
    socket.once('error', error => { reason ??= networkError(error.code) })
    socket.once('close', finish)
    function request(type, payload) {
      return new Promise((resolve, reject) => {
        if (socket.destroyed || leaving || ended) return reject(Error('Нет связи с ведущим.'))
        if (pending.size >= 64) return reject(Error('Дождитесь ответов ведущего.'))
        const drawing = type === 'dispatch' && payload.cmd?.kind === 'sketch'
        if (type === 'dispatch' && !drawing && link.unsure) return reject(Error('Дождитесь подтверждения предыдущего действия.'))
        const rpc = randomUUID()
        const msg = { type, rpc, ...payload }
        if (Buffer.byteLength(JSON.stringify(msg)) > commandLimit) return reject(Error('Запрос слишком большой.'))
        if (!send(msg)) return reject(Error('Не удалось отправить запрос.'))
        if (drawing) link.drawing = { rpc, requestId: payload.cmd.requestId }
        else if (type === 'dispatch') link.unsure = { rpc, requestId: payload.cmd.requestId }
        const timer = setTimeout(() => socket.destroy(), 25000)
        pending.set(rpc, { timer, resolve, reject, drawing })
      })
    }
    function leave() {
      leaving = true
      send({ type: 'leave' })
      socket.end()
      setTimeout(() => socket.destroy(), 1000).unref()
    }
    function update(msg) {
      if (msg.view) {
        const switching = msg.type === 'edition'
        const allowed = switching
          ? link.view && msg.previous === link.view.sessionId && typeof msg.view.sessionId === 'string' &&
            msg.view.sessionId && msg.view.sessionId !== msg.previous
          : !link.view || msg.view.sessionId === link.view.sessionId
        if (msg.view.role !== 'player' || !allowed) throw Error('Некорректное представление игрока.')
        if (switching) {
          link.portraits = {}
          link.recovery = null
        }
        const keys = new Set(Object.values(msg.view.entities).map(e => e.portrait).filter(Boolean))
        if (typeof msg.view.map?.background === 'string') keys.add(msg.view.map.background)
        const available = { ...link.portraits, ...msg.portraits }
        for (const [id, parts] of fragments) {
          if (!keys.has(id)) throw Error('Портрет не относится к доступным объектам.')
          Object.defineProperty(available, id, { value: parts.join(''), enumerable: true })
        }
        fragments.clear()
        received = 0
        fragmentCount = 0
        link.portraits = Object.fromEntries([...keys].filter(k => Object.hasOwn(available, k)).map(k => [k, available[k]]))
        link.view = msg.view
        link.sketches = receivedSketches(link.view, msg.sketches)
        link.pool = msg.pool ?? []
        link.requested = msg.requested ?? null
        link.notice = msg.notice ?? ''
      }
      if (msg.members) {
        link.members = msg.members
        link.chat = msg.chat
      }
      if (msg.type === 'chat') link.chat = [...link.chat.slice(-199), msg.entry]
    }
    const send = channel(socket, snapshotLimit, msg => {
      if (leaving) return
      if (msg.type === 'ended') {
        ended = true
        // Учитываем только известный код после подтверждения ведущего.
        const verified = step === 'welcome' || step === 'active'
        reason = verified && msg.reason === 'hostOffline'
          ? 'Ведущий отключился. Ожидайте нового приглашения'
          : 'Ведущий завершил сетевую партию.'
        return socket.destroy()
      }
      if (!link && msg.type === 'reject') return fail(String(msg.message).slice(0, 256))
      if (msg.type === 'hello' && step === 'hello') {
        if (msg.version !== VERSION) return fail('Несовместимая версия NP Runner.')
        if (!validHex(msg.salt) || !validHex(msg.challenge)) return fail('Некорректное приглашение.')
        fingerprint = digest(socket.getPeerCertificate().raw)
        if (previous && previous.fingerprint !== fingerprint) return fail('Комната сменилась. Войдите заново.')
        challenge = msg.challenge
        step = 'key'
        Promise.resolve(previous?.key ?? roomKey(password, msg.salt)).then(value => {
          if (socket.destroyed) return
          key = value
          step = 'authorized'
          send({ type: 'auth', version: VERSION, proof: proof(key, 'client', fingerprint, challenge) })
        }).catch(() => fail('Не удалось подтвердить пароль.'))
        return
      }
      if (msg.type === 'authorized' && step === 'authorized') {
        if (!matches(proof(key, 'host', fingerprint, challenge), msg.proof)) return fail('Ведущий не подтверждён.')
        step = 'welcome'
        send({ type: 'enter', name, id: previous?.id, ticket: previous?.ticket, editions: true })
        return
      }
      if (msg.type === 'portrait' && (step === 'welcome' || step === 'active')) {
        if (typeof msg.id !== 'string' || msg.id.length > 256 || typeof msg.data !== 'string' || !msg.data ||
          (received += msg.data.length) > snapshotLimit || ++fragmentCount > 4096)
          return fail('Некорректный размер портрета.')
        // Медленное соединение с VPN может передавать весь набор дольше
        // таймаута входа. Ограничиваем время без прогресса.
        if (step === 'welcome') timeout.refresh()
        else for (const wait of pending.values()) wait.timer.refresh()
        if (!fragments.has(msg.id)) fragments.set(msg.id, [])
        fragments.get(msg.id).push(msg.data)
        return
      }
      if (msg.type === 'welcome' && step === 'welcome') {
        if (!validHex(msg.ticket) || typeof msg.id !== 'string' || msg.id === 'gm' || msg.view?.role !== 'player')
          return fail('Не удалось войти в комнату.')
        step = 'active'
        const unsure = previous?.unsure
        const last = msg.lastSketch?.rpc === unsure?.rpc ? msg.lastSketch : msg.last
        const recovery = unsure ? {
          requestId: unsure.requestId,
          ok: last?.rpc === unsure.rpc ? last.ok : null,
        } : null
        link = { endpoint: { host, port }, name, fingerprint, key, id: msg.id, ticket: msg.ticket, recovery, leave, request }
        try { update(msg) }
        catch { link = null; return fail('Не удалось получить состояние игры.') }
        clearTimeout(timeout)
        socket.setTimeout(35000)
        resolve(link)
        return
      }
      if (!link) return fail('Неожиданный ответ ведущего.')
      if (msg.type === 'ping') return send({ type: 'pong' })
      if (msg.type === 'sketches') {
        const view = link.view
        if (msg.sessionId !== view.sessionId || msg.revision !== view.revision || !view.map ||
            msg.board !== sketchBoard(view)) return
        link.sketches = receivedSketches(view, msg.sketches)
        return callbacks.changed(link)
      }
      if (msg.type === 'result' || msg.type === 'error') {
        const wait = pending.get(msg.rpc)
        if (!wait) return
        if (msg.view) update(msg)
        if (link.unsure?.rpc === msg.rpc) {
          link.unsure = null
          link.recovery = null
        }
        if (link.drawing?.rpc === msg.rpc) link.drawing = null
        pending.delete(msg.rpc)
        clearTimeout(wait.timer)
        if (msg.type === 'error') wait.reject(Error(msg.message))
        else wait.resolve(msg.view || wait.drawing ? { ...msg.result, view: structuredClone(link.view) } : msg.result)
      } else update(msg)
      if (msg.view || msg.members || msg.type === 'chat') callbacks.changed(link)
    })
  })
}
