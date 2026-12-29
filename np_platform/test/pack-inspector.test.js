import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { buildProject, upgradePacks } from '../packages/project/index.js'
import { sample, folder } from '../packages/project/spec/sample.js'
import { documentActions } from '../desktop/documents.js'
import { inspect } from '../desktop/inspect.js'
import { authorPacks, inspectPacks } from '../desktop/pack-inspector.js'

function story() {
  const { upgraded } = upgradePacks(sample())
  upgraded.packs = ['a', 'b'].map((id, i) => ({
    format: 2, id, version: '1',
    entities: { parcel: { type: 'Курьер', fields: { опыт: i + 1 } } },
  }))
  return upgraded
}

test('Maker · видны точные значения, отмена не меняет исходник', () => {
  const doc = story()
  const previous = structuredClone(doc)
  const base = structuredClone(doc)
  base.packs = []
  const preview = inspectPacks(doc, { base })
  assert.deepEqual(preview.errors, [])
  assert.equal(preview.report.warnings, 1)
  assert.ok(preview.available.entities.includes('parcel'))
  const damage = preview.changes.find(e => e.path.join('.') === 'entities.parcel.fields.опыт')
  assert.equal(damage.after, 2)
  assert.equal(inspect(doc).packManifest.length, 2)
  const proposed = inspectPacks(sample(), { upgrade: true })
  assert.equal(proposed.upgraded.pack_format, 2)
  assert.deepEqual(proposed.errors, [])
  assert.ok(!JSON.stringify(preview).includes(doc.assets.аватар.data))
  assert.deepEqual(doc, previous)
  const broken = structuredClone(doc)
  broken.pack_settings = { unknown: { enabled: false } }
  assert.equal(inspectPacks(broken).errors[0].code, 'MISSING_REF')
  assert.equal(inspectPacks(doc, { base: broken }).comparisonError.code, 'MISSING_REF')
})

test('PK-08 · файл в logs/conflicts создаётся заранее, чтение проверяет ID и слой', async t => {
  const root = await folder(t)
  const log = join(root, 'logs', 'conflicts')
  const opened = []
  const api = authorPacks(root, path => { opened.push(path) })
  const doc = story()
  const preview = api.inspectPacks(doc)
  const { id } = preview.file
  assert.ok(preview.file.written)
  const [name] = await readdir(log)
  const output = await readFile(join(log, name), 'utf8')
  assert.ok(output.includes(buildProject(doc).id))
  assert.ok(output.includes('опыт'))
  assert.ok(!output.includes(doc.assets.аватар.data))
  assert.equal(api.inspectPacks(doc).file.id, id)
  assert.equal((await readdir(log)).length, 1)
  await assert.rejects(api.packReport('open', name))
  assert.deepEqual(await api.packReport('open', id), { opened: true })
  assert.equal(opened[0], join(log, name))
  doc.packs[0].priority = 3
  const auto = api.inspectPacks(doc)
  assert.equal(auto.report.warnings, 0)
  assert.notEqual(auto.file.id, id)
  doc.packs.pop()
  assert.equal(api.inspectPacks(doc).file, null)
  doc.packs[0].requires = [{ id: 'missing' }]
  const failure = api.inspectPacks(doc)
  assert.ok(failure.file.written)
  assert.match((await api.packReport('read', failure.file.id)).text, /DEPENDENCY/)
})

test('PK-09 · текст доступен без права записи. Для повтора нужен действующий ID', async t => {
  const root = await folder(t)
  await writeFile(join(root, 'logs'), 'закрыто')
  const api = authorPacks(root)
  const { file } = api.inspectPacks(story())
  assert.equal(file.written, false)
  assert.ok(file.error)
  assert.ok((await api.packReport('read', file.id)).text.includes('опыт'))
  await assert.rejects(api.packReport('retry', 'bogus'))
  assert.equal((await api.packReport('retry', file.id)).written, false)
})

test('Maker · явный выбор файла .nppack, отмена, ошибка импорта и перенос без ссылок', async t => {
  const root = await folder(t)
  let file = join(root, 'Опыт.nppack')
  const operations = documentActions({ destination: () => file, choose: () => file })
  const doc = story()
  const pack = doc.packs[0]
  assert.deepEqual(await operations.exportPack(pack), { path: file })
  assert.deepEqual(await operations.importPack(), pack)
  file = null
  assert.equal(await operations.importPack(), null)
  assert.equal(await operations.exportPack(pack), null)
  file = join(root, 'Другой.nppack')
  await writeFile(file, 'Повреждено')
  await assert.rejects(operations.importPack())
  assert.equal(buildProject(doc).script.entities.parcel.fields.опыт, 2)
})
