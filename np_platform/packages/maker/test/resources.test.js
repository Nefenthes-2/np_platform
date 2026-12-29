import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createSession } from '../../engine/index.js'
import { buildProject, decodeSave, encodeSave, exportProject, importProject, readProject, writeProject } from '../../project/index.js'
import { AssetRegistry, ResourceDraft, hasImageData, previewURL, resourceAPI } from '../asset-registry.js'
import { resourceErrors, resourceRows } from '../resources.js'
import { illustratedProject, testImage } from '../checks/resource-fixture.mjs'

const bytes = file => Buffer.from(file.data, 'base64')
const sha = data => createHash('sha256').update(data).digest('hex')
const pathOf = file => 'assets/' + sha(bytes(file)) + '.png'

test('PK-27 · 4K backdrop, shared bytes, stable build and old save after a real folder and ZIP round trip', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'np-maker-media-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const legacy = join(temp, 'legacy'), target = join(temp, 'copy'), output = join(temp, 'export.npprj')
  await mkdir(legacy)
  const project = await illustratedProject()
  const file = join(legacy, 'project.json')
  const original = JSON.stringify(project)
  await writeFile(file, original)
  const originalBuild = buildProject(project)
  const oldSave = encodeSave(originalBuild, createSession(originalBuild).save())
  const draft = await ResourceDraft.open(await readProject(legacy))
  assert.equal(draft.registry.size, 2)
  assert.equal(draft.registry.cacheSize, 0)
  assert.equal(draft.value.assets.coast.path, pathOf(project.assets.coast))
  assert.equal(draft.value.assets.face.path, draft.value.assets.twin.path)
  assert.equal(JSON.stringify(draft.document()), original)
  await assert.rejects(writeProject(legacy, draft.document()), { code: 'MIGRATION_REQUIRED' })
  await writeProject(target, draft.document())
  assert.equal(await readFile(file, 'utf8'), original)
  const manifestFile = join(target, 'project.json')
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'))
  assert.deepEqual(manifest.assets, draft.value.assets)
  assert.equal(hasImageData(manifest), false)
  assert.equal((await readdir(join(target, 'assets'))).length, 2)
  for (const [id, input] of Object.entries(project.assets))
    assert.deepEqual(await readFile(join(target, manifest.assets[id].path)), bytes(input))
  const reloaded = await readProject(target)
  assert.equal(JSON.stringify(reloaded), original)
  await exportProject(output, reloaded)
  const transferred = await importProject(output)
  assert.deepEqual(transferred, project)
  const build = buildProject(transferred)
  assert.equal(build.id, originalBuild.id)
  assert.doesNotThrow(() => createSession(build, { state: decodeSave(oldSave, build) }))

  // PK-28. Compare both exact bytes and write time. Do not initialize a
  // repository or touch the working tree for this test.
  async function fingerprints() {
    return Promise.all([...new Set(Object.values(manifest.assets).map(a => a.path))].map(async name => {
      const file = join(target, name)
      return [name, sha(await readFile(file)), (await stat(file, { bigint: true })).mtimeNs]
    }))
  }
  const before = await fingerprints()
  draft.edit('Формула', doc => { doc.rules.types.Техник.fields.лимит.calc = '3 + self.подготовка' })
  await writeProject(target, draft.document())
  assert.deepEqual(await fingerprints(), before)
  const edited = JSON.parse(await readFile(manifestFile, 'utf8'))
  manifest.rules.types.Техник.fields.лимит.calc = '3 + self.подготовка'
  assert.deepEqual(edited, manifest)
  assert.notEqual(buildProject(await readProject(target)).id, build.id)
  assert.throws(() => decodeSave(oldSave, buildProject(draft.document())))
})

test('one hash across layers, independent names, immutable save snapshots and no media in history', async () => {
  const source = await illustratedProject()
  source.packs = [{ id: 'assets-only', assets: { inherited: { ...source.assets.face, name: 'Фигура' } } }]
  const d = await ResourceDraft.open(source)
  const before = d.value
  assert.deepEqual(d.document(), source)
  assert.equal(d.registry.size, 2)
  assert.equal(d.value.packs[0].assets.inherited.path, d.value.assets.face.path)
  const replacement = testImage('Замена.png', 43)
  const value = await d.registry.stage(replacement)
  d.edit('Замена', next => { next.assets.face = value })
  assert.equal(d.registry.size, 3)
  const changed = d.document()
  assert.deepEqual(changed.assets.face, replacement)
  assert.deepEqual(changed.assets.twin, source.assets.twin)
  assert.deepEqual(changed.packs, source.packs)
  assert.deepEqual(d.registry.restore(before), source)
  d.travel()
  assert.equal(d.dirty, false)
  assert.deepEqual(d.document(), source)
  for (const doc of [d, d.saved, d.past, d.future, d.value]) {
    const text = JSON.stringify(doc)
    assert.equal(text.includes('"data":'), false)
    assert.equal(text.includes('base64,'), false)
    assert.equal(text.includes(source.assets.face.data), false)
  }
  d.travel(true)
  assert.deepEqual(d.document(), changed)
  d.travel()
  d.edit('Другая ветвь', next => { next.name = 'Копия' })
  assert.equal(d.future.length, 0)
  assert.equal(d.registry.size, 2)
  assert.equal(previewURL(d.value.assets.face), previewURL(d.value.assets.twin))
  assert.equal(d.registry.cacheSize, 1)
  d.registry.close()
  assert.equal(d.registry.cacheSize, 0)
  assert.equal(previewURL(d.value.assets.face), '')
  assert.throws(() => d.edit('Несовместимый тип', p => { p.assets.face.mime = 'image/gif' }))
})

