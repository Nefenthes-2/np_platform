import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import { syncBuiltinESMExports } from 'node:module'
import { example } from '../desktop/examples.js'
import { partyBytes, partySnapshot, prepareParty, selectedMaterial } from '../desktop/party-state.js'
import { receiveCopy, writeCheckpoint, writeMaterial } from '../desktop/material-files.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { copyDesk } from '../packages/runner/src/copy-desk.js'
import {
  buildForParty, buildProject, decodePack, decodeSave, encodeLegacyProject, encodePack, encodeProject,
  encodeSave, importProject, limits, readSave,
} from '../packages/project/index.js'
import { readZip, writeZip } from '../packages/project/src/zip.js'

async function localFolder(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'np-materials-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

// The GM changes the load order and adds a personal forest template. The
// three actual files are all large enough to require several transfer chunks.
async function campaign() {
  const source = await example('crossing')
  const png = await fs.readFile(new URL('../web/portraits/lev.png', import.meta.url))
  const image = { name: 'Лев.png', mime: 'image/png', data: png.toString('base64') }
  source.assets.лицо = image
  source.campaign.ui.entities.lev.portrait = 'лицо'
  source.pack_format = 2
  source.packs = [
    { format: 2, id: 'fog', version: '1.0', priority: 10 },
    { format: 2, id: 'night', version: '1.0', priority: 5 },
  ]
  const basis = buildProject(source)
  const choices = { order: ['night', 'fog'], settings: { night: { priority: 31 } } }
  const effective = buildForParty(source, choices)
  const state = partySnapshot(prepareParty({ source, basis, seed: 141 }).home)
  state.packChoices = { version: 1, buildId: effective.id, manifest: effective.packManifest, choices }
  const { home } = prepareParty({ source, basis, state })
  const template = { ...presetGenerator('forest'), backgrounds: [{ asset: 'север', weight: 100 }] }
  home.library = { templates: [template], assets: { север: image } }
  home.changes.library({ templates: home.library.templates, author: 'Софья' })
  const keys = home.changes.list().map(row => row.key)
  const pack = selectedMaterial(home, { keys })
  const project = encodeProject(source), save = partyBytes(home)
  return { source, basis, home, project, save, pack, keys }
}

async function restore({ project, save }) {
  const source = await importProject(project)
  const basis = buildProject(source)
  return prepareParty({ source, basis, state: await readSave(save, basis) }).home
}

function room(t, campaign) {
  const files = {
    project: { name: 'Мост.npprj', bytes: campaign.project },
    save: { name: 'Ночная вахта.npsave', bytes: campaign.save },
    pack: campaign.pack,
  }
  const desk = copyDesk({
    produce: ({ kind }) => files[kind],
    people: () => [{ id: 'gm', name: 'Организатор' }, { id: 'a', name: 'Аня' }, { id: 'b', name: 'Борис' }],
    snapshot: () => ({
      sessionId: 'ночь', buildId: campaign.basis.id, title: campaign.source.name, version: campaign.source.version,
      hostId: 'gm', gmId: 'a', revision: 0, stamp: 'лес',
    }),
  })
  t.after(() => desk.dispose())
  function grant(kind) {
    const preview = desk.command('gm', 'preview', { to: 'a', kind, ...(kind === 'pack' && { keys: campaign.keys }) })
    return desk.command('gm', 'grant', { id: preview.id }).id
  }
  const exchange = async (op, data) => desk.command('a', op, data)
  return { desk, files, grant, exchange }
}

test('Две одновременные контрольные точки сохраняют обе пары и личную библиотеку на выбранной сборке', async t => {
  const root = await localFolder(t)
  const { home, basis, project, save } = await campaign()
  const first = writeCheckpoint(root, { project, save })
  const { sessionId, revision } = home.session.view('gm')
  const command = { kind: 'set', actor: 'ira', field: 'урон', value: 3, requestId: 1, sessionId, revision }
  assert.ok(home.session.dispatch('gm', command).ok)
  const next = partyBytes(home)
  const input = { project: Buffer.from(project), save: Buffer.from(next) }
  const second = writeCheckpoint(root, input)
  input.project.fill(0)
  input.save.fill(0)
  const [a, b] = await Promise.all([first, second])
  assert.notEqual(a.folder, b.folder)
  assert.deepEqual(await fs.readdir(root), ['checkpoints'])
  assert.deepEqual((await fs.readdir(join(root, 'checkpoints'))).sort(), [basename(a.folder), basename(b.folder)].sort())
  for (const [checkpoint, bytes, expectedRevision] of [[a, save, 0], [b, next, 1]]) {
    assert.ok(Object.values(checkpoint).every(isAbsolute))
    assert.equal(dirname(checkpoint.folder), join(root, 'checkpoints'))
    assert.match(basename(checkpoint.folder), /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9-]+$/)
    assert.deepEqual((await fs.readdir(checkpoint.folder)).sort(), ['campaign.npprj', 'party.npsave'])
    assert.deepEqual(await fs.readFile(checkpoint.project), project)
    assert.deepEqual(await fs.readFile(checkpoint.save), bytes)
    const loaded = await restore(checkpoint)
    assert.notEqual(loaded.build.id, basis.id)
    assert.equal(loaded.build.id, home.build.id)
    assert.equal(loaded.session.view('gm').revision, expectedRevision)
    assert.deepEqual(loaded.library, home.library)
    assert.deepEqual(loaded.changes.save(), home.changes.save())
  }
})

