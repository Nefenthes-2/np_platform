import { createServer } from 'node:tls'
import { randomUUID } from 'node:crypto'
import { VERSION, certificate, channel, chatText, commandLimit, displayName, matches, mediaText, nonce, orderedSender, proof, roomKey } from './channel.js'
import { freeRoll } from './chat.js'
import { createLobby } from './lobby.js'
import { sketchBoard } from './sketches.js'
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
  let stopped = false, sessionId = game.view('gm').sessionId

  function local() {
    const view = game.view(lobby.user(owner))
    return { me: owner.id, view, ...lobby.roster(owner), ...lobby.offers(owner, view) }
  }

  function updateLobby(except) {
    for (const p of peers.values()) {
      if (!p.wire || p === except) continue
      // Заявка ушедшего игрока исчезает одновременно с ним, даже без
      // следующего хода. Сами заявки получает только ведущий.
      const requests = p === lobby.leader ? lobby.offers(p).requests : undefined
      p.wire.send({ type: 'lobby', ...lobby.roster(p), requests })
    }
    game.changed()
  }

  function checkEdition() {
    for (const p of peers.values()) {
      if (p.wire && !p.wire.canChangeEdition)
        throw Error('Участник «' + p.name + '» использует предыдущий Runner. Обновите клиент или дождитесь его выхода.')
    }
  }

  function edition(previous, notice = 'Ведущий обновил правила. Дождитесь подтверждения управления.', handoff) {
    sessionId = game.view('gm').sessionId
    lobby.reset(handoff?.next)
    for (const p of peers.values()) {
      if (!p.wire) continue
      const change = handoff && p.wire.canLead
        ? { handoff: true, delegateRpc: p === handoff.sender ? handoff.rpc : undefined } : {}
      p.wire.send({ type: 'edition', previous, ...change, ...lobby.roster(p), ...state(p), notice })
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

  function detach(p) {
    p.wire = null
    if (p === lobby.leader) transfer(owner)
    else updateLobby()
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

  // Никогда не сериализуем исходный проект или снимок Engine.
  function state(p, view = game.view(lobby.user(p))) {
    p.wire.sketches = game.sketches.visible(view)
    const offers = lobby.offers(p, view)
    if (!p.wire.binaryPictures && !offers.notice)
      offers.notice = 'Режим без изображений. Для показа картинок обновите NP Runner у хоста и игрока.'
    return { view, ...p.wire.pictures.frame(view), sketches: p.wire.sketches, ...offers }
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
    if (dispatch && cmd.kind === 'sketch')
      return game.sketches.dispatch(p.id, game.view(user), cmd)
    if (dispatch && ['pool', 'declineControl', 'requestControl'].includes(cmd.kind))
      return lobby.manage(p, cmd, game.view(user))

    const playerMode = dispatch && cmd.kind === 'mode' &&
      typeof cmd.actor === 'string' && !Object.hasOwn(cmd, 'participants')
    const allowed = cmd.kind === 'action' || cmd.kind === 'route' || (!dispatch && cmd.kind === 'cells') ||
      (dispatch && (cmd.kind === 'endTurn' || cmd.kind === 'endTeam')) || playerMode
    if (p !== lobby.leader && !allowed) return denied('FORBIDDEN', 'Команда недоступна игроку.')
    const answer = game[type](user, cmd)
    if (dispatch && answer.ok && !answer.duplicate && lobby.hasPool) lobby.prune(game.view('gm'))
    return answer
  }

  function announce(p, cmd, answer) {
    if (!answer.ok || answer.duplicate || answer.transferred) return
    if (cmd.kind === 'sketch') return publishSketches()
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

  function request(p, msg) {
    const wire = p.wire
    if (msg.type === 'picture') return wire.pictures.request(msg)
    const { type, rpc, cmd, text, formula, sessionId: before } = msg
    if (type === 'pong') return
    if (type === 'leave') {
      peers.delete(p.id)
      game.sketches.forget(p.id)
      wire.socket.end()
      detach(p)
      return
    }
    if (typeof rpc !== 'string' || rpc.length > 64 || !['chat', 'gmRoll', 'check', 'dispatch'].includes(type))
      return wire.socket.destroy()
    const batch = type === 'check' && cmd?.kind === 'cells'
    const route = type === 'check' && cmd?.kind === 'route'
    const drawing = type === 'dispatch' && cmd?.kind === 'sketch'
    const rate = drawing ? wire.sketchRate : type !== 'check' ? wire.commandRate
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
    if (type === 'check') {
      if (ok && batch) result.cells = answer.cells
      if (ok && route) result.path = answer.path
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
      cellRate: rate(640), routeRate: rate(12) }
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
      wire.canChangeEdition = msg.editions === true
      wire.canLead = wire.canChangeEdition && msg.delegation === true
      if (!wire.canChangeEdition && lobby.leader !== owner)
        return reject('Для игры со сменой ведущего обновите NP Runner.')
      if (msg.id !== undefined) {
        const prior = peers.get(msg.id)
        if (!prior || !matches(prior.ticket, msg.ticket)) return reject('Не удалось подтвердить прежнего участника.')
        if (prior.wire) {
          prior.wire.socket.destroy()
          // Повторное подключение восстанавливает место, но не права ведущего.
          if (prior === lobby.leader) detach(prior)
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
      wire.binaryPictures = msg.pictures === pictureVersion
      wire.pictures = pictureSource({
        enabled: wire.binaryPictures, catalog: game.pictures, send: wire.send, socket,
        viewOf: () => game.view(lobby.user(player)), budget: rate(64 * 1024 * 1024, 32 * 1024 * 1024),
      })
      clearTimeout(timeout)
      socket.setTimeout(35000)
      wire.send({ type: 'welcome', id: player.id, ticket: player.ticket, last: player.last, lastSketch: player.lastSketch,
        ...lobby.roster(player), ...state(player) })
      updateLobby(player)
    }, { binary: false })
    wire.send = orderedSender(socket, write)
    socket.once('close', () => {
      clearTimeout(timeout)
      wire.pictures?.clear()
      wires.delete(wire)
      if (!stopped && player?.wire === wire) detach(player)
    })
    wire.send({ type: 'hello', version: VERSION, salt, challenge, pictures: pictureVersion })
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
    const joined = new Set(Array.from(peers.values(), peer => peer.wire))
    for (const wire of wires) {
      wire.pictures?.clear()
      wire.send(reason === 'hostOffline' && joined.has(wire) ? { type: 'ended', reason } : { type: 'ended' })
      wire.socket.end()
    }
    setTimeout(() => { for (const socket of sockets) socket.destroy() }, 1000).unref()
    for (const id of peers.keys()) game.sketches.forget(id)
    peers.clear()
  }
  return { endpoint: { host, port: server.address().port }, local, localCommand, stop, checkEdition, edition,
    get sessionId() { return sessionId }, get localUser() { return lobby.user(owner) },
    say: text => say(owner, text, true) }
}