test('missing files and undeclared links show each dependency, repair and undo retain the ID', async () => {
  const source = await illustratedProject()
  const { name, mime } = source.assets.face
  source.assets.face = { name, mime, path: pathOf(source.assets.face), missing: true }
  source.campaign.generators = [{ name: 'Руины', entities: [{ source: 'ira' }], backgrounds: [{ asset: 'extra' }] }]
  source.campaign.scene.atlas = { boards: { court: { label: 'Двор', map: { background: 'face' } } } }
  const d = await ResourceDraft.open(source)
  const errors = resourceErrors(d.value)
  assert.deepEqual(errors.map(x => x.path), ['assets.face', 'assets.extra'])
  for (const part of [source.assets.face.path, 'Обложка', 'Ира', 'Двор', 'Руины']) assert.ok(errors[0].message.includes(part))
  assert.deepEqual(d.document(), source)
  assert.equal(previewURL(d.value.assets.face), '')
  d.edit('Связать', project => { project.assets.face = { ...project.assets.twin, name } })
  assert.equal(resourceErrors(d.value).length, 1)
  assert.equal(d.document().assets.face.data, source.assets.twin.data)
  assert.deepEqual(d.document().campaign, source.campaign)
  d.travel()
  assert.deepEqual(d.document(), source)
  assert.equal(resourceRows(d.value).find(r => r.id === 'face').missing, true)
})

test('unknown paths, dropped paths, pasted data and data URLs cannot enter text history', async () => {
  const input = await illustratedProject(), d = await ResourceDraft.open(input)
  const initial = d.value
  for (const path of ['C:\\images\\private.png', 'file:///private.png', 'assets/../file', 'assets/%2e%2e/test.png',
    'https://example.invalid/a', 'assets/' + 'a'.repeat(64) + '.png', '', undefined])
    assert.throws(() => d.edit('Подмена', p => { p.assets.face.path = path }))
  assert.throws(() => d.edit('Удаление пути', p => { delete p.assets.face.path }))
  assert.throws(() => d.edit('Содержимое', p => { p.assets.twin = input.assets.twin }))
  assert.throws(() => d.edit('Ссылка', p => { p.description = previewURL(d.value.assets.face) }))
  assert.throws(() => d.edit('Вложение', p => { p.extra = { mime: 'image/avif', data: 'YWJj' } }))
  assert.throws(() => d.edit('Скрытые данные', p => { p.extra = { portrait: input.assets.face.data } }))
  assert.equal(d.value, initial)
  assert.deepEqual(d.past, [])
  assert.equal(d.dirty, false)
})

test('bounded preview and historical media retain the latest undo and all current images', async () => {
  const registry = new AssetRegistry({ historyBytes: 1, previewBytes: 1 })
  const value = await registry.ingest({ assets: { a: testImage('a.png', 34) } })
  const d = new ResourceDraft(value, true, registry)
  for (const shade of [35, 36, 37]) {
    const asset = await registry.stage(testImage('a.png', shade))
    d.edit('Замена', s => { s.assets.a = asset })
  }
  assert.equal(registry.size, 2)
  assert.equal(d.past.length, 1)
  assert.equal(previewURL(d.value.assets.a), 'data:image/png;base64,' + testImage('a.png', 37).data)
  assert.equal(registry.cacheSize, 0)
  d.travel()
  assert.deepEqual(d.document().assets.a, testImage('a.png', 36))
  d.travel(true)
  assert.deepEqual(d.document().assets.a, testImage('a.png', 37))
  for (let i = 0; i < 80; i++) d.edit('Текст', s => { s.text = i })
  assert.equal(d.past.length, 50)
  assert.equal(registry.size, 1)
  assert.ok(d.past.every(step => step.value.assets === d.value.assets))
})

test('desktop boundaries receive complete documents and imports return clean descriptors', async () => {
  const source = await illustratedProject()
  source.packs = [{ id: 'pack', assets: { national: source.assets.face } }]
  const d = await ResourceDraft.open(source)
  const bridge = {}
  const api = resourceAPI(bridge, () => d.registry)
  assert.equal(api.importGenerator, undefined)
  for (const name of ['inspect', 'saveDraft', 'exportProject', 'preview', 'tryAction', 'exportEntity']) {
    bridge[name] = (doc, arg) => {
      assert.equal(JSON.stringify(doc), JSON.stringify(source))
      doc.assets.face.name = 'Изменена только копия IPC'
      return arg
    }
    assert.equal(api[name](d.value, 'аргумент'), 'аргумент')
    assert.deepEqual(d.document(), source)
  }
  const fresh = testImage('Новая.png', 113)
  bridge.importEntity = (doc, template, options) => {
    assert.deepEqual(doc, source)
    assert.equal(template.id, 'sample')
    assert.equal(options.id, 'actor')
    doc.assets.extra = fresh
    return doc
  }
  const next = await api.importEntity(d.value, { id: 'sample' }, { id: 'actor' })
  assert.equal(hasImageData(next), false)
  assert.deepEqual(d.registry.restore(next).assets.extra, fresh)
  bridge.importGenerator = assets => {
    assert.deepEqual(assets, source.assets)
    return { template: { name: 'Руины' }, assets: { x: fresh } }
  }
  const imported = await api.importGenerator(d.value.assets)
  assert.equal(hasImageData(imported), false)
  bridge.exportGenerator = record => record
  assert.deepEqual(api.exportGenerator(imported), { template: imported.template, assets: { x: fresh } })
  bridge.pickImage = purpose => purpose === 'background' ? fresh : null
  assert.equal((await api.pickImage('background')).path, pathOf(fresh))
  assert.equal(await api.pickImage(), null)
})
