import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { link, mkdir, readFile, readdir, rename, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openMakerReview, readMakerReview } from '../desktop/maker-review.js'
import {
  buildProject, decodePack, decodeProject, encodeLegacyProject, encodePack, encodeProject,
  encodeSessionPack, exportProject, importProject, upgradePacks,
} from '../packages/project/index.js'
import { encodeArchive } from '../packages/project/src/archive.js'
import { readZip } from '../packages/project/src/zip.js'
import { folder, sample } from '../packages/project/spec/sample.js'

const development = resolve(fileURLToPath(new URL('../', import.meta.url)))
const version = '0.8.5'
const digest = data => createHash('sha256').update(data).digest('hex')
const prefix = '--np-review='
const idOf = args => args.at(-1).slice(prefix.length)
const title = ' · правки ГМа'

function addition() {
  return {
    format: 2, id: 'session-local', name: 'Проба --maker', version: '1.0.0', priority: 0, conflict_policy: 'fluid',
    entities: { вика: { fields: { опыт: 7 } }, стажёр: { type: 'Курьер' } },
    ui: { entities: { стажёр: { label: 'Ученик', portrait: 'стажёр' } } },
    assets: { стажёр: { ...sample().assets.аватар, name: 'Ещё один портрет' } },
  }
}

async function fixture(t) {
  const parent = await folder(t)
  const root = join(parent, 'Данные Runner')
  await mkdir(root)
  const calls = []
  const options = {
    root, source: sample(), pack: encodePack(addition()), version, development, exe: process.execPath,
    valid: () => true,
    async choose() { assert.fail('выбор приложения не ожидался') },
    async launch(exe, args) {
      calls.push({ exe, args })
      return true
    },
  }
  const dir = join(root, 'reviews')
  const file = args => join(dir, idOf(args) + '.npprj')
  const read = args => readMakerReview({ root, argv: args })
  return { parent, root, options, calls, dir, file, read }
}

// No real executable or native dialog. Files just reproduce tools/pack.js's
// layout and exercise hashing across a chunk boundary.
const binary = Buffer.alloc(1024 * 1024 + 17, 0x31)
const metadata = { npComponent: 'maker', version, main: 'desktop/main.js' }
async function maker(parent, suffix = '') {
  const dir = join(parent, 'NP-Maker-' + version + '-win-x64' + suffix)
  const app = join(dir, 'resources', 'app')
  const exe = join(dir, 'NP Maker.exe')
  const config = join(app, 'package.json')
  await mkdir(join(app, 'desktop'), { recursive: true })
  await writeFile(exe, binary)
  await writeFile(config, JSON.stringify(metadata))
  await writeFile(join(app, 'desktop', 'main.js'), '// test fixture')
  return { dir, exe, config }
}

async function packaged(t, suffix = '') {
  const setup = await fixture(t)
  const dir = join(setup.parent, 'NP-Runner-' + version + '-win-x64' + suffix)
  const exe = join(dir, 'NP Runner.exe')
  await mkdir(dir)
  await writeFile(exe, binary)
  return { ...setup, options: { ...setup.options, development: undefined, exe } }
}

