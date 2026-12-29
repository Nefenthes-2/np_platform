import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { buildProject, decodePack, decodeProject, decodeSave, encodeProject } from '../packages/project/index.js'

const status = game => game.table.status()
const id = game => status(game).view.sessionId
const ask = (game, op, payload = {}, sessionId = id(game)) => game.exchange(op, payload, sessionId)
const raw = (game, op, payload, sessionId = id(game)) => game.table.exchange(op, payload, sessionId)
const set = value => ({ kind: 'set', actor: 'ira', field: 'урон', value })
const priorities = { settings: { weak: { priority: 2 } } }

async function until(check) {
  const end = Date.now() + 8000
  while (!check()) {
    if (Date.now() > end) assert.fail('Нет ожидаемого обновления комнаты')
    await wait(10)
  }
}

async function setup(t, count = 2) {
  const root = await mkdtemp(join(tmpdir(), 'np-owner-'))
  const online = new Set()
  t.after(async () => {
    for (const game of online) game.close()
    await rm(root, { force: true, recursive: true, maxRetries: 4, retryDelay: 100 })
  })
  const local = async () => {
    const folder = join(root, String(online.size))
    await mkdir(folder)
    const game = gameController({ storage: { root: folder } })
    online.add(game)
    return game
  }
  const owner = await local()
  const source = await example('crossing')
  source.pack_format = 2
  source.packs = [2, 3].map(урон => ({ id: урон === 2 ? 'weak' : 'strong', version: '1', format: 2,
    entities: { ira: { fields: { урон } } } }))
  source.campaign.ui.parameters = [{ id: 'ira', field: 'урон' }]
  const png = await readFile(new URL('../web/portraits/goblin.png', import.meta.url))
  source.assets = { ...source.assets, sentry: { name: 'goblin.png', mime: 'image/png', data: png.toString('base64') } }
  source.campaign.ui.entities.goblin.portrait = 'sentry'
  const basis = buildProject(source)
  owner.play(source, { seed: 414 })
  const password = randomUUID()
  const endpoint = count ? (await owner.table.host({ name: 'Ольга', password, host: '127.0.0.1', port: 0 })).endpoint : null
  const add = async name => {
    const game = await local()
    await game.table.join({ ...endpoint, name, password })
    return game
  }
  const a = count ? await add('Лилия') : null
  const b = count > 1 ? await add('Роман') : null
  return { owner, source, basis, a, b, add, folder: join(root, '0') }
}

async function delegate(owner, target) {
  const result = await owner.table.dispatch({ kind: 'delegate', player: status(target).me })
  assert.ok(result.ok, result.message)
  await until(() => status(target).view.role === 'gm' && status(owner).view.role === 'player')
}

test('PK-10, 11, 12, 16. Локальная библиотека, правка параметра, отклонение и вылазка в одной партии', async t => {
  const { owner, basis } = await setup(t, 0)
  const failed = await owner.table.dispatch(set(false))
  assert.equal(failed.ok, false)
  assert.equal(status(owner).extras.changes.count, 0)
  const first = await ask(owner, 'packs.preview', priorities)
  assert.equal((await ask(owner, 'packs.confirm', { id: first.id })).pending, false)
  assert.equal(status(owner).view.entities.ira.fields.урон, 2)
  assert.equal((await owner.table.dispatch(set(4))).ok, true)
  const { stamp } = owner.generators('catalog')
  const template = presetGenerator('forest')
  owner.generators('write', { stamp, templates: [template] })
  const { items, revision } = await ask(owner, 'changes.list')
  assert.deepEqual(items.map(i => i.kind), ['parameter', 'library'])
  await ask(owner, 'changes.exclude', { key: items[1].key, excluded: true, revision })
  const arg = { revision: status(owner).extras.changes.revision, keys: [items[0].key] }
  const file = await ask(owner, 'changes.export', { ...arg, priority: 11, conflict_policy: 'atomic' })
  const pack = decodePack(file.bytes)
  assert.equal(pack.conflict_policy, 'atomic')
  assert.equal(pack.priority, 11)
  assert.equal(pack.generators, undefined)
  assert.deepEqual(pack.entities, { ira: { fields: { урон: 4 } } })
  const exec = kind => owner.table.dispatch({ kind, requestId: randomUUID(), sessionId: id(owner),
    revision: status(owner).view.revision,
    ...(kind === 'excursion' && { options: { template, grid: 'square', seed: '55', actors: ['ira', 'lev'] } }) })
  const trip = await exec('excursion')
  assert.ok(trip.ok, trip.message)
  const save = owner.download()
  assert.equal(decodeSave(save, basis).sessionChanges.changes.length, 2)
  assert.equal(status(owner).extras.changes.away, true)
  await assert.rejects(ask(owner, 'changes.undo', { revision: arg.revision, key: items[0].key }))
  owner.restore(save)
  assert.equal(status(owner).extras.changes.away, true)
  assert.ok((await exec('returnTrip')).ok)
  assert.equal((await ask(owner, 'changes.list')).items[1].excluded, true)
  const before = owner.download()
  await assert.rejects(ask(owner, 'changes.undo', { revision: revision - 1, key: items[0].key }))
  assert.deepEqual(owner.download(), before)
  await ask(owner, 'changes.undo', { revision: arg.revision, key: items[0].key })
  assert.equal(status(owner).view.entities.ira.fields.урон, 2)
  const after = await ask(owner, 'changes.list')
  await ask(owner, 'changes.undo', { revision: after.revision, key: after.items[0].key })
  assert.equal(status(owner).extras.changes.count, 0)
})

