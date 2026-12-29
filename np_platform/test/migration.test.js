import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, readdir, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSession } from '../packages/engine/index.js'
import { buildProject, readProject, encodeLegacyProject, encodeSave, decodeSave } from '../packages/project/index.js'
import { documentActions } from '../desktop/documents.js'
import { example } from '../desktop/examples.js'

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'NP-копия-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('PK-27 и PK-28 · Ворота прилива, из старой папки в новую, затем правка одной формулы', async t => {
  const dir = await temporary(t)
  const original = join(dir, 'project.json'), copy = join(dir, 'Копия')
  const project = await example('tidegate')
  const legacy = JSON.stringify(project, null, 2)
  await writeFile(original, legacy)
  const old = buildProject(project)
  const save = encodeSave(old, createSession(old, { seed: 777 }).save())

  let choose = false, accept = false, asked = 0
  const files = documentActions({
    choose: () => original,
    confirm(title, detail) {
      assert.match(title, /копию/)
      assert.match(detail, /Исходный файл/)
      asked++
      return accept
    },
    directory: () => choose ? copy : null,
  })
  const draft = await files.open()
  assert.equal(await files.saveDraft(draft), null)
  accept = true
  assert.equal(await files.saveDraft(draft), null)
  assert.deepEqual(await readdir(dir), ['project.json'])
  choose = true
  const result = await files.saveDraft(draft)
  assert.equal(asked, 3)
  assert.deepEqual(result, { path: join(copy, 'project.json'), migrated: true, resources: 2 })
  assert.equal(await readFile(original, 'utf8'), legacy)
  const raw = await readFile(result.path, 'utf8')
  assert.doesNotMatch(raw, /"data"\s*:|data:image\//)
  const assets = JSON.parse(raw).assets
  const load = await readProject(result.path)
  const migrated = buildProject(load)
  assert.equal(migrated.id, old.id)
  const restored = createSession(migrated, { state: decodeSave(save, migrated) })
  assert.equal(restored.save().world.seed, 777)
  const times = {}
  for (const [id, file] of Object.entries(assets)) {
    const path = join(copy, file.path)
    assert.deepEqual(await readFile(path), Buffer.from(draft.assets[id].data, 'base64'))
    const { mtimeNs, ino } = await stat(path, { bigint: true })
    times[path] = { mtimeNs, ino }
  }

  draft.rules.types.Страж.fields.наПосту.calc = 'self.печать >= 1'
  assert.deepEqual(await files.saveDraft(draft), { path: result.path })
  for (const [path, before] of Object.entries(times)) {
    const { mtimeNs, ino } = await stat(path, { bigint: true })
    assert.deepEqual({ mtimeNs, ino }, before)
  }
  assert.equal(await readFile(original, 'utf8'), legacy)
  const current = await readProject(copy)
  assert.equal(current.rules.types.Страж.fields.наПосту.calc, 'self.печать >= 1')
  assert.throws(() => decodeSave(save, buildProject(current)), { code: 'BUILD_MISMATCH' })
  assert.equal(buildProject(await readProject(result.path + '.bak')).id, old.id)
})

test('Архив NP прежней версии · отказ, новая копия с контрольным чтением и отдельная папка', async t => {
  const dir = await temporary(t)
  const file = join(dir, 'Старый.npprj'), fresh = join(dir, 'Новый.npprj')
  const folder = join(dir, 'Папка')
  const project = await example('lighthouse')
  const saved = encodeLegacyProject(project)
  await writeFile(file, saved)
  const destinations = [file, file, fresh]
  let accept = false
  const files = documentActions({ choose: () => file, directory: () => folder,
    destination: () => destinations.shift(), confirm: () => accept })
  const source = await files.open()
  assert.equal(await files.exportProject(source), null)
  accept = true
  assert.equal((await files.exportProject(source)).migrated, true)
  assert.equal((await readFile(fresh)).subarray(0, 2).toString(), 'PK')
  assert.deepEqual(await readProject(fresh), project)
  assert.equal((await files.saveDraft(source)).migrated, true)
  assert.deepEqual(await readProject(folder), project)
  assert.deepEqual(await readFile(file), saved)
})

test('При миграции разрешён ремонт черновика без готовой сборки', async t => {
  const dir = await temporary(t), file = join(dir, 'project.json')
  const draft = await example('lighthouse')
  draft.rules.types.Техник.actions.Шаг.when = 'self.'
  const raw = JSON.stringify(draft)
  await writeFile(file, raw)
  const files = documentActions({ choose: () => file, directory: () => join(dir, 'Ремонт') })
  const copy = await files.saveDraft(await files.open(), true)
  assert.equal(copy.migrated, true)
  assert.deepEqual(await readProject(copy.path), draft)
  assert.equal(await readFile(file, 'utf8'), raw)
})