test('Старая кампания → отдельный черновик с выбранным пакетом, без состояния стола и без пути в argv', async t => {
  const { parent, root, options, calls, dir, file, read } = await fixture(t)
  const { source, pack } = options
  const baseline = structuredClone(source)
  const original = join(parent, 'Почта.npprj')
  const legacy = encodeLegacyProject(source)
  await writeFile(original, legacy)
  const oldId = buildProject(source).id
  const live = { world: { seed: 479, x: 42, опыт: 77 }, journal: ['Тайное событие'], explored: { ник: [1, 2] } }
  const reply = await openMakerReview({ ...options, state: live, sessionChanges: { excluded: ['Отказ'] } })
  assert.deepEqual(reply, { ok: true })
  assert.equal(calls.length, 1)
  const [{ exe, args }] = calls
  assert.equal(exe, process.execPath)
  assert.deepEqual(args.slice(0, -1), [development, '--maker'])
  assert.match(args.at(-1), /^--np-review=[a-f0-9]{64}$/)
  assert.deepEqual(await readdir(root), ['reviews'])
  assert.deepEqual(await readdir(dir), [idOf(args) + '.npprj'])
  const bytes = await readFile(file(args))
  assert.equal(idOf(args), digest(bytes))
  const entries = readZip(bytes)
  assert.equal(entries.size, 3)
  assert.ok(entries.has('index.json'))
  const manifest = entries.get('project.json').toString('utf8')
  assert.doesNotMatch(manifest, /Тайное событие|Отказ|journal|sessionChanges|explored|world|seed|base64|R0lGOD/)
  assert.equal([...entries.keys()].filter(name => name.startsWith('assets/')).length, 1)
  const copy = await read([exe, ...args])
  assert.match(copy.id, /^review-[a-f0-9]{32}$/)
  assert.notEqual(copy.id, source.id)
  const { upgraded } = upgradePacks(baseline)
  upgraded.packs.push(decodePack(pack))
  assert.deepEqual(copy, { ...upgraded, id: copy.id, name: source.name + title })
  assert.deepEqual(copy, decodeProject(bytes))
  assert.equal(buildProject(copy).script.entities.вика.fields.опыт, 7)
  assert.equal(copy.campaign.entities.ник.fields.заметка, 'Секрет') // Authored data, not a live note.
  copy.packs.at(-1).entities.вика.fields.опыт = 99
  assert.equal((await read(args)).packs.at(-1).entities.вика.fields.опыт, 7)
  assert.deepEqual(source, baseline)
  assert.deepEqual(decodePack(pack), addition())
  assert.equal(buildProject(source).id, oldId)
  assert.deepEqual(await readFile(original), legacy)
  assert.deepEqual(await importProject(original), baseline)
})

test('Порядок и настройки пакетов прежние, исходный архив защищён даже при экспорте с тем же именем', async t => {
  const { parent, options, calls, dir, read } = await fixture(t)
  const source = upgradePacks(options.source).upgraded
  source.pack_settings = { персонажи: { priority: 9, enabled: false } }
  source.name = '--inspect ' + 'Я'.repeat(256 - title.length - '--inspect '.length - 1) + '🐾'
  source.id = '--np-review=подмена'
  const original = join(parent, 'Автор.npprj')
  await exportProject(original, source)
  const before = await readFile(original)
  await Promise.all([openMakerReview({ ...options, source }), openMakerReview({ ...options, source })])
  assert.equal((await readdir(dir)).length, 2)
  assert.equal(calls.length, 2)
  assert.notEqual(idOf(calls[0].args), idOf(calls[1].args))
  const [a, b] = await Promise.all(calls.map(c => read(c.args)))
  assert.notEqual(a.id, b.id)
  assert.equal(a.name.length, 255)
  assert.ok(a.name.isWellFormed() && a.name.endsWith(title))
  assert.deepEqual(a.packs, [...source.packs, addition()])
  assert.deepEqual(a.pack_settings, source.pack_settings)
  assert.deepEqual(source, decodeProject(before))
  await assert.rejects(exportProject(original, a), { code: 'CONFLICT' })
  assert.deepEqual(await readFile(original), before)
  assert.equal(existsSync(original + '.bak'), false)
})

