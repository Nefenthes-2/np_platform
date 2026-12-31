import { randomUUID } from 'node:crypto'
import { addresses, chatText, hostError, options, probeHost } from './src/channel.js'
import { startRoom } from './src/room.js'
import { chatEntry, freeRoll, guestMessage } from './src/chat.js'
import { enterRoom } from './src/client.js'
import { createSketches } from './src/sketches.js'
import { createPaper } from './src/paper.js'
import { roomMusic } from './src/music.js'
import { createPresence, intermissionDenial, roomStatus } from './src/presence.js'
import { copyPortraits, pictureCatalog } from './src/pictures.js'
import { observers, seatOf } from './src/extensions.js'
import { exchangeAnswer, exchangeCall, exchangeRequest, expired, paused } from './src/exchange.js'

export function createRunnerService({ onChange = () => {}, extensions = {} } = {}) {
  let engine, gameId, room, link, lost, operation
  const pictures = pictureCatalog()
  let gridPolicy, excursion, localSessionId
  let message = '', hold = false
  let localChat = [], localPaper
  let bindings = []
  const gm = { id: 'gm', name: 'Ведущий', online: true, inkSlot: 0 }
  const sketches = createSketches(randomUUID)
  const presence = createPresence(recipients => {
    if (room) room.publishPresence(recipients)
    else if (engine && !link && !lost) changed()
  })
  const music = roomMusic({
    viewFor: seat => engine.view(seat.gm ? 'gm' : seat.id),
    frozen: () => hooks.frozen(), refresh: refreshExtras,
  })
  const hooks = observers(extensions, () => {
    message = 'Не удалось обновить служебные данные комнаты. Проверьте состояние партии.'
  }, music, presence)

  function status() {
    if (link || lost) {
      const current = link ?? lost
      const connection = link ? 'client' : 'disconnected'
      return {
        ...structuredClone({
          connection, me: current.id, endpoint: current.endpoint, view: link?.view ?? null,
          ...roomStatus(connection, link?.view, link?.members ?? [], link?.presence, link?.latencyMs),
          gmId: link?.gmId ?? null, hostId: link?.hostId ?? null,
          pool: link?.pool ?? [], requested: link?.requested ?? null, notice: link?.notice ?? '',
          ...(link?.view.role === 'gm' && { requests: link.requests }),
          chat: link?.chat ?? [], sketches: link?.sketches ?? [], recovery: link?.recovery ?? null,
          paper: link?.paper ?? null,
          extras: link?.extras ?? null, message: link?.pictureWarning || message,
          ...(link?.addresses && hooks.canHost() && { addresses: link.addresses }),
        }),
        portraits: copyPortraits(link?.portraits),
      }
    }
    const id = engine ? 'gm' : null
    const { view, ...seat } = room?.local() ?? {
      me: id, gmId: id, hostId: id, view: engine?.view('gm') ?? null,
      members: engine ? [gm] : [], chat: localChat,
    }
    // The local seat changes command sessions only on open, replace or a
    // leadership transition. Remember the published id for binary blocks.
    if (!room) localSessionId = view?.sessionId
    const connection = room ? 'host' : engine ? 'local' : 'offline'
    const frame = view && presence.frame(seat.me, view)
    return {
      connection, ...structuredClone(seat),
      ...roomStatus(connection, view, seat.members, frame),
      paper: room ? seat.paper : localPaper?.summary(gm.id) ?? null,
      view, portraits: view ? pictures.portraits(view) : {},
      extras: view ? hooks.summary(room?.ownerSeat() ?? seatOf(gm, true, true, view.sessionId), view) : null,
      message,
      ...(view?.role === 'gm' && gridPolicy && { gridPolicy }),
      ...(view?.role === 'gm' && excursion && { excursion: structuredClone(excursion) }),
      sketches: view ? structuredClone(sketches.visible(view)) : [],
      endpoint: room ? { ...room.endpoint } : null,
      addresses: engine && !room ? [...bindings] : [],
    }
  }

  // Сводка и состояние Engine публикуются одним согласованным кадром.
  // В частности, commit может уведомить об изменении библиотеки.
  function holdRefresh(call) {
    const previous = hold
    hold = true
    try { return call() }
    finally { hold = previous }
  }

  function changed() {
    const current = status()
    onChange(current)
    return current
  }

  function leave(reason) {
    resetNetwork(reason)
    return changed()
  }

  function resetNetwork(reason) {
    operation?.abort()
    operation = null
    // Только локальный ведущий может указать причину закрытия всей комнаты.
    room?.stop(reason)
    link?.leave()
    if (room || link || lost || engine) hooks.reset()
    presence.reset()
    pictures.clear()
    localSessionId = undefined
    room = link = lost = null
    message = ''
  }

  function close(reason) {
    const transferred = room && reason === 'transferred'
    resetNetwork(reason)
    if (transferred) message = 'Передача хоста зафиксирована. Дождитесь нового приглашения.'
    music.clear()
    engine = gameId = localPaper = null
    pictures.load()
    gridPolicy = excursion = undefined
    sketches.reset()
    localChat = []
    return changed()
  }

  function open(session, build, context = {}) {
    if (session.view('gm')?.role !== 'gm') throw Error('Для открытия партии требуется сессия ведущего.')
    resetNetwork()
    music.clear()
    engine = session
    gameId = randomUUID()
    localPaper = createPaper()
    sketches.reset()
    gridPolicy = build.grid
    excursion = context.excursion
    pictures.load(build.assets)
    bindings = addresses()
    localChat = []
    return changed()
  }

  // Смена редакции сохраняет подключение и чат. Старая команда не может
  // попасть в новую сессию даже при одинаковом номере ревизии.
  function replace(session, build, commit, context = {}) {
    requireOwner()
    if (operation) throw Error('Дождитесь подключения к комнате.')
    if (presence.active) {
      const { code, message } = intermissionDenial()
      throw Object.assign(Error(message), { code, expose: true })
    }
    room?.checkEdition()
    const keepLeader = context.keepLeader === true
    const applied = keepLeader && room?.workshopRpc(context.workshopSeat)
    if (context.workshopSeat != null && !applied) throw expired()
    const before = engine.view('gm')
    const previous = before.sessionId
    const next = session.view('gm')
    if (next?.role !== 'gm' || !next.sessionId || next.sessionId === previous)
      throw Error('Нужна новая сессия ведущего.')
    holdRefresh(commit)
    if (!keepLeader && !context.excursion && !excursion) music.clear()
    localSessionId = next.sessionId
    engine = session
    // Workshops rotate the command session but continue the same timeline.
    // Keep an outstanding Travel autosave due even during a stream of edits.
    if (applied || (context.workshop === true && keepLeader && (!room || room.localUser === 'gm'))) {
      sketches.continueWorkshop(before, next)
    } else {
      gameId = randomUUID()
      sketches.reset(next.sessionId)
    }
    gridPolicy = build.grid
    excursion = context.excursion
    pictures.load(build.assets)
    if (!room) {
      presence.rotate()
      hooks.reset()
      return changed()
    }
    room.edition(previous, context.notice, undefined, keepLeader, applied)
    return status()
  }

  function requireOwner() {
    if (!engine || link || lost) throw Error('Доступно только ведущему открытой партии.')
  }

  // Только для локального процесса владельца. Транспорт не экспортирует
  // этот метод. Для экрана всегда используем status().view.
  function ownerView() {
    requireOwner()
    return engine.view('gm')
  }

  // Мастерская и смена роли продолжают партию. У команд и запросов
  // обмена остаётся собственная проверка текущей сессии и прав.
  function ownerGameId() {
    requireOwner()
    return gameId
  }

  function save() {
    requireOwner()
    return engine.save()
  }

  function run(method, cmd) {
    if (lost) throw Error('Нет связи. Вернитесь в комнату.')
    if (!link && !engine) throw Error('Сначала откройте партию.')
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) throw Error('Проверьте параметры команды.')
    const { sessionId, revision } = link?.view ?? (cmd.sessionId && cmd.revision != null
      ? cmd : engine.view(room?.localUser ?? 'gm'))
    const request = { sessionId, revision, requestId: randomUUID(), ...cmd }
    if (link) return link.request(method, { cmd: request })
    if (room) return room.localCommand(method, request)
    if (method === 'dispatch' && hooks.frozen()) return paused()
    if (request.kind === 'paper') {
      const view = engine.view('gm')
      const result = localPaper.run(gm.id, method === 'check', request, view)
      if (method === 'check') return result
      if (result.ok && !result.duplicate) changed()
      return { ...result, view }
    }
    if (method === 'dispatch' && request.kind === 'sketch') {
      const view = engine.view('gm')
      const result = sketches.dispatch('gm', view, request)
      if (result.ok && !result.duplicate) changed()
      return { ...result, view }
    }
    if (method === 'check') return engine.check('gm', request)
    const answer = hooks.dispatch(engine, seatOf(gm, true, true, sessionId), request)
    if (answer.ok && !answer.duplicate) changed()
    return answer
  }

  // Служебное выполнение отмены после проверки прав приложением хоста.
  // Внешний запрос не может указать исполнителя, ревизию или свой номер.
  function gmCommand(body, sessionId, revision) {
    requireOwner()
    if (body?.kind !== 'set' || Object.keys(body).some(k => !['kind', 'actor', 'field', 'value'].includes(k)))
      return { ok: false, code: 'INVALID', message: 'Для отмены нужна команда изменения поля.' }
    const cmd = { ...body, requestId: randomUUID(), sessionId, revision }
    return room ? room.gmCommand(cmd) : run('dispatch', cmd)
  }

  function members() {
    if (!engine || link || lost) return []
    const canHost = hooks.canHost()
    return room ? room.members(canHost) : [{ id: gm.id, name: gm.name, host: true, gm: true, canHost }]
  }

  function refreshExtras() {
    if (hold || hooks.busy || !engine || link || lost) return
    holdRefresh(() => {
      room?.refreshExtras()
      changed()
    })
  }

  // Trusted process only. The authenticated seat comes from the current
  // exchange handler. No client RPC returns arbitrary completed uploads.
  function takeUpload(seat, id, purpose) {
    requireOwner()
    if (seat?.sessionId !== (room?.sessionId ?? engine.view('gm').sessionId)) throw expired()
    if (!members().some(m => m.id === seat.id && m.gm && m.host === seat.host)) throw expired()
    return music.take(seat, id, purpose)
  }

  async function exchange(op, payload = {}, sessionId) {
    if (lost || operation) throw Error('Нет связи со столом. Дождитесь подключения.')
    if (link) {
      const request = exchangeRequest(op, payload, sessionId, link.view.sessionId)
      return link.request('exchange', request)
    }
    requireOwner()
    const active = room, game = engine, key = gameId, scope = hooks.generation
    const block = op === 'upload.chunk' || op === 'music.chunk'
    const current = () => active?.sessionId ?? (block && localSessionId ? localSessionId : game.view('gm').sessionId)
    const author = active?.ownerSeat() ?? seatOf(gm, true, true, current())
    const request = exchangeRequest(op, payload, sessionId, author.sessionId)
    const valid = () => hooks.generation === scope && gameId === key && engine === game && room === active && !link && !lost &&
      sessionId === current()
    const result = await exchangeCall(hooks, author, request, valid)
    if (!valid()) throw expired()
    return exchangeAnswer(op, result)
  }

  async function sendChat(text, expectedSession) {
    // IPC may be delivered after a handoff. Bind the caller's choice of
    // recipient to the displayed session before consulting the current role.
    if (expectedSession !== undefined && (!expectedSession ||
        expectedSession !== (link?.view.sessionId ?? room?.sessionId ?? engine?.view('gm').sessionId)))
      throw Error('Стол изменился. Проверьте адресата.')
    if (text?.kind === 'gmRoll') {
      if ((link && link.view.role !== 'gm') || (room && room.localUser !== 'gm'))
        throw Error('Доступно только ведущему.')
      if (link) return link.request('gmRoll', { formula: chatText(text.formula), sessionId: link.view.sessionId })
      requireOwner()
      const current = engine, sessionId = room?.sessionId
      const roll = freeRoll(chatText(text.formula))
      // Даже локальный закрытый бросок возвращается через Promise.
      await Promise.resolve()
      if (current !== engine || sessionId !== room?.sessionId || link || lost)
        throw Error('Сессия сменилась. Проверьте стол перед следующим действием.')
      return { ok: true, roll }
    }
    const value = chatText(text)
    if (link) await link.request('chat', { text: guestMessage(value), sessionId: link.view.sessionId })
    else if (room) room.say(value)
    else {
      requireOwner()
      localChat.push(chatEntry((localChat.at(-1)?.id ?? 0) + 1, gm, value))
      if (localChat.length > 200) localChat.shift()
      changed()
    }
    return { ok: true }
  }

  async function begin(connect, resume = false) {
    if (room || link || operation || (!!lost !== resume)) throw Error('Завершите текущее подключение.')
    const pending = operation = new AbortController()
    try {
      const handle = await connect(pending.signal)
      if (pending.signal.aborted) {
        if (handle.stop) handle.stop()
        else handle.leave()
        throw Error('Подключение отменено.')
      }
      if (handle.stop) {
        presence.rotate()
        room = handle
      }
      else {
        if (engine && !lost) hooks.reset()
        presence.reset()
        pictures.clear()
        link = handle
      }
      lost = null
      message = ''
      return changed()
    } catch (error) {
      if (pending.signal.aborted) throw Error('Подключение отменено.')
      throw error
    } finally {
      if (operation === pending) operation = null
    }
  }

  async function host(opts) {
    requireOwner()
    const config = options(opts, true)
    const game = {
      view: id => engine.view(id),
      resume: () => engine.resume(),
      sketches, presence,
      pictures,
      check: (id, cmd) => engine.check(id, cmd),
      hooks,
      dispatch: (seat, cmd) => hooks.dispatch(engine, seat, cmd),
      changed,
      failed() {
        room?.stop()
        presence.reset()
        hooks.reset()
        room = null
        message = 'Сетевая комната закрыта из-за ошибки. Локальная партия продолжается.'
        changed()
      },
    }
    try { return await begin(signal => startRoom(config, game, signal)) }
    catch (error) { throw hostError(error) }
  }

  const callbacks = {
    canHost: hooks.canHost,
    reset: hooks.reset,
    changed(current) { if (link === current) changed() },
    lost(current, ended, detail) {
      if (link !== current) return
      hooks.reset()
      const { id, name, key, ticket, endpoint, fingerprint } = current
      const unsure = current.unsure ?? current.drawing
      lost = ended ? null : { id, name, key, ticket, endpoint, fingerprint, unsure }
      link = null
      message = ended || current.pictureWarning === detail ? detail : 'Связь с ведущим потеряна. Действия приостановлены.'
      changed()
    },
  }

  async function join(opts) {
    const config = options(opts)
    return begin(signal => enterRoom(config, null, callbacks, signal))
  }

  async function reconnect() {
    if (!lost) throw Error('Нет прерванного подключения.')
    const prior = lost
    return begin(signal => enterRoom({ ...prior.endpoint, name: prior.name }, prior, callbacks, signal), true)
  }

  return { open, replace, save, status, ownerView, ownerGameId,
    dispatch: cmd => run('dispatch', cmd), check: cmd => run('check', cmd),
    host, join, reconnect, sendChat, leave, close, exchange, refreshExtras, members, takeUpload,
    inRoom: () => !!(room || link), gmCommand, probeHost }
}
