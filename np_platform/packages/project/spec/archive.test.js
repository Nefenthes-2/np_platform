import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import {
  buildProject, decodePack, decodeProject, decodeSessionPack, encodePack, encodeProject, encodeSessionPack,
  exportPack, exportProject, importPack, importProject, readProject, writeProject,
} from '../index.js'
import { readZip, writeZip } from '../src/zip.js'
import { folder, sample } from './sample.js'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const images = files => [...files.keys()].filter(name => name.startsWith('assets/'))

function pack() {
  const { data, mime } = sample().assets.аватар
  return {
    format: 2, id: 'почтальоны', name: 'На причале', version: '1.2.0',
    priority: 12, conflict_policy: 'atomic',
    assets: { двойник: { mime, data, name: 'портреты/Второй.gif' } },
  }
}

function red(asset) {
  const data = Buffer.from(asset.data, 'base64')
  data[13] = 255 // The first colour in the GIF palette.
  return { ...asset, data: data.toString('base64') }
}

test('PK-29. Два портрета используют один файл, замена одного сохраняет второй и прошлую копию', async t => {
  const dir = await folder(t), file = join(dir, 'Почта.npprj')
  const source = sample()
  const other = pack().assets.двойник
  source.assets.двойник = other
  source.campaign.ui.entities.ник = { portrait: 'двойник' }
  const original = JSON.stringify(source)
  const archive = encodeProject(source)
  assert.deepEqual(archive, encodeProject(source))
  const files = readZip(archive, file)
  const root = JSON.parse(files.get('project.json'))
  const index = JSON.parse(files.get('index.json'))
  const path = root.assets.аватар.path
  assert.deepEqual(images(files), [path])
  assert.equal(root.assets.двойник.path, path)
  assert.notEqual(root.assets.аватар.name, root.assets.двойник.name)
  assert.equal(index.kind, 'np-project')
  assert.equal(index.format, 2)
  assert.deepEqual(Object.keys(index.files), ['project.json', path])
  for (const [name, entry] of Object.entries(index.files)) {
    const bytes = files.get(name)
    assert.deepEqual(entry, { size: bytes.length, sha256: sha256(bytes) })
    assert.ok(!bytes.includes(other.data))
  }
  assert.equal(path, 'assets/' + sha256(Buffer.from(other.data, 'base64')) + '.gif')
  assert.equal(JSON.stringify(source), original)
  // Repacking in a different order does not change the game or its ID.
  const reordered = writeZip(new Map([...files].reverse()))
  assert.notDeepEqual(archive, reordered)
  assert.equal(buildProject(decodeProject(reordered)).id, buildProject(source).id)
  const bytes = Buffer.concat([Buffer.from([1]), archive, Buffer.from([2])])
  assert.equal(JSON.stringify(decodeProject(new Uint8Array(bytes.buffer, bytes.byteOffset + 1, archive.length))), original)
  await writeFile(file, archive)
  const info = {}
  const copy = await readProject(file, info)
  assert.equal(info.legacy, false)
  assert.equal(JSON.stringify(copy), original)
  await writeProject(join(dir, 'открытая'), copy)
  copy.assets.аватар = red(copy.assets.аватар)
  await writeProject(join(dir, 'открытая'), copy)
  await exportProject(file, copy)
  const edited = await importProject(file)
  assert.deepEqual(edited.assets.двойник, other)
  assert.notDeepEqual(edited.assets.аватар.data, other.data)
  assert.equal(images(readZip(await readFile(file), file)).length, 2)
  assert.notEqual(buildProject(edited).id, buildProject(source).id)
  assert.deepEqual(await importProject(file + '.bak'), source)
  assert.deepEqual(await readProject(join(dir, 'открытая', 'project.json.bak')), source)
  assert.deepEqual(await readProject(join(dir, 'открытая')), edited)
})

test('Пакет переносится отдельно с ресурсами и проверкой индекса. Другую версию записываем отдельно', async t => {
  const file = join(await folder(t), 'Курьеры.nppack')
  const source = pack()
  const original = JSON.stringify(source)
  const bytes = encodePack(source)
  const files = readZip(bytes, file)
  assert.deepEqual(images(files).length, 1)
  assert.equal(JSON.parse(files.get('index.json')).kind, 'np-pack')
  assert.equal(files.has('project.json'), false)
  assert.equal('data' in JSON.parse(files.get('pack.json')).assets.двойник, false)
  assert.equal(JSON.stringify(decodePack(bytes)), original)
  assert.throws(() => decodePack(encodeProject(sample())), { code: 'FORMAT' })
  assert.throws(() => decodeProject(bytes), { code: 'FORMAT' })
  await exportPack(file, source)
  assert.equal(JSON.stringify(await importPack(file)), original)
  await assert.rejects(exportPack(file, { ...source, version: '1.3.0' }), { code: 'CONFLICT' })
  assert.deepEqual(await readFile(file), bytes)
  const updated = { ...source, priority: 15 }
  await exportPack(file, updated)
  assert.deepEqual(await importPack(file), updated)
  assert.deepEqual(await importPack(file + '.bak'), source)
  files.set('pack.json', Buffer.from(JSON.stringify({ ...JSON.parse(files.get('pack.json')), priority: 14 })))
  await writeFile(file, writeZip(files))
  await assert.rejects(importPack(file), { code: 'DAMAGED' })
  await assert.rejects(exportPack(file, source), { code: 'DAMAGED' })
  assert.deepEqual(await importPack(file + '.bak'), source)
})

