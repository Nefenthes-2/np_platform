import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { link, mkdir, readFile, readdir, rename, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeProject, decodeSave, encodeLegacyProject, encodeProject, encodeSave, exportProject,
  importProject, readProject, writeProject,
} from '../index.js'
import { sample, folder } from './sample.js'

const json = async file => JSON.parse(await readFile(file, 'utf8'))

// The GIF logical screen can be larger than its first frame. Keep the fixture
// small and exercise a full 4K background alongside a portrait on the map.
function pier() {
  const project = sample()
  const { mime, data } = project.assets.аватар
  const background = Buffer.from(data, 'base64')
  background.writeUInt16LE(3840, 6)
  background.writeUInt16LE(2160, 8)
  project.assets.план = { data: background.toString('base64'), name: 'Планы/Причал.gif', mime }
  project.campaign.scene.map.background = 'план'
  return project
}

test('PK-27. Старый проект с фоном и портретом продолжает прежнюю партию после переноса', async t => {
  const root = await folder(t)
  const project = pier()
  const legacy = join(root, 'Почта.npprj'), old = join(root, 'project.json')
  const archive = encodeLegacyProject(project), raw = JSON.stringify(project)
  await writeFile(old, raw)
  await writeFile(legacy, archive)
  const info = {}
  const source = await readProject(legacy, info)
  assert.equal(info.legacy, true)
  assert.equal(JSON.stringify(source), raw)
  assert.deepEqual(source, await importProject(legacy))
  assert.deepEqual(await Promise.all([old, root, legacy].map(readProject)), [source, source, source])
  const original = buildProject(source)
  assert.equal(original.id, 'a7b99c0849f0349dd564f8f0bc18635943f65ad1bd14d8a32c1459067bf13c8e')
  const game = createSession(original, { seed: 125 })
  const { sessionId, revision } = game.view('gm')
  const step = game.dispatch('gm', { kind: 'action', actor: 'вика', action: 'Идти', args: { кX: 0, кY: 1 },
    sessionId, revision, requestId: 1 })
  assert.ok(step.ok, step.message)
  const save = encodeSave(original, game.save())

  await assert.rejects(writeProject(root, source), { code: 'MIGRATION_REQUIRED' })
  await assert.rejects(exportProject(legacy, source), { code: 'MIGRATION_REQUIRED' })
  assert.deepEqual((await readdir(root)).sort(), ['project.json', 'Почта.npprj'])
  const copy = join(root, 'копия'), file = join(copy, 'project.json')
  await writeProject(copy, source)
  const manifest = await json(file)
  assert.equal(manifest.$storage, 2)
  for (const [id, asset] of Object.entries(manifest.assets)) {
    assert.match(asset.path, /^assets\/[a-f0-9]{64}\.gif$/)
    assert.equal('data' in asset, false)
    const bytes = await readFile(join(copy, asset.path))
    assert.deepEqual(bytes, Buffer.from(source.assets[id].data, 'base64'))
  }
  for (const at of [copy, file]) {
    const reopened = await readProject(at, info)
    assert.equal(info.legacy, false)
    assert.equal(JSON.stringify(reopened), raw)
    const build = buildProject(decodeProject(encodeProject(reopened)))
    assert.equal(build.id, original.id)
    const restored = createSession(build, { state: decodeSave(save, build) })
    assert.deepEqual(restored.save(), game.save())
    assert.equal(restored.save().world.entities.вика.fields.y, 1)
  }
  assert.equal(await readFile(old, 'utf8'), raw)
  assert.deepEqual(await readFile(legacy), archive)
})

test('У старого проекта без изображений тоже требуется новая папка. Новый можно сохранить повторно', async t => {
  const root = await folder(t)
  const project = sample()
  delete project.assets
  delete project.campaign.ui.entities.вика.portrait
  await writeFile(join(root, 'project.json'), JSON.stringify(project))
  const info = {}
  const source = await readProject(root, info)
  assert.equal(info.legacy, true)
  await assert.rejects(writeProject(root, source), { code: 'MIGRATION_REQUIRED' })
  const dir = join(root, 'новый')
  await writeProject(dir, source)
  source.name += ' 2'
  await writeProject(dir, source)
  assert.deepEqual(await readProject(dir, info), source)
  assert.equal(info.legacy, false)
  assert.deepEqual(await readProject(join(dir, 'project.json.bak')), project)
  assert.deepEqual(await readProject(root), project)
})

