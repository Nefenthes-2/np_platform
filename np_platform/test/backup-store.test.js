import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs, { copyFile, link, lstat, mkdtemp, mkdir, open, readFile, readdir, rm, stat, symlink, truncate, unlink, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeLegacyProject, encodeProject, encodeSave, limits } from '../packages/project/index.js'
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
const digest = data => createHash('sha256').update(data).digest('hex')

async function objects(folder, project) {
  const prefix = project ? 'np-runner-' + digest(project) + '-' : 'np-runner-'
  return (await readdir(folder)).filter(f => f.startsWith(prefix) && f.endsWith('.npobject')).map(f => join(folder, f))
}

async function objectFor(folder, project) {
  const files = await objects(folder, project)
  assert.equal(files.length, 1)
  return files[0]
}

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
  const shared = await objectFor(folder, table.pair().project)
  assert.equal((await readdir(folder)).length, 11)
  await assert.rejects(store.read(entries.at(-1).id), /не найдено/)

  const pair = table.pair('exit')
  for (const limit of [0, 1.5, 51, '2']) await assert.rejects(store.write(pair, limit), /от 1 до 50/)
  for (const bad of [{ revision: -1 }, { room: 'yes' }, { reason: 'unknown' },
    { save: Buffer.alloc(0) }, { project: Buffer.allocUnsafe(limits.fileBytes + 1) }])
    await assert.rejects(store.write({ ...pair, ...bad }, 1))
  assert.deepEqual(await store.list(), entries.slice(0, 10))

  const last = await store.write(pair, 1)
  assert.deepEqual(await store.list(), [last])
  assert.deepEqual((await readdir(folder)).sort(), [basename(pathFor(folder, last.id)), basename(shared)].sort())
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
  assert.equal((await objects(folder)).length, 1)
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
  const files = await readdir(folder)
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
  assert.deepEqual(await readdir(folder), files)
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
    const pair = field === 'project' ? game('Другой дозор').pair() : table.pair('manual')
    const entry = await store.write(pair)
    const path = field === 'project' ? await objectFor(folder, pair.project) : pathFor(folder, entry.id)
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
  const foreign = [join(folder, 'заметки.txt'), join(folder, '.pending.tmp'), pathFor(folder, 'a'.repeat(64)),
    join(folder, '.np-runner-' + process.pid + '-' + '0'.repeat(32) + '.writing')]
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

test('Подлинный снимок 0.8.0 читается без конвертации, остаётся целым и участвует в общем лимите', async t => {
  const { store, folder } = await temporary(t)
  // Produced by 7cc4ef1, including the original SHA-256 from the filename.
  const id = '48f060214d9ec115eb3f178aa7cb3ab1091d343afe7f770827f67137ce2187c9'
  const bytes = Buffer.from([
    { kind: 'np-runner-backup', format: 1, time: 1798572882494, order: 1,
      nonce: '658f1dfa-41ef-4264-8ea6-a0d11a507cc5', name: 'Watch', revision: 0, reason: 'exit', room: false,
      projectBytes: 352, saveBytes: 539 },
    { kind: 'np-project', format: 1, checksum: 'a4a2234c66fe4afb0de7c8ff87f475f80bbf591efd11e23b58a9c1f213172928',
      value: { format: 1, id: 'old', name: 'Watch', version: '1.0.0',
        rules: { name: 'Watch', types: { Guard: { fields: { n: 7 } } } },
        campaign: { entities: { guard: { type: 'Guard' } },
          scene: { id: 'tower', mode: 'turns', participants: ['guard'] } } } },
    { kind: 'np-save', format: 1, checksum: '1eb8c48ea866511d1b9a5df6328085d6774b0ec5e57f33e52a6048f372441bd1',
      value: { version: 1, buildId: 'e10d2e21832e98c29b1f0307188e0668cdea0875f043e588c247e9b5655b8397',
        revision: 0, time: 0, scene: 'tower', mode: 'Fight', roster: ['guard'], paused: false, modeAccess: true,
        turns: { mode: 'turns', participants: ['guard'], order: ['guard'], current: 'guard', round: 1 },
        assignments: {}, pending: [], hidden: [], journal: [],
        world: { entities: { guard: { type: 'Guard', fields: { n: 7 } } }, seed: 420 } } },
  ].map(row => JSON.stringify(row) + '\n').join(''))
  assert.equal(digest(bytes), id)
  await mkdir(folder, { recursive: true })
  await writeFile(pathFor(folder, id), bytes)
  const { project, save, metadata } = await store.read(id)
  assert.deepEqual(await store.list(), [metadata])
  assert.equal(project.length, 352)
  assert.equal(save.length, 539)
  const build = buildProject(decodeProject(project, 'watch.npprj'))
  const session = createSession(build, { state: decodeSave(save, build) })
  assert.equal(session.view('gm').entities.guard.fields.n, 7)
  const pair = { ...metadata, project, save }
  const next = await store.write(pair, 2)
  assert.deepEqual(await readFile(pathFor(folder, id)), bytes)
  assert.equal((await backupStore(folder).list()).length, 2)
  assert.deepEqual((await store.read(next.id)).project, project)
  await unlink(await objectFor(folder, project))
  assert.deepEqual(await store.list(), [metadata])
  assert.deepEqual((await store.read(id)).save, save)
  const latest = await store.write(pair, 1)
  assert.deepEqual(await store.list(), [latest])
  await assert.rejects(store.read(id), /не найдено/)
})

