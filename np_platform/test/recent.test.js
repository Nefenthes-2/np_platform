import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess, { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { recentStore } from '../desktop/recent.js'
import { digest } from '../packages/project/src/json.js'

const base = fileURLToPath(new URL('../package.json', import.meta.url))
const workspace = dirname(base)
const examples = ['crossing', 'arena', 'guard']
const bridge = { section: 'play', key: 'crossing', name: 'Мост в тумане' }
const ids = rows => rows.map(row => row.id)

async function setup(t) {
  const dir = await fs.mkdtemp(join(workspace, '.np-recent-'))
  t.after(async () => {
    assert.equal(dirname(dir), workspace)
    assert.match(basename(dir), /^\.np-recent-[\w-]+$/)
    await fs.rm(dir, { recursive: true, force: true })
  })
  const root = join(dir, 'Частный профиль')
  const folder = join(root, 'recent'), index = join(folder, 'index.json')
  const fresh = () => recentStore(root, { examples })
  async function file(name, time = 1700000000000) {
    const path = join(dir, 'Только на диске', name)
    await fs.mkdir(dirname(path), { recursive: true })
    await fs.writeFile(path, 'Это не игровой документ.')
    await change(path, time)
    return path
  }
  return { dir, root, folder, index, file, fresh, store: fresh() }
}

async function change(file, time) {
  await fs.utimes(file, new Date(time), new Date(time))
}

function privateError(error) {
  assert.doesNotMatch(error.message, /Частный профиль|Только на диске|\.np-recent-|[\\\/]/u)
  assert.equal(error.path, undefined)
  assert.equal(error.cause, undefined)
  return true
}

test('PL03 · пустой профиль, независимые разделы и повторное открытие примера', async t => {
  const { root, fresh, store } = await setup(t)
  assert.deepEqual(await store.list('play'), [])
  assert.equal(await store.clear('edit'), 0)
  assert.equal(await store.forget('play', '0'.repeat(64)), false)
  await assert.rejects(fs.stat(root), { code: 'ENOENT' })

  const first = await store.remember({ ...bridge, mode: 'Тренировка', updatedAt: 0 })
  const edit = await store.remember({ ...bridge, section: 'edit' })
  assert.notEqual(edit.id, first.id)
  assert.match(first.id, /^[a-f0-9]{64}$/)
  assert.deepEqual(first, { ...bridge, mode: 'Тренировка', id: first.id, recentAt: first.recentAt,
    updatedAt: 0, missing: false, hasSave: false, hint: 'Библиотека' })
  assert.ok(first.recentAt > 0)
  assert.deepEqual(await fresh().list('play'), [first])
  assert.deepEqual(await fresh().list('edit'), [edit])
  assert.deepEqual(await store.resolve('play', first.id), { ...bridge, mode: 'Тренировка' })
  await assert.rejects(store.resolve('edit', first.id), { code: 'NOT_FOUND' })
  assert.equal(await store.forget('edit', first.id), false)
  await store.remember({ ...bridge, key: 'arena', name: 'Арена' })
  const again = await fresh().remember({ ...bridge, mode: 'За ведущего' })
  assert.equal(again.id, first.id)
  assert.equal(again.updatedAt, 0)
  assert.ok(again.recentAt >= first.recentAt)
  const list = await store.list('play')
  assert.deepEqual(list.map(row => row.key), ['crossing', 'arena'])
  list[0].name = 'Испорчено в окне'
  assert.equal((await store.resolve('play', first.id)).name, bridge.name)
  const retired = recentStore(root)
  assert.equal((await retired.list('play'))[0].missing, true)
  await assert.rejects(retired.resolve('play', first.id), { code: 'MISSING' })
  assert.equal((await fresh().list('play'))[0].missing, false)
  assert.equal(await store.clear('play'), 2)
  assert.deepEqual(await fresh().list('edit'), [edit])
  assert.deepEqual(await fresh().list('play'), [])
})

test('Папка и project.json совпадают, разные проекты с одинаковым заголовком различимы', async t => {
  const { file, fresh, store, dir } = await setup(t)
  const path = await file(join('Станция', 'project.json'))
  const another = await file(join('Застава', 'project.json'))
  const input = { section: 'edit', name: 'Новая кампания', path: dirname(path) }
  const folder = await store.remember(input)
  assert.equal(folder.name, 'Станция')
  assert.equal(folder.hint, 'Станция')
  assert.deepEqual(await fresh().resolve('edit', folder.id), input)
  const direct = await store.remember({ ...input, path })
  assert.equal(direct.id, folder.id)
  assert.deepEqual(await store.resolve('edit', direct.id), { ...input, path })
  if (process.platform === 'win32') {
    const alias = await fresh().remember({ ...input, path: path.toUpperCase().replaceAll('\\', '/') })
    assert.equal(alias.id, direct.id)
  }
  const second = await store.remember({ ...input, path: another })
  assert.equal(second.name, 'Застава')
  assert.notEqual(second.id, folder.id)
  const rows = await store.list('edit')
  assert.deepEqual(ids(rows), [second.id, direct.id])
  assert.ok(!JSON.stringify(rows).includes(basename(dir)))
  assert.ok(!JSON.stringify(rows).includes('Только на диске'))
  assert.deepEqual(Object.keys(rows[0]).sort(), ['hasSave', 'hint', 'id', 'missing', 'name', 'recentAt', 'section', 'updatedAt'])
  for (const name of ['История.npprj', 'Правила.NPSCRIPT', 'Своя кампания.JsOn']) {
    const path = await file(name)
    const row = await store.remember({ ...input, path, name: path })
    assert.equal(row.hint, name)
    assert.equal(row.name, name.split('.')[0])
    assert.equal((await fresh().resolve('edit', row.id)).path, path)
  }
  for (const where of ['Озеро', 'Поле']) {
    await store.remember({ ...input, path: await file(join(where, 'Поход.npprj')) })
  }
  assert.deepEqual((await fresh().list('edit')).slice(0, 2).map(row => row.hint),
    ['Поле · Поход.npprj', 'Озеро · Поход.npprj'])
})

test('У одной игры несколько попыток, удаление и очистка не меняют проекты и сохранения', async t => {
  const { file, fresh, store, index } = await setup(t)
  const path = await file('Дозор.npprj')
  const save = await file(join('Пролог', 'Партия.npsave'))
  const other = await file(join('Финал', 'Партия.npsave'))
  const game = { section: 'play', name: 'Два дозора', path }
  const original = await store.remember(game)
  const first = await store.remember({ ...game, save, mode: 'Ведущий' })
  const second = await store.remember({ ...game, save: other })
  assert.notEqual(first.hint, second.hint)
  assert.ok(first.hint.includes('Пролог') && first.hint.includes('Партия.npsave'))
  assert.equal(first.hasSave, true)
  assert.equal(original.hasSave, false)
  assert.deepEqual(await fresh().resolve('play', first.id), { ...game, save, mode: 'Ведущий' })
  const repeat = await store.remember({ ...game, save, mode: 'Продолжение' })
  assert.equal(repeat.id, first.id)
  assert.deepEqual(ids(await store.list('play')), [first.id, second.id, original.id])
  assert.equal(await store.forget('play', first.id), true)
  assert.equal(await store.forget('play', first.id), false)
  assert.ok(!(await fs.readFile(index, 'utf8')).includes('Пролог'))
  const newAttempt = await store.remember({ ...game, save })
  assert.notEqual(newAttempt.id, first.id)
  await assert.rejects(store.resolve('play', first.id), { code: 'NOT_FOUND' })
  assert.equal(await store.clear('play'), 3)
  assert.equal((await fs.readFile(index, 'utf8')).includes('Дозор'), false)
  assert.deepEqual(await fs.readdir(dirname(index)), ['index.json'])
  for (const name of [path, save, other]) assert.equal(await fs.readFile(name, 'utf8'), 'Это не игровой документ.')
})

test('После перезапуска Maker открывает черновик, Runner возвращается к нужному шагу «Маяка»', async t => {
  const { dir, fresh, store } = await setup(t)
  const { example } = await import('../desktop/examples.js')
  const { gameController } = await import('../desktop/game.js')
  const { exportProject, readProject, writeProject } = await import('../packages/project/index.js')
  const draft = join(dir, 'Маяк'), path = join(dir, 'Дозор.npprj')
  const source = await example('lighthouse')
  await writeProject(draft, source)
  const project = await store.remember({ name: source.name, section: 'edit', path: draft })
  const copy = await readProject((await fresh().resolve('edit', project.id)).path)
  assert.deepEqual(copy, source)
  await exportProject(path, copy)
  const game = gameController()
  t.after(() => game.close())
  game.play(copy, { seed: 1 })
  for (const x of [1, 2]) {
    assert.ok(game.table.dispatch({ kind: 'action', action: 'Шаг', actor: 'ira', args: { x, y: 1 } }).ok)
    const save = join(dir, 'Ход ' + x + '.npsave')
    await game.save(save)
    await store.remember({ section: 'play', name: game.name, path, save })
  }
  const other = fresh(), attempts = await other.list('play')
  assert.equal(attempts.length, 2)
  const resumed = gameController()
  t.after(() => resumed.close())
  for (const [i, row] of attempts.entries()) {
    const entry = await other.resolve('play', row.id)
    resumed.play(await readProject(entry.path))
    await resumed.load(entry.save)
    const view = resumed.table.status().view
    assert.equal(view.revision, 2 - i)
    assert.deepEqual(view.entities.ira.position, { x: 2 - i, y: 1 })
  }
})

test('Дата правки независима от открытия. Явная дата остаётся до действительного изменения на диске', async t => {
  const { file, fresh, store } = await setup(t)
  const path = await file('Лес.json', 1100000000000), save = await file('1.npsave', 1200000000000)
  const game = { section: 'play', name: 'Поляна', path, save }
  const first = await store.remember(game)
  assert.equal(first.updatedAt, 1200000000000)
  const explicit = await store.remember({ ...game, updatedAt: 1000000000000 })
  assert.equal(explicit.updatedAt, 1000000000000)
  assert.deepEqual(await fresh().list('play'), [explicit])
  const latest = await store.remember(game)
  assert.equal(latest.updatedAt, 1000000000000)
  assert.equal(latest.id, first.id)
  await change(path, 1300000000000)
  assert.deepEqual(await fresh().list('play'), [{ ...latest, updatedAt: 1300000000000 }])
  await change(save, 1400000000000)
  assert.deepEqual(await fresh().list('play'), [{ ...latest, updatedAt: 1400000000000 }])
  const demo = await store.remember({ ...bridge, save })
  assert.equal(demo.updatedAt, 1400000000000)
  await change(save, 1500000000000)
  assert.deepEqual((await fresh().list('play')).map(x => x.updatedAt), [1500000000000, 1500000000000])
  assert.deepEqual(ids(await fresh().list('play')), [demo.id, first.id])
})

test('Пропажа файла, папки или сохранения не подменяет продолжение началом новой игры', async t => {
  const { file, fresh, store } = await setup(t)
  const path = await file(join('Выход', 'project.json')), save = await file('Шаг.npsave')
  const data = { section: 'play', name: 'Путь', path: dirname(path), save }
  const row = await store.remember({ ...data, updatedAt: 45 })
  for (const location of [save, path, dirname(path)]) {
    await fs.rename(location, location + '-прежнее')
    await assert.rejects(store.resolve('play', row.id), error => error.code === 'MISSING' && privateError(error))
    assert.deepEqual(await fresh().list('play'), [{ ...row, missing: true }])
    await fs.rename(location + '-прежнее', location)
    assert.deepEqual(await fresh().list('play'), [row])
    assert.deepEqual(await store.resolve('play', row.id), data)
  }
  const missing = await store.remember({ ...bridge, save: join(dirname(save), 'Потерян.npsave') })
  assert.equal(missing.missing, true)
  await file('Потерян.npsave', 1600000000000)
  assert.deepEqual((await fresh().list('play'))[0], { ...missing, missing: false, updatedAt: 1600000000000 })
  await fs.unlink(save)
  await fs.mkdir(save)
  assert.equal((await fresh().list('play'))[1].missing, true)
  await assert.rejects(store.resolve('play', row.id), { code: 'MISSING' })
})

test('Только разрешённые ключи, локальные файлы и явные ID. Валидация до доступа к путям', async t => {
  const { store, dir, file, root } = await setup(t)
  const path = await file('Площадь.npprj')
  const data = { section: 'edit', name: 'Площадь', path }
  const bad = [null, 8, {}, '', 'file:///a.json', 'http://localhost/p.json', 'smb://host/share/a.json',
    '.', 'a.json', '../a.json', '\\\\server\\share\\a.json', '//server/share/a.json', '\\\\?\\C:\\a.json',
    '\\\\.\\a.json', '\\local.json', 'X:project.json', dir + sep + '..' + sep + 'a.json',
    path + ':file.json', path + '\0.json', path + ' ', join(dir, 'NUL.json'), join(dir, 'COM1.json')]
  for (const value of bad) {
    assert.throws(() => recentStore(value), privateError)
    await assert.rejects(store.remember({ ...data, path: value }), privateError)
    await assert.rejects(store.remember({ ...bridge, save: value }), privateError)
  }
  for (const value of [null, [], { name: 'нет', section: 'play' }, { ...bridge, key: 'нет' },
    { ...bridge, path }, { ...bridge, key: null }, { ...data, save: join(dir, 'a.npsave') },
    { ...bridge, save: path }, { ...data, path: path + '.txt' }, { ...data, path: path + '.npsave' },
    { ...bridge, mode: path }, { ...bridge, mode: 'x'.repeat(65) }, { ...bridge, section: 'host' },
    { ...bridge, name: 7 }, { ...bridge, updatedAt: NaN }, { ...bridge, updatedAt: 1.5 },
    { ...bridge, updatedAt: -1 }, { ...bridge, updatedAt: Number.MAX_SAFE_INTEGER }])
    await assert.rejects(store.remember(value), privateError)
  let getter = false
  await assert.rejects(store.remember({ ...data, get path() { getter = true; return path } }), privateError)
  assert.equal(getter, false)
  for (const id of [null, {}, 5, '../a', path, { path }, 'A'.repeat(64)]) {
    await assert.rejects(store.resolve('edit', id), privateError)
    await assert.rejects(store.forget('play', id), privateError)
  }
  await assert.rejects(store.list('__proto__'), privateError)
  await assert.rejects(store.clear('all'), privateError)
  const keys = ['crossing']
  const isolated = recentStore(root, { examples: keys })
  keys.push('arena')
  await assert.rejects(isolated.remember({ ...bridge, key: 'arena' }), privateError)
  const task = isolated.remember(data)
  data.path = '\\\\evil\\bad.json'
  const result = await task
  assert.equal((await isolated.resolve('edit', result.id)).path, path)
})

test('Порядок обращений из двух окон, ограничение на каждый раздел и очистка между записями', async t => {
  const { root, fresh, store } = await setup(t)
  const keys = Array.from({ length: 24 }, (_, i) => 'example-' + i)
  const windows = [0, 1].map(() => recentStore(root, { examples: keys }))
  const edit = await store.remember({ ...bridge, section: 'edit' })
  const results = await Promise.all(keys.map((key, i) => windows[i % 2].remember({ ...bridge, key })))
  assert.deepEqual(ids(await windows[1].list('play')), ids(results).reverse().slice(0, 20))
  await assert.rejects(windows[0].resolve('play', results[0].id), { code: 'NOT_FOUND' })
  assert.deepEqual(await fresh().list('edit'), [edit])
  const [before, count, after] = await Promise.all([
    windows[0].list('play'), windows[1].clear('play'), store.remember(bridge),
  ])
  assert.equal(before.length, 20)
  assert.equal(count, 20)
  assert.deepEqual(await fresh().list('play'), [after])
})

test('Четыре процесса одновременно меняют один индекс. Все попытки сохранены ровно по разу', async t => {
  const { root, folder } = await setup(t)
  const script = [
    "import { recentStore } from './desktop/recent.js'",
    'const [root, prefix] = process.argv.slice(1)',
    "const examples = Array.from({length: 4}, (_, i) => prefix + '-' + i)",
    'const store = recentStore(root, {examples})',
    "for (const key of examples) await store.remember({section:'play', name:key, key})",
  ].join('\n')
  const groups = ['a', 'b', 'c', 'd']
  const children = await Promise.allSettled(groups.map(group => promisify(execFile)(process.execPath,
    ['--preserve-symlinks', '--input-type=module', '--eval', script, root, group],
    { cwd: workspace, windowsHide: true, timeout: 60000 })))
  for (const result of children) assert.equal(result.status, 'fulfilled', result.reason?.stack)
  const examples = groups.flatMap(group => [0, 1, 2, 3].map(i => group + '-' + i))
  const rows = await recentStore(root, { examples }).list('play')
  assert.deepEqual(rows.map(row => row.key).sort(), examples)
  assert.equal(new Set(ids(rows)).size, 16)
  assert.ok(rows.every((row, i) => !row.missing && (!i || rows[i - 1].recentAt >= row.recentAt)))
  assert.deepEqual(await fs.readdir(folder), ['index.json'])
})

test('Остановка процесса перед переименованием не блокирует следующий запуск и не портит индекс', async t => {
  const { root, index, fresh, store } = await setup(t)
  const first = await store.remember(bridge)
  const before = await fs.readFile(index)
  const script = [
    "import fs from 'node:fs/promises'",
    "import { syncBuiltinESMExports } from 'node:module'",
    "import { recentStore } from './desktop/recent.js'",
    'fs.rename = () => process.exit(73)',
    'syncBuiltinESMExports()',
    "await recentStore(process.argv[1]).clear('play')",
  ].join('\n')
  await assert.rejects(promisify(execFile)(process.execPath,
    ['--preserve-symlinks', '--input-type=module', '--eval', script, root],
    { cwd: workspace, windowsHide: true, timeout: 15000 }), { code: 73 })
  assert.deepEqual(await fs.readFile(index), before)
  assert.deepEqual(await fresh().list('play'), [first])
  const next = await fresh().remember({ ...bridge, key: 'arena', name: 'Арена' })
  assert.deepEqual(await store.list('play'), [next, first])
})

test('Индекс сохраняет соседей повреждённых записей и не принимает заменённый путь под старым ID', async t => {
  const { file, fresh, store, index } = await setup(t)
  const first = await store.remember(bridge)
  const path = await file('Открыт.json')
  const edit = await store.remember({ section: 'edit', name: 'Школа', path })
  const data = JSON.parse(await fs.readFile(index, 'utf8'))
  const [project, demo] = data.entries
  project.path = await file('Подмена.json')
  data.entries.push(null, 3, [], { ...demo, section: 'constructor' }, { ...demo, nonce: [] },
    { ...demo, key: 'недопустимо', path: '\\\\host\\x.json' }, { ...demo, mode: path },
    { ...demo, updatedAt: -1 }, { ...demo, recentAt: 'любой текст' }, demo)
  await fs.writeFile(index, JSON.stringify(data))
  await assert.rejects(fresh().resolve('edit', edit.id), { code: 'NOT_FOUND' })
  assert.deepEqual(await store.list('play'), [first])
  assert.deepEqual(await store.list('edit'), [])
  assert.deepEqual(JSON.parse(await fs.readFile(index, 'utf8')).entries, [demo])
  for (const broken of ['{"format":', Buffer.from([255, 254, 0]), Buffer.alloc(1024 * 1024 + 1),
    '{"format":1,"format":1,"entries":[]}', '{"format":1,"entries":{"__proto__":{}}}']) {
    await fs.writeFile(index, broken)
    assert.deepEqual(await fresh().list('play'), [])
    assert.deepEqual(JSON.parse(await fs.readFile(index, 'utf8')), { format: 1, entries: [] })
  }
  const future = '{"format":2,"entries":[]}'
  await fs.writeFile(index, future)
  await assert.rejects(store.remember(bridge), { code: 'VERSION' })
  assert.equal(await fs.readFile(index, 'utf8'), future)
})

async function replaceFs(t, changes, run) {
  const mocks = Object.entries(changes).map(([name, fn]) => t.mock.method(name === 'execFile' ? childProcess : fs, name, fn))
  syncBuiltinESMExports()
  try { return await run() }
  finally {
    for (const mock of mocks) mock.mock.restore()
    syncBuiltinESMExports()
  }
}

test('Windows · буква сетевого диска отклоняется до lstat, в том числе из подменённого индекса',
  { skip: process.platform !== 'win32' }, async t => {
    const { file, index, store } = await setup(t)
    const path = await file('Дозор.npprj')
    const input = { name: 'Дозор', section: 'play', path }
    const old = await store.remember(input)
    const drive = process.env.SystemRoot[0].toLowerCase() === 'z' ? 'Y:' : 'Z:'
    const foreign = drive + '\\Чужое\\Дозор.npprj'
    const data = JSON.parse(await fs.readFile(index, 'utf8'))
    const { checksum, ...row } = data.entries[0]
    row.path = foreign
    data.entries[0] = { ...row, checksum: digest(row) }
    await fs.writeFile(index, JSON.stringify(data))
    const { lstat } = fs, probes = [], accesses = []
    await replaceFs(t, {
      execFile(exe, args, options, done) {
        probes.push({ exe: basename(exe), args, hidden: options.windowsHide })
        done(null, '    ' + process.env.SystemRoot.slice(0, 3) + '\r\n')
      },
      async lstat(path, ...args) {
        if (path.startsWith(drive)) {
          accesses.push(path)
          throw Error('Попытка обращения к сетевой папке')
        }
        return lstat(path, ...args)
      },
    }, async () => {
      await assert.rejects(store.remember({ ...input, path: foreign }), { code: 'PATH' })
      await assert.rejects(store.remember({ ...bridge, save: foreign + '.npsave' }), { code: 'PATH' })
      await assert.rejects(recentStore(drive + '\\Профиль').list('edit'), { code: 'PATH' })
      const [current] = await store.list('play')
      assert.equal(current.missing, true)
      assert.notEqual(current.id, old.id)
      await assert.rejects(store.resolve('play', old.id), { code: 'NOT_FOUND' })
      await assert.rejects(store.resolve('play', current.id), { code: 'MISSING' })
    })
    assert.deepEqual(accesses, [])
    assert.ok(probes.length >= 5)
    for (const call of probes) assert.deepEqual(call, { exe: 'mountvol.exe', args: [], hidden: true })
  })

test('Обращения к проекту и партии ограничены метаданными. Читается только индекс', async t => {
  const { file, store, fresh, index } = await setup(t)
  const path = await file('Лист.npscript'), save = await file('Ход.npsave')
  const reads = [], { open, readFile } = fs
  await replaceFs(t, {
    open(file, flags, ...args) {
      if (flags !== 'wx') reads.push(file)
      return open(file, flags, ...args)
    },
    readFile(file, ...args) { reads.push(file); return readFile(file, ...args) },
  }, async () => {
    const row = await store.remember({ section: 'play', name: 'Лист', path, save })
    await change(save, 1700000001000)
    await fresh().list('play')
    await store.resolve('play', row.id)
    await store.forget('play', row.id)
  })
  assert.ok(reads.length >= 3)
  assert.deepEqual([...new Set(reads)], [index])
})

test('Отказ публикации не выдаёт путь и сохраняет старую запись. Следующая операция проходит', async t => {
  const { root, folder, store, index } = await setup(t)
  const item = await store.remember(bridge)
  const before = await fs.readFile(index)
  await replaceFs(t, {
    async rename() { throw Object.assign(Error(root), { code: 'ENOSPC', path: root }) },
  }, async () => {
    await assert.rejects(store.clear('play'), error => error.code === 'STORAGE' && privateError(error))
  })
  assert.deepEqual(await fs.readFile(index), before)
  assert.deepEqual(await fs.readdir(folder), ['index.json'])
  assert.deepEqual(await store.list('play'), [item])
  assert.equal(await store.forget('play', item.id), true)
})

async function createLink(t, make) {
  try { await make(); return true }
  catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error
    t.skip('ОС не разрешила создать тестовую ссылку')
    return false
  }
}

