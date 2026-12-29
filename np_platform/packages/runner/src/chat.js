import { randomInt } from 'node:crypto'
import { parseDice } from '../../../script.js'
import { chatText } from './channel.js'

export function freeRoll(notation) {
  const clean = notation.trim().replace(/\s*([+-])\s*/gu, '$1')
  let spec
  try { spec = parseDice(clean) }
  catch { throw Error('Укажите бросок, например /roll d20 или /roll 2d6+3.') }
  const { count, sides, bonus } = spec
  if (sides > 1_000_000_000 || !Number.isSafeInteger(count * sides + Math.abs(bonus)))
    throw Error('Для свободного броска выберите меньше граней или меньшую поправку.')
  // This is a social roll. It cannot change the campaign RNG or consume a turn.
  const values = Array.from({ length: count }, () => randomInt(1, sides + 1))
  const total = values.reduce((sum, value) => sum + value, bonus)
  const formula = count + 'd' + sides + (bonus ? (bonus > 0 ? '+' : '') + bonus : '')
  return { formula, values, bonus, total }
}

function whispered(text, peers) {
  const rest = text.slice(2).trim()
  const match = /^(?:"([^"]+)"|([^"\s]+))\s+([\s\S]+)$/u.exec(rest)
  if (!match) throw Error('Для личного сообщения укажите /w "Имя игрока" текст.')
  const name = (match[1] ?? match[2]).normalize('NFC').toLowerCase()
  const candidates = [...peers.values()]
  if (!match[1] && candidates.some(p => p.name.includes(' ') &&
      rest.normalize('NFC').toLowerCase().startsWith(p.name.toLowerCase() + ' ')))
    throw Error('Заключите имя в кавычки, например /w "Имя игрока" текст.')
  const target = candidates.find(p => p.name.toLowerCase() === name)
  if (!target?.wire && !target?.online) throw Error('Игрока с таким именем сейчас нет в комнате. Сообщение не отправлено.')
  return { whisper: { id: target.id, name: target.name }, text: chatText(match[3]) }
}

// Никогда не превращаем неизвестную команду в сообщение для всего стола.
// Второй раз разбираем вход на хосте, даже если клиент уже проверил строку.
function audience(text) {
  if (/^\/roll(?:\s|$)/i.test(text)) return 'roll'
  if (/^\/gm/i.test(text)) {
    if (!/^\/gm\s+\S/i.test(text)) throw Error('Сообщение не отправлено. Напишите /gm и через пробел текст для ведущего.')
    return 'gm'
  }
  if (/^\/w/i.test(text)) {
    if (!/^\/w\s+/i.test(text)) throw Error('Сообщение не отправлено. Поставьте пробел после /w и укажите имя в кавычках.')
    return 'player'
  }
  if (/^[\p{Cf}\s]*[\/\\／∕⁄]/u.test(text))
    throw Error('Сообщение не отправлено. Проверьте команду /gm, /w или /roll.')
  return 'all'
}

export function guestMessage(text) {
  const value = chatText(text)
  // Сервер, умеющий принимать только строки, отклонит этот объект.
  // Старому ведущему нельзя посылать /gm как обычную строку.
  return audience(value) === 'gm' ? { to:'gm', body:chatText(value.slice(3)) } : value
}

export function chatEntry(id, member, message, peers, host) {
  const base = { id, from: member.id, name: member.name, at: Date.now() }
  function toHost(body) {
    if (!host || member.id === host.id || !peers?.has(member.id))
      throw Error('Сообщение не отправлено. Команда /gm доступна игроку в комнате.')
    return { ...base, whisper:{ id:host.id, name:host.name }, text:chatText(body) }
  }
  if (message?.to === 'gm') return toHost(message.body)
  const text = chatText(message)
  const scope = audience(text)
  if (scope === 'gm') return toHost(text.slice(3))
  if (scope === 'roll') {
    const roll = freeRoll(text.slice(5))
    return { ...base, roll, text: roll.formula + ' → ' + roll.total }
  }
  if (scope === 'player') {
    if (member.id !== host?.id || !peers) throw Error('Личное сообщение игроку может отправить ведущий сетевой комнаты.')
    return { ...base, ...whispered(text, peers) }
  }
  return { ...base, text }
}
