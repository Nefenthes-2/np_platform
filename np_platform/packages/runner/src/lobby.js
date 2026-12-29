import { randomUUID } from 'node:crypto'
import { chatEntry } from './chat.js'
import { seatOf } from './extensions.js'

const invalid = (code, message) => ({ ok: false, code, message })
const stale = () => invalid('STALE', 'Состав изменился. Проверьте список игроков.')
const forbidden = () => invalid('FORBIDDEN', 'Команда недоступна игроку.')
const token = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 256

// Связь с сокетом хранится в peers. Роль принадлежит конкретному месту,
// а не имени, полю команды или записи в истории Engine.
export function createLobby(name, peers) {
  const owner = { id: 'gm', name, online: true, inkSlot: 0 }
  let leader = owner
  let pool = [], chat = [], sequence = 0

  const seats = () => [owner, ...peers.values()]
  const find = id => id === owner.id ? owner : peers.get(id)
  const online = p => p === owner || !!p?.wire && p.wire.socket.writable && !p.wire.socket.destroyed
  const canLead = p => p === owner || online(p) && p.wire.canLead
  const user = p => p === leader ? 'gm' : p.id
  const ids = () => ({ hostId: owner.id, gmId: leader.id })

  const seat = (p, sessionId) => seatOf(p, p === owner, p === leader, sessionId)

  // Служебный список для процесса владельца, без билетов, старых
  // подключений и без повторного вызова status() из обработчика summary.
  function participants(canHost) {
    return seats().filter(online).map(p => ({
      id: p.id, name: p.name, host: p === owner, gm: p === leader,
      canHost: p === owner ? canHost : p.wire.canHost === true,
    }))
  }

  function members() {
    return seats().map(p => ({
      id: p.id, name: p.name, online: online(p), inkSlot: p.inkSlot, canLead: canLead(p),
    }))
  }

  function roster(p) {
    return { ...ids(), members: members(), chat: chat.filter(e =>
      !e.whisper || e.whisper.id === p.id || e.from === p.id) }
  }

  function successor(p, cmd, view) {
    const keys = ['kind', 'player', 'revision', 'sessionId', 'requestId']
    if (Object.keys(cmd).some(k => !keys.includes(k)) || !token(cmd.player) ||
        !(token(cmd.requestId) || Number.isSafeInteger(cmd.requestId) && cmd.requestId >= 0))
      return invalid('INVALID', 'Проверьте команду передачи роли.')
    if (cmd.sessionId !== view.sessionId) return invalid('SESSION', 'Сессия сменилась.')
    if (cmd.revision !== view.revision) return stale()
    const next = find(cmd.player)
    if (p !== leader && !(p === owner && next === owner)) return forbidden()
    if (next === leader || !next || !canLead(next))
      return invalid('UNAVAILABLE', 'Выберите другого участника в сети с поддержкой передачи роли.')
    return { next }
  }

  function reset(next) {
    pool = []
    for (const p of seats()) {
      p.wish = p.last = p.lastSketch = null
      p.notice = ''
    }
    if (!next || next === leader) return
    // До первой передачи сохраняем старый ID. Для назначения владельцу
    // нужен обычный ID игрока, поскольку «gm» зарезервирован в Engine.
    if (owner.id === 'gm') owner.id = randomUUID()
    leader = next
    chat = chat.filter(e => !e.whisper)
    for (const e of chat) if (e.from === 'gm') e.from = owner.id
  }

  function prune(view) {
    const roster = view.roster ?? view.turns.participants
    pool = pool.filter(id => roster.includes(id) && view.entities[id] && !view.entities[id].hidden && !view.assignments[id])
    for (const p of seats()) {
      if (p.wish && !pool.includes(p.wish)) {
        p.notice = view.assignments[p.wish] === p.id ? '' : 'Запрошенный персонаж больше недоступен.'
        p.wish = null
      }
    }
  }

  function offers(p, view) {
    if (p === leader) {
      const requests = seats().filter(s => s.wish).map(s => ({ player: s.id, actor: s.wish }))
      return { pool, requests }
    }
    const visible = pool.filter(id => Object.hasOwn(view.entities, id))
    return {
      pool: visible, requested: visible.includes(p.wish) ? p.wish : null, notice: p.notice || '',
    }
  }

  function manage(p, cmd, view) {
    const current = cmd.sessionId === view.sessionId && cmd.revision === view.revision
    if (cmd.kind === 'requestControl') {
      if (p === leader) return forbidden()
      if (!current || !(cmd.actor === null || pool.includes(cmd.actor) && Object.hasOwn(view.entities, cmd.actor)))
        return invalid('UNAVAILABLE', 'Обновите список свободных персонажей.')
      p.wish = cmd.actor
      p.notice = ''
      return { ok: true }
    }
    if (p !== leader) return forbidden()
    if (!current) return stale()
    if (cmd.kind === 'pool') {
      const roster = view.roster ?? view.turns.participants
      if (!Array.isArray(cmd.participants) || cmd.participants.some(id =>
        !roster.includes(id) || view.entities[id].hidden || view.assignments[id])) return stale()
      pool = [...new Set(cmd.participants)]
      prune(view)
    } else {
      const target = find(cmd.player)
      if (!target?.wish || target.wish !== cmd.actor) return stale()
      target.wish = null
      target.notice = 'Ведущий отклонил запрос. Можно выбрать другого персонажа или написать в чат.'
    }
    return { ok: true }
  }

  function say(p, text, bound) {
    const players = new Map(seats().filter(s => s !== leader).map(s => [s.id, s]))
    const entry = chatEntry(sequence + 1, p, text, players, leader)
    if (entry.whisper && !bound && owner.id !== 'gm')
      throw Error('Ведущий сменился. Для личных сообщений обновите NP Runner.')
    sequence++
    chat.push(entry)
    if (chat.length > 200) chat.shift()
    return entry
  }

  return { owner, get leader() { return leader }, user, ids, members, roster, successor,
    seat, participants, online,
    reset, prune, offers, manage, say, get hasPool() { return pool.length > 0 } }
}
