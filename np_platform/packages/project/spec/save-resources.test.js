import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { example } from '../../../desktop/examples.js'
import { gameController } from '../../../desktop/game.js'
import { createSession } from '../../engine/index.js'
import { presetGenerator } from '../../engine/wilderness.js'
import {
  buildProject, decodeProject, decodeSave, encodeProject, encodeSave, limits, readSave, writeSave,
} from '../index.js'
import { decodeIndexedFiles, encodeIndexedFiles } from '../src/archive.js'
import { readZip, writeZip } from '../src/zip.js'
import { folder, sample } from './sample.js'

// Independent reproduction of the JSON envelope shipped before binary saves.
function originalSave(state) {
  const checksum = createHash('sha256').update(JSON.stringify(state)).digest('hex')
  return Buffer.from(JSON.stringify({ kind: 'np-save', format: 1, checksum, value: state }) + '\n')
}

function localLibrary() {
  const { data, mime } = sample().assets.аватар
  const template = { ...presetGenerator('forest'), backgrounds: [
    { asset: 'север', weight: 10 }, { asset: 'юг', weight: 20 },
  ] }
  return {
    version: 1, templates: [template], assets: {
      север: { data, name: 'Северный лес.gif', mime },
      юг: { mime, name: 'Южный лес.gif', data },
    },
  }
}

test('Старое сохранение с картинкой читается, две ссылки переходят в один файл, при сбросе остаются JSON и история', async t => {
  const dir = await folder(t), file = join(dir, 'мост.npsave')
  const project = await example('crossing')
  const build = buildProject(project)
  const game = gameController()
  t.after(() => game.close())
  game.play(project, { seed: 414 })
  const before = game.download()
  assert.deepEqual(before, originalSave(decodeSave(before, build)))
  const { templates, assets } = localLibrary()
  game.generators('write', { stamp: game.generators('catalog').stamp, templates, assets })
  const zip = game.download()
  const files = readZip(zip, file)
  const index = JSON.parse(files.get('index.json'))
  const placed = JSON.parse(files.get('save.json')).value.generatorLibrary.assets
  assert.equal(index.kind, 'np-save')
  assert.equal(index.format, 2)
  assert.equal(files.size, 3)
  assert.equal(placed.север.path, placed.юг.path)
  assert.ok(!zip.includes(assets.юг.data))
  assert.deepEqual(files.get(placed.юг.path), Buffer.from(assets.юг.data, 'base64'))
  assert.ok(!Object.hasOwn(placed.юг, 'data'))
  assert.ok(!Object.hasOwn(placed.север, 'data'))
  const state = decodeSave(zip, build)
  assert.equal(JSON.stringify(state.generatorLibrary.assets), JSON.stringify(assets))
  const old = originalSave(state)
  await writeFile(file, old)
  game.restore(before)
  await game.load(file)
  assert.deepEqual(game.download(), zip)
  await game.save(file)
  assert.deepEqual(await readFile(file), zip)
  assert.deepEqual(await readFile(file + '.bak'), old)
  assert.deepEqual(await readSave(file, build), await readSave(file + '.bak', build))

  game.generators('reset', game.generators('catalog'))
  const reset = game.download()
  const { sessionHistory, ...rest } = decodeSave(reset, build)
  assert.deepEqual(sessionHistory.events.map(({ kind, op }) => [kind, op]),
    [['library', 'write'], ['library', 'remove']])
  assert.deepEqual(originalSave(rest), before)
  assert.deepEqual(reset, originalSave({ ...rest, sessionHistory }))
  assert.ok(!reset.includes(assets.юг.data))
  assert.ok(!reset.includes(Buffer.from(assets.юг.data, 'base64')))
  await game.save(file)
  assert.deepEqual(await readFile(file), reset)
  assert.deepEqual(await readFile(file + '.bak'), zip)
  await game.load(file + '.bak')
  assert.deepEqual(game.download(), zip)
  assert.deepEqual(game.generators('catalog').assets.юг, assets.юг)
})

test('Без добавленных картинок снимок с настройками стола остаётся побайтно прежним', () => {
  const project = sample()
  const build = buildProject(project)
  const base = createSession(build, { seed: 17 }).save()
  const templates = [presetGenerator('cave')]
  const library = { version: 1, templates, assets: {} }
  for (const state of [base, { ...base, generatorLibrary: library }, {
    ...base, packChoices: { персонажи: { enabled: true, priority: 12 } }, generatorLibrary: library,
  }]) {
    assert.deepEqual(encodeSave(build, state), originalSave(state))
    assert.deepEqual(decodeSave(originalSave(state), build), state)
  }
  const state = { ...base, generatorLibrary: localLibrary(), packChoices: { персонажи: { priority: 7 } } }
  const original = JSON.stringify(state)
  const copied = decodeSave(encodeSave(build, state), build)
  assert.equal(JSON.stringify(copied), original)
  assert.equal(JSON.stringify(state), original)
})