test('PK-08, 17–19, 26. Смена ведущего, контрольное сохранение и защита роли в реальной сети', async t => {
  const { owner, a, b, add, basis, folder } = await setup(t)
  const files = await readdir(join(folder, 'logs', 'conflicts'))
  assert.equal(files.length, 1)
  const report = await readFile(join(folder, 'logs', 'conflicts', files[0]), 'utf8')
  assert.equal(status(b).extras.changes, undefined)
  assert.equal(status(b).extras.packs.hasReport, undefined)
  await assert.rejects(raw(a, 'report.begin', { gm: true }))
  const role = id(a)
  await delegate(owner, a)
  await until(() => id(b) === id(a))
  assert.equal(status(owner).extras.changes, undefined)
  assert.equal((await ask(a, 'report.open')).text, report)
  assert.throws(() => owner.generators('catalog'))
  await assert.rejects(ask(owner, 'report.read'))
  await assert.rejects(raw(a, 'changes.list', {}, role))
  assert.ok((await a.table.dispatch(set(4))).ok)
  const aBefore = id(a)
  const original = owner.download()
  const snapshot = decodeSave(original, basis)
  assert.equal(snapshot.sessionChanges.changes[0].author, 'Лилия')
  assert.equal((await ask(a, 'changes.checkpoint')).pending, true)
  const approval = status(owner).extras.checkpoint
  assert.ok(approval)
  await assert.rejects(raw(a, 'changes.answer', { id: approval.id, approve: true }))
  await ask(owner, 'changes.answer', { id: approval.id, approve: true })
  await until(() => status(a).extras.changes.checkpoint?.ok)
  const target = join(folder, 'checkpoints')
  const dirs = await readdir(target)
  assert.equal(dirs.length, 1)
  assert.deepEqual(await readFile(join(target, dirs[0], 'party.npsave')), original)
  assert.ok(!JSON.stringify(status(a)).includes(folder))
  await delegate(a, b)
  await until(() => id(owner) === id(b))
  assert.deepEqual(owner.download(), original)
  assert.equal((await ask(b, 'changes.list')).items[0].author, 'Лилия')
  await assert.rejects(raw(a, 'report.begin', {}, aBefore))
  await assert.rejects(raw(a, 'report.begin', {}))
  await assert.rejects(raw(a, 'changes.list', { role: 'gm' }))
  b.table.leave()
  await until(() => status(owner).view.role === 'gm')
  const again = await add('Роман')
  assert.equal(status(again).view.role, 'player')
  assert.equal(status(again).extras.changes, undefined)
  await assert.rejects(raw(again, 'changes.list', {}))
})

test('PK-20–22, 42. Три вида копий, отказ, отзыв между порциями, одно получение и восстановление', async t => {
  const { owner, source, basis, a, b } = await setup(t)
  assert.equal((await owner.table.dispatch(set(4))).ok, true)
  const { revision } = await ask(owner, 'changes.list')
  await ask(owner, 'changes.capture', { revision, id: 'goblin', label: 'Дозорный' })
  const rows = await ask(owner, 'copy.selection')
  const to = status(a).me
  const offer = async (kind, keys, persistent = false) => {
    const review = await ask(owner, 'copy.preview', { kind, to, ...(keys && { keys }) })
    assert.equal(review.kind, kind)
    assert.ok(review.warning)
    return ask(owner, 'copy.grant', { id: review.id, persistent })
  }
  const request = await ask(a, 'copy.request', { kind: 'save' })
  await ask(owner, 'copy.decline', request)
  await assert.rejects(ask(a, 'copy.receive', request))
  const permit = await offer('pack', [rows[1].key])
  await assert.rejects(ask(b, 'copy.receive', permit))
  await assert.rejects(ask(a, 'copy.preview', { kind: 'save', to }))
  await assert.rejects(raw(a, 'copy.selection', {}))
  const pack = await ask(a, 'copy.receive', permit)
  const decoded = decodePack(pack.bytes)
  assert.equal(Object.keys(decoded.entities).length, 1)
  assert.deepEqual(decoded.assets.sentry, source.assets.sentry)
  assert.ok(!pack.bytes.includes(source.assets.sentry.data))
  assert.equal(decoded.entities.ira, undefined)
  assert.equal(decoded.sessionChanges, undefined)
  await assert.rejects(ask(a, 'copy.receive', permit))

  const offer1 = await offer('project', undefined, true)
  const header = await raw(a, 'copy.begin', offer1)
  const first = await raw(a, 'copy.chunk', { token: header.token, offset: 0 })
  assert.ok(Buffer.isBuffer(first.data))
  assert.ok(!first.done)
  await ask(owner, 'copy.revoke', offer1)
  await assert.rejects(raw(a, 'copy.chunk', { token: header.token, offset: first.data.length }))
  const project = await ask(a, 'copy.receive', await offer('project'))
  assert.deepEqual(project.bytes, encodeProject(source))
  const grant = await offer('save')
  const expected = owner.download()
  assert.equal((await owner.table.dispatch(set(5))).ok, true)
  const save = await ask(a, 'copy.receive', grant)
  assert.deepEqual(save.bytes, expected)
  const restored = gameController()
  t.after(() => restored.close())
  restored.recover(decodeProject(project.bytes), save.bytes)
  assert.equal(restored.table.status().extras.changes.count, 2)
  assert.deepEqual(decodeSave(restored.download(), basis).world, decodeSave(expected, basis).world)
  const history = status(owner).extras.copies.history.map(row => row.result)
  for (const result of ['granted', 'requested', 'declined', 'sent', 'revoked']) assert.ok(history.includes(result))
  assert.deepEqual(status(b).extras.copies.history, [])
})

