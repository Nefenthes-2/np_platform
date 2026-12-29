import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { packDialogs } from '../ui/pack-dialogs.js'
import en from '../locales/en.js'
import messages from '../locales/pack-dialogs.js'

const approval = { id: 'check-1', revision: 3, fromName: 'Ведущий', count: 2 }

function seat() {
  return {
    connection: 'client', me: 'p1', hostId: 'owner', gmId: 'p2',
    view: { sessionId: 's1', role: 'player', revision: 3 },
    extras: { packs: { enabled: true, warning: false, key: 'conflicts', approval } },
  }
}

// Refusals happen before any DOM, network request or shared dialog change.
function blocked(status, ...names) {
  const unexpected = () => assert.fail('Unexpected UI access')
  const dialogs = packDialogs({ status: () => status, api: { exchange: unexpected },
    show: unexpected, setLive: unexpected, report: unexpected, close: unexpected })
  for (const name of names) assert.equal(dialogs[name](), false, name)
}

test('Пакеты · нет активного стола, ролей, сеанса или сведений о пакетах', () => {
  const s = seat()
  for (const status of [null, {}, { ...s, view: null }, { ...s, connection: 'disconnected' },
    { ...s, extras: {} }, { ...s, view: { ...s.view, role: 'unknown' } },
    { ...s, view: { ...s.view, sessionId: '' } }]) blocked(status, 'notice', 'open', 'approval')
})

test('Пакеты · без значимой ничьей нет окна даже при существующем отчёте', () => {
  const s = seat()
  Object.assign(s.extras.packs, { hasReport: true, written: true, overlaps: 8, count: 0 })
  blocked(s, 'notice', 'open', 'approval')
  s.view.role = 'gm'
  s.gmId = s.me
  blocked(s, 'notice', 'approval')
  s.connection = 'local'
  delete s.extras.packs.approval
  blocked(s, 'notice', 'approval')
})

test('Пакеты · владелец-игрок не получает список и не отвечает за другую ревизию или комнату', () => {
  const s = seat()
  s.me = s.hostId
  blocked(s, 'approval', 'open') // Even a matching seat ID on a client is not local ownership.
  s.connection = 'host'
  s.view.revision++
  blocked(s, 'approval', 'open')
  s.view.revision--
  s.me = 'p3'
  blocked(s, 'approval', 'open')
  delete s.me
  delete s.hostId
  blocked(s, 'approval', 'open')
})

test('Пакеты · без канала обмена закрытые окна недоступны даже локальному ведущему', () => {
  const s = seat()
  s.view.role = 'gm'
  s.connection = 'local'
  const ui = packDialogs({ api: {}, status: () => s, show: () => assert.fail('Unexpected UI access') })
  assert.equal(ui.open(), false)
  assert.equal(ui.approval(), false)
})

test('Пакеты · английские подписи и подстановки совместимы с общим словарём', async () => {
  const source = await readFile(new URL('../ui/pack-dialogs.js', import.meta.url), 'utf8')
  const slots = text => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [, phrase] of source.matchAll(/\bt\('([^']+)'/g)) assert.ok(Object.hasOwn(messages, phrase), phrase)
  for (const [phrase, translation] of Object.entries(messages)) {
    assert.ok(translation.trim(), phrase)
    assert.deepEqual(slots(translation), slots(phrase), phrase)
    if (Object.hasOwn(en, phrase)) assert.equal(en[phrase], translation, phrase)
  }
})