test('PK-28. Правка только формулы оставляет байты и время файлов изображений неизменными', async t => {
  const dir = await folder(t), file = join(dir, 'project.json')
  const project = pier()
  await writeProject(dir, project)
  const manifest = await json(file)
  const files = Object.values(manifest.assets).map(a => join(dir, a.path))
  for (const path of files) await utimes(path, 1234567890, 1234567890)
  async function images() {
    return Promise.all(files.map(async path => {
      const { ino, mtimeMs } = await stat(path)
      return [ino, mtimeMs, await readFile(path)]
    }))
  }
  const before = await images()
  project.rules.types.Работник.fields.лимит.calc = 'self.опыт + 3'
  await writeProject(dir, project)
  assert.deepEqual(await images(), before)
  assert.deepEqual(await readdir(join(dir, 'assets')), files.map(p => p.split(/[\\/]/).at(-1)).sort())
  assert.deepEqual((await json(file)).assets, manifest.assets)
  assert.deepEqual(await readProject(file), project)
  assert.deepEqual(await readProject(file + '.bak'), pier())
})

test('Пропавший ресурс доступен для ремонта по прежнему ID, экспорт ждёт исправления', async t => {
  const dir = await folder(t), file = join(dir, 'project.json')
  const project = sample()
  await writeProject(dir, project)
  const asset = (await json(file)).assets.аватар
  const binary = join(dir, asset.path)
  await rename(binary, join(dir, 'найден.gif'))
  const broken = await readProject(file)
  assert.deepEqual(broken.assets.аватар, { ...asset, missing: true })
  assert.deepEqual(decodeProject(await readFile(file), file), broken)
  assert.throws(() => buildProject(broken), e => e.code === 'MISSING_ASSET' && e.path === 'assets.аватар' &&
    e.detail.includes(asset.path))
  assert.throws(() => encodeProject(broken), { code: 'MISSING_ASSET' })
  broken.name += ' в ремонте'
  await writeProject(dir, broken)
  assert.deepEqual(await readProject(dir), broken)
  // Replacing with identical bytes restores the file even though its content
  // path and the complete text of the manifest stay exactly the same.
  const text = await readFile(file)
  broken.assets.аватар = project.assets.аватар
  await writeProject(dir, broken)
  assert.deepEqual(await readFile(file), text)
  assert.deepEqual(await readProject(dir), broken)
  assert.deepEqual(await readFile(binary), await readFile(join(dir, 'найден.gif')))
  assert.equal(buildProject(broken).ui.entities.вика.portrait, 'аватар')
})

test('Внешняя папка вместо assets и жёсткая ссылка вместо картинки не используются', async t => {
  const parent = await folder(t)
  const project = sample(), dir = join(parent, 'проект')
  const outside = join(parent, 'личное')
  await writeProject(dir, project)
  const file = join(dir, 'project.json')
  const content = await readFile(file)
  const relative = (await json(file)).assets.аватар.path
  await mkdir(outside)
  await rename(join(dir, 'assets'), join(dir, 'архив'))
  try {
    await symlink(outside, join(dir, 'assets'), process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if (['EPERM', 'ENOTSUP'].includes(error.code)) return t.skip('файловая система не разрешила создать тестовую ссылку')
    throw error
  }
  await assert.rejects(readProject(file), { code: 'LINK' })
  await assert.rejects(writeProject(dir, project), { code: 'LINK' })
  assert.deepEqual(await readdir(outside), [])
  assert.deepEqual(await readFile(file), content)
  const second = join(parent, 'другой')
  await mkdir(join(second, 'assets'), { recursive: true })
  await writeFile(join(second, 'project.json'), content)
  try {
    await link(join(dir, relative.replace('assets/', 'архив/')), join(second, relative))
  } catch (error) {
    if (['EPERM', 'ENOTSUP'].includes(error.code)) return t.skip('файловая система не разрешила создать тестовую ссылку')
    throw error
  }
  await assert.rejects(readProject(second), { code: 'LINK' })
  await assert.rejects(writeProject(second, project), { code: 'LINK' })
})

test('Порядок записи определяется до ответа файловой системы даже при медленном доступе к папке', async t => {
  const dir = await folder(t)
  const project = sample()
  const lstat = fs.lstat
  let release, blocked = false
  const pause = new Promise(resolve => { release = resolve })
  const delayed = t.mock.method(fs, 'lstat', async (...args) => {
    if (!blocked) {
      blocked = true
      await pause
    }
    return lstat(...args)
  })
  syncBuiltinESMExports()
  const first = writeProject(dir, project)
  try {
    await assert.rejects(writeProject(dir, { ...project, name: 'Вторая запись' }), { code: 'BUSY' })
  } finally {
    release()
    delayed.mock.restore()
    syncBuiltinESMExports()
    await first
  }
  assert.equal(blocked, true)
  assert.deepEqual(await readProject(dir), project)
})
