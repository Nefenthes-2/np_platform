import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, open, readFile, readdir, rm, symlink, link, truncate, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave, limits } from '../packages/project/index.js'
import { backupStore } from '../web/backup-store.js'

async function temporary(t) {
  const parent = resolve(tmpdir())
  const root = await mkdtemp(join(parent, 'np-runner-backups-'))
  t.after(async () => {
    assert.equal(dirname(root), parent)
    assert.ok(basename(root).startsWith('np-runner-backups-'))
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const folder = join(root, 'installation', 'backups')
  return { root, folder, store: backupStore(folder) }
}

function game(name = 'Восточный дозор') {
  const source = {
    format: 1, id: 'стража', name, version: '1.0.0',
    rules: { name, types: {
      Страж: {
        fields: { сигналы: 0 },
        actions: { Позвать: { do: ['self.сигналы += 1'] } },
      },
    } },
    campaign: {
      entities: { ира: { type: 'Страж' }, лев: { type: 'Страж' } },
      scene: { id: 'башня', mode: 'turns', participants: ['ира', 'лев'] },
    },
  }
  const build = buildProject(source)
  const project = encodeProject(source)
  const session = createSession(build, { seed: 420 })
  return {
    move(command) {
      const { sessionId, revision } = session.view('gm')
      const result = session.dispatch('gm', { sessionId, revision, requestId: revision + 1, ...command })
      assert.ok(result.ok, result.message)
    },
    pair(reason = 'manual', room = false) {
      const state = session.save()
      return { project, save: encodeSave(build, state), name, revision: state.revision, reason, room }
    },
  }
}

const callGuard = { kind: 'action', actor: 'ира', action: 'Позвать', args: {} }
const pathFor = (folder, id) => join(folder, 'np-runner-' + id + '.npbackup')

test('После перезапуска из одной копии открываются нужная редакция кампании и сыгранный ход', async t => {
  const { folder, store } = await temporary(t)
  assert.deepEqual(await store.list(), [])
  const table = game()
  table.move(callGuard)
  table.move({ kind: 'endTurn', actor: 'ира' })
  const pair = table.pair('turn', true)
  const begin = Date.now()
  const entry = await store.write(pair)
  assert.match(entry.id, /^[0-9a-f]{64}$/)
  assert.ok(entry.time >= begin && entry.time <= Date.now())
  assert.deepEqual(entry, { id: entry.id, time: entry.time, name: pair.name, revision: 2, reason: 'turn', room: true })
  const restarted = backupStore(folder)
  assert.deepEqual(await restarted.list(), [entry])
  const { metadata, project, save } = await restarted.read(entry.id)
  assert.deepEqual(metadata, entry)
  assert.deepEqual(project, pair.project)
  assert.deepEqual(save, pair.save)
  const build = buildProject(decodeProject(project, 'watch.npprj'))
  const state = decodeSave(save, build)
  const resumed = createSession(build, { state })
  const next = resumed.view('gm')
  assert.equal(next.revision, 2)
  assert.equal(next.entities.ира.fields.сигналы, 1)
  const response = resumed.dispatch('gm', { ...callGuard, actor: 'лев', requestId: 1,
    revision: next.revision, sessionId: next.sessionId })
  assert.ok(response.ok, response.message)
  assert.equal(response.view.entities.лев.fields.сигналы, 1)
})

test('Десять последних копий по умолчанию, новый лимит действует только после удачной записи', async t => {
  const { store, folder } = await temporary(t)
  const table = game()
  const entries = []
  for (let i = 0; i < 12; i++) {
    table.move(callGuard)
    entries.unshift(await store.write(table.pair('travel')))
  }
  assert.deepEqual(await store.list(), entries.slice(0, 10))
  assert.equal((await readdir(folder)).length, 10)
  await assert.rejects(store.read(entries.at(-1).id), /не найдено/)

  const pair = table.pair('exit')
  for (const limit of [0, 1.5, 51, '2']) await assert.rejects(store.write(pair, limit), /от 1 до 50/)
  for (const bad of [{ revision: -1 }, { room: 'yes' }, { reason: 'unknown' },
    { save: Buffer.alloc(0) }, { project: Buffer.allocUnsafe(limits.fileBytes + 1) }])
    await assert.rejects(store.write({ ...pair, ...bad }, 1))
  assert.deepEqual(await store.list(), entries.slice(0, 10))

  const last = await store.write(pair, 1)
  assert.deepEqual(await store.list(), [last])
  assert.equal((await readdir(folder)).length, 1)
})

test('Два стола одновременно завершают партии с одним названием, пары не перепутаны', async t => {
  const { folder, store } = await temporary(t)
  const second = backupStore(folder)
  const a = game(), b = game()
  a.move(callGuard)
  b.move(callGuard)
  b.move(callGuard)
  const first = a.pair('disconnect', true)
  const next = b.pair('replace')
  const [one, two, last] = await Promise.all([
    store.write(first, 50), second.write(next, 50), store.write(first, 50),
  ])
  assert.notEqual(one.id, last.id)
  assert.deepEqual(await second.list(), [last, two, one])
  assert.deepEqual((await store.read(two.id)).save, next.save)
  assert.deepEqual((await second.read(one.id)).save, first.save)
  const list = await store.list()
  list[0].name = 'Случайная правка'
  assert.deepEqual(await store.list(), [last, two, one])
  const latest = await second.write(b.pair('exit'), 2)
  assert.deepEqual(await store.list(), [latest, last])
})

test('Сбой сброса на диск сохраняет прежний ход и не оставляет недописанную пару', async t => {
  const { folder, store } = await temporary(t)
  const table = game()
  const old = table.pair()
  const initial = await store.write(old, 1)
  const file = await open(pathFor(folder, initial.id), 'r')
  const prototype = Object.getPrototypeOf(file)
  await file.close()
  table.move(callGuard)
  const failure = t.mock.method(prototype, 'sync', async () => {
    throw Object.assign(Error('Недостаточно места на диске'), { code: 'ENOSPC' })
  })
  try {
    await assert.rejects(store.write(table.pair('turn'), 1), { code: 'ENOSPC' })
  } finally { failure.mock.restore() }
  assert.deepEqual(await readdir(folder), [basename(pathFor(folder, initial.id))])
  assert.deepEqual((await store.read(initial.id)).save, old.save)
  const retry = await store.write(table.pair('turn'), 1)
  assert.deepEqual(await store.list(), [retry])
})

test('Повреждение проекта, сохранения или подписи не удаляет рабочую копию при ротации', async t => {
  const { store, folder } = await temporary(t)
  const table = game()
  const first = table.pair()
  const initial = await store.write(first)
  table.move(callGuard)
  const damaged = []
  for (const field of ['project', 'save', 'name']) {
    const pair = table.pair('manual')
    const entry = await store.write(pair)
    const path = pathFor(folder, entry.id)
    const bytes = await readFile(path)
    const i = bytes.indexOf(pair[field])
    assert.ok(i >= 0)
    bytes[i + 2] ^= 1
    await writeFile(path, bytes)
    damaged.push({ path, bytes })
    await assert.rejects(store.read(entry.id), /повреждено/)
  }
  const short = await store.write(table.pair('exit'))
  await truncate(pathFor(folder, short.id), 32)
  await assert.rejects(store.read(short.id), /повреждено/)
  assert.deepEqual(await store.list(), [initial])
  assert.deepEqual(await backupStore(folder).list(), [initial])
  assert.deepEqual((await store.read(initial.id)).save, first.save)

  const good = await store.write(table.pair('turn'), 2)
  assert.deepEqual(await store.list(), [good, initial])
  for (const { path, bytes } of damaged) assert.deepEqual(await readFile(path), bytes)
  assert.equal((await readFile(pathFor(folder, short.id))).length, 32)
})

test('До первой загрузки и просмотра каталога повреждённая копия не вытесняет исправную', async t => {
  const { store, folder } = await temporary(t)
  const table = game()
  const original = table.pair()
  const first = await store.write(original, 2)
  table.move(callGuard)
  const second = await store.write(table.pair('turn'), 2)
  const file = pathFor(folder, second.id)
  const bytes = await readFile(file)
  bytes[bytes.length - 1] ^= 1
  await writeFile(file, bytes) // Previous size, no read or list to flag the damage.
  table.move(callGuard)
  const third = await store.write(table.pair('exit'), 2)
  assert.deepEqual(await store.list(), [third, first])
  assert.deepEqual((await store.read(first.id)).save, original.save)
  assert.deepEqual(await readFile(file), bytes)
})

test('Чужие файлы, недопустимые номера, прерванные записи и папки не участвуют в ротации', async t => {
  const { store, folder } = await temporary(t)
  const pair = game().pair()
  const old = await store.write(pair)
  const foreign = [join(folder, 'заметки.txt'), join(folder, '.pending.tmp'), pathFor(folder, 'a'.repeat(64))]
  for (const path of foreign) await writeFile(path, 'оставить')
  await mkdir(pathFor(folder, 'b'.repeat(64)))
  assert.deepEqual(await store.list(), [old])
  for (const id of ['../заметки.txt', old.id + '.tmp', old.id + '\n', 'C:\\private', {}, null])
    await assert.rejects(store.read(id), /Неверный номер/)
  const fresh = await store.write(pair, 1)
  assert.deepEqual(await store.list(), [fresh])
  for (const path of foreign) assert.equal(await readFile(path, 'utf8'), 'оставить')
  assert.deepEqual(await readdir(pathFor(folder, 'b'.repeat(64))), [])
})

async function linked(t, create) {
  try { await create(); return true }
  catch (error) {
    if (!['EPERM', 'ENOTSUP', 'EACCES'].includes(error.code)) throw error
    t.skip('ОС запретила создать тестовую ссылку')
    return false
  }
}

test('Жёсткая ссылка исключает снимок из чтения и очистки истории', async t => {
  const { store, root, folder } = await temporary(t)
  const pair = game().pair()
  const old = await store.write(pair)
  const original = pathFor(folder, old.id)
  const alias = join(root, 'другая копия')
  if (!await linked(t, () => link(original, alias))) return
  assert.deepEqual(await store.list(), [])
  await assert.rejects(store.read(old.id), /повреждено/)
  const fresh = await store.write(pair, 1)
  assert.deepEqual(await store.list(), [fresh])
  assert.deepEqual(await readFile(original), await readFile(alias))
  await unlink(alias)
  assert.deepEqual((await store.read(old.id)).save, pair.save)
})

test('Подмена папки ссылкой не создаёт снимки в другой установке и не открывает её историю', async t => {
  const { root, folder, store } = await temporary(t)
  const other = join(root, 'другая установка')
  const otherStore = backupStore(join(other, basename(folder)))
  const pair = game().pair()
  const entry = await otherStore.write(pair)
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  if (!await linked(t, () => symlink(other, dirname(folder), type))) return
  await assert.rejects(store.read(entry.id), /без ссылок/)
  await assert.rejects(store.list(), /без ссылок/)
  await assert.rejects(store.write(pair, 1), /без ссылок/)
  assert.deepEqual(await otherStore.list(), [entry])
})

test('Большая карта читается целиком, повреждение в конце сохранения обнаруживается при новом запуске', async t => {
  const { folder, store } = await temporary(t)
  const source = decodeProject(game().pair().project)
  source.rules.types.Рельеф = { fields: { высоты: { type: 'List<List<Number>>' } } }
  const heights = Array.from({ length: 96 }, (_, y) =>
    Array.from({ length: 128 }, (_, x) => Math.sin(x / 8) * Math.cos(y / 5)))
  source.campaign.entities.холмы = { type: 'Рельеф', fields: { высоты: heights } }
  const build = buildProject(source)
  const project = encodeProject(source)
  const save = encodeSave(build, createSession(build).save())
  assert.ok(project.length + save.length > 256 * 1024)
  const entry = await store.write({ project, save, name: source.name, revision: 0, reason: 'travel', room: false })
  const next = backupStore(folder)
  assert.deepEqual(await next.list(), [entry])
  const loaded = await next.read(entry.id)
  assert.deepEqual(loaded.project, project)
  assert.deepEqual(loaded.save, save)
  const path = pathFor(folder, entry.id)
  const corrupt = await readFile(path)
  corrupt[corrupt.length - 12] ^= 1
  await writeFile(path, corrupt)
  assert.deepEqual(await backupStore(folder).list(), [])
  await assert.rejects(next.read(entry.id), /повреждено/)
})
