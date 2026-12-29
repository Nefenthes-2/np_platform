import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, readdir, rename, writeFile } from 'node:fs/promises'
import {
  buildProject, encodeLegacyProject, exportProject, importProject, readProject, writeProject, writeSave,
} from '../index.js'
import { folder, sample } from './sample.js'

test('Слои, подписи и изображения переносятся без исходной папки, прогресса и личных файлов', async t => {
  const parent = await folder(t)
  const author = join(parent, 'мой проект')
  const file = join(parent, 'доставка.npprj')
  const source = sample()
  source.cover = 'аватар'
  source.description = 'Вручить письмо до конца смены'
  const build = buildProject(source)
  await writeProject(author, source)
  await writeFile(join(author, 'заметки.txt'), 'текст из закрытой папки')
  await writeSave(join(author, 'слот.npsave'), build, { version: 1, buildId: build.id, time: 12345 })
  await exportProject(file, await readProject(author))
  const portable = await readFile(file)
  assert.equal(portable.toString('ascii', 0, 2), 'PK')
  assert.ok(!portable.includes('текст из закрытой папки') && !portable.includes('"time":12345'))
  await rename(author, join(parent, 'архив автора'))
  const copy = await importProject(file)
  assert.deepEqual(copy, source)
  assert.deepEqual(buildProject(copy), build)
  assert.deepEqual((await readdir(parent)).sort(), ['архив автора', 'доставка.npprj'])
})

test('Черновик переживает закрытие с ошибками, последний корректный экспорт сохраняется', async t => {
  const dir = await folder(t)
  const output = join(dir, 'игра.npprj')
  const source = sample()
  await writeProject(dir, source)
  await exportProject(output, source)
  const bytes = await readFile(output)
  const draft = structuredClone(source)
  draft.rules.types.Работник.fields.лимит.calc = 'self.опыт + '
  draft.campaign.entities['письмо.1'].relations.owner = 'не задан'
  await writeProject(dir, draft)
  assert.deepEqual(await readProject(dir), draft)
  assert.deepEqual(await readProject(join(dir, 'project.json.bak')), source)
  await assert.rejects(exportProject(output, draft), { code: 'SYNTAX' })
  draft.rules = source.rules
  await writeProject(dir, draft)
  assert.deepEqual(await readProject(dir), draft)
  assert.deepEqual(await readProject(join(dir, 'project.json.bak')), source)
  await assert.rejects(exportProject(output, draft), { code: 'MISSING_REF' })
  assert.deepEqual(await readFile(output), bytes)
  assert.deepEqual(await importProject(output), source)
  await writeProject(dir, source)
  assert.deepEqual(await readProject(dir), source)
})

test('Проект с тем же именем в чужой папке и чужой экспорт остаются целыми', async t => {
  const dir = await folder(t)
  const file = join(dir, 'живая.npprj')
  const source = sample()
  await writeProject(dir, source)
  await exportProject(file, source)
  await assert.rejects(writeProject(dir, { ...source, id: 'другой' }), { code: 'CONFLICT' })
  await assert.rejects(exportProject(file, { ...source, version: '2' }), { code: 'CONFLICT' })
  await assert.rejects(exportProject(file, { ...source, id: 'другая' }), { code: 'CONFLICT' })
  assert.deepEqual(await readProject(dir), source)
  assert.deepEqual(await importProject(file), source)
  const notes = join(dir, 'заметки.txt')
  await writeFile(notes, 'нужный файл')
  await assert.rejects(exportProject(notes, source), { code: 'JSON' })
  assert.equal(await readFile(notes, 'utf8'), 'нужный файл')
})

test('Загрузка .npscript сохраняет ID с кириллицей и отличает дубликаты от строк в кавычках', async t => {
  const file = join(await folder(t), 'кейс.npscript')
  const input = {
    name: 'Почта, «Север»',
    types: { Дом: { fields: { адрес: 'Дом "1": \\ {почта}' } } },
    entities: { 'а': { type: 'Дом' } },
  }
  await writeFile(file, '\uFEFF' + JSON.stringify(input))
  const source = await readProject(file)
  assert.deepEqual(source.rules, input)
  assert.deepEqual(buildProject(source).scene.participants, ['а'])
  await writeFile(file, '{"types":{},"entities":{"а":{}, "\\u0430":{}}}')
  await assert.rejects(readProject(file), e => e.code === 'DUPLICATE' && e.path.endsWith('.entities.а'))
})

test('Импорт проверяет версию, целостность, размер вложенности и кодировку без записи файлов', async t => {
  const dir = await folder(t)
  const file = join(dir, 'тест.npprj')
  const data = JSON.parse(encodeLegacyProject(sample()))
  for (const [bytes, code] of [
    [JSON.stringify({ ...data, format: 2 }), 'VERSION'],
    [JSON.stringify({ ...data, value: { ...data.value, name: 'изменено' } }), 'DAMAGED'],
    [JSON.stringify({ ...data, kind: 'np-save' }), 'FORMAT'],
    ['{"kind":"np-project"', 'JSON'],
    [Buffer.from([0xff, 0x7b, 0xba]), 'JSON'],
    ['['.repeat(150) + '0' + ']'.repeat(150), 'LIMIT'],
  ]) {
    await writeFile(file, bytes)
    await assert.rejects(importProject(file), { code })
  }
  assert.deepEqual(await readdir(dir), ['тест.npprj'])
})

test('Перед записью проверяются отсутствующая обложка, неверная картинка и лишние данные сеанса', async t => {
  const dir = await folder(t)
  const file = join(dir, 'тест.npprj')
  for (const [change, code] of [
    [s => s.cover = 'нет картинки', 'MISSING_REF'],
    [s => s.assets.аватар.data = 'текст', 'ASSET_DATA'],
    [s => s.assets.аватар.mime = 'image/png', 'ASSET_DATA'],
    [s => s.assets.аватар.name = '../game.png', 'ASSET_NAME'],
    [s => s.assets.аватар.data = 'AAAA'.repeat(2800000), 'LIMIT'],
    [s => s.password = 'данные комнаты', 'KEY'],
    [s => s.campaign.scene.session = { host: 'local' }, 'KEY'],
  ]) {
    const source = sample()
    change(source)
    await assert.rejects(exportProject(file, source), { code })
  }
  assert.deepEqual(await readdir(dir), [])
})