test('Десять ходов с одной тяжёлой сборкой занимают один проект и десять отдельных сохранений', async t => {
  const { folder, root, store } = await temporary(t)
  const project = Buffer.alloc(2 * 1024 * 1024, 0x9d)
  const original = { name: 'Крепость', room: true, reason: 'turn', project }
  let previousBytes = 0, currentBytes = 0, object
  const entries = []
  for (let revision = 1; revision <= 10; revision++) {
    const save = Buffer.alloc(4096, revision)
    const entry = await store.write({ ...original, revision, save })
    entries.push(entry)
    const bytes = await readFile(pathFor(folder, entry.id))
    const start = bytes.indexOf(10)
    const { projectSha256, saveSha256, ...header } = JSON.parse(bytes.toString('utf8', 0, start))
    assert.equal(header.format, 2)
    assert.equal(projectSha256, digest(project))
    assert.equal(saveSha256, digest(save))
    assert.equal(digest(bytes), entry.id)
    assert.deepEqual(bytes.subarray(start + 1), save)
    previousBytes += Buffer.byteLength(JSON.stringify({ ...header, format: 1 }) + '\n') + project.length + save.length
    currentBytes += bytes.length
    const info = await stat(await objectFor(folder, project), { bigint: true })
    object ??= info
    assert.equal(info.ino, object.ino)
    assert.equal(info.mtimeNs, object.mtimeNs)
  }
  assert.equal((await readdir(folder)).length, 11)
  currentBytes += Number(object.size)
  assert.ok(currentBytes < previousBytes * 0.11)
  t.diagnostic('v1 ' + previousBytes + ' B, v2 ' + currentBytes + ' B')
  // A folder copied to another installation needs just the selected pair.
  const destination = join(root, 'перенос')
  await mkdir(destination)
  const copy = backupStore(destination)
  const chosen = entries[5]
  await copyFile(pathFor(folder, chosen.id), pathFor(destination, chosen.id))
  assert.deepEqual(await copy.list(), [])
  await assert.rejects(copy.read(chosen.id), /повреждено/)
  const path = await objectFor(folder, project)
  await copyFile(path, join(destination, basename(path)))
  assert.deepEqual(await copy.list(), [chosen])
  assert.deepEqual(await copy.read(chosen.id), { metadata: chosen, project, save: Buffer.alloc(4096, 6) })
})