test('При несовместимости видна причина, до записи и поиска приложения дело не доходит', async t => {
  const { options, calls, root } = await fixture(t)
  const { source } = options
  const broken = Buffer.from(options.pack)
  broken[48] ^= 1
  const cases = [
    [encodePack({ ...addition(), id: 'персонажи' }), 'DUPLICATE'],
    [encodePack({ ...addition(), requires: [{ id: 'пропавший' }] }), 'DEPENDENCY'],
    [encodePack({ ...addition(), entities: { нет: { fields: { опыт: 5 } } } }), 'MISSING_REF'],
    [encodeSessionPack({ ...addition(), journal: ['чужой ход'] }), 'KEY'],
    [encodeProject(source), 'FORMAT'], [broken, 'DAMAGED'], [new Uint8Array(options.pack), 'FORMAT'],
  ]
  for (const [pack, code] of cases)
    await assert.rejects(openMakerReview({ ...options, pack }), { code })
  for (const key of ['sessionChanges', 'journal', 'world', 'state', 'packChoices']) {
    await assert.rejects(openMakerReview({ ...options, source: { ...source, [key]: {} } }), { code: 'KEY' })
  }
  const input = { ...source, get name() { assert.fail('геттер не вызывается') } }
  await assert.rejects(openMakerReview({ ...options, source: input }), { code: 'JSON' })
  assert.deepEqual(source, sample())
  assert.deepEqual(calls, [])
  assert.deepEqual(await readdir(root), [])
})

test('В поставке ищем ровно соседа с тем же номером и передаём единственный аргумент', async t => {
  for (const suffix of ['', '-2', '-12']) {
    const { parent, options, calls, read } = await packaged(t, suffix)
    const target = await maker(parent, suffix)
    await maker(parent, suffix ? '' : '-2')
    assert.deepEqual(await openMakerReview(options), { ok: true })
    assert.deepEqual(calls, [{ exe: target.exe, args: [prefix + idOf(calls[0].args)] }])
    const copy = await read(calls[0].args)
    assert.deepEqual(copy.packs.at(-1), addition())
  }
})

test('Явный выбор другого каталога проверяется, изменение входов во время диалога не меняет копию', async t => {
  const { parent, options, calls, read } = await packaged(t, '-2')
  await maker(parent) // Must not silently fall back to the unnumbered sibling.
  const target = await maker(join(parent, 'Другая установка'), '-3')
  let chosen = 0
  options.choose = async (...args) => {
    assert.equal(args.length, 0)
    chosen++
    options.source.name = 'Другой стол'
    options.pack.fill(0)
    return target.exe
  }
  await openMakerReview(options)
  assert.equal(chosen, 1)
  assert.equal(calls[0].exe, target.exe)
  const copy = await read(calls[0].args)
  assert.equal(copy.name, sample().name + title)
  assert.deepEqual(copy.packs.at(-1), addition())
})

test('Нет подходящего Maker, путь из PATH, чужой компонент, версия, иной вход и SHA-256', async t => {
  const { parent, root, options, calls } = await packaged(t)
  const target = await maker(join(parent, 'Установка'))
  const other = join(target.dir, 'Другая программа.exe')
  await writeFile(other, binary)
  for (const value of [null, 'NP Maker.exe', other, options.exe, target.exe + ':x', join(parent, 'NP Maker.exe')]) {
    await assert.rejects(openMakerReview({ ...options, choose: async () => value }), /Экспортировать .nppack/)
  }
  options.choose = async () => target.exe
  for (const invalid of [{ npComponent: 'runner' }, { version: '0.8.0' }, { main: '../other.js' }]) {
    await writeFile(target.config, JSON.stringify({ ...metadata, ...invalid }))
    await assert.rejects(openMakerReview(options), /поставка NP Maker версии/)
  }
  await writeFile(target.config, JSON.stringify(metadata))
  const altered = Buffer.from(binary)
  altered[altered.length - 1] ^= 1
  await writeFile(target.exe, altered)
  await assert.rejects(openMakerReview(options), /SHA-256/)
  await writeFile(target.exe, binary)
  await writeFile(join(target.dir, 'resources', 'app.asar'), 'другая программа')
  await assert.rejects(openMakerReview(options), /другой архив/)
  assert.deepEqual(calls, [])
  assert.deepEqual(await readdir(root), [])
})