test('Чужая партия, неверный состав пакетов или запредельный размер не оставляют контрольной точки', async t => {
  const root = await localFolder(t)
  const { basis, project, save } = await campaign()
  const another = await example('lighthouse')
  const otherSave = partyBytes(prepareParty({ source: another, basis: buildProject(another), seed: 8 }).home)
  await assert.rejects(writeCheckpoint(root, { project, save: otherSave }), { code: 'BUILD_MISMATCH' })
  const state = decodeSave(save, basis)
  state.packChoices.manifest.reverse()
  await assert.rejects(writeCheckpoint(root, { project, save: encodeSave(basis, state) }), /пакетов/)
  await assert.rejects(writeCheckpoint(root, { project, save: Buffer.alloc(limits.fileBytes + 1) }), { code: 'LIMIT' })
  await assert.rejects(writeCheckpoint(join(root, 'нет'), { project, save }), { code: 'PATH' })
  assert.deepEqual(await fs.readdir(root), [])
  // An earlier game can still be checkpointed verbatim without migration.
  const legacy = encodeLegacyProject(another)
  const result = await writeCheckpoint(root, { project: legacy, save: otherSave })
  assert.deepEqual(await fs.readFile(result.project), legacy)
  assert.deepEqual(await fs.readFile(result.save), otherSave)
  assert.equal((await restore(result)).build.id, buildProject(another).id)
})

test('PK-21. Копии реальной комнаты собираются в памяти, получатель указывает свой путь для каждого файла', async t => {
  const root = await localFolder(t)
  const data = await campaign()
  const { files, desk, grant, exchange } = room(t, data)
  const chosen = {}
  for (const kind of ['project', 'save', 'pack']) {
    const id = grant(kind), offsets = []
    const before = await fs.readdir(root)
    await assert.rejects(receiveCopy({ id, exchange: async (op, arg) => desk.command('b', op, arg) }),
      { code: 'UNAVAILABLE' })
    const { name, bytes } = await receiveCopy({ id, exchange: async (op, args) => {
      const row = await exchange(op, args)
      if (op === 'chunk') {
        offsets.push(args.offset)
        const wrapped = Buffer.concat([Buffer.of(42), row.data, Buffer.of(13)])
        return { data: new Uint8Array(wrapped.buffer, wrapped.byteOffset + 1, row.data.length), done: row.done }
      }
      return row
    } })
    assert.deepEqual(await fs.readdir(root), before)
    assert.equal(name, files[kind].name)
    assert.ok(Buffer.isBuffer(bytes))
    assert.deepEqual(bytes, files[kind].bytes)
    assert.ok(offsets.length > 1)
    assert.deepEqual(offsets, offsets.map((_, i) => i * 48 * 1024))
    await assert.rejects(receiveCopy({ id, exchange }), { code: 'UNAVAILABLE' })
    const file = join(root, 'Моя копия ' + name)
    const result = await writeMaterial(file, bytes)
    assert.deepEqual(result, { path: file })
    assert.deepEqual(await fs.readFile(file), bytes)
    chosen[kind] = file
  }
  const restored = await restore(chosen)
  assert.deepEqual(restored.library, data.home.library)
  assert.deepEqual(decodePack(await fs.readFile(chosen.pack)).assets, data.home.library.assets)
  assert.deepEqual(desk.status('a').offers, [])
})