test('Одинаковый игровой ID у JSON и ZIP оставляет две разные последовательности байтов', async t => {
  const { store, folder } = await temporary(t)
  const table = game()
  table.move(callGuard)
  const pair = table.pair()
  const source = decodeProject(pair.project, 'current.npprj')
  const legacy = encodeLegacyProject(source)
  assert.equal(legacy[0], 123)
  assert.equal(pair.project.readUInt32LE(0), 0x04034b50)
  const records = [
    [await store.write({ ...pair, project: legacy }), legacy],
    [await store.write(pair), pair.project],
  ]
  assert.equal((await objects(folder)).length, 2)
  const next = backupStore(folder)
  for (const [entry, bytes] of records) {
    const restored = await next.read(entry.id)
    assert.deepEqual(restored.project, bytes)
    const build = buildProject(decodeProject(restored.project, 'backup.npprj'))
    assert.equal(build.id, buildProject(source).id)
    const session = createSession(build, { state: decodeSave(restored.save, build) })
    assert.equal(session.view('gm').entities.ира.fields.сигналы, 1)
  }
})

test('Проект уходит только после последней ссылки на него, смены названия и ревизии для этого мало', async t => {
  const { store, folder } = await temporary(t)
  const a = game('Мост').pair()
  const b = { ...a, project: Buffer.from(a.project) }
  b.project[b.project.length - 1] ^= 1 // Same name, revision, byte length, different address.
  const c = { ...a, name: 'Осенняя сессия', revision: 3 }
  const first = await store.write(a, 2)
  const initial = await objectFor(folder, a.project)
  const second = await store.write(b, 2)
  const third = await backupStore(folder).write(c, 2)
  assert.deepEqual(await store.list(), [third, second])
  await assert.rejects(store.read(first.id), /не найдено/)
  assert.equal(await objectFor(folder, a.project), initial)
  assert.equal((await objects(folder)).length, 2)
  const fourth = await store.write(b, 2)
  assert.deepEqual(await store.list(), [fourth, third])
  assert.deepEqual((await store.read(third.id)).project, a.project)
  const last = await store.write(b, 1)
  assert.deepEqual(await store.list(), [last])
  assert.deepEqual(await objects(folder), [await objectFor(folder, b.project)])
  assert.deepEqual((await store.read(last.id)).project, b.project)
})

test('Одинаковые адреса восстанавливаются новыми байтами без перезаписи испорченного объекта', async t => {
  const { store, folder } = await temporary(t)
  const a = game('Надёжная копия').pair(), b = game('Соседняя игра').pair()
  const old = await store.write(a)
  const first = await store.write(b)
  const second = await store.write({ ...b, save: Buffer.from([0, 1, 2, 255]), revision: 1 })
  const path = await objectFor(folder, b.project)
  const altered = await readFile(path)
  altered[altered.length - 1] ^= 1
  await writeFile(path, altered)
  assert.deepEqual(await store.list(), [old])
  for (const entry of [first, second]) await assert.rejects(backupStore(folder).read(entry.id), /повреждено/)
  const next = await store.write(a, 2)
  assert.deepEqual(await store.list(), [next, old])
  const repaired = await store.write(b)
  assert.deepEqual(await backupStore(folder).list(), [repaired, next, second, first, old])
  assert.deepEqual((await store.read(first.id)).project, b.project)
  assert.deepEqual((await store.read(second.id)).save, Buffer.from([0, 1, 2, 255]))
  assert.equal((await objects(folder, b.project)).length, 2)
  await store.write(a, 1)
  assert.deepEqual(await objects(folder, b.project), [path])
  assert.deepEqual(await readFile(path), altered)
})

test('Даже под правильным внешним именем неверные размеры, адрес и сумма сейва отклоняются', async t => {
  const { folder, store } = await temporary(t)
  const pair = game().pair()
  const good = await store.write(pair)
  const original = await readFile(pathFor(folder, good.id))
  const header = JSON.parse(original.toString('utf8', 0, original.indexOf(10)))
  const forged = []
  for (const fields of [
    { projectSha256: '../' + header.projectSha256.slice(3) },
    { projectSha256: [header.projectSha256] },
    { projectSha256: 'a'.repeat(64) },
    { projectBytes: pair.project.length - 1 },
    { saveSha256: 'b'.repeat(64) },
    { saveBytes: pair.save.length + 1 },
    { format: 3 },
  ]) {
    const bytes = Buffer.concat([Buffer.from(JSON.stringify({ ...header, ...fields }) + '\n'), pair.save])
    const id = digest(bytes)
    await writeFile(pathFor(folder, id), bytes)
    forged.push({ id, bytes })
    await assert.rejects(store.read(id), /повреждено/)
  }
  assert.deepEqual(await store.list(), [good])
  const fresh = await store.write(pair, 2)
  assert.deepEqual(await store.list(), [fresh, good])
  for (const { id, bytes } of forged) assert.deepEqual(await readFile(pathFor(folder, id)), bytes)
})