test('PK-38, 39. Решение владельца на хосте, отказ, ход перед согласием, новое согласие и отмена правки', async t => {
  const { owner, a, b, source } = await setup(t)
  await delegate(owner, a)
  const propose = async () => {
    const { id } = await ask(a, 'packs.preview', priorities)
    assert.equal((await ask(a, 'packs.confirm', { id })).pending, true)
    assert.equal(status(owner).extras.packs.approval.id, id)
    return id
  }
  const prior = owner.download()
  const decline = await propose()
  await assert.rejects(raw(a, 'packs.answer', { id: decline, approve: true }))
  assert.deepEqual(prior, owner.download())
  await ask(owner, 'packs.answer', { id: decline, approve: false })
  assert.deepEqual(prior, owner.download())
  const expired = await propose()
  assert.ok((await a.table.dispatch(set(4))).ok)
  await assert.rejects(ask(owner, 'packs.answer', { id: expired, approve: true }))
  const accept = await propose()
  const old = id(a)
  assert.ok((await ask(owner, 'packs.answer', { id: accept, approve: true })).ok)
  await until(() => id(a) !== old && id(b) === id(a))
  assert.equal(status(owner).view.role, 'player')
  assert.equal(status(a).view.role, 'gm')
  assert.deepEqual(owner.project(), source)
  const { revision, items } = await ask(a, 'changes.list')
  assert.equal(items[0].before, 2)
  assert.equal(items[0].after, 4)
  await ask(a, 'changes.undo', { revision, key: items[0].key })
  assert.equal(status(a).view.entities.ira.fields.урон, 2)
  assert.equal(status(a).extras.changes.count, 0)
})

test('PK-18. Закрытое авторство при одинаковом значении, реальной правке и отмене после передачи роли', async t => {
  const { owner, a, b, basis, source } = await setup(t)
  await delegate(owner, a)
  assert.ok((await a.table.dispatch(set(4))).ok)
  const first = await ask(a, 'changes.list')
  assert.equal(first.history.length, 1)
  assert.equal(first.history[0].author, 'Лилия')
  await delegate(a, b)
  assert.ok((await b.table.dispatch(set(4))).ok)
  assert.deepEqual((await ask(b, 'changes.list')).history, first.history)
  assert.equal((await ask(b, 'changes.list')).items[0].author, 'Лилия')
  assert.ok((await b.table.dispatch(set(2))).ok)
  const changed = await ask(b, 'changes.list')
  assert.deepEqual(changed.history.map(event => event.author), ['Лилия', 'Роман'])
  for (const event of changed.history) {
    assert.deepEqual(Object.keys(event).sort(), ['author', 'kind', 'label', 'op', 'revision'])
  }
  await assert.rejects(ask(owner, 'changes.list'))
  await assert.rejects(ask(a, 'changes.list'))
  assert.ok(!JSON.stringify(status(a).extras).includes('Лилия'))
  const { key } = changed.items[0]
  await ask(b, 'changes.exclude', { key, revision: changed.revision, excluded: true })
  const excluded = await ask(b, 'changes.list')
  assert.equal(excluded.history.at(-1).op, 'exclude')
  assert.equal(excluded.history.at(-1).author, 'Роман')
  await ask(b, 'changes.undo', { key, revision: excluded.revision })
  const bytes = owner.download()
  const state = decodeSave(bytes, basis)
  assert.equal(state.sessionChanges, undefined)
  assert.deepEqual(state.sessionHistory.events.map(e => e.op), ['write', 'write', 'exclude', 'remove'])
  const restored = gameController()
  t.after(() => restored.close())
  restored.recover(source, bytes)
  assert.deepEqual((await ask(restored, 'changes.list')).history, state.sessionHistory.events)
  assert.deepEqual(owner.project(), source)
})
