import { randomInt } from 'node:crypto'
import { parseDice } from '../../../script.js'
import { chatText } from './channel.js'

function freeRoll(notation) {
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
  if (!target?.wire) throw Error('Игрока с таким именем сейчас нет в комнате. Сообщение не отправлено.')
  return { whisper: { id: target.id, name: target.name }, text: chatText(match[3]) }
}

// Only the host constructs a message. The wire accepts text, never an identity,
// audience, arrays of results or totals supplied by the sender.
export function chatEntry(id, member, message, peers) {
  const text = chatText(message)
  const base = { id, from: member.id, name: member.name, at: Date.now() }
  if (/^\/roll(?:\s|$)/i.test(text)) {
    const roll = freeRoll(text.slice(5))
    return { ...base, roll, text: roll.formula + ' → ' + roll.total }
  }
  // Never publish a mistyped whisper as ordinary chat, e.g. /w"Name" message.
  if (/^\/w/i.test(text)) {
    if (!/^\/w\s+/i.test(text)) throw Error('Сообщение не отправлено. Поставьте пробел после /w и укажите имя в кавычках.')
    if (member.id !== 'gm' || !peers) throw Error('Личное сообщение игроку может отправить ведущий сетевой комнаты.')
    return { ...base, ...whispered(text, peers) }
  }
  return { ...base, text }
}