test('Потеря места при записи нового объекта и сбой до публикации не запускают очистку', async t => {
  const { folder, store } = await temporary(t)
  const pair = game().pair()
  const old = await store.write(pair)
  const other = game('Другая редакция').pair()
  const handle = await open(pathFor(folder, old.id), 'r')
  const prototype = Object.getPrototypeOf(handle)
  await handle.close()
  const files = await readdir(folder)
  const original = prototype.sync
  let calls = 0
  const failure = t.mock.method(prototype, 'sync', async function () {
    if ((await this.stat()).isFile() && ++calls === 2) throw Object.assign(Error('disk full'), { code: 'ENOSPC' })
    return original.call(this)
  })
  try { await assert.rejects(store.write(other, 1), { code: 'ENOSPC' }) }
  finally { failure.mock.restore() }
  assert.equal(calls, 2)
  assert.deepEqual(await readdir(folder), files)
  assert.deepEqual((await store.read(old.id)).save, pair.save)

  // Damage the staged snapshot while the separate project is being flushed.
  // This leaves the same unreferenced object as a crash between the renames.
  let staged
  const changed = t.mock.method(prototype, 'sync', async function () {
    await original.call(this)
    if (!(await this.stat()).isFile()) return
    if (!staged) staged = (await readdir(folder)).find(file => file.endsWith('.tmp'))
    else await truncate(join(folder, staged), 0)
  })
  try { await assert.rejects(store.write(other, 1), /повреждено/) }
  finally { changed.mock.restore() }
  assert.deepEqual(await store.list(), [old])
  assert.deepEqual((await store.read(old.id)).project, pair.project)
  await objectFor(folder, other.project)
  assert.equal((await readdir(folder)).some(f => f.endsWith('.tmp')), false)
  await assert.rejects(store.write({ ...other, revision: -1 }, 1))
  await objectFor(folder, other.project)
  const next = await store.write(pair)
  assert.deepEqual(await store.list(), [next, old])
  assert.deepEqual(await objects(folder, other.project), [])
})

test('Повреждённая запись защищает свой объект, чужие и незавершённые файлы неприкосновенны', async t => {
  const { folder, store } = await temporary(t)
  const a = game().pair(), b = game('Вторая партия').pair()
  const initial = await store.write(a)
  const object = await objectFor(folder, a.project)
  const path = pathFor(folder, initial.id)
  const bytes = await readFile(path)
  const foreign = join(folder, 'np-runner-' + digest(a.project) + '-' + '0'.repeat(32) + '.npobject')
  const unfinished = join(folder, '.interrupted.tmp')
  await writeFile(foreign, a.project)
  await copyFile(object, unfinished)
  await truncate(path, 8)
  const current = await store.write(b, 1)
  assert.deepEqual(await store.list(), [current])
  assert.deepEqual(await readFile(object), await readFile(unfinished))
  await writeFile(path, bytes)
  assert.deepEqual((await store.read(initial.id)).project, a.project)
  await store.write(b, 1)
  await assert.rejects(stat(object), { code: 'ENOENT' })
  assert.deepEqual(await readFile(foreign), a.project)
  assert.ok((await readFile(unfinished)).includes(a.project))
})

