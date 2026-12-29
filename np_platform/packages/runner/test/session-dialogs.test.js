import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { sessionDialogs } from '../ui/session-dialogs.js'
import messages from '../locales/session-dialogs.js'
import en from '../locales/en.js'

const active = {
  connection: 'host', me: 'owner', hostId: 'owner', gmId: 'owner',
  view: { role: 'gm', sessionId: 'one' },
  extras: { changes: { revision: 1, count: 1, away: false } },
}
const unexpected = () => assert.fail('Unexpected dialog or exchange')
function shell(status, report = unexpected) {
  return sessionDialogs({ api: { exchange: unexpected }, status, show: unexpected,
    close: unexpected, room: unexpected, setLive: unexpected, update: unexpected, report })
}

test('Изменения ГМа · оба входа проверяют действующую роль и наличие сервиса до открытия окна', () => {
  let state = active
  const dialogs = shell(() => state)
  for (const seat of [null, {}, { ...active, view: null }, { ...active, view: { role: 'gm' } },
    { ...active, connection: 'disconnected' }, { ...active, extras: {} }, { ...active, extras: undefined },
    { ...active, gmId: 'other', view: { ...active.view, role: 'player' } },
    { ...active, connection: 'client', view: { ...active.view, role: 'player' } }]) {
    state = seat
    dialogs.open()
    dialogs.capture('hero')
  }
  const unavailable = sessionDialogs({ status: () => active, show: unexpected })
  unavailable.open()
  unavailable.capture('hero')
})

test('Изменения ГМа · в вылазке нельзя сохранить объект основной карты или заменить текущее окно', () => {
  const notices = []
  for (const connection of ['local', 'host', 'client']) {
    const state = { ...active, connection, extras: { changes: { ...active.extras.changes, away: true } } }
    shell(() => state, (text, error) => notices.push({ text, error })).capture('private-id')
  }
  assert.equal(notices.length, 3)
  assert.ok(notices.every(({ text, error }) => error && text && !text.includes('private-id')))
})

test('Изменения ГМа · английские подписи, числа и имена согласованы со словарём Runner', async () => {
  const script = await readFile(new URL('../ui/session-dialogs.js', import.meta.url), 'utf8')
  const slots = text => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [, phrase] of script.matchAll(/'([^'\n]*[а-яё][^'\n]*)'/giu))
    assert.ok(Object.hasOwn(messages, phrase) || Object.hasOwn(en, phrase), phrase)
  for (const [source, translated] of Object.entries(messages)) {
    assert.ok(translated.trim(), source)
    assert.deepEqual(slots(translated), slots(source), source)
    if (Object.hasOwn(en, source)) assert.equal(translated, en[source], source)
  }
})