test('Подмена ресурса, ошибочный путь, недостающий файл и чужая сборка оставляют прежний стол и файл', async t => {
  const file = join(await folder(t), 'стол.npsave')
  const project = await example('crossing')
  const game = gameController()
  t.after(() => game.close())
  game.play(project, { seed: 617 })
  const build = buildProject(project)
  const before = game.download()
  const state = { ...decodeSave(before, build), generatorLibrary: localLibrary() }
  const zip = encodeSave(build, state)
  const { contents, files } = decodeIndexedFiles(zip, 'np-save', file)
  const [path] = files.keys()
  const other = buildProject(sample())
  assert.throws(() => decodeSave(zip, other), { code: 'BUILD_MISMATCH' })
  assert.throws(() => decodeProject(zip), { code: 'FORMAT' })
  assert.throws(() => decodeSave(encodeProject(project), build), { code: 'FORMAT' })
  const manifest = JSON.parse(contents).value
  manifest.generatorLibrary.assets.юг.path = '../личное.gif'
  const badPath = encodeIndexedFiles('np-save', originalSave(manifest), files)
  const removed = encodeIndexedFiles('np-save', contents, new Map())
  const inline = encodeIndexedFiles('np-save', originalSave(state), files)
  const changed = Buffer.from(files.get(path))
  changed[13] ^= 0x80
  const staleDigest = writeZip(readZip(zip, file).set(path, changed))
  const wrongContent = encodeIndexedFiles('np-save', contents, new Map([[path, changed]]))
  for (const [invalid, code] of [
    [staleDigest, 'DAMAGED'], [wrongContent, 'DAMAGED'], [badPath, 'PATH'],
    [removed, 'MISSING_ASSET'], [inline, 'ASSET_DATA'],
  ]) {
    assert.throws(() => game.restore(invalid), { code })
    assert.deepEqual(game.download(), before)
  }
  await writeFile(file, staleDigest)
  await assert.rejects(readSave(file, build), { code: 'DAMAGED' })
  await assert.rejects(writeSave(file, build, state), { code: 'DAMAGED' })
  assert.deepEqual(await readFile(file), staleDigest)
  await writeFile(file, zip)
  await assert.rejects(writeSave(file, other, createSession(other).save()), { code: 'BUILD_MISMATCH' })
  assert.deepEqual(await readFile(file), zip)
  const invalid = structuredClone(state)
  invalid.generatorLibrary.assets.юг.mime = 'image/png'
  await assert.rejects(writeSave(file, build, invalid), { code: 'ASSET_DATA', path: 'generatorLibrary.assets.юг.mime' })
  assert.deepEqual(await readFile(file), zip)
})

// Two real GM paint actions are repeated with fresh revisions and request
// numbers. The journal exceeds the generic node budget even before the map.
test('ZIP вылазки сохраняет большой журнал кистей, обычной заметке запас журнала недоступен', () => {
  const project = sample()
  project.campaign.scene.map.terrain = Array.from({ length: 32 }, () => Array(32).fill(1))
  const build = buildProject(project)
  const game = createSession(build, { seed: 344 })
  const cells = Array.from({ length: 1024 }, (_, i) => ({ x: i % 32, y: Math.floor(i / 32) }))
  for (const cost of [2, 1]) {
    const { sessionId, revision } = game.view('gm')
    const result = game.dispatch('gm', { kind: 'paint', cost, cells, sessionId, revision, requestId: revision + 1 })
    assert.ok(result.ok, result.message)
  }
  const side = game.save(), pair = side.journal
  side.revision = 164
  side.journal = Array.from({ length: side.revision }, (_, i) => {
    const entry = pair[i % 2]
    return { ...entry, revision: i + 1, command: { ...entry.command, revision: i, requestId: i + 1 } }
  })
  assert.ok(side.journal.length * cells.length * 3 > limits.nodes)
  const parent = { ...createSession(build).save(), generatorLibrary: localLibrary() }
  const state = { ...parent, excursion: { version: 1, state: side } }
  const zip = encodeSave(build, state)
  assert.equal(zip.toString('ascii', 0, 2), 'PK')
  const loaded = decodeSave(zip, build)
  assert.deepEqual(loaded.generatorLibrary, parent.generatorLibrary)
  const restored = createSession(build, { state: loaded.excursion.state })
  assert.equal(restored.view('gm').revision, 164)
  assert.throws(() => encodeSave(build, { ...parent, note: side }), { code: 'LIMIT' })
})
