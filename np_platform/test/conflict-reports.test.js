import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { conflictReports } from '../desktop/conflict-reports.js'

function temporary(t) {
  const parent = resolve(tmpdir())
  const dir = fs.mkdtempSync(join(parent, 'np-conflicts-'))
  t.after(() => {
    assert.equal(dirname(dir), parent)
    assert.ok(basename(dir).startsWith('np-conflicts-'))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const root = join(dir, 'Данные NP')
  const logs = join(root, 'logs'), folder = join(logs, 'conflicts')
  return { dir, root, logs, folder, store: conflictReports(root) }
}

function report() {
  const path = ['entities', 'sword.v2', 'fields', 'урон']
  return {
    buildId: '0123456789abcdef'.repeat(4),
    layers: [
      { id: 'base', name: 'Основа', version: '1.0', checksum: 'a'.repeat(64), kind: 'rules' },
      { id: 'ice', name: 'Лёд ❄️', version: '1.5', checksum: 'b'.repeat(64), kind: 'pack',
        priority: 1, effective: 10, order: 2, conflict_policy: 'atomic',
        skipped: { path, winner: 'fire', reason: 'Приоритет огня выше' } },
      { id: 'fire', name: 'Огонь 🔥', version: '1.1', checksum: 'c'.repeat(64), kind: 'pack',
        priority: 20, effective: 20, order: 1, enabled: true },
      { id: 'snow', name: 'Снег', version: '1.0', checksum: 'd'.repeat(64), kind: 'pack', enabled: false },
      { id: 'camp', name: 'Зима', version: '2', checksum: 'e'.repeat(64), kind: 'campaign' },
      { id: 'gm', name: 'Правки ведущего', version: '3', checksum: 'f'.repeat(64), kind: 'session' },
    ],
    entries: [
      { path, sources: [{ id: 'base', value: 8 }, { id: 'ice', value: 10, skipped: true },
        { id: 'fire', value: 15 }], winner: 'fire', reason: 'Более высокий приоритет', warning: false, overlap: true },
      { path: ['entities', 'новичок'], sources: [{ id: 'fire', value: 'рядовое добавление' }],
        winner: 'fire', reason: 'Новый ID', warning: false, overlap: false },
    ],
    warnings: 0, overlaps: 1, errors: [],
  }
}

function saved(store, result, folder) {
  assert.match(result.id, /^[a-f0-9]{64}$/)
  assert.deepEqual(result, { id: result.id, written: true })
  const path = store.file(result.id)
  assert.equal(dirname(path), folder)
  const text = store.read(result.id)
  assert.deepEqual(fs.readFileSync(path), Buffer.from(text, 'utf8'))
  return { path, text }
}

test('Нет пересечений и ошибок — нет отчёта, каталога и доступа по чужому ID', t => {
  const { root, store } = temporary(t)
  const input = report()
  input.entries.shift()
  input.overlaps = 0
  assert.equal(store.create(input), null)
  for (const id of [null, 42, {}, '../отчёт.txt', root, 'a'.repeat(64)]) {
    assert.equal(store.read(id), null)
    assert.equal(store.file(id), null)
    const result = store.retry(id)
    assert.equal(result.written, false)
    assert.ok(!JSON.stringify(result).includes('отчёт.txt') && !JSON.stringify(result).includes('Данные NP'))
    assert.equal(store.release(id), false)
  }
  assert.equal(fs.existsSync(root), false)
  for (const bad of [null, '', 'secret/folder', root + '\0']) assert.throws(() => conflictReports(bad), /абсолютный/)
})

test('PK-08 · автоматическая замена записана до открытия, слои и адрес с точкой сохранены', t => {
  const { root, folder, store } = temporary(t)
  const input = report(), copy = structuredClone(input)
  const first = store.create(input)
  assert.equal(fs.readdirSync(folder).length, 1)
  const { path, text } = saved(store, first, folder)
  assert.match(basename(path), /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-0123456789ab-[a-f0-9]+\.txt$/)
  assert.ok(text.includes(input.buildId))
  assert.match(text, /Предупреждений 0/)
  assert.match(text, /Основа.*Лёд ❄️.*Огонь 🔥.*Снег.*Отключён.*Зима.*Правки ведущего/s)
  assert.match(text, /Приоритет 1 · Действующий 10 · Порядок 2 · conflict_policy atomic/)
  assert.match(text, /Пропущен целиком.*Победитель fire.*Приоритет огня выше/)
  assert.match(text, /conflict_policy fluid/)
  for (const { version, checksum } of input.layers) {
    assert.ok(text.includes(checksum))
    assert.ok(text.includes('Версия ' + version))
  }
  assert.ok(text.includes('["entities","sword.v2","fields","урон"]'))
  assert.match(text, /base → 8.*ice \(пропущен\) → 10.*fire → 15.*Победитель fire.*Более высокий приоритет/s)
  assert.doesNotMatch(text, /рядовое добавление|новичок/)
  assert.deepEqual(input, copy)
  assert.deepEqual(store.retry(first.id), first)
  assert.equal(fs.readdirSync(folder).length, 1)
  const next = store.create(input)
  assert.notEqual(next.id, first.id)
  assert.notEqual(saved(store, next, folder).path, path)
  assert.equal(conflictReports(root).read(first.id), null)
  assert.equal(store.release(first.id), true)
  assert.equal(store.read(first.id), null)
  assert.equal(store.file(first.id), null)
  assert.equal(store.retry(first.id).written, false)
  assert.equal(fs.readFileSync(path, 'utf8'), text)
  assert.equal(store.read(next.id).includes(input.buildId), true)
})

test('Ничья и перекрытая цепочка попадают в один отчёт, списки команд остаются различимы', t => {
  const { store, folder } = temporary(t)
  const input = report()
  input.layers[1].effective = 20
  input.layers[1].skipped.reason = 'Проигрыш по порядку'
  input.entries[0].warning = true
  input.entries[0].reason = 'Подключён позже'
  input.warnings = 1
  input.overlaps++
  input.entries.push({ path: ['rules', 'types', 'Страж', 'actions', 'Удар'],
    sources: [{ id: 'base', value: null }, { id: 'fire', value: { do: ['self.урон += 2'] } },
      { id: 'camp', value: { do: ['self.урон += 3'] } },
      { id: 'gm', value: { do: ['self.урон += 4', 'self.силы -= 1'], when: 'self.силы / 2 > 0' } }],
    winner: 'gm', reason: 'Выбор ведущего', warning: false, overlap: true })
  const { text } = saved(store, store.create(input), folder)
  assert.match(text, /Пересечений 2 · Предупреждений 1/)
  assert.match(text, /Предупреждение.*Подключён позже.*base → null.*self.урон \+= 2.*self.урон \+= 3/s)
  assert.ok(text.includes('["self.урон += 4","self.силы -= 1"]'))
  assert.ok(text.includes('self.силы / 2 > 0'))
  assert.match(text, /Победитель gm · Причина Выбор ведущего/)
})

test('Блокирующая ошибка без пересечений и без ID сборки сохраняет диагностику и состав', t => {
  const { store, folder } = temporary(t)
  const input = report()
  Object.assign(input, { buildId: '', entries: [], overlaps: 0, errors: [
    { code: 'MISSING_REF', path: 'packs[1].requires[0]', message: 'Отсутствует пакет огня' },
    { code: 'CYCLE', path: 'packs[2]', message: 'Циклическая зависимость' },
  ] })
  const { text, path } = saved(store, store.create(input), folder)
  assert.match(basename(path), /no-build/)
  assert.match(text, /Ошибок 2.*Лёд/s)
  assert.match(text, /MISSING_REF · packs\[1\].requires\[0\] · Отсутствует пакет огня/)
  assert.match(text, /CYCLE · packs\[2\] · Циклическая зависимость/)
})

test('Закрытые ключи, данные изображений, пути и управляющие символы не попадают в TXT', t => {
  const { store, folder } = temporary(t)
  const input = report(), entry = input.entries[0]
  const image = { name: 'Знамя.png', mime: 'image/png', checksum: '123abc', data: 'SECRET1',
    path: 'assets/SECRET2.png', nested: [{ Password: 'SECRET3', toKen: 'SECRET4', apiKey: 'SECRET5' }],
    folder: 'SECRET6', access_token: 'SECRET7', junk: 'data:image/png;base64,SECRET8',
    bytes: Buffer.from('SECRET9'), marker: 'Безопасно', toJSON() { throw Error('SECRET10') } }
  Object.defineProperty(image, 'опасно', { enumerable: true, get() { throw Error('SECRET11') } })
  entry.sources[0].value = image
  entry.sources[1].value = { a: 'C:\\Users\\SECRET12\\моя папка\\отчёт', b: '/home/SECRET13/file',
    c: 'file:///C:/Users/SECRET14', d: '\\\\server\\SECRET15', e: '../SECRET16', f: 'bearer SECRET17' }
  entry.reason = 'Сообщение\r\nНОВАЯ СТРОКА\u2028\u202e'
  input.layers[0].name = 'D:/Users/SECRET18/Проект'
  input.layers[0].unused = 'SECRET19'
  input.buildId = '../SECRET20'
  input.errors.push({ code: 'INPUT', path: '/private/SECRET21', message: 'Сбой token=SECRET22' },
    { code: 'VALUE', path: 'packs[1].password', message: 'Недопустимо SECRET24' },
    { code: 'FORMAT', path: 'save', message: 'Сбой session_token=SECRET25' })
  entry.sources[1].value.g = 'папка/SECRET26/проект'
  entry.sources[1].value.h = 'личное/файл-SECRET27.png'
  entry.sources[1].value.i = { 'C:/SECRET28': 'SECRET29' }
  Object.defineProperty(entry.sources[2], 'value', { get() { throw Error('SECRET30') } })
  for (const name of ['DATA', 'Password', 'toKen', 'filePath']) input.entries.push({
    path: ['assets', 'эмблема', name], sources: [{ id: 'base', value: 'SECRET23' }], winner: null,
    reason: 'Нет результата', warning: false, overlap: true,
  })
  input.overlaps += 4
  const { text, path } = saved(store, store.create(input), folder)
  assert.doesNotMatch(text + path, /SECRET|data:image|[\u2028\u202e]|\nНОВАЯ СТРОКА/)
  assert.match(text, /Знамя\.png.*image\/png.*123abc.*Безопасно/)
  assert.match(text, /Победитель не определён/)
})

test('PK-09 · каталог занят обычным файлом, окно и повтор используют исходный текст', t => {
  const { logs, folder, store } = temporary(t)
  fs.mkdirSync(logs, { recursive: true })
  fs.writeFileSync(folder, 'Не трогать', { flag: 'wx' })
  const input = report()
  const failed = store.create(input)
  assert.equal(failed.written, false)
  assert.match(failed.error, /каталог/)
  assert.equal(store.file(failed.id), null)
  const text = store.read(failed.id)
  assert.match(text, /Победитель fire/)
  input.entries[0].winner = 'другая редакция'
  assert.deepEqual(store.retry(failed.id), failed)
  assert.equal(fs.readFileSync(folder, 'utf8'), 'Не трогать')
  fs.unlinkSync(folder)
  const next = store.retry(failed.id)
  assert.equal(next.id, failed.id)
  assert.equal(saved(store, next, folder).text, text)
})

test('PK-09 · отказ прав и сбой сброса на диск не выдают путь и не оставляют ложной ссылки', t => {
  const { root, folder, store } = temporary(t)
  const refuse = code => () => { throw Object.assign(Error(root + ' PRIVATE'), { code }) }
  const denied = t.mock.method(fs, 'openSync', refuse('EACCES'))
  const first = store.create(report())
  denied.mock.restore()
  assert.equal(first.written, false)
  assert.match(first.error, /прав/)
  assert.equal(store.file(first.id), null)
  const full = t.mock.method(fs, 'fsyncSync', refuse('ENOSPC'))
  const next = store.retry(first.id)
  full.mock.restore()
  assert.equal(next.written, false)
  assert.match(next.error, /места/)
  assert.doesNotMatch(JSON.stringify([first, next]), /PRIVATE|Данные NP/)
  assert.equal(store.file(next.id), null)
  assert.deepEqual(fs.readdirSync(folder), [])
  assert.equal(saved(store, store.retry(next.id), folder).text, store.read(first.id))
})

test('Даже при столкновении имён чужой файл не перезаписывается', t => {
  const { store, folder } = temporary(t)
  const open = fs.openSync
  let occupied
  const collision = t.mock.method(fs, 'openSync', (path, flags, mode) => {
    occupied = path
    const fd = open(path, 'wx', 0o600)
    try { fs.writeSync(fd, 'Другой отчёт') } finally { fs.closeSync(fd) }
    return open(path, flags, mode)
  })
  const first = store.create(report())
  collision.mock.restore()
  assert.equal(first.written, false)
  assert.equal(store.file(first.id), null)
  const { path } = saved(store, store.retry(first.id), folder)
  assert.notEqual(path, occupied)
  assert.equal(fs.readFileSync(occupied, 'utf8'), 'Другой отчёт')
})

test('Подмена содержимого, самого файла и каталога исключает открытие даже при равных размерах', t => {
  const { dir, folder, store } = temporary(t)
  const first = store.create(report())
  const { path, text } = saved(store, first, folder)
  const other = text.replace('fire → 15', 'fire → 99')
  assert.notEqual(other, text)
  fs.writeFileSync(path, other)
  assert.equal(store.file(first.id), null)
  assert.equal(store.read(first.id), text)
  const next = saved(store, store.retry(first.id), folder)
  assert.notEqual(next.path, path)
  assert.equal(fs.readFileSync(path, 'utf8'), other)
  fs.renameSync(next.path, join(dir, 'сохранённый.txt'))
  fs.writeFileSync(next.path, text, { flag: 'wx' })
  assert.equal(store.file(first.id), null)
  const third = saved(store, store.retry(first.id), folder)
  const original = join(dir, 'прежние')
  fs.renameSync(folder, original)
  fs.mkdirSync(folder)
  fs.renameSync(join(original, basename(third.path)), third.path)
  assert.equal(store.file(first.id), null)
  const last = saved(store, store.retry(first.id), folder)
  fs.unlinkSync(last.path)
  assert.equal(store.file(first.id), null)
  assert.equal(store.read(first.id), text)
})

function link(t, create) {
  try { create(); return true }
  catch (error) {
    if (!['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) throw error
    t.skip('ОС не разрешила создать тестовую ссылку')
    return false
  }
}

for (const level of ['logs', 'conflicts']) test('Ссылка вместо ' + level + ' не переадресует отчёт', t => {
  const { dir, logs, folder, store } = temporary(t)
  const first = store.create(report())
  const { text } = saved(store, first, folder)
  const location = level === 'logs' ? logs : folder
  const moved = join(dir, 'чужая папка')
  fs.renameSync(location, moved)
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  if (!link(t, () => fs.symlinkSync(moved, location, type))) return
  const elsewhere = level === 'logs' ? join(moved, 'conflicts') : moved
  const before = fs.readdirSync(elsewhere)
  assert.equal(store.file(first.id), null)
  assert.equal(store.read(first.id), text)
  const second = store.create(report())
  assert.equal(second.written, false)
  assert.equal(store.file(second.id), null)
  assert.equal(store.retry(first.id).written, false)
  assert.deepEqual(fs.readdirSync(elsewhere), before)
  fs.unlinkSync(location)
  fs.renameSync(moved, location)
  assert.equal(saved(store, store.retry(second.id), folder).text, store.read(second.id))
})

test('Дополнительная жёсткая ссылка закрывает локальное открытие файла', t => {
  const { dir, store, folder } = temporary(t)
  const first = store.create(report())
  const { text, path } = saved(store, first, folder)
  const alias = join(dir, 'ссылка.txt')
  if (!link(t, () => fs.linkSync(path, alias))) return
  assert.equal(store.file(first.id), null)
  assert.notEqual(saved(store, store.retry(first.id), folder).path, path)
  assert.equal(fs.readFileSync(alias, 'utf8'), text)
})

test('Символьная ссылка на оригинал не проходит повторную проверку', t => {
  const { dir, store, folder } = temporary(t)
  const first = store.create(report())
  const { text, path } = saved(store, first, folder)
  const moved = join(dir, 'оригинал.txt')
  fs.renameSync(path, moved)
  if (!link(t, () => fs.symlinkSync(moved, path, 'file'))) return
  assert.equal(store.file(first.id), null)
  assert.notEqual(saved(store, store.retry(first.id), folder).path, path)
  assert.equal(fs.readFileSync(moved, 'utf8'), text)
})

test('При замене файла во время записи служба не публикует и не удаляет подмену', t => {
  const { dir, store, folder } = temporary(t)
  const close = fs.closeSync
  let replaced
  const swap = t.mock.method(fs, 'closeSync', fd => {
    close(fd)
    if (replaced) return
    replaced = join(folder, fs.readdirSync(folder)[0])
    fs.renameSync(replaced, join(dir, 'перемещён.txt'))
    fs.writeFileSync(replaced, 'Посторонний файл', { flag: 'wx' })
  })
  const result = store.create(report())
  swap.mock.restore()
  assert.equal(result.written, false)
  assert.equal(store.file(result.id), null)
  assert.match(store.read(result.id), /Слои в порядке сборки/)
  assert.equal(fs.readFileSync(replaced, 'utf8'), 'Посторонний файл')
  saved(store, store.retry(result.id), folder)
})

test('Матрица, большие значения, все адреса и последний байт большого отчёта', t => {
  const { store, folder } = temporary(t)
  const input = report()
  const matrix = Array.from({ length: 96 }, (_, y) => Array.from({ length: 128 }, (_, x) => y * 128 + x))
  input.entries[0].sources[0].value = matrix
  input.entries[0].sources[1].value = 'ю'.repeat(1000000)
  const { text } = saved(store, store.create(input), folder)
  assert.ok(text.includes(JSON.stringify(matrix)))
  assert.ok(text.includes('[значение сокращено]'))
  const long = 'Тёмный лес 🌲'.repeat(2048)
  input.entries = Array.from({ length: 160 }, (_, i) => ({
    ...input.entries[0], path: ['map', 'бирка.' + i],
    sources: [{ id: 'base', value: long }, { id: 'fire', value: i }],
  }))
  input.overlaps = input.entries.length
  const result = store.create(input)
  const compact = saved(store, result, folder)
  assert.ok(Buffer.byteLength(compact.text) <= 4 * 1024 * 1024)
  assert.doesNotMatch(compact.text, /�/)
  assert.match(compact.text, /Большой отчёт/)
  assert.equal(compact.text.match(/· Пересечение\r\n/g).length, input.overlaps)
  assert.match(compact.text, /бирка\.159.*fire → 159/s)
  const bytes = fs.readFileSync(compact.path)
  bytes[bytes.length - 1] = 0
  fs.writeFileSync(compact.path, bytes)
  assert.equal(store.file(result.id), null)
  assert.equal(store.read(result.id), compact.text)
})

test('Проверка lstat отклоняет ссылку до попытки открытия, даже если доступен исходный файл', t => {
  const { store, folder } = temporary(t)
  const result = store.create(report())
  const { path, text } = saved(store, result, folder)
  const lstat = fs.lstatSync
  const simulated = t.mock.method(fs, 'lstatSync', (file, options) => {
    const actual = lstat(file, options)
    return file === path ? Object.assign(Object.create(actual), { isSymbolicLink: () => true }) : actual
  })
  const opens = t.mock.method(fs, 'openSync')
  assert.equal(store.file(result.id), null)
  assert.equal(store.read(result.id), text)
  assert.equal(opens.mock.callCount(), 0)
  opens.mock.restore()
  simulated.mock.restore()
  assert.equal(store.file(result.id), path)
})

test('Изменение уже прочитанного участка при открытом дескрипторе отменяет выдачу пути', t => {
  const { store, folder } = temporary(t)
  const result = store.create(report())
  const { path, text } = saved(store, result, folder)
  const read = fs.readSync
  const during = t.mock.method(fs, 'readSync', (...args) => {
    const n = read(...args)
    fs.writeFileSync(path, text.replace('fire → 15', 'fire → 00'))
    const time = new Date(Date.now() - 60000)
    fs.utimesSync(path, time, time)
    return n
  })
  assert.equal(store.file(result.id), null)
  during.mock.restore()
  assert.equal(store.read(result.id), text)
  assert.notEqual(saved(store, store.retry(result.id), folder).path, path)
})

test('Длинная сводка обрывается на границе строки с явной отметкой, без потери UTF-8', t => {
  const { store, folder } = temporary(t)
  const input = report()
  input.errors = [{ code: 'TEST', path: 'rules', message: 'Проверить правила' }]
  input.entries = Array.from({ length: 600 }, (_, i) => ({
    ...input.entries[0], reason: 'Лёд ❄️ '.repeat(800), path: ['entities', 'меч.' + i],
  }))
  input.overlaps = input.entries.length
  const { text } = saved(store, store.create(input), folder)
  assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024)
  assert.match(text, /Проверить правила/)
  assert.match(text, /\[Отчёт сокращён\. Достигнут предел 4 МиБ\.\]\r\n$/)
  assert.doesNotMatch(text, /�/)
})
