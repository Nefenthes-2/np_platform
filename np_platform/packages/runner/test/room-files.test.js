import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import en from '../locales/en.js'
import strings from '../locales/room-files.js'
import { roomFiles } from '../ui/room-files.js'
import { copyDesk } from '../src/copy-desk.js'

const org = { id: 'owner-after-delegation', name: 'Организатор', online: true }
const gm = { id: 'gm', name: 'Ведущий', online: true }
const member = { id: 'ira', name: 'Ира', online: true }
const table = {
  me: org.id, hostId: org.id, gmId: gm.id, connection: 'host', members: [org, gm, member],
  view: { role: 'player', sessionId: 'desk', revision: 1 },
  extras: { copies: { requests: [], offers: [], history: [] }, move: { phase: 'idle' }, hosts: [member.id] },
}

const unexpected = () => assert.fail('Unexpected UI access or request')
const client = (state, api = { exchange: unexpected }) => roomFiles({
  api, status: () => state, show: unexpected, close: unexpected, setLive: unexpected, room: unexpected,
})

test('Материалы · без комнаты и у прежнего клиента нет управления, запросов и диалога', () => {
  for (const state of [null, {}, { ...table, view: null }, { ...table, connection: 'local' },
    { ...table, connection: 'disconnected' }, { ...table, connection: 'offline' }, { ...table, practice: true },
    { ...table, hostId: null }, { ...table, me: null }, { ...table, extras: {} },
    { ...table, view: { ...table.view, sessionId: null } }, { ...table, view: { ...table.view, role: 'unknown' } },
    { ...table, members: [{ ...org, online: false }, member] }]) {
    const ui = client(state)
    assert.equal(ui.actions(member), null)
    assert.equal(ui.panel(), null)
    ui.open()
  }
  assert.equal(client(table, {}).panel(), null)
  client(table, {}).open()
})

test('Материалы · ID gm, игровая роль и совпадение ID в клиенте не дают полномочий владельца', () => {
  for (const me of [org.id, gm.id, member.id]) {
    for (const role of ['gm', 'player']) {
      const ui = client({ ...table, connection: 'client', me, view: { ...table.view, role } })
      assert.equal(ui.actions(member), null)
      assert.equal(ui.actions(org), null)
    }
  }
  assert.equal(client({ ...table, me: gm.id }).actions(member), null)
})

test('Материалы · нельзя отправить самому себе, отключившемуся или уже заменённому участнику', () => {
  const ui = client(table)
  for (const target of [undefined, org, { ...member, online: false }, { ...member, id: 'left' },
    { ...member, name: 'Старое имя' }]) assert.equal(ui.actions(target), null)
})

test('Материалы · предупреждения реального copyDesk переведены, переменные и общие подписи совпадают', async () => {
  const catalog = { ...en, ...strings }
  const slots = text => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [source, value] of Object.entries(strings)) {
    assert.ok(value.trim(), source)
    assert.deepEqual(slots(value), slots(source), source)
    if (Object.hasOwn(en, source)) assert.equal(en[source], value, source)
  }
  const source = await readFile(new URL('../ui/room-files.js', import.meta.url), 'utf8')
  for (const [, phrase] of source.matchAll(/\bt\('([^']+)'/g)) assert.ok(Object.hasOwn(catalog, phrase), phrase)
  const files = { project: 'Игра.npprj', save: 'Игра.npsave', pack: 'Изменения.nppack' }
  const desk = copyDesk({
    people: () => table.members, snapshot: () => ({ ...table.view, hostId: org.id, gmId: gm.id,
      title: 'Игра', version: '1.0', stamp: 'a', buildId: 'b' }),
    produce: ({ kind }) => ({ name: files[kind], bytes: Buffer.of(1), items: ['Первая правка'] }),
  })
  for (const kind of Object.keys(files)) {
    const file = desk.command(org.id, 'preview', { kind, to: member.id })
    assert.ok(strings[file.warning], kind)
    assert.doesNotMatch(strings[file.warning], /[а-яё]/iu)
  }
  desk.dispose()
})