test('Отзыв и сбой порции прекращают выдачу. Неудачная отмена не маскирует первую ошибку', async t => {
  const { desk, grant, exchange } = room(t, await campaign())
  async function reject(change, code) {
    const id = grant('project'), requests = []
    const incoming = receiveCopy({ id, exchange: async (op, args) => {
      requests.push(op)
      const result = await exchange(op, args)
      return change(op, result, id) ?? result
    } })
    await assert.rejects(incoming, { code })
    assert.equal(requests.at(-1), 'cancel')
    assert.deepEqual(desk.status('a').offers, [])
    return requests
  }
  for (const [invalid, code] of [
    [{ name: '../Мост.npprj' }, 'PATH'], [{ name: 'C:\\стол.npsave' }, 'PATH'],
    [{ name: 'NUL.nppack' }, 'PATH'], [{ name: 'Мост.npprj.exe' }, 'PATH'],
    [{ name: 'Мост\u202E.npprj' }, 'PATH'], [{ name: 'архив.npprj:поток.npprj' }, 'PATH'],
    [{ size: 0 }, 'LIMIT'], [{ size: 1.5 }, 'LIMIT'], [{ size: limits.fileBytes + 1 }, 'LIMIT'],
    [{ checksum: 'нет' }, 'DAMAGED'],
  ]) {
    const calls = await reject((op, result) => ({ ...result, ...invalid }), code)
    assert.deepEqual(calls, ['begin', 'cancel'])
  }
  for (const change of [
    part => ({ ...part, done: true }),
    part => ({ ...part, data: part.data.toString('base64') }),
    part => ({ ...part, data: Array.from(part.data) }),
    part => ({ ...part, data: part.data.subarray(1) }),
    part => ({ ...part, data: Buffer.concat([part.data, Buffer.of(0)]) }),
  ]) {
    const calls = await reject((op, row) => op === 'chunk' ? change(row) : row, 'ORDER')
    assert.deepEqual(calls, ['begin', 'chunk', 'cancel'])
  }
  await reject((op, row) => {
    if (op === 'chunk' && row.done) row.data[0] ^= 0x80
  }, 'DAMAGED')
  const revoked = await reject((op, row, id) => {
    if (op === 'chunk') desk.command('gm', 'revoke', { id })
  }, 'UNAVAILABLE')
  assert.deepEqual(revoked, ['begin', 'chunk', 'chunk', 'cancel'])
})

test('Замена файла и .bak проверяет сборку партии, версию и ID мода', async t => {
  const root = await localFolder(t), { project, source, save, pack, basis, home } = await campaign()
  const campaignPath = join(root, 'Мост.npprj')
  const savePath = join(root, 'Ночь.npsave')
  const packPath = join(root, pack.name)
  const mod = decodePack(pack.bytes)
  const { sessionId, revision } = home.session.view('gm')
  const cmd = { sessionId, revision, requestId: 1, kind: 'set', actor: 'ira', field: 'урон', value: 3 }
  assert.ok(home.session.dispatch('gm', cmd).ok)
  const updatedSave = partyBytes(home)
  const updatedPack = encodePack({ ...mod, priority: 12 })
  const repacked = writeZip(new Map([...readZip(project, campaignPath)].reverse()))
  for (const [path, original, incoming] of [
    [campaignPath, project, repacked], [savePath, save, updatedSave], [packPath, pack.bytes, updatedPack],
  ]) {
    await writeMaterial(path, original)
    await writeMaterial(path, incoming)
    await writeMaterial(path, incoming)
    assert.deepEqual(await fs.readFile(path), incoming)
    assert.deepEqual(await fs.readFile(path + '.bak'), original)
  }
  const different = structuredClone(source)
  different.campaign.entities.ira.fields.урон = 8
  const another = await example('lighthouse')
  const otherSave = partyBytes(prepareParty({ source: another, basis: buildProject(another), seed: 777 }).home)
  const otherLoadOrder = partyBytes(prepareParty({ source, basis, seed: 141 }).home)
  for (const [path, incoming] of [
    [campaignPath, encodeProject(different)], [campaignPath, encodeProject({ ...source, version: '2.0.0' })],
    [savePath, otherSave], [savePath, otherLoadOrder],
    [packPath, encodePack({ ...mod, version: '2' })], [packPath, encodePack({ ...mod, id: 'другой' })],
  ]) {
    const old = await fs.readFile(path), backup = await fs.readFile(path + '.bak')
    await assert.rejects(writeMaterial(path, incoming), { code: 'CONFLICT' })
    assert.deepEqual(await fs.readFile(path), old)
    assert.deepEqual(await fs.readFile(path + '.bak'), backup)
  }
  const previous = join(root, 'Архив.npprj')
  const legacy = encodeLegacyProject(source)
  await fs.writeFile(previous, legacy)
  await assert.rejects(writeMaterial(previous, project), { code: 'CONFLICT' })
  assert.deepEqual(await fs.readFile(previous), legacy)
  await fs.writeFile(packPath + '.bak', 'Заметки мастера')
  await assert.rejects(writeMaterial(packPath, pack.bytes), { code: 'CONFLICT' })
  assert.deepEqual(await fs.readFile(packPath), updatedPack)
  assert.equal(await fs.readFile(packPath + '.bak', 'utf8'), 'Заметки мастера')
  await assert.rejects(writeMaterial(join(root, 'чужая.npprj'), save), { code: 'FORMAT' })
  await assert.rejects(writeMaterial(join(root, 'игра.txt'), project), { code: 'PATH' })
  await assert.rejects(writeMaterial(join(root, 'игра.npprj'), Buffer.alloc(0)), { code: 'LIMIT' })
})