test('Предварительная проверка приложения не разрешает заменить его во время записи копии', async t => {
  const { parent, options, dir, calls } = await packaged(t)
  const target = await maker(parent)
  let changed = false
  options.valid = () => {
    if (!changed && existsSync(dir) && readdirSync(dir).length) {
      changed = true
      writeFileSync(target.exe, 'Подмена после проверки SHA-256')
    }
    return true
  }
  await assert.rejects(openMakerReview(options), { code: 'CHANGED' })
  assert.ok(changed)
  assert.deepEqual(calls, [])
  assert.deepEqual(await readdir(dir), [])
})

test('Смена роли до выбора, перед записью и на готовой копии прерывает открытие', async t => {
  const { options, parent, root, dir, calls } = await packaged(t)
  for (const valid of [undefined, () => false, () => 1, async () => true])
    await assert.rejects(openMakerReview({ ...options, valid }), { code: 'STALE' })
  const target = await maker(join(parent, 'Отдельно'))
  let active = true
  options.valid = () => active
  options.choose = async () => { active = false; return target.exe }
  await assert.rejects(openMakerReview(options), { code: 'STALE' })
  assert.deepEqual(await readdir(root), [])
  options.choose = async () => target.exe
  for (const stage of ['created', 'written']) {
    let checked = false
    options.valid = () => {
      const file = existsSync(dir) && readdirSync(dir)[0]
      checked = !!file && (stage === 'created' || statSync(join(dir, file)).size > 0)
      return !checked
    }
    await assert.rejects(openMakerReview(options), { code: 'STALE' })
    assert.ok(checked)
    assert.deepEqual(await readdir(dir), [])
  }
  assert.deepEqual(calls, [])
})

test('Повторная проверка в launch после подтверждения пути блокирует запуск при смене ведущего', async t => {
  const { options, dir } = await fixture(t)
  let leader = true, started = false
  options.valid = () => leader
  options.launch = async () => {
    assert.equal((await readdir(dir)).length, 1)
    leader = false
    if (!options.valid()) throw Error('Ведение передано')
    started = true
    return true
  }
  await assert.rejects(openMakerReview(options), { code: 'STALE' })
  assert.equal(started, false)
  assert.deepEqual(await readdir(dir), [])
})

test('Отмена и сбой запуска убирают только собственную копию, чужой файл под тем же именем остаётся', async t => {
  const { options, dir, file } = await fixture(t)
  await assert.rejects(openMakerReview({ ...options, launch: undefined }), { code: 'MAKER' })
  assert.deepEqual(await openMakerReview({ ...options, launch: async () => false }), { ok: false })
  await assert.rejects(openMakerReview({ ...options, launch: async () => { throw Error('Запуск запрещён') } }),
    /Запуск запрещён.*\.nppack/)
  assert.deepEqual(await readdir(dir), [])
  let replacement
  const launch = async (_, args) => {
    replacement = file(args)
    await rename(replacement, join(dir, 'сохранённая копия.npprj'))
    await writeFile(replacement, 'чужой документ')
    return false
  }
  assert.deepEqual(await openMakerReview({ ...options, launch }), { ok: false })
  assert.equal(await readFile(replacement, 'utf8'), 'чужой документ')
})

test('Аргументы Maker не позволяют выбрать путь, второй ID, другой корень или запуск из произвольной папки', async t => {
  const { root, options, calls, read } = await fixture(t)
  assert.equal(await readMakerReview({ argv: [process.execPath, '--maker'] }), null)
  for (const tail of ['', '../test', 'test.npprj', 'a'.repeat(63), 'F'.repeat(64), 'a'.repeat(65),
    root, 'a'.repeat(64) + ':x', 'a'.repeat(64) + ' --inspect', 'a'.repeat(64) + '\n'])
    await assert.rejects(read([prefix + tail]), { code: 'FORMAT' })
  const flag = prefix + 'a'.repeat(64)
  for (const argv of [[flag, flag], ['--np-review', root], [flag, '--np-review=bad']])
    await assert.rejects(read(argv), { code: 'FORMAT' })
  for (const path of ['.', 'reviews', root + '/../Данные Runner', join(root, 'нет'), '\\\\not-a-local-path\\data']) {
    await assert.rejects(openMakerReview({ ...options, root: path }), { code: 'PATH' })
    await assert.rejects(readMakerReview({ root: path, argv: [flag] }), { code: 'PATH' })
  }
  await assert.rejects(openMakerReview({ ...options, development: root }), /текущий процесс/)
  await assert.rejects(openMakerReview({ ...options, exe: 'node' }), /абсолютный путь/)
  assert.deepEqual(await readdir(root), [])
  assert.deepEqual(calls, [])
})

