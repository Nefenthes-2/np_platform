import { randomUUID } from 'node:crypto'
import { addresses, chatText, options } from './src/channel.js'
import { startRoom } from './src/room.js'
import { chatEntry, freeRoll, guestMessage } from './src/chat.js'
import { enterRoom } from './src/client.js'
import { createSketches } from './src/sketches.js'
import { imageUrl } from './src/pictures.js'

function pictures(assets, view) {
  const result = new Map()
  const keys = new Set(Object.values(view.entities).map(entity => entity.portrait))
  // Only the active board's background, when explicitly present in this
  // recipient's projection, is eligible for the regular image transport.
  if (view.map?.background) keys.add(view.map.background)
  for (const portrait of keys) {
    if (!portrait || !Object.hasOwn(assets, portrait)) continue
    const url = imageUrl(assets[portrait])
    if (url) result.set(portrait, url)
  }
  return Object.fromEntries(result)
}

export function createRunnerService({ onChange = () => {} } = {}) {
  let engine, assets, room, link, lost, operation
  let gridPolicy, excursion
  let message = ''
  let localChat = []
  let bindings = []
  const gm = { id: 'gm', name: 'Ведущий', online: true, inkSlot: 0 }
  const sketches = createSketches(randomUUID)

  function status() {
    if (link || lost) {
      const current = link ?? lost
      return {
        ...structuredClone({
          connection: link ? 'client' : 'disconnected', me: current.id, endpoint: current.endpoint,
          view: link?.view ?? null, members: link?.members ?? [],
          pool: link?.pool ?? [], requested: link?.requested ?? null, notice: link?.notice ?? '',
          chat: link?.chat ?? [], sketches: link?.sketches ?? [], recovery: link?.recovery ?? null, message,
        }),
        portraits: { ...link?.portraits },
      }
    }
    const view = engine?.view('gm') ?? null
    return {
      connection: room ? 'host' : engine ? 'local' : 'offline', me: engine ? 'gm' : null,
      view, portraits: view ? pictures(assets, view) : {}, message,
      ...(view && gridPolicy && { gridPolicy }),
      ...(view && excursion && { excursion: structuredClone(excursion) }),
      sketches: view ? structuredClone(sketches.visible(view)) : [],
      endpoint: room ? { ...room.endpoint } : null,
      addresses: engine && !room ? [...bindings] : [],
      ...structuredClone(room?.offers() ?? {}),
      ...structuredClone(room?.lobby() ?? { members: engine ? [gm] : [], chat: localChat }),
    }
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
    room = link = lost = null
    message = ''
  }

  function close() {
    resetNetwork()
    engine = assets = null
    gridPolicy = excursion = undefined
    sketches.reset()
    localChat = []
    return changed()
  }

  function open(session, build, context = {}) {
    if (session.view('gm')?.role !== 'gm') throw Error('Для открытия партии требуется сессия ведущего.')
    resetNetwork()
    engine = session
    sketches.reset()
    gridPolicy = build.grid
    excursion = context.excursion
    assets = build.assets ?? {}
    bindings = addresses()
    localChat = []
    return changed()
  }

  // Смена редакции сохраняет подключение и чат. Старая команда не может
  // попасть в новую сессию даже при одинаковом номере ревизии.
  function replace(session, build, commit, context = {}) {
    requireGM()
    if (operation) throw Error('Дождитесь подключения к комнате.')
    room?.checkEdition()
    const previous = engine.view('gm').sessionId
    const next = session.view('gm')
    if (next?.role !== 'gm' || !next.sessionId || next.sessionId === previous)
      throw Error('Нужна новая сессия ведущего.')
    commit()
    engine = session
    sketches.reset(next.sessionId)
    gridPolicy = build.grid
    excursion = context.excursion
    assets = build.assets ?? {}
    if (!room) return changed()
    room.edition(previous, context.notice)
    return status()
  }

  function requireGM() {
    if (!engine || link || lost) throw Error('Доступно только ведущему открытой партии.')
  }

  function save() {
    requireGM()
    return engine.save()
  }

  function run(method, cmd) {
    if (lost) throw Error('Нет связи. Вернитесь в комнату.')
    if (!link && !engine) throw Error('Сначала откройте партию.')
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) throw Error('Проверьте параметры команды.')
    const { sessionId, revision } = link?.view ?? (cmd.sessionId && cmd.revision != null ? cmd : engine.view('gm'))
    const request = { sessionId, revision, requestId: randomUUID(), ...cmd }
    if (link) return link.request(method, { cmd: request })
    if (method === 'dispatch' && request.kind === 'sketch') {
      const view = engine.view('gm')
      const result = sketches.dispatch('gm', view, request)
      if (result.ok && !result.duplicate) {
        if (room) room.publishSketches()
        else changed()
      }
      return { ...result, view }
    }
    if (room && method === 'dispatch' && ['pool', 'declineControl'].includes(request.kind)) return room.manage(request)
    const answer = engine[method]('gm', request)
    if (method === 'dispatch' && answer.ok && !answer.duplicate) {
      if (room) room.publish()
      else changed()
    }
    return answer
  }

  async function sendChat(text) {
    // Только локальный вызов ведущего через тот же мост. Проверку роли
    // выполняем до обращения к каналу, результат не попадает в историю.
    if (text?.kind === 'gmRoll') {
      requireGM()
      return { ok: true, roll: freeRoll(chatText(text.formula)) }
    }
    const value = chatText(text)
    if (link) await link.request('chat', { text: guestMessage(value) })
    else if (room) room.say(value)
    else {
      requireGM()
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
      if (handle.stop) room = handle
      else link = handle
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
    requireGM()
    const config = options(opts, true)
    const game = {
      view: id => engine.view(id),
      sketches,
      portraits: view => pictures(assets, view),
      check: (id, cmd) => engine.check(id, cmd),
      dispatch: (id, cmd) => engine.dispatch(id, cmd),
      changed,
      failed() {
        room?.stop()
        room = null
        message = 'Сетевая комната закрыта из-за ошибки. Локальная партия продолжается.'
        changed()
      },
    }
    try { return await begin(signal => startRoom(config, game, signal)) }
    catch (error) {
      if (error.code === 'EADDRINUSE') throw Error('Порт уже занят. Укажите другой порт.')
      if (error.code === 'EADDRNOTAVAIL') throw Error('Адрес недоступен. Проверьте сеть или VPN.')
      throw error
    }
  }

  const callbacks = {
    changed(current) { if (link === current) changed() },
    lost(current, ended, detail) {
      if (link !== current) return
      const { id, name, key, ticket, endpoint, fingerprint } = current
      const unsure = current.unsure ?? current.drawing
      lost = ended ? null : { id, name, key, ticket, endpoint, fingerprint, unsure }
      link = null
      message = ended ? detail : 'Связь с ведущим потеряна. Действия приостановлены.'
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

  return { open, replace, save, status, dispatch: cmd => run('dispatch', cmd), check: cmd => run('check', cmd),
    host, join, reconnect, sendChat, leave, close }
}
