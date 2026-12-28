import { createServer } from 'node:tls'
import { randomUUID } from 'node:crypto'
import { VERSION, certificate, channel, commandLimit, displayName, matches, nonce, orderedSender, proof, roomKey } from './channel.js'
import { chatEntry } from './chat.js'
import { sketchBoard } from './sketches.js'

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
  const peers = new Map(), wires = new Set(), sockets = new Set(), chat = []
  const gm = { id: 'gm', name, online: true, inkSlot: 0 }
  let stopped = false, sequence = 0
  let pool = []

  // Запросы живут только в комнате. Состав предлагает ведущий явно.
  // Никакое сообщение игрока не является командой назначения.
  function prune(view) {
    const roster = view.roster ?? view.turns.participants
    pool = pool.filter(id => roster.includes(id) && view.entities[id] && !view.entities[id].hidden && !view.assignments[id])
    for (const p of peers.values()) {
      if (p.wish && !pool.includes(p.wish)) {
        p.notice = view.assignments[p.wish] === p.id ? '' : 'Запрошенный персонаж больше недоступен.'
        p.wish = null
      }
    }
  }

  function offers() {
    const requests = []
    for (const p of peers.values()) if (p.wish) requests.push({ player: p.id, actor: p.wish })
    return { pool, requests }
  }

  function privateOffer(p, view) {
    const visible = pool.filter(id => Object.hasOwn(view.entities, id))
    return { pool: visible, requested: visible.includes(p.wish) ? p.wish : null, notice: p.notice || '' }
  }

  function manage(cmd) {
    const view = game.view('gm')
    const stale = { ok: false, code: 'STALE', message: 'Состав изменился. Проверьте список игроков.', view }
    if (cmd.sessionId !== view.sessionId || cmd.revision !== view.revision) return stale
    if (cmd.kind === 'pool') {
      const roster = view.roster ?? view.turns.participants
      if (!Array.isArray(cmd.participants) || cmd.participants.some(id =>
        !roster.includes(id) || view.entities[id].hidden || view.assignments[id])) return stale
      pool = [...new Set(cmd.participants)]
      prune(view)
      publish()
    } else {
      const p = peers.get(cmd.player)
      if (!p?.wish || p.wish !== cmd.actor) return stale
      p.wish = null
      p.notice = 'Ведущий отклонил запрос. Можно выбрать другого персонажа или написать в чат.'
      if (p.wire) p.wire.send({ type: 'state', ...state(p) })
      game.changed()
    }
    return { ok: true, view }
  }

  function members() {
    return [gm, ...Array.from(peers.values(), p => ({ id: p.id, name: p.name, online: !!p.wire, inkSlot: p.inkSlot }))]
  }

  function lobby() {
    return { members: members(), chat }
  }

  function historyFor(player) {
    return chat.filter(e => !e.whisper || e.whisper.id === player.id || e.from === player.id)
  }

  // A roster update replaces the chat as well, including on earlier clients.
  function updateLobby(except) {
    const roster = members()
    for (const p of peers.values()) {
      if (p.wire && p !== except) p.wire.send({ type: 'lobby', members: roster, chat: historyFor(p) })
    }
    game.changed()
  }

  function broadcast(msg, except) {
    for (const p of peers.values()) if (p.wire && p !== except) p.wire.send(msg)
    game.changed()
  }

  function checkEdition() {
    for (const p of peers.values()) {
      if (p.wire && !p.wire.canChangeEdition)
        throw Error('Участник «' + p.name + '» использует предыдущий Runner. Обновите клиент или дождитесь его выхода.')
    }
  }

  function edition(previous, notice = 'Ведущий обновил правила. Дождитесь подтверждения управления.') {
    pool = []
    for (const player of peers.values()) {
      player.wish = null
      player.last = null
      player.lastSketch = null
      player.notice = ''
      if (!player.wire) continue
      player.wire.sent.clear()
      player.wire.send({ type: 'edition', previous, ...state(player), notice })
    }
    game.changed()
  }

  function publish(except) {
    if (pool.length) prune(game.view('gm'))
    for (const p of peers.values()) {
      if (p.wire && p !== except) p.wire.send({ type: 'state', ...state(p) })
    }
    game.changed()
  }

  // Не рассылаем ни содержимое, ни сам факт добавления скрытой линии.
  // Полный state заново фильтрует рисунок при каждой смене карты и обзора.
  function publishSketches() {
    for (const p of peers.values()) {
      if (!p.wire) continue
      const view = game.view(p.id)
      const sketches = game.sketches.visible(view)
      const before = p.wire.sketches
      if (before.length === sketches.length && before.every((s, i) => s === sketches[i])) continue
      p.wire.sketches = sketches
      p.wire.send({ type: 'sketches', sessionId: view.sessionId, revision: view.revision,
        board: sketchBoard(view), sketches })
    }
    game.changed()
  }

  // Кэш направлен в одну сторону и привязан к одному сокету. После
  // скрытия объекта обе стороны забывают его больше не нужный портрет.
  function state(p, view = game.view(p.id)) {
    const portraits = game.portraits(view)
    const fresh = Object.fromEntries(Object.entries(portraits).filter(([id]) => !p.wire.sent.has(id)))
    p.wire.sent = new Set(Object.keys(portraits))
    p.wire.sketches = game.sketches.visible(view)
    return { view, portraits: fresh, sketches: p.wire.sketches, ...privateOffer(p, view) }
  }

  function say(member, text) {
    const entry = chatEntry(sequence + 1, member, text, peers, gm)
    sequence++
    chat.push(entry)
    if (chat.length > 200) chat.shift()
    if (entry.whisper) {
      // Локальный ведущий читает историю напрямую. На сеть выходит
      // ровно одна копия для участника переписки, в том числе его ответ.
      const id = entry.whisper.id === gm.id ? entry.from : entry.whisper.id
      peers.get(id).wire.send({ type: 'chat', entry })
      game.changed()
    } else broadcast({ type: 'chat', entry })
  }

  function request(p, { type, rpc, cmd, text }) {
    const wire = p.wire
    if (type === 'pong') return
    if (type === 'leave') {
      peers.delete(p.id)
      game.sketches.forget(p.id)
      p.wire = null
      wire.socket.end()
      updateLobby()
      return
    }
    if (typeof rpc !== 'string' || rpc.length > 64 || !['chat', 'check', 'dispatch'].includes(type))
      return wire.socket.destroy()
    // Учитываем размер пачки. Расчёт маршрута имеет отдельный бюджет,
    // поэтому подсветка большой карты не мешает подтвердить действие.
    const batch = type === 'check' && cmd?.kind === 'cells'
    const route = type === 'check' && cmd?.kind === 'route'
    const drawing = type === 'dispatch' && cmd?.kind === 'sketch'
    const rate = drawing ? wire.sketchRate : type !== 'check' ? wire.commandRate
      : route ? wire.routeRate : batch ? wire.cellRate : wire.checkRate
    if (!rate(batch && Array.isArray(cmd.cells) ? Math.max(8, cmd.cells.length) : 1))
      return wire.send({ type: 'error', rpc, message: 'Слишком много запросов. Повторите через секунду.' })
    if (type === 'chat') {
      try { say(p, text) }
      catch (error) { return wire.send({ type: 'error', rpc, message: error.message }) }
      return wire.send({ type: 'result', rpc, result: { ok: true } })
    }

    // Данные входа, имя и поля команды не определяют роль пользователя.
    // Команды администрирования не передаются движку с удалённого сокета.
    if (drawing) {
      const result = game.sketches.dispatch(p.id, game.view(p.id), cmd)
      p.lastSketch = { rpc, ok: result.ok }
      if (result.ok && !result.duplicate) publishSketches()
      return wire.send({ type: 'result', rpc, result })
    }
    if (type === 'dispatch' && cmd?.kind === 'requestControl') {
      const view = game.view(p.id)
      const ok = cmd.sessionId === view.sessionId && cmd.revision === view.revision &&
        (cmd.actor === null || (pool.includes(cmd.actor) && Object.hasOwn(view.entities, cmd.actor)))
      if (ok) {
        p.wish = cmd.actor
        p.notice = ''
        game.changed()
      }
      p.last = { rpc, ok }
      const result = ok ? { ok } : { ok, code: 'UNAVAILABLE', message: 'Обновите список свободных персонажей.' }
      return wire.send({ type: 'result', rpc, result, ...state(p, view) })
    }
    const playerMode = type === 'dispatch' && cmd?.kind === 'mode' &&
      typeof cmd.actor === 'string' && !Object.hasOwn(cmd, 'participants')
    const allowed = cmd?.kind === 'action' || cmd?.kind === 'route' || batch ||
      (type === 'dispatch' && (cmd?.kind === 'endTurn' || cmd?.kind === 'endTeam')) || playerMode
    let answer
    try {
      if (allowed) answer = game[type](p.id, cmd)
      else answer = { ok: false, code: 'FORBIDDEN', message: 'Команда недоступна игроку.' }
    } catch {
      answer = { ok: false, code: 'RULE', message: 'Не удалось обработать запрос.' }
    }
    const { ok, code, message, costs, duplicate } = answer
    const result = { ok, code, message, costs, duplicate }
    if (type === 'check') {
      if (ok && batch) result.cells = answer.cells
      if (ok && route) result.path = answer.path
      if (ok && (batch || route)) result.revision = answer.revision
      return wire.send({ type: 'result', rpc, result })
    }
    // Подтверждение сохраняем до записи в сокет. При возврате не повторяем
    // действие и не возвращаем ни старое представление, ни старую причину.
    p.last = { rpc, ok, duplicate: !!duplicate }
    wire.send({ type: 'result', rpc, result, ...state(p, answer.view) })
    if (ok && !duplicate) publish(p)
  }

  function accept(socket) {
    if (stopped) return socket.destroy()
    const challenge = nonce()
    let player, authorized = false
    const timeout = setTimeout(() => socket.destroy(), 12000)
    const wire = { socket, sent: new Set(), checkRate: rate(300), commandRate: rate(12), sketchRate: rate(40, 10),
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
      if (msg.id !== undefined) {
        const prior = peers.get(msg.id)
        if (!prior || !matches(prior.ticket, msg.ticket)) return reject('Не удалось подтвердить прежнего участника.')
        prior.wire?.socket.destroy()
        player = prior
      } else {
        let label
        try { label = displayName(msg.name) }
        catch (error) { return reject(error.message) }
        if (members().some(m => m.name.toLowerCase() === label.toLowerCase()))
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
      clearTimeout(timeout)
      socket.setTimeout(35000)
      wire.send({ type: 'welcome', id: player.id, ticket: player.ticket, last: player.last, lastSketch: player.lastSketch,
        members: members(), chat: historyFor(player), ...state(player) })
      updateLobby(player)
    })
    wire.send = orderedSender(socket, write)
    socket.once('close', () => {
      clearTimeout(timeout)
      wires.delete(wire)
      if (!stopped && player?.wire === wire) {
        player.wire = null
        updateLobby()
      }
    })
    wire.send({ type: 'hello', version: VERSION, salt, challenge })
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
    clearInterval(pulse)
    server.close()
    // Сохраняем рамку v1. Причину передаём только вошедшим участникам.
    const joined = new Set(Array.from(peers.values(), peer => peer.wire))
    for (const wire of wires) {
      wire.send(reason === 'hostOffline' && joined.has(wire) ? { type: 'ended', reason } : { type: 'ended' })
      wire.socket.end()
    }
    setTimeout(() => { for (const socket of sockets) socket.destroy() }, 1000).unref()
    for (const id of peers.keys()) game.sketches.forget(id)
    peers.clear()
  }
  return { endpoint: { host, port: server.address().port }, lobby, offers, manage, stop, publish, publishSketches,
    checkEdition, edition, say: text => say(gm, text) }
}