const redirect = (target, path) => fs.symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir')

test('Подмена папки профиля на ссылку не разрешает читать индекс или записывать его в другое место', async t => {
  const { dir, folder, index, fresh, store } = await setup(t)
  await store.remember(bridge)
  const before = await fs.readFile(index)
  const other = join(dir, 'Другая папка')
  await fs.rename(folder, other)
  if (!await createLink(t, () => redirect(other, folder))) return
  await assert.rejects(fresh().list('play'), privateError)
  await assert.rejects(store.remember({ ...bridge, key: 'arena' }), privateError)
  assert.deepEqual(await fs.readdir(other), ['index.json'])
  assert.deepEqual(await fs.readFile(join(other, 'index.json')), before)
})

test('Ссылка в родителе проекта блокирует открытие, исходные файлы доступны после возврата', async t => {
  const { file, store, fresh } = await setup(t)
  const path = await file(join('Лес', 'Проект', 'project.json'))
  const data = { section: 'edit', name: 'Лес', path }
  const item = await store.remember(data)
  const parent = dirname(dirname(path)), moved = parent + '-архив'
  await fs.rename(parent, moved)
  if (!await createLink(t, () => redirect(moved, parent))) return
  await assert.rejects(fresh().resolve('edit', item.id), { code: 'MISSING' })
  await assert.rejects(store.remember(data), { code: 'PATH' })
  assert.equal((await fresh().list('edit'))[0].missing, true)
  await fs.unlink(parent)
  await fs.rename(moved, parent)
  assert.deepEqual(await store.resolve('edit', item.id), data)
})

test('Жёсткие ссылки на сохранение и на индекс не читаются и не заменяются', async t => {
  const { file, store, index } = await setup(t)
  const save = await file('Остров.npsave')
  const item = await store.remember({ ...bridge, save })
  if (!await createLink(t, () => fs.link(save, save + '-копия'))) return
  await assert.rejects(store.resolve('play', item.id), { code: 'MISSING' })
  assert.equal((await store.list('play'))[0].missing, true)
  const before = await fs.readFile(index)
  await fs.link(index, index + '-копия')
  await assert.rejects(store.list('play'), privateError)
  await assert.rejects(store.clear('play'), privateError)
  assert.deepEqual(await fs.readFile(index), before)
})
