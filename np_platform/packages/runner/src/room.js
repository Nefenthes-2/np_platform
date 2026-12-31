import { createServer } from 'node:tls'
import { randomUUID } from 'node:crypto'
import { VERSION, certificate, channel, chatText, commandLimit, displayName, matches, mediaText, nonce, orderedSender, proof, roomKey } from './channel.js'
import { freeRoll } from './chat.js'
import { createLobby } from './lobby.js'
import { sketchBoard } from './sketches.js'
import { createPaper, paperVersion } from './paper.js'
import { exchangeServer, exchangeVersion, paused, publicError, unavailable } from './exchange.js'
import { uploadVersion } from './uploads.js'
import { presenceOp, presenceVersion } from './presence.js'
import { pictureVersion } from './pictures.js'
import { pictureSource } from './picture-source.js'

function rate(capacity, perSecond = capacity) {
  let balance = capacity, last = Date.now()
  return (units = 1) => {
    const now = Date.now()
    balance = Math.min(capacity, balance + (now - last) * perSecond / 1000)
    last = now
    if (units > balance) return false
    balance -= units
    return true
  }
}

export async function startRoom({ host, port, name, password }, game, signal) {
  const identity = certificate()
  const salt = nonce()
  const key = await roomKey(password, salt)
  signal.throwIfAborted()
  const peers = new Map(), wires = new Set(), sockets = new Set()
  const lobby = createLobby(name, peers)
  const { owner } = lobby
  const paper = createPaper(() => [owner.id, ...Array.from(peers.values()).filter(p => p.paper).map(p => p.id)])
  const paperStatus = p => p === owner || p.paper ? { paper: paper.summary(p.id) } : {}
  const { hooks, presence } = game
  const workshops = new WeakMap()

  function workshopRpc(seat) {
    const pending = workshops.get(seat)
    if (pending?.valid() && seat.id === lobby.leader.id) return pending.rpc
  }
  let stopped = false, sessionId = game.view('gm').sessionId

  function local() {
    const view = game.view(lobby.user(owner))
    return { me: owner.id, view, ...paperStatus(owner), ...lobby.roster(owner), ...lobby.offers(owner, view) }
  }

  function extras(p, view) {
    if (!p.wire?.exchange || !hooks.hasSummary) return {}
    const current = view ?? game.view(lobby.user(p))
    return { extras: hooks.summary(lobby.seat(p, sessionId), current) }
  }

  function refreshExtras() {
    if (stopped || !hooks.hasSummary) return
    for (const p of peers.values()) {
      if (p.wire?.exchange) p.wire.send({ type: 'extras', sessionId, ...extras(p) })
    }
  }

  function roomFrame(p, view) {
    return p.wire?.presence ? { presence: presence.frame(p.id, view, p.inkSlot) } : {}
  }

  // A signal must not notify a seat outside its audience. No world packet,
  // paper, portraits or private service summary is needed on this path.
  function publishPresence(recipients) {
    if (stopped) return
    for (const p of peers.values()) {
      if (p.wire?.presence && (!recipients || recipients.has(p.id)))
        p.wire.send({ type: 'presence', sessionId, ...roomFrame(p) })
    }
    if (!recipients || recipients.has(owner.id)) game.changed()
  }

  function updateLobby(except) {
    for (const p of peers.values()) {
      if (!p.wire || p === except) continue
      // Заявка ушедшего игрока исчезает одновременно с ним, даже без
      // следующего хода. Сами заявки получает только ведущий.
      const requests = p === lobby.leader ? lobby.offers(p).requests : undefined
      p.wire.send({ type: 'lobby', ...lobby.roster(p), ...paperStatus(p), requests, sessionId, ...roomFrame(p), ...extras(p) })
    }
    game.changed()
  }

  function checkEdition() {
    for (const p of peers.values()) {
      if (p.wire && !p.wire.canChangeEdition)
        throw Error('Участник «' + p.name + '» использует предыдущий Runner. Обновите клиент или дождитесь его выхода.')
    }
  }

  function edition(previous, notice = 'Ведущий обновил правила. Дождитесь подтверждения управления.', handoff, keepLeader, applied) {
    sessionId = game.view('gm').sessionId
    const was = owner.id
    lobby.reset(handoff?.next ?? (keepLeader ? lobby.leader : undefined))
    presence.rotate(was, owner.id)
    hooks.reset()
    for (const p of peers.values()) {
      if (!p.wire) continue
      const change = handoff && p.wire.canLead
        ? { handoff: true, delegateRpc: p === handoff.sender ? handoff.rpc : undefined } : {}
      if (!handoff && applied && p === lobby.leader) change.workshopRpc = applied
      p.wire.send({ type: 'edition', previous, ...change, ...lobby.roster(p), ...paperStatus(p), ...state(p), notice })
    }
    game.changed()
  }

  // Ротация выполняется целиком в одном вызове, без ожидания ввода-вывода.
  // Делегирование не даёт хода, не изменяет мир и не переносит частные ответы.
  function transfer(next, sender, rpc) {
    const previous = sessionId
    const view = game.resume()
    game.sketches.reset(view.sessionId)
    edition(previous, 'Ведущий теперь ' + next.name + '.', { next, sender, rpc })
  }

  function detach(p, reason) {
    hooks.disconnect(p.id)
    presence.disconnect(p.id, reason === 'leave')
    p.wire.pictures.clear()
    p.wire = null
    if (reason === 'leave') {
      peers.delete(p.id)
      game.sketches.forget(p.id)
      paper.forget(p.id)
    }
    if (p === lobby.leader) transfer(owner)
    else if (reason !== 'reconnect') updateLobby()
  }

  function publish(except) {
    for (const p of peers.values()) {
      if (p.wire && p !== except) p.wire.send({ type: 'state', ...state(p) })
    }
    game.changed()
  }

  function notify(p) {
    if (p === owner) game.changed()
    else if (p?.wire) p.wire.send({ type: 'state', ...state(p) })
  }

  // Не рассылаем ни содержимое, ни сам факт добавления скрытой линии.
  function publishSketches() {
    for (const p of peers.values()) {
      if (!p.wire) continue
      const view = game.view(lobby.user(p))
      const sketches = game.sketches.visible(view)
      const before = p.wire.sketches
      if (before.length === sketches.length && before.every((s, i) => s === sketches[i])) continue
      p.wire.sketches = sketches
      p.wire.send({ type: 'sketches', sessionId: view.sessionId, revision: view.revision,
        board: sketchBoard(view), sketches })
    }
    game.changed()
  }

  // A private gesture must not even refresh other players' page lists.
  // Send page metadata only. An open window fetches the exact sheet on demand.
  function publishPaper(p, cmd) {
    const visible = id => id === p.id || cmd.page === 'common' || cmd.members.includes(id)
    for (const peer of peers.values()) {
      if (peer.wire && peer.paper && visible(peer.id))
        peer.wire.send({ type: 'paper', sessionId, ...paperStatus(peer) })
    }
    if (visible(owner.id)) game.changed()
  }

  // Никогда не сериализуем исходный проект или снимок Engine.
  function state(p, view = game.view(lobby.user(p))) {
    p.wire.sketches = game.sketches.visible(view)
    const offers = lobby.offers(p, view)
    if (!p.wire.binaryPictures && !offers.notice)
      offers.notice = 'Режим без изображений. Для показа картинок обновите NP Runner у хоста и игрока.'
    return { view, ...p.wire.pictures.frame(view), sketches: p.wire.sketches,
      ...offers, ...roomFrame(p, view), ...extras(p, view) }
  }

  function say(p, text, bound) {
    const entry = lobby.say(p, text, bound)
    const visible = id => !entry.whisper || entry.from === id || entry.whisper.id === id
    for (const peer of peers.values()) {
      if (peer.wire && visible(peer.id)) peer.wire.send({ type: 'chat', entry })
    }
    if (visible(owner.id)) game.changed()
  }

  // У локального владельца в роли игрока и у гостя один список разрешений.
  // Ведущий вызывает только Engine. Файловые операции и смена сборки не
  // проходят через этот канал независимо от роли отправителя.
  function execute(p, type, cmd, rpc) {
    const user = lobby.user(p)
    const dispatch = type === 'dispatch'
    if (dispatch && hooks.frozen()) return paused()
    const denied = (code, message) => ({ ok: false, code, message })
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) return denied('INVALID', 'Проверьте параметры команды.')
    if (dispatch && cmd.kind === 'delegate') {
      const result = lobby.successor(p, cmd, game.view(user))
      if (!result.next) return result
      try { checkEdition() }
      catch (error) { return denied('UNAVAILABLE', error.message) }
      transfer(result.next, p, rpc)
      return { ok: true, transferred: true }
    }
    if (cmd.kind === 'paper') {
      if (p !== owner && !p.paper) return denied('UNAVAILABLE', 'Обновите NP Runner для работы с листочком.')
      return paper.run(p.id, !dispatch, cmd, game.view(user))
    }
    if (dispatch && cmd.kind === 'sketch')
      return game.sketches.dispatch(p.id, game.view(user), cmd)
    if (dispatch && ['pool', 'declineControl', 'requestControl'].includes(cmd.kind))
      return lobby.manage(p, cmd, game.view(user))

    const playerMode = dispatch && cmd.kind === 'mode' &&
      typeof cmd.actor === 'string' && !Object.hasOwn(cmd, 'participants')
    const allowed = cmd.kind === 'action' || cmd.kind === 'route' || (!dispatch && cmd.kind === 'cells') ||
      (dispatch && (cmd.kind === 'endTurn' || cmd.kind === 'endTeam')) || playerMode
    if (p !== lobby.leader && !allowed) return denied('FORBIDDEN', 'Команда недоступна игроку.')
    const answer = dispatch ? game.dispatch(lobby.seat(p, sessionId), cmd) : game.check(user, cmd)
    if (dispatch && answer.ok && !answer.duplicate && lobby.hasPool) lobby.prune(game.view('gm'))
    return answer
  }

  function announce(p, cmd, answer) {
    if (!answer.ok || answer.duplicate || answer.transferred) return
    if (cmd.kind === 'sketch') return publishSketches()
    if (cmd.kind === 'paper') return publishPaper(p, cmd)
    if (cmd.kind === 'requestControl' || cmd.kind === 'declineControl') {
      const target = cmd.kind === 'requestControl' ? lobby.leader
        : cmd.player === owner.id ? owner : peers.get(cmd.player)
      notify(target)
      if (p === owner) game.changed()
      return
    }
    publish(p)
  }

  function localCommand(type, cmd) {
    if (mediaText(JSON.stringify(cmd))) return { ok: false, code: 'INVALID',
      message: 'Медиафайлы нельзя отправлять в тексте команды.' }
    const answer = execute(owner, type, cmd)
    if (type === 'check') return answer
    announce(owner, cmd, answer)
    const { transferred, ...result } = answer
    // Обработчик onChange может сразу передать роль ещё до возврата
    // исходной команды синхронному вызывающему коду владельца.
    if (result.view && result.view.sessionId !== sessionId)
      return { ok: result.ok, view: game.view(lobby.user(owner)) }
    return { ...result, view: result.view ?? game.view(lobby.user(owner)) }
  }

  // Здесь нет входящего RPC от ведущего. Его собственному клиенту,
  // как и остальным, нужна обычная публикация после принятой правки.
  function gmCommand(cmd) {
    if (!lobby.online(lobby.leader)) return { ok: false, code: 'SESSION', message: 'Ведущий отключился.' }
    if (mediaText(JSON.stringify(cmd))) return { ok: false, code: 'INVALID', message: 'Некорректное значение поля.' }
    const result = execute(lobby.leader, 'dispatch', cmd)
    if (result.ok && !result.duplicate) publish()
    return result
  }

  function request(p, msg) {
    const wire = p.wire
    if (msg.type === 'picture') return wire.pictures.request(msg)
    const { type, rpc, cmd, text, formula, sessionId: before } = msg
    if (type === 'pong') return
    if (type === 'leave') {
      detach(p, 'leave')
      wire.socket.end()
      return
    }
    if (typeof rpc !== 'string' || !rpc || rpc.length > 64) return wire.socket.destroy()
    if (type === 'exchange') {
      if (!wire.exchange || (!wire.presence && presenceOp(msg.op)))
        return wire.send({ type: 'error', rpc, sessionId, ...publicError(unavailable()) })
      return void wire.exchange(msg).catch(() => wire.socket.destroy())
    }
    if (!['chat', 'gmRoll', 'check', 'dispatch'].includes(type)) return wire.socket.destroy()
    const batch = type === 'check' && cmd?.kind === 'cells'
    const route = type === 'check' && cmd?.kind === 'route'
    const drawing = type === 'dispatch' && cmd?.kind === 'sketch'
    const sheet = cmd?.kind === 'paper'
    const rate = sheet ? wire.paperRate : drawing ? wire.sketchRate : type !== 'check' ? wire.commandRate
      : route ? wire.routeRate : batch ? wire.cellRate : wire.checkRate
    if (!rate(batch && Array.isArray(cmd.cells) ? Math.max(8, cmd.cells.length) : 1))
      return wire.send({ type: 'error', rpc, message: 'Слишком много запросов. Повторите через секунду.' })
    if (type === 'chat' || type === 'gmRoll') {
      if ((before !== undefined || type === 'gmRoll' || wire.canLead) && before !== sessionId)
        return wire.send({ type: 'error', rpc, message: 'Стол изменился. Проверьте адресата.' })
      try {
        if (type === 'gmRoll') {
          if (p !== lobby.leader) throw Error('Доступно только ведущему.')
          return wire.send({ type: 'result', rpc, result: { ok: true, roll: freeRoll(chatText(formula)) } })
        }
        say(p, text, before === sessionId)
      } catch (error) { return wire.send({ type: 'error', rpc, message: error.message }) }
      return wire.send({ type: 'result', rpc, result: { ok: true } })
    }

    let answer
    try { answer = execute(p, type, cmd, rpc) }
    catch { answer = { ok: false, code: 'RULE', message: 'Не удалось обработать запрос.' } }
    // Подтверждение самой передачи идёт вместе с новым представлением.
    if (answer.transferred) return
    const { ok, code, message, costs, duplicate } = answer
    const result = { ok, code, message, costs, duplicate }
    if (sheet) {
      if (type === 'check') {
        if (ok) result.sheet = answer.sheet
      } else announce(p, cmd, answer)
      return wire.send({ type: 'result', rpc, sessionId, result })
    }
    if (type === 'check') {
      if (ok && batch) result.cells = answer.cells
      if (ok && route) result.path = answer.path
      if (ok && cmd.kind === 'action' && answer.modifier) result.modifier = answer.modifier
      if (ok && (batch || route)) result.revision = answer.revision
      return wire.send({ type: 'result', rpc, result })
    }
    if (cmd?.sessionId === sessionId) {
      if (drawing) p.lastSketch = { rpc, ok }
      else p.last = { rpc, ok, duplicate: !!duplicate }
    }
    if (drawing) {
      announce(p, cmd, answer)
      return wire.send({ type: 'result', rpc, result })
    }
    wire.send({ type: 'result', rpc, result, ...state(p, answer.view) })
    announce(p, cmd, answer)
  }

  function accept(socket) {
    if (stopped) return socket.destroy()
    const challenge = nonce()
    let player, authorized = false
    const timeout = setTimeout(() => socket.destroy(), 12000)
    const wire = { socket, checkRate: rate(300), commandRate: rate(12), sketchRate: rate(40, 10),
      cellRate: rate(640), routeRate: rate(12), paperRate: rate(48, 24) }
    wires.add(wire)
    function reject(message) {
      wire.send({ type: 'reject', message })
      socket.end()
    }
    const write = channel(socket, commandLimit, msg => {
      if (stopped) return
      if (player) {
        if (player.wire === wire) request(player, msg)
        return
      }
      if (!authorized) {
        if (msg.type !== 'auth' || msg.version !== VERSION) return reject('Несовместимая версия NP Runner.')
        if (!matches(proof(key, 'client', identity.fingerprint, challenge), msg.proof))
          return reject('Неверный пароль комнаты.')
        authorized = true
        return wire.send({ type: 'authorized', proof: proof(key, 'host', identity.fingerprint, challenge) })
      }
      if (msg.type !== 'enter') return socket.destroy()
      if (hooks.frozen()) return reject('Идёт передача хоста. Дождитесь нового приглашения.')
      wire.canChangeEdition = msg.editions === true
      wire.canLead = wire.canChangeEdition && msg.delegation === true
      if (!wire.canChangeEdition && lobby.leader !== owner)
        return reject('Для игры со сменой ведущего обновите NP Runner.')
      if (msg.id !== undefined) {
        const prior = peers.get(msg.id)
        if (!prior || !matches(prior.ticket, msg.ticket)) return reject('Не удалось подтвердить прежнего участника.')
        if (prior.wire) {
          // Повторное подключение даёт место без прежних прав на выдачу,
          // ожидающих ответов или роли ведущего.
          const stale = prior.wire
          detach(prior, 'reconnect')
          stale.socket.destroy()
        }
        player = prior
      } else {
        let label
        try { label = displayName(msg.name) }
        catch (error) { return reject(error.message) }
        if (lobby.members().some(m => m.name.toLowerCase() === label.toLowerCase()))
          return reject('Имя уже занято. Выберите другое имя или вернитесь в свою партию.')
        if (peers.size >= 24) return reject('В комнате нет свободных мест.')
        // Потеря связи сохраняет место и цвет. Освобождает номер только
        // явный выход, без перенумерации остальных участников.
        const taken = new Set(Array.from(peers.values(), p => p.inkSlot))
        let inkSlot = 1
        while (taken.has(inkSlot)) inkSlot++
        player = { id: randomUUID(), ticket: nonce(), name: label, inkSlot }
        peers.set(player.id, player)
      }
      player.wire = wire
      player.paper = msg.paper === paperVersion && wire.canChangeEdition
      wire.binaryPictures = msg.pictures === pictureVersion
      if (wire.binaryPictures && msg.exchange === exchangeVersion) {
        wire.canHost = msg.canHost === true
        wire.uploads = msg.uploads === uploadVersion
        wire.presence = msg.presence === presenceVersion
        wire.exchange = exchangeServer({
          handlers: hooks, rate, workshops, seat: () => lobby.seat(player, sessionId),
          connected: () => !stopped && player.wire === wire && lobby.online(player), send: wire.send,
        })
      }
      wire.pictures = pictureSource({
        enabled: wire.binaryPictures, catalog: game.pictures, send: wire.send, socket,
        viewOf: () => game.view(lobby.user(player)), budget: rate(64 * 1024 * 1024, 32 * 1024 * 1024),
      })
      clearTimeout(timeout)
      socket.setTimeout(35000)
      wire.send({ type: 'welcome', id: player.id, ticket: player.ticket, last: player.last, lastSketch: player.lastSketch,
        ...(wire.uploads && { uploads: uploadVersion }),
        ...(wire.exchange && { exchange: exchangeVersion }), ...lobby.roster(player), ...paperStatus(player), ...state(player) })
      updateLobby(player)
    }, { binary: false, uploads: () => wire.uploads && player?.wire === wire })
    wire.send = orderedSender(socket, write)
    socket.once('close', () => {
      clearTimeout(timeout)
      wire.pictures?.clear()
      wires.delete(wire)
      if (!stopped && player?.wire === wire) detach(player)
    })
    wire.send({ type: 'hello', version: VERSION, salt, challenge, pictures: pictureVersion,
      exchange: exchangeVersion, paper: paperVersion, uploads: uploadVersion, presence: presenceVersion })
  }

  const server = createServer({ key: identity.key, cert: identity.cert, minVersion: 'TLSv1.3', handshakeTimeout: 10000 }, accept)
  server.maxConnections = 48
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host, port, exclusive: true }, resolve)
  })
  server.on('error', () => { if (!stopped) game.failed() })
  const pulse = setInterval(() => {
    for (const p of peers.values()) p.wire?.send({ type: 'ping' })
  }, 10000)
  function stop(reason) {
    if (stopped) return
    stopped = true
    if (lobby.leader !== owner) game.resume()
    clearInterval(pulse)
    server.close()
    // Сохраняем рамку v1. Причину передаём только вошедшим участникам.
    const joined = new Set()
    for (const peer of peers.values()) {
      if (!peer.wire) continue
      hooks.disconnect(peer.id)
      joined.add(peer.wire)
    }
    for (const wire of wires) {
      wire.pictures?.clear()
      const notify = joined.has(wire) && ['hostOffline', 'transferred'].includes(reason)
      wire.send(notify ? { type: 'ended', reason } : { type: 'ended' })
      wire.socket.end()
    }
    setTimeout(() => { for (const socket of sockets) socket.destroy() }, reason === 'transferred' ? 10000 : 1000).unref()
    for (const id of peers.keys()) game.sketches.forget(id)
    peers.clear()
  }
  return { endpoint: { host, port: server.address().port }, local, localCommand, stop, checkEdition, edition, workshopRpc,
    members: lobby.participants, ownerSeat: () => lobby.seat(owner, sessionId), refreshExtras, publishPresence, gmCommand,
    get sessionId() { return sessionId }, get localUser() { return lobby.user(owner) },
    say: text => say(owner, text, true) }
}