const linkKind = process.platform === 'win32' ? 'junction' : 'symbolic'
for (const kind of ['hard', linkKind]) test('Ссылка на проект исключает чтение, повторное использование и удаление · ' + kind, async t => {
  const { root, folder, store } = await temporary(t)
  const pair = game().pair()
  const entry = await store.write(pair)
  const path = await objectFor(folder, pair.project)
  const adjacent = await mkdtemp(join(root, 'other-'))
  const outside = join(adjacent, 'настоящий файл')
  const bytes = await readFile(path)
  if (kind === 'hard') {
    if (!await linked(t, () => link(path, outside))) return
  } else {
    await writeFile(outside, bytes)
    await unlink(path)
    const make = () => kind === 'junction' ? symlink(adjacent, path, 'junction') : symlink(outside, path, 'file')
    if (!await linked(t, make)) return
  }
  assert.deepEqual(await store.list(), [])
  await assert.rejects(store.read(entry.id), /повреждено/)
  const fresh = await store.write(pair)
  assert.equal((await objects(folder)).length, 2)
  assert.deepEqual((await store.read(fresh.id)).project, pair.project)
  await store.write(game('Иная редакция').pair(), 1)
  assert.deepEqual(await readFile(outside), bytes)
  if (kind === 'junction') assert.ok((await lstat(path)).isSymbolicLink())
  else assert.deepEqual(await readFile(path), bytes)
})

test('Независимые очереди одной установки не удаляют обе последние записи и не удваивают проект', async t => {
  const { store, folder } = await temporary(t)
  const peer = (await import('../web/backup-store.js?independent')).backupStore(folder)
  const a = game('Юг').pair(), b = game('Север').pair()
  await Promise.all([store.write(a), peer.write(a)])
  assert.equal((await objects(folder)).length, 1)
  assert.equal((await peer.list()).length, 2)
  const writes = await Promise.all([store.write(a, 1), peer.write(b, 1)])
  const entries = await store.list()
  assert.equal(entries.length, 1)
  const i = writes.findIndex(e => entries[0].id === e.id)
  assert.ok(i >= 0)
  assert.deepEqual((await peer.read(entries[0].id)).project, [a, b][i].project)
  assert.equal((await objects(folder)).length, 1)
  assert.equal((await readdir(folder)).length, 2)
})

test('Windows · метка удаляется другим процессом между чтением каталога и lstat', async t => {
  const { store, folder } = await temporary(t)
  await mkdir(folder, { recursive: true })
  const marker = join(folder, '.np-runner-' + process.pid + '-' + 'c'.repeat(32) + '.writing')
  await writeFile(marker, '')
  const original = fs.lstat
  let observed = 0
  const pending = t.mock.method(fs, 'lstat', async (path, ...args) => {
    if (path !== marker) return original(path, ...args)
    observed++
    await unlink(marker)
    throw Object.assign(Error('Delete pending'), { code: 'EPERM' })
  })
  syncBuiltinESMExports()
  try {
    const entry = await store.write(game().pair())
    assert.equal(observed, 1)
    assert.deepEqual(await store.list(), [entry])
    assert.equal((await readdir(folder)).length, 2)
  } finally {
    pending.mock.restore()
    syncBuiltinESMExports()
  }
})

test('После обрыва между переименованиями прежний снимок доступен, следующая запись удаляет лишний объект', async t => {
  const { store, folder } = await temporary(t)
  const pair = game().pair()
  const original = await store.write(pair, 1)
  const child = [
    "import fs from 'node:fs/promises'",
    "import { syncBuiltinESMExports } from 'node:module'",
    'import { backupStore } from ' + JSON.stringify(new URL('../web/backup-store.js', import.meta.url).href),
    'const rename = fs.rename',
    'fs.rename = async (a, b) => {',
    '  await rename(a, b)',
    "  if (b.endsWith('.npobject')) process.exit(83)",
    '}',
    'syncBuiltinESMExports()',
    "await backupStore(process.argv[1]).write({ project: Buffer.from('new project'), save: Buffer.from('new save'),",
    "  name: 'Interrupted', revision: 1, reason: 'turn', room: false }, 1)",
  ].join('\n')
  const result = spawnSync(process.execPath, ['--preserve-symlinks', '--input-type=module', '-e', child, folder],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 })
  assert.ifError(result.error)
  assert.equal(result.status, 83, result.stderr)
  const next = backupStore(folder)
  assert.deepEqual(await next.list(), [original])
  assert.deepEqual((await next.read(original.id)).save, pair.save)
  assert.equal((await objects(folder)).length, 2)
  const latest = await next.write(pair, 1)
  assert.deepEqual(await next.list(), [latest])
  assert.equal((await objects(folder)).length, 1)
  assert.deepEqual((await next.read(latest.id)).project, pair.project)
})
