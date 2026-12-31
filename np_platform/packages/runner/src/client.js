import { connect } from 'node:tls'
import { randomUUID } from 'node:crypto'
import { VERSION, addresses, channel, commandLimit, digest, matches, mediaText, proof, roomKey, snapshotLimit, validHex } from './channel.js'
import { exchangeAnswer, exchangeSummary, exchangeVersion, expired, unavailable } from './exchange.js'
import { receivedSketches, sketchBoard } from './sketches.js'
import { pictureVersion } from './pictures.js'
import { uploadVersion } from './uploads.js'
import { paperVersion } from './paper.js'
import { presenceOp, presenceVersion, receivePresence } from './presence.js'
import { pictureReader } from './picture-reader.js'

// Local marker. An ordinary JSON result can never claim to be the receipt
// delivered with a new edition, even if it happens to contain a sessionId.
const appliedWorkshop = Symbol('appliedWorkshop')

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
    let gallery, ready = false, supportsPaper = false, uploads = false
    let step = 'hello', reason, link, key, fingerprint, challenge
    let presence = false, authTime, latencyMs
    let leaving = false, ended = false, transferred = false, compatible = false, canHost = false
    const timeout = setTimeout(() => {
      if (gallery?.pending) return fail('Истекло время загрузки изображений комнаты.')
      socket.destroy()
    }, 12000)
    function fail(message) {
      reason = message
      socket.destroy()
    }
    function finish() {
      clearTimeout(timeout)
      gallery?.clear()
      if (link) {
        link.portraits = {}
        link.extras = null
        link.paper = null
        link.presence = null
      }
      const error = Error(reason ?? networkError())
      if (!link || !ready) return reject(error)
      for (const wait of pending.values()) {
        clearTimeout(wait.timer)
        wait.reject(error)
      }
      pending.clear()
      if (!leaving) callbacks.lost(link, ended, error.message)
    }
    socket.once('error', error => { reason ??= networkError(error.code) })
    // Сначала доставляем результат commit, даже когда ended прочитана
    // из того же TCP-сегмента. Новый хост запускает приложение отдельно.
    socket.once('close', () => transferred ? setImmediate(finish) : finish())
    const sessionChanged = () => ({
      ok: false, code: 'SESSION', message: 'Сессия сменилась. Проверьте стол перед следующим действием.',
    })

    // Подтверждение и передача роли могут оказаться в одной порции TLS.
    // К моменту возврата Promise роль могла смениться. Сохраняем факт
    // исполнения, но не закрытое представление, цену, ошибку или бросок.
    async function request(type, payload) {
      const sessionId = link.view.sessionId
      const board = link.view.map?.board?.id
      let answer
      try { answer = await sendRequest(type, payload) }
      catch (error) {
        if (sessionId !== link.view.sessionId) throw type === 'exchange' ? expired() : Error(sessionChanged().message)
        throw error
      }
      // Состояние и отзыв прав уже опубликованы. Ответ на собственный
      // переход между картами, как и join(), возвращаем вместе с фоном.
      if (type === 'dispatch' && answer.ok && sessionId === link.view.sessionId &&
          board !== link.view.map?.board?.id && gallery?.pending) {
        await gallery.whenReady()
        answer.view = structuredClone(link.view)
      }
      const receipt = transferred && type === 'exchange' && payload.op === 'move.commit'
      if (leaving || (!receipt && (ended || socket.destroyed))) throw Error('Нет связи с ведущим.')
      if (type === 'exchange' && answer?.[appliedWorkshop]) {
        if (link.view.role !== 'gm' || answer[appliedWorkshop] !== link.view.sessionId) throw expired()
        return { ok: true, sessionId: link.view.sessionId }
      }
      if (sessionId === link.view.sessionId) return answer
      if (type === 'exchange') throw expired()
      if (type === 'dispatch' && answer.ok)
        return { ok: true, ...(answer.duplicate && { duplicate: true }), view: structuredClone(link.view) }
      if (type === 'chat' && answer.ok) return { ok: true }
      if (type === 'dispatch' || type === 'check') return sessionChanged()
      throw Error(sessionChanged().message)
    }

    function sendRequest(type, payload) {
      return new Promise((resolve, reject) => {
        if (socket.destroyed || leaving || ended) return reject(Error('Нет связи с ведущим.'))
        if (type === 'exchange' && (!compatible || (!uploads && /^(?:upload|music)\./.test(payload.op)) ||
            (!presence && presenceOp(payload.op))))
          return reject(unavailable())
        if (pending.size >= 64) return reject(Error('Дождитесь ответов ведущего.'))
        const drawing = type === 'dispatch' && payload.cmd?.kind === 'sketch'
        const paper = payload.cmd?.kind === 'paper'
        if (paper && !link.paper) return reject(Error('Обновите NP Runner для работы с листочком.'))
        if (type === 'dispatch' && !drawing && !paper && link.unsure) return reject(Error('Дождитесь подтверждения предыдущего действия.'))
        const rpc = randomUUID()
        const msg = { type, rpc, ...payload }
        // Данные никогда не проходят через JSON, даже при проверке длины.
        let data
        if (type === 'exchange' && payload.op === 'upload.chunk') {
          const { data: bytes, ...fields } = msg.payload
          data = bytes
          msg.payload = fields
        }
        const json = JSON.stringify(msg)
        if (mediaText(json)) return reject(Error('Медиафайлы нельзя отправлять в тексте команды.'))
        if (Buffer.byteLength(json) + (data ? data.length + 4 : 0) > commandLimit)
          return reject(Error('Запрос слишком большой.'))
        if (data) msg.data = data
        if (!send(msg)) return reject(Error('Не удалось отправить запрос.'))
        if (type === 'dispatch' && !paper) {
          const sent = { rpc, requestId: payload.cmd.requestId, sessionId: link.view.sessionId }
          if (drawing) link.drawing = sent
          else link.unsure = sent
        }
        const timer = setTimeout(() => socket.destroy(), type === 'exchange' ? 120000 : 25000)
        pending.set(rpc, { type, timer, resolve, reject, drawing, paper, delegate: payload.cmd?.kind === 'delegate',
          started: performance.now(),
          op: payload.op, sessionId: link.view.sessionId })
      })
    }
    function leave() {
      leaving = true
      gallery?.clear()
      send({ type: 'leave' })
      socket.end()
      setTimeout(() => socket.destroy(), 1000).unref()
    }
    // Сохраняем контракт join() с полным набором доступных картинок.
    // Дальнейшие изменения вида и прав публикуются до дозагрузки фонов.
    function publish() {
      if (ready) return callbacks.changed(link)
      if (gallery?.pending) return
      clearTimeout(timeout)
      ready = true
      resolve(link)
    }

    function retire(msg) {
      // На новую роль не переносим ни ожидающие цены, ни результаты
      // закрытых бросков. Только отправитель получает подтверждение передачи.
      if (msg.handoff) link.unsure = link.drawing = link.recovery = null
      for (const [rpc, wait] of pending) {
        if (!msg.handoff && !wait.paper && wait.type !== 'exchange') continue
        pending.delete(rpc)
        clearTimeout(wait.timer)
        if (wait.type === 'exchange') {
          if (!msg.handoff && wait.op === 'workshop.apply' && rpc === msg.workshopRpc &&
              msg.previous === wait.sessionId && link.id === link.gmId && link.view.role === 'gm')
            wait.resolve({ [appliedWorkshop]: link.view.sessionId })
          else wait.reject(expired())
        } else if (wait.delegate && rpc === msg.delegateRpc) wait.resolve({ ok: true })
        else if (wait.type === 'dispatch' || wait.type === 'check') wait.resolve(sessionChanged())
        else wait.reject(Error(sessionChanged().message))
      }
    }

    function update(msg) {
      if (msg.view) {
        const switching = msg.type === 'edition'
        const handoff = switching && msg.handoff === true
        const allowed = switching
          ? link.view && msg.previous === link.view.sessionId && typeof msg.view.sessionId === 'string' &&
            msg.view.sessionId && msg.view.sessionId !== msg.previous
          : !link.view || msg.view.sessionId === link.view.sessionId
        if (handoff || !link.view) {
          const hostId = msg.hostId ?? 'gm', gmId = msg.gmId ?? 'gm'
          if (hostId === link.id || !Array.isArray(msg.members) ||
              !msg.members.some(p => p.id === hostId && p.online) ||
              !msg.members.some(p => p.id === gmId && p.online) ||
              !msg.members.some(p => p.id === link.id && p.online))
            throw Error('Некорректный состав комнаты.')
          link.hostId = hostId
          link.gmId = gmId
        }
        if (!allowed || msg.view.role !== (link.gmId === link.id ? 'gm' : 'player'))
          throw Error('Некорректное представление участника.')
        if (switching) {
          link.portraits = {}
          link.recovery = null
        }
        if (!gallery) gallery = pictureReader(send, () => {
          if (leaving || ended || socket.destroyed) return
          link.pictureWarning = 'Изображение не загрузилось вовремя. Можно продолжать без него.'
          publish()
        })
        if (msg.pictureRefs !== undefined) link.pictureWarning = ''
        link.portraits = gallery.frame(msg.view, msg)
        link.view = msg.view
        link.sketches = receivedSketches(link.view, msg.sketches)
        link.pool = msg.pool ?? []
        link.requests = link.view.role === 'gm' ? msg.requests ?? [] : undefined
        link.requested = msg.requested ?? null
        link.notice = msg.notice ?? ''
        link.extras = compatible ? exchangeSummary(msg.extras) : null
        if (switching) {
          retire(msg)
          callbacks.reset()
        }
      } else if (compatible && msg.sessionId === link.view.sessionId &&
          ['lobby', 'extras'].includes(msg.type) && Object.hasOwn(msg, 'extras')) {
        link.extras = exchangeSummary(msg.extras)
      }
      if (msg.members) {
        link.members = msg.members
        link.paper = supportsPaper ? msg.paper ?? null : null
        link.chat = msg.chat
        if (msg.type === 'lobby' && link.view.role === 'gm') link.requests = msg.requests ?? []
      }
      if (presence && (msg.view || msg.type === 'lobby' || msg.type === 'presence')) {
        link.presence = receivePresence(msg.presence, link.view, link.presence)
      }
      if (msg.type === 'chat') link.chat = [...link.chat.slice(-199), msg.entry]
    }
    const send = channel(socket, snapshotLimit, msg => {
      if (leaving) return
      if (msg.type === 'ended') {
        ended = true
        // Учитываем только известный код после подтверждения ведущего.
        const verified = step === 'welcome' || step === 'active'
        transferred = verified && msg.reason === 'transferred'
        reason = transferred ? 'Хост сменился. Ожидайте нового приглашения.'
          : verified && msg.reason === 'hostOffline' ? 'Ведущий отключился. Ожидайте нового приглашения'
            : 'Ведущий завершил сетевую партию.'
        return socket.destroy()
      }
      if (!link && msg.type === 'reject') return fail(String(msg.message).slice(0, 256))
      if (msg.type === 'hello' && step === 'hello') {
        if (msg.version !== VERSION) return fail('Несовместимая версия NP Runner.')
        if (msg.pictures !== pictureVersion)
          return fail('Для двоичной передачи изображений обновите NP Runner у хоста и игрока.')
        if (!validHex(msg.salt) || !validHex(msg.challenge)) return fail('Некорректное приглашение.')
        fingerprint = digest(socket.getPeerCertificate().raw)
        if (previous && previous.fingerprint !== fingerprint) return fail('Комната сменилась. Войдите заново.')
        compatible = msg.exchange === exchangeVersion
        supportsPaper = msg.paper === paperVersion
        uploads = compatible && msg.uploads === uploadVersion
        presence = compatible && msg.presence === presenceVersion
        challenge = msg.challenge
        step = 'key'
        Promise.resolve(previous?.key ?? roomKey(password, msg.salt)).then(value => {
          if (socket.destroyed) return
          key = value
          step = 'authorized'
          authTime = performance.now()
          send({ type: 'auth', version: VERSION, proof: proof(key, 'client', fingerprint, challenge) })
        }).catch(() => fail('Не удалось подтвердить пароль.'))
        return
      }
      if (msg.type === 'authorized' && step === 'authorized') {
        if (!matches(proof(key, 'host', fingerprint, challenge), msg.proof)) return fail('Ведущий не подтверждён.')
        step = 'welcome'
        latencyMs = Math.round(performance.now() - authTime)
        canHost = compatible && callbacks.canHost()
        send({ type: 'enter', name, id: previous?.id, ticket: previous?.ticket,
          editions: true, delegation: true, pictures: pictureVersion,
          ...(supportsPaper && { paper: paperVersion }),
          ...(uploads && { uploads: uploadVersion }),
          ...(presence && { presence: presenceVersion }),
          ...(compatible && { exchange: exchangeVersion, canHost }) })
        return
      }
      if (msg.type === 'welcome' && step === 'welcome') {
        if (!validHex(msg.ticket) || typeof msg.id !== 'string' || msg.id === 'gm' || msg.view?.role !== 'player')
          return fail('Не удалось войти в комнату.')
        compatible = compatible && msg.exchange === exchangeVersion
        uploads = compatible && uploads && msg.uploads === uploadVersion
        presence = compatible && presence && !!msg.presence
        step = 'active'
        const unsure = previous?.unsure?.sessionId === msg.view.sessionId ? previous?.unsure : null
        const last = msg.lastSketch?.rpc === unsure?.rpc ? msg.lastSketch : msg.last
        const recovery = unsure ? {
          requestId: unsure.requestId,
          ok: last?.rpc === unsure.rpc ? last.ok : null,
        } : null
        link = { endpoint: { host, port }, name, fingerprint, key, id: msg.id, ticket: msg.ticket,
          recovery, leave, request, latencyMs }
        // Интерфейсы компьютера получателя остаются только у него.
        if (compatible && canHost) link.addresses = addresses()
        try { update(msg) }
        catch { link = null; return fail('Не удалось проверить состояние или изображения комнаты.') }
        socket.setTimeout(35000)
        return publish()
      }
      if (!link) return fail('Неожиданный ответ ведущего.')
      if (msg.type === 'ping') return send({ type: 'pong' })
      if (msg.type === 'picture' && gallery) {
        const portraits = gallery.receive(msg)
        if (!ready) timeout.refresh()
        if (portraits && !msg.ok) link.pictureWarning = 'Изображение недоступно. Можно продолжать без него.'
        if (!portraits) return
        link.portraits = portraits
        return publish()
      }
      if (msg.type === 'presence') {
        if (!presence || msg.sessionId !== link.view.sessionId || msg.presence?.revision !== link.view.revision) return
        update(msg)
        return publish()
      }
      if (msg.type === 'extras') {
        if (!compatible || msg.sessionId !== link.view.sessionId) return
        update(msg)
        return publish()
      }
      if (msg.type === 'paper') {
        if (!supportsPaper || !link.paper || msg.sessionId !== link.view.sessionId ||
            msg.paper?.id !== link.paper.id) return
        link.paper = msg.paper
        return publish()
      }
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
        // End-to-end response time for small exchanges, not a pure network
        // delay. Leave downloads, maintenance calls and long edits out.
        if (wait.type === 'chat' || wait.type === 'check' || presenceOp(wait.op))
          link.latencyMs = Math.round(performance.now() - wait.started)
        if (wait.type === 'exchange') {
          pending.delete(msg.rpc)
          clearTimeout(wait.timer)
          if (msg.sessionId !== wait.sessionId || msg.sessionId !== link.view.sessionId)
            return wait.reject(expired())
          if (msg.type === 'error') return wait.reject(Object.assign(Error(msg.message), { code: msg.code }))
          if (msg.exchange !== wait.op || msg.view) return wait.reject(unavailable())
          try { wait.resolve(exchangeAnswer(wait.op, msg)) }
          catch (error) { wait.reject(error) }
          return
        }
        if (wait.paper && msg.type === 'result' && (msg.sessionId !== wait.sessionId || msg.sessionId !== link.view.sessionId)) {
          pending.delete(msg.rpc)
          clearTimeout(wait.timer)
          return wait.resolve(sessionChanged())
        }
        if (msg.view) update(msg)
        if (link.unsure?.rpc === msg.rpc) {
          link.unsure = null
          link.recovery = null
        }
        if (link.drawing?.rpc === msg.rpc) link.drawing = null
        pending.delete(msg.rpc)
        clearTimeout(wait.timer)
        if (msg.type === 'error') wait.reject(Error(msg.message))
        else if (msg.view || wait.drawing || (wait.paper && wait.type === 'dispatch'))
          wait.resolve({ ...msg.result, view: structuredClone(link.view) })
        else wait.resolve(msg.result)
      } else update(msg)
      if (msg.view || msg.members || msg.type === 'chat') publish()
    }, { invalid() {
      reason = 'Не удалось проверить данные или изображение комнаты.'
      if (link) link.pictureWarning = reason
    } })
  })
}
