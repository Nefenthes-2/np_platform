import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { buildProject } from '../../project/index.js'
import { guests } from '../../engine/qa/guests.js'
import { modifierProject } from '../../engine/qa/modifiers.js'
import { readLanguage, setLanguage, t } from '../locale.js'
import messages from '../locales/modifiers.js'
import { modifierCommand, modifierText } from '../ui/modifiers.js'

const language = readLanguage()
afterEach(() => setLanguage(language))
const action = { kind: 'action', actor: 'vera', action: 'Настроить' }
const edit = { kind: 'modifier', actor: 'vera', action: 'Настроить', by: -1 }

test('Поправки · переводы сохраняют пользовательские подписи, числа и приватную причину', () => {
  const view = { role: 'gm', entities: { vera: { label: 'Отмена $&', actions: [{ name: action.action, label: 'Сохранить {by}' }] } } }
  const reason = 'Порог {actor} $&'
  const entry = { kind: 'modifier', command: { ...edit, reason }, text: 'Текст игрока' }
  setLanguage('ru')
  assert.equal(modifierCommand(entry, view), 'Отмена $& · Сохранить {by} · поправка −1 · ' + reason)
  assert.equal(modifierText({ base: 6, by: -1, total: 5, reason }), '6 − 1 = 5 · ' + reason)
  assert.equal(modifierText(), '')
  setLanguage('en')
  assert.equal(modifierCommand(entry, view), 'Отмена $& · Сохранить {by} · modifier −1 · ' + reason)
  assert.equal(modifierCommand(entry, { role: 'player' }), entry.text)
  assert.equal(modifierCommand({ ...entry, command: { ...edit, by: null } }, view), 'Отмена $& · Сохранить {by} · modifier cleared')
  for (const [source, expected] of Object.entries(messages)) assert.equal(t(source), expected, source)
})

async function handoff(from, next, clients) {
  const sessionId = from.status().view.sessionId
  assert.ok((await from.dispatch({ kind: 'delegate', player: next.status().me })).ok)
  const until = Date.now() + 5000
  while (clients.some(client => client.status().view.sessionId === sessionId || client.status().gmId !== next.status().me)) {
    if (Date.now() > until) assert.fail('Передача роли не дошла до всех участников')
    await wait(5)
  }
}

test('TLS · два игрока, закрытая поправка, передача роли и единственный расход при повторном запросе', async t => {
  const { gm, a, b, send, one, two } = await guests(t, buildProject(modifierProject('hex')))
  const clients = [gm, a, b]
  await send(gm, { kind: 'assign', actor: 'vera', player: one.me })
  await send(gm, { kind: 'assign', actor: 'mark', player: two.me })
  assert.equal((await a.dispatch(edit)).code, 'FORBIDDEN')
  assert.equal((await b.check(edit)).code, 'FORBIDDEN')
  const old = gm.status().view.sessionId
  const secret = 'Причина ведущего'
  await send(gm, { ...edit, reason: secret })
  for (const client of [a, b]) assert.doesNotMatch(JSON.stringify(client.status()), /Причина ведущего|modifier/)
  assert.equal((await a.check(action)).modifier, undefined)
  const ready = gm.save()
  await handoff(gm, b, clients)
  assert.deepEqual(gm.save(), ready)
  assert.equal(b.status().view.role, 'gm')
  assert.equal((await b.check(action)).modifier.reason, secret)
  assert.equal((await gm.dispatch(edit)).code, 'FORBIDDEN')
  assert.equal((await a.dispatch({ ...action, sessionId: old })).ok, false)
  assert.doesNotMatch(JSON.stringify(gm.status()), /Причина ведущего/)
  await send(b, { ...edit, reason: 'Напарник', visibility: 'owner', by: 2 })
  const before = gm.save()
  const check = await a.check(action)
  assert.equal(check.modifier.total, 8)
  assert.equal(check.modifier.reason, 'Напарник')
  assert.deepEqual(gm.save(), before)
  assert.doesNotMatch(JSON.stringify(gm.status()), /Напарник/)
  const { revision, sessionId } = a.status().view
  const request = { ...action, revision, sessionId, requestId: 'send-once' }
  await send(a, request)
  const played = gm.save()
  assert.equal(played.journal.at(-1).receipts[0].rolls.length, 1)
  assert.equal(played.world.entities.vera.fields.отчёты, 1)
  assert.equal(played.world.entities.vera.fields.навык, 6)
  assert.equal(played.modifiers, undefined)
  assert.equal(a.status().view.journal.at(-1).modifier.total, 8)
  assert.equal((await a.dispatch(request)).duplicate, true)
  assert.deepEqual(gm.save(), played)

  await handoff(b, gm, clients)
  assert.doesNotMatch(JSON.stringify(b.status()), /Причина ведущего|Напарник/)
  assert.equal((await b.dispatch(edit)).code, 'FORBIDDEN')
  assert.deepEqual(gm.save(), played)
  assert.equal(gm.status().view.journal.at(-1).modifier.reason, 'Напарник')
})