test('Повреждение первого файла и прерывание перед публикацией не оставляют неполной контрольной точки', async t => {
  const root = await localFolder(t), data = await campaign()
  const before = await writeCheckpoint(root, data)
  const { open, rename } = fs
  const changed = Buffer.from(data.project)
  changed[0] ^= 0x80
  async function interrupted(method, replacement, code) {
    const mock = t.mock.method(fs, method, replacement)
    syncBuiltinESMExports()
    try {
      await assert.rejects(writeCheckpoint(root, data), { code })
    } finally {
      mock.mock.restore()
      syncBuiltinESMExports()
    }
    assert.deepEqual(await fs.readdir(root), ['checkpoints'])
    assert.deepEqual(await fs.readdir(join(root, 'checkpoints')), [basename(before.folder)])
    assert.deepEqual(await fs.readFile(before.project), data.project)
    assert.deepEqual(await fs.readFile(before.save), data.save)
  }
  await interrupted('open', async (path, flags, mode) => {
    if (flags === 'wx' && basename(path) === 'party.npsave')
      await fs.writeFile(join(dirname(path), 'campaign.npprj'), changed)
    return open(path, flags, mode)
  }, 'DAMAGED')
  await interrupted('rename', async (from, to) => {
    if (dirname(to) === join(root, 'checkpoints')) {
      assert.deepEqual((await fs.readdir(from)).sort(), ['campaign.npprj', 'party.npsave'])
      throw Object.assign(Error('занято'), { code: 'EPERM' })
    }
    return rename(from, to)
  }, 'EPERM')
})

test('Подставленные папка контрольных точек и ссылка на файл копии остаются нетронутыми', async t => {
  const root = await localFolder(t), data = await campaign()
  const external = join(root, 'личное')
  await fs.mkdir(external)
  const original = join(external, 'оригинал.npsave')
  const linked = join(root, 'игра.npsave')
  await fs.writeFile(original, data.save)
  try {
    await fs.symlink(external, join(root, 'checkpoints'), process.platform === 'win32' ? 'junction' : 'dir')
    await fs.link(original, linked)
  } catch (error) {
    if (['EPERM', 'ENOTSUP'].includes(error.code)) return t.skip('ОС не разрешила создать тестовые ссылки')
    throw error
  }
  await assert.rejects(writeCheckpoint(root, data), { code: 'LINK' })
  await assert.rejects(writeMaterial(linked, data.save), { code: 'LINK' })
  await assert.rejects(writeMaterial(join(root, 'checkpoints', 'копия.npprj'), data.project), { code: 'LINK' })
  assert.deepEqual(await fs.readdir(external), ['оригинал.npsave'])
  assert.deepEqual(await fs.readFile(original), data.save)
})