test('Проверяем содержимое, маркеры и сборку заново даже при корректной сумме и корректном ZIP', async t => {
  const { options, calls, dir, file, read } = await fixture(t)
  await openMakerReview(options)
  const [{ args }] = calls
  const copy = await read(args)
  const publish = async data => {
    const id = digest(data)
    await writeFile(join(dir, id + '.npprj'), data)
    return [prefix + id]
  }
  await writeFile(file(args), encodeProject({ ...copy, name: 'Иная' + title }))
  await assert.rejects(read(args), { code: 'DAMAGED' })
  await assert.rejects(read(await publish(encodeProject(options.source))), { code: 'FORMAT' })
  await assert.rejects(read(await publish(encodeLegacyProject(copy))), { code: 'DAMAGED' })
  await assert.rejects(read(await publish(options.pack)), { code: 'FORMAT' })
  copy.packs.at(-1).requires = [{ id: 'нет' }]
  await assert.rejects(read(await publish(encodeArchive(copy, 'np-project'))), { code: 'DEPENDENCY' })
})

test('Ссылка на каталог reviews, его родителя или приложение исключает обход проверок', async t => {
  const { parent, options, calls, root, dir, read } = await packaged(t)
  const real = await maker(join(parent, 'Вне'))
  const linked = join(parent, 'NP-Maker-' + version + '-win-x64')
  const outside = join(parent, 'Отдельная папка')
  await mkdir(outside)
  const alias = (from, to) => symlink(from, to, process.platform === 'win32' ? 'junction' : 'dir')
  try { await alias(real.dir, linked) }
  catch (error) {
    if (['EPERM', 'ENOTSUP'].includes(error.code)) return t.skip('нет прав на тестовую ссылку')
    throw error
  }
  await assert.rejects(openMakerReview(options), { code: 'LINK' })
  await unlink(linked)
  options.choose = async () => real.exe
  await alias(outside, dir)
  const flag = prefix + 'f'.repeat(64)
  await assert.rejects(read([flag]), { code: 'LINK' })
  await assert.rejects(openMakerReview(options), { code: 'LINK' })
  assert.deepEqual(await readdir(outside), [])
  await unlink(dir)
  const indirect = join(parent, 'Другой корень')
  await alias(root, indirect)
  await assert.rejects(openMakerReview({ ...options, root: indirect }), { code: 'LINK' })
  await assert.rejects(readMakerReview({ root: indirect, argv: [flag] }), { code: 'LINK' })
  assert.deepEqual(calls, [])
})

test('Жёсткая ссылка на архив, метаданные или бинарник не принимается', async t => {
  const { parent, options, calls, file, read } = await packaged(t)
  const target = await maker(parent)
  await openMakerReview(options)
  const [{ args }] = calls
  const alias = join(dirname(target.dir), 'другая запись')
  try { await link(file(args), alias) }
  catch (error) {
    if (['EPERM', 'ENOTSUP'].includes(error.code)) return t.skip('нет прав на тестовую жёсткую ссылку')
    throw error
  }
  await assert.rejects(read(args), { code: 'LINK' })
  await unlink(alias)
  for (const path of [target.config, target.exe, options.exe]) {
    await link(path, alias)
    await assert.rejects(openMakerReview(options), { code: 'LINK' })
    await unlink(alias)
  }
  assert.equal(calls.length, 1)
})