test('Библиотека проекта и подключённые пакеты сохраняют собственные ID, настройки и порядок', async t => {
  const dir = await folder(t)
  const project = sample()
  project.pack_format = 2
  project.packs = [pack(), { ...pack(), id: 'архив', assets: { запас: red(project.assets.аватар) } }]
  project.pack_settings = { почтальоны: { priority: 55, enabled: true }, архив: { enabled: false } }
  project.campaign.ui.entities.ник = { portrait: 'двойник' }
  project.campaign.rules = { functions: {} }
  const built = buildProject(project)
  assert.deepEqual(Object.keys(built.assets).sort(), ['аватар', 'двойник'])
  await writeProject(dir, project)
  const file = join(dir, 'project.json')
  const manifest = JSON.parse(await readFile(file))
  const path = manifest.assets.аватар.path
  assert.equal(path, manifest.packs[0].assets.двойник.path)
  assert.notEqual(path, manifest.packs[1].assets.запас.path)
  assert.equal((await readdir(join(dir, 'assets'))).length, 2)
  assert.ok(!(await readFile(file)).includes(project.assets.аватар.data))
  const fromDisk = await readProject(file)
  assert.equal(JSON.stringify(fromDisk), JSON.stringify(project))
  const portable = encodeProject(fromDisk)
  const files = readZip(portable, 'почта.npprj')
  assert.equal(images(files).length, 2)
  assert.equal(JSON.stringify(decodeProject(portable)), JSON.stringify(project))
  assert.equal(buildProject(decodeProject(portable)).id, built.id)
  const broken = structuredClone(project)
  broken.campaign.rules.functions = { картинка: { expr: 'data:image/gif;base64,' + project.assets.аватар.data } }
  await assert.rejects(writeProject(dir, broken), { code: 'ASSET_DATA', path: 'campaign.rules.functions.картинка.expr' })
  assert.deepEqual(await readProject(dir), project)
})

test('Сеансовый перенос сохраняет данные и порядок слоёв без повторных бинарных файлов', () => {
  const source = {
    id: 'правки', version: '1.0', format: 2, assets: sample().assets,
    packs: [pack()], campaign: { rules: { assets: { копия: sample().assets.аватар } } },
  }
  const bytes = encodeSessionPack(source)
  const files = readZip(bytes, 'session.nppack')
  assert.equal(images(files).length, 1)
  const root = JSON.parse(files.get('pack.json'))
  assert.equal(root.assets.аватар.path, root.packs[0].assets.двойник.path)
  assert.equal(root.assets.аватар.path, root.campaign.rules.assets.копия.path)
  assert.ok(!bytes.includes(source.assets.аватар.data))
  assert.equal(JSON.stringify(decodeSessionPack(bytes)), JSON.stringify(source))
  const invalid = structuredClone(source)
  invalid.packs[0].assets.двойник.data = 'data:image/gif;base64,' + source.assets.аватар.data
  assert.throws(() => encodeSessionPack(invalid), e => e.path === 'packs[0].assets.двойник.data')
  for (const extra of [source.assets.аватар, source.assets.аватар.data, 'data:image/gif;base64,' + source.assets.аватар.data]) {
    const broken = structuredClone(source)
    broken.campaign.rules.вложение = extra
    assert.throws(() => encodeSessionPack(broken), { code: 'ASSET_DATA' })
  }
})

test('PK-30. Отказ чтения испорченной копии не меняет рабочую папку или последний экспорт', async t => {
  const dir = await folder(t), good = join(dir, 'стол.npprj'), broken = join(dir, 'ошибка.npprj')
  const project = sample()
  await writeProject(dir, project)
  await exportProject(good, project)
  const first = await readFile(good)
  const files = readZip(first, 'стол.npprj')
  const [image] = images(files)
  files.get(image)[13] ^= 0xff
  const damage = writeZip(files) // Valid CRC, invalid original SHA-256.
  await writeFile(broken, damage)
  const before = await readdir(dir)
  await assert.rejects(importProject(broken), { code: 'DAMAGED', path: 'index.json.files.' + image + '.sha256' })
  await assert.rejects(exportProject(broken, project), { code: 'DAMAGED' })
  assert.deepEqual(await readFile(broken), damage)
  assert.deepEqual(await readFile(good), encodeProject(project))
  assert.deepEqual(await readdir(dir), before)
  assert.deepEqual(await readProject(dir), project)
})
