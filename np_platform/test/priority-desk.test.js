import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildProject, decodeSave } from '../packages/project/index.js'
import { prepareParty, partyBytes } from '../desktop/party-state.js'
import { priorityDesk, readRoomReport } from '../desktop/priority-desk.js'

function setup(t, remote = false, disk = true, hidden = false, firstId = 'value2') {
  const root = mkdtempSync(join(tmpdir(), 'np-packs-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const source = JSON.parse(readFileSync(new URL('../examples/crossing.json', import.meta.url)))
  source.pack_format = 2
  source.packs = [2, 3].map(урон => ({ format: 2, id: урон === 2 ? firstId : 'value' + урон, version: '1',
    entities: { ira: { fields: { урон } } } }))
  source.campaign.ui.parameters = [{ id: 'ira', field: 'урон' }]
  if (!disk) writeFileSync(join(root, 'logs'), '')
  if (hidden) source.campaign.ui.fields.Путник.урон.visibility = 'gm'
  const basis = buildProject(source)
  let { home } = prepareParty({ source, basis, seed: 2026 })
  const owner = { id: 'owner', name: 'Влад', gm: !remote, host: true }
  const guest = { id: 'player', name: 'Юля', gm: remote, host: false }
  const people = [owner, guest]
  const leader = remote ? guest : owner
  let opened
  const desk = priorityDesk({
    home: () => home, away: () => false, people: () => people, root,
    install: candidate => { home = candidate; desk.publish() },
    openPath(path) { opened = path },
    notify() {},
  })
  desk.publish()
  return { desk, owner, guest, leader, people, root, source, basis, opened: () => opened,
    run: (op, data = {}, seat = leader) => desk.command(seat, op, data),
    info: (seat = leader) => desk.summary(seat, home.session.view(seat.gm ? 'gm' : seat.id)),
    current: () => home, bytes: () => partyBytes(home),
  }
}

const choose = { order: ['value2', 'value3'], settings: { value2: { priority: 10 } } }

test('PK-08. TXT готов до клика. Локальный ГМ открывает файл, игрок видит только общие сведения', async t => {
  const { root, run, info, guest, opened, current } = setup(t)
  const folder = join(root, 'logs', 'conflicts')
  const files = readdirSync(folder)
  assert.equal(files.length, 1)
  assert.equal(info().hasReport, true)
  assert.equal(info().written, true)
  assert.equal(info().count, 1)
  assert.equal(info(guest).count, 1)
  assert.doesNotMatch(JSON.stringify(info(guest)), /value2|урон|logs|ira|written|overlaps/)
  assert.throws(() => run('report.begin', {}, guest))
  assert.throws(() => run('packs.list', {}, guest))
  assert.deepEqual(await run('report.open'), { opened: true })
  assert.equal(opened(), join(folder, files[0]))
  const text = readFileSync(opened(), 'utf8')
  assert.match(text, /value2/)
  assert.match(text, /value3/)
  assert.match(text, /урон/)
  assert.equal(run('report.read').text, text)
  assert.equal(readdirSync(folder).length, 1)
  assert.equal(current().build.packReport.warnings, 1)
})

test('PK-08. У гостя нет счётчика для конфликта закрытых значений, даже у видимой фигуры', t => {
  const { guest, info } = setup(t, false, true, true)
  assert.equal(info(guest).warning, true)
  assert.equal(info(guest).count, null)
  assert.equal(info().count, 1)
})

test('PK-09. При недоступной папке ГМ видит текст и может повторить запись', async t => {
  const { root, run, info, guest } = setup(t, false, false)
  assert.equal(info().written, false)
  assert.ok(info().error)
  assert.doesNotMatch(info().error, /[A-Z]:[\\/]/)
  const result = await run('report.open')
  assert.match(result.text, /value3/)
  unlinkSync(join(root, 'logs'))
  assert.throws(() => run('report.retry', {}, guest))
  assert.deepEqual(run('report.retry'), { written: true })
  assert.equal(info().written, true)
  assert.equal(run('report.read').text, result.text)
})

test('PK-32. Начальные значения определяет выбор партии, после загрузки действуют те же слои', t => {
  const { run, info, current, bytes, source, basis } = setup(t)
  const before = bytes()
  const key = info().key
  const plan = run('packs.preview', choose)
  assert.deepEqual(bytes(), before)
  assert.equal(plan.warnings, 0)
  assert.equal(plan.changes.length, 1)
  assert.deepEqual(run('packs.confirm', { id: plan.id }), { pending: false })
  assert.notEqual(info().key, key)
  assert.equal(info().warning, false)
  assert.equal(info().hasReport, true)
  assert.equal(current().session.view('gm').entities.ira.fields.урон, 2)
  assert.throws(() => run('packs.confirm', { id: plan.id }))
  const state = decodeSave(bytes(), basis)
  const restored = prepareParty({ basis, source, state }).home
  assert.deepEqual(restored.session.save(), current().session.save())
  assert.equal(restored.build.id, current().build.id)
  assert.equal(source.pack_settings, undefined)
  assert.equal(buildProject(source).id, basis.id)
})

test('PK-05. Session Pack снимает ничью только по своему адресу. Исключение из экспорта не отменяет правку', t => {
  const { desk, current, info, run } = setup(t)
  const { session, changes } = current()
  const before = session.view('gm')
  const command = { sessionId: before.sessionId, revision: 0, requestId: 'explicit', kind: 'set',
    actor: 'ira', field: 'урон', value: 4 }
  const result = session.dispatch('gm', command)
  assert.equal(changes.record({ command, before, result, user: 'gm', author: 'ГМ' }), true)
  desk.publish()
  assert.equal(info().warning, false)
  assert.match(run('report.read').text, /Победитель session/)
  const key = info().key
  changes.exclude(changes.list()[0].key, true)
  desk.publish()
  assert.equal(info().key, key)
  assert.equal(info().warning, false)
  assert.equal(current().build.packReport.warnings, 1)
  const plan = run('packs.preview', choose)
  run('packs.confirm', { id: plan.id })
  assert.equal(current().changes.list()[0].before, 2)
  assert.equal(current().session.view('gm').entities.ira.fields.урон, 4)
})

test('PK-05. Слой ведущего не получает ID уже подключённого пакета session', t => {
  const { desk, current, run } = setup(t, false, true, false, 'session')
  const { session, changes } = current()
  const before = session.view('gm')
  const command = { sessionId: before.sessionId, revision: 0, requestId: 1, kind: 'set',
    actor: 'ira', field: 'урон', value: 4 }
  const result = session.dispatch('gm', command)
  assert.ok(changes.record({ command, before, result, user: 'gm', author: 'ГМ' }))
  desk.publish()
  assert.match(run('report.read').text, /Победитель \$session/)
})

test('PK-38. Владелец-игрок получает только согласование. Подготовку может подтвердить только её инициатор', async t => {
  const { run, info, owner, bytes, current } = setup(t, true)
  const original = bytes()
  assert.throws(() => run('report.begin', {}, owner))
  assert.throws(() => run('packs.preview', choose, owner))
  const report = await readRoomReport(run)
  assert.match(report.text, /value3/)
  const plan = run('packs.preview', choose)
  assert.throws(() => run('packs.confirm', { id: plan.id }, owner))
  assert.equal(run('packs.confirm', { id: plan.id }).pending, true)
  assert.equal(info().pending, true)
  assert.equal(info(owner).pending, undefined)
  assert.deepEqual(bytes(), original)
  assert.equal(info(owner).approval.id, plan.id)
  const summary = run('packs.proposal', { id: plan.id }, owner)
  assert.doesNotMatch(JSON.stringify(summary), /ира|урон|путь|entities|checksum/i)
  assert.throws(() => run('packs.answer', { id: plan.id, approve: true }))
  run('packs.answer', { id: plan.id, approve: false }, owner)
  assert.deepEqual(bytes(), original)
  assert.equal(info(owner).approval, undefined)
  assert.equal(info().pending, undefined)
  const { id } = run('packs.preview', choose)
  run('packs.confirm', { id })
  run('packs.answer', { id, approve: true }, owner)
  assert.equal(current().session.view('gm').entities.ira.fields.урон, 2)
  assert.equal(info(owner).approval, undefined)
})

test('PK-39. Старое подтверждение теряет силу после хода, смены роли и состава', t => {
  const { run, desk, owner, people, current, bytes } = setup(t, true)
  for (const change of [
    () => people.push({ id: 'p3', name: 'Павел', gm: false, host: false }),
    () => { const { session } = current()
      const { sessionId, revision } = session.view('gm')
      assert.equal(session.dispatch('gm', { kind: 'assign', player: 'p3', actor: 'ira',
        sessionId, revision, requestId: 'r' }).ok, true) },
    () => desk.clear(),
  ]) {
    const { id } = run('packs.preview', choose)
    run('packs.confirm', { id })
    change()
    const before = bytes()
    assert.throws(() => run('packs.answer', { id, approve: true }, owner))
    assert.deepEqual(bytes(), before)
    desk.clear()
  }
})
