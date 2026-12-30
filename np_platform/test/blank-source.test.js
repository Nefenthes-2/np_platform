import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { desktopBlank, makeBlank } from '../desktop/blank-source.js'
import { library } from '../desktop/catalog.js'
import { documentActions } from '../desktop/documents.js'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { createSession } from '../packages/engine/index.js'
import {
  blankProject, buildProject, decodeProject, decodeSave, encodeProject, encodeSave,
  exportProject, importProject, readProject, writeProject,
} from '../packages/project/index.js'

const here = fileURLToPath(new URL('../', import.meta.url))
const run = promisify(execFile)
const portrait = (name, bytes) => ({ name, mime: 'image/png', data: bytes.toString('base64') })
const uuid = /^blank-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

async function temporary(t) {
  const root = await mkdtemp(join(here, '.test-blank-'))
  t.after(async () => {
    assert.equal(dirname(resolve(root)), resolve(here))
    assert.match(basename(root), /^\.test-blank-[\w-]+$/)
    await rm(root, { recursive: true, force: true })
  })
  return root
}

function emptyWorld(source) {
  assert.match(source.id, uuid)
  assert.ok(source.name.trim())
  assert.deepEqual(source.packs, [])
  assert.deepEqual(source.campaign.entities, {})
  assert.deepEqual(source.campaign.ui.entities, {})
  const build = buildProject(source)
  assert.deepEqual(build.script.entities, {})
  assert.deepEqual(build.scene.participants, [])
  assert.deepEqual(build.scene.hidden, [])
  if (build.scene.map) assert.deepEqual(build.scene.map.pieces, [])
  const session = createSession(build, { seed: 1 })
  for (const seat of ['gm', 'player']) {
    const view = session.view(seat)
    assert.equal(view.mode.flow, 'free')
    assert.deepEqual(view.entities, {})
    assert.deepEqual(view.roster, [])
    assert.equal(view.templates, undefined)
  }
  return build
}

test('BL01 · открытые правила по умолчанию, без карты и на английском с гексами', async () => {
  const a = await makeBlank()
  const b = await desktopBlank({})
  assert.deepEqual(Object.keys(b), ['source'])
  assert.notEqual(a.id, b.source.id)
  assert.deepEqual({ ...a, id: b.source.id }, b.source)
  const build = emptyWorld(a)
  assert.match(a.name, /Открытые правила/)
  assert.equal(build.grid, 'square')
  const { terrain } = build.scene.map
  assert.equal(terrain.length, 16)
  assert.ok(terrain.every(row => row.length === 24 && row.every(cost => cost === 1)))
  assert.deepEqual(build.templates.map(row => row.id), ['fighter', 'npc', 'object', 'supplies'])
  const small = await makeBlank({ source: 'open', grid: 'hex', map: true, width: 2, height: 2, language: 'en' })
  assert.equal(emptyWorld(small).grid, 'hex')
  assert.match(small.name, /Open rules/)
  assert.equal(small.campaign.templates[0].label, 'Fighter')
  assert.deepEqual(small.campaign.scene.map.terrain, [[1, 1], [1, 1]])
  assert.notEqual(small.rules.functions.adjacent.when, a.rules.functions.adjacent.when)
  const plain = await makeBlank({ source: 'open', map: false, name: '  Стол 1  ' })
  assert.equal(plain.name, 'Стол 1')
  assert.equal(emptyWorld(plain).scene.map, null)
  assert.equal(plain.rules.types.Character.actions.move, undefined)
  assert.ok(plain.rules.types.Character.actions.attack)
})

test('BL01 · без правил остаётся только пустой тип, карту можно включить отдельно', async () => {
  const bare = await makeBlank({ source: 'empty', name: '   ', width: 100, height: 90 })
  assert.deepEqual(bare.rules.types, { NPBlank: { fields: {} } })
  assert.deepEqual(bare.campaign.templates, [])
  assert.equal(emptyWorld(bare).scene.map, null)
  const full = await makeBlank({ source: 'empty', map: true, grid: 'hex', width: 128, height: 96, language: 'en' })
  assert.equal(full.name, 'Empty campaign')
  assert.equal(full.rules.name, 'New rules')
  const map = emptyWorld(full).scene.map
  assert.equal(map.grid, 'hex')
  assert.equal(map.terrain.length, 96)
  assert.ok(map.terrain.every(row => row.length === 128))
  map.terrain[0][0] = 9
  assert.equal(map.terrain[1][0], 1)
  assert.equal(full.campaign.scene.map.terrain[0][0], 1)
})

test('BL01 · все 14 демо становятся автономными каталогами без старой сцены и фигур', async t => {
  assert.equal(library.length, 14)
  for (const { key, portraits } of library) {
    await t.test(key, async () => {
      const blank = await makeBlank({ source: 'example', key }, { portrait })
      const restored = decodeProject(encodeProject(blank))
      assert.deepEqual(restored, blank)
      const build = emptyWorld(restored)
      const original = buildProject(await example(key))
      assert.equal(build.scene.map, null)
      assert.equal(build.atlas, undefined)
      assert.deepEqual(build.script.types, original.script.types)
      assert.deepEqual(build.templates.map(row => row.id), Object.keys(original.script.entities))
      assert.deepEqual(Object.keys(build.assets).sort(), [...new Set(Object.values(portraits))].sort())
      for (const row of build.templates) {
        assert.deepEqual(row.entity, original.script.entities[row.id])
        if (portraits[row.id]) assert.equal(row.ui.portrait, portraits[row.id])
      }
      const state = createSession(build, { seed: 1 }).save()
      const next = createSession(build, { state: decodeSave(encodeSave(build, state), build) })
      assert.deepEqual(next.view('gm').entities, {})
      assert.equal(next.view('gm').revision, 0)
    })
  }
})

test('BL01 · открытый проект и вход Web не меняются, старые пути остаются за пределами кампании', async () => {
  const input = await example('crossing', portrait, new URL('../web/portraits/', import.meta.url))
  const old = 'C:\\private\\old-source.npprj'
  Object.assign(input, { path: old, folder: old, filePath: old, projectPath: old, sourcePath: old })
  const before = structuredClone(input)
  const a = await desktopBlank({ source: 'current' }, input, {
    dialogs: { choose() { assert.fail('открытый проект не требует диалога') } },
  })
  const b = await makeBlank({ source: 'file' }, { input })
  const c = await makeBlank({ source: 'current', map: true, grid: 'hex' }, { input })
  assert.deepEqual(Object.keys(a), ['source'])
  assert.equal(emptyWorld(a.source).scene.map, null)
  assert.equal(emptyWorld(c).scene.map.grid, 'hex')
  assert.deepEqual({ ...a.source, id: b.id }, b)
  assert.doesNotMatch(JSON.stringify(b), /old-source/)
  assert.equal(b.assets.ira.data, input.assets.ira.data)
  b.assets.ira.data = ''
  b.campaign.templates[0].entity.type = 'Other'
  b.rules.types = {}
  assert.deepEqual(input, before)
  assert.ok(a.source.assets.ira.data.length)
  assert.deepEqual(a.source.rules.types, input.rules.types)
})

test('BL01 · явно заданные сетки проверяются по итоговым правилам, both разрешает обе', async () => {
  for (const grid of ['hex', 'square']) {
    const other = grid === 'square' ? 'hex' : 'square'
    const input = blankProject()
    input.pack_format = 2
    input.packs = [{ format: 2, id: 'policy', version: '1.0.0', rules: { grid } }]
    const before = structuredClone(input)
    const options = { source: 'current', map: true, grid: other }
    await assert.rejects(makeBlank(options, { input }), err =>
      err.code === 'MAP' && err.path === 'options.grid' && err.message.includes('auto'))
    await assert.rejects(desktopBlank({ ...options, map: false, language: 'en' }, input), /Auto \(auto\)/)
    for (const choice of [grid, 'auto']) {
      const b = emptyWorld(await makeBlank({ ...options, grid: choice }, { input }))
      assert.equal(b.grid, grid)
      assert.equal(b.scene.map.grid, grid)
    }
    assert.deepEqual(input, before)
    const mixed = await makeBlank({ source: 'example', key: 'tidegate', map: true, grid })
    assert.equal(emptyWorld(mixed).grid, 'both')
    assert.equal(mixed.campaign.scene.map.grid, grid)
  }
})

test('BL01 · подмена источника, размера, режима, путей и служебных аргументов блокируется до выбора файла', async () => {
  let calls = 0
  const dialogs = { choose() { calls++ } }
  for (const bad of [null, [], 42, true, 'open', Object.create({ source: 'file' }),
    JSON.parse('{"__proto__":{"source":"open"}}'), { constructor: 'fake' }]) {
    await assert.rejects(makeBlank(bad))
  }
  const accessor = { get source() { calls++; return 'file' } }
  await assert.rejects(desktopBlank(accessor, null, { dialogs }), { code: 'JSON' })
  for (const [k, values] of Object.entries({
    source: ['../open', 'constructor', {}, null, 'barfight'], language: ['cn', 'EN', false],
    width: [1, 129, -2, 2.5, '24', NaN, Infinity, null], height: [1, 97, 3.2, false, '2'],
    grid: ['both', 'triangle', null, 0], map: [1, 'false', null], key: ['crossing', 1],
    name: ['x'.repeat(257), 'А\nБ', 'А\u0000Б', '\u202ex', 3],
    root: ['C:\\users'], path: ['game.npprj'], input: [{}], portrait: ['a'], file: ['../../f.json'],
    id: ['old-id'], dialogs: [{}],
  })) {
    for (const value of values) {
      const options = { source: 'file', map: false, [k]: value }
      await assert.rejects(desktopBlank(options, undefined, { dialogs }), { name: 'ProjectError' })
    }
  }
  for (const key of [null, '../crossing', {}, 'constructor', 'C:\\secret.npscript']) {
    await assert.rejects(makeBlank({ source: 'example', key }), { path: 'options.key' })
  }
  await assert.rejects(makeBlank({ source: 'example' }), { path: 'options.key' })
  for (const source of ['current', 'file']) {
    for (const input of [undefined, null, {}, { types: {} }, { types: {}, ...blankProject() }, 'old.npprj']) {
      await assert.rejects(makeBlank({ source }, { input }))
    }
  }
  assert.equal(calls, 0)
})

test('BL01 · отмена, неподходящий файл, испорченные правила и неверный профиль не оставляют новый архив', async t => {
  const root = await temporary(t)
  const options = { source: 'file' }
  const input = blankProject()
  const choose = path => ({ choose: async () => path })
  assert.equal(await desktopBlank(options, input, { dialogs: choose(null), root }), null)
  await assert.rejects(desktopBlank(options, input, { root }), { path: 'dialogs' })
  for (const bad of ['project.json', '../old.npprj', join(root, 'test.bak'), join(root, 'one.npsave'),
    join(root, 'a.npprj') + '\0', '\\\\server\\share\\rules.json']) {
    await assert.rejects(desktopBlank(options, input, { dialogs: choose(bad), root }), { code: 'PATH' })
  }
  for (const bad of ['', false, 'relative', '\\\\server\\share', root + '\\..\\other']) {
    await assert.rejects(desktopBlank({}, null, { root: bad }), { code: 'PATH' })
  }
  assert.deepEqual(await readdir(root), [])
  const bad = join(root, 'bad.json')
  await writeFile(bad, '{"rules":', { flag: 'wx' })
  await assert.rejects(desktopBlank(options, input, { root, dialogs: choose(bad) }))
  const broken = await makeBlank()
  broken.rules.types.Character.fields.damage.calc = 'nonexistent('
  await assert.rejects(desktopBlank({ source: 'current' }, broken, { root }))
  await assert.rejects(desktopBlank({}, null, { root: bad }))
  assert.equal(await readFile(bad, 'utf8'), '{"rules":')
  assert.deepEqual(await readdir(root), ['bad.json'])
})

test('BL01 · системный выбор читает .json, .npscript и .npprj, отмена и повтор не затрагивают исходник', async t => {
  const root = await temporary(t)
  const old = await example('relay')
  const archive = join(root, 'Учебная партия.NPPRJ')
  await exportProject(archive, old)
  for (const path of [join(here, 'examples/crossing.json'), join(here, 'examples/barfight.npscript'), archive]) {
    const original = await readFile(path)
    const expected = buildProject(await readProject(path))
    const options = { source: 'file', name: 'Пробный стол', map: false }
    const dialogs = { async choose(title, filters) {
      assert.match(title, /правила/)
      assert.deepEqual(filters.flatMap(row => row.extensions), ['npprj', 'json', 'npscript'])
      Object.assign(options, { name: 'Подмена', source: 'current', map: true, width: 90000 })
      return path
    } }
    const result = await desktopBlank(options, blankProject(), { dialogs, root: null })
    assert.deepEqual(Object.keys(result), ['source'])
    assert.equal(result.source.name, 'Пробный стол')
    const build = emptyWorld(result.source)
    assert.equal(build.scene.map, null)
    assert.deepEqual(build.script.types, expected.script.types)
    assert.deepEqual(build.templates.map(row => row.id), Object.keys(expected.script.entities))
    assert.deepEqual(await readFile(path), original)
    assert.equal(JSON.stringify(result.source).includes(basename(path)), false)
  }
  assert.deepEqual(await readdir(root), [basename(archive)])
})

test('BL01 · ресурсы папки упакованы в новую базу, ссылка на чужой файл не заменяет изображение', async t => {
  const root = await temporary(t)
  const folder = join(root, 'src')
  const file = join(folder, 'project.json')
  const sample = await example('crossing', portrait, new URL('../web/portraits/', import.meta.url))
  await writeProject(folder, sample)
  const manifest = await readFile(file)
  assert.ok(JSON.parse(manifest).assets.ira.path)
  const dialogs = { choose: async () => file }
  const result = await desktopBlank({ source: 'file', name: 'Архив' }, null, { dialogs, root })
  assert.deepEqual(await readFile(file), manifest)
  assert.deepEqual(result.source.assets, sample.assets)
  assert.equal(result.source.assets.ira.path, undefined)
  assert.deepEqual(await importProject(result.path), result.source)
  assert.ok((await readFile(result.path)).includes(Buffer.from(sample.assets.ira.data, 'base64')))
  const invalid = structuredClone(sample)
  delete invalid.assets.ira.data
  invalid.assets.ira.path = file
  await assert.rejects(makeBlank({ source: 'file' }, { input: invalid }))
  const list = await readdir(dirname(result.path))
  assert.deepEqual(list, [basename(result.path)])
})

test('BL01 · один профиль принимает два независимых архива с одинаковым произвольным заголовком', async t => {
  const root = await temporary(t)
  const options = { source: 'open', name: '../Стол: №1', grid: 'hex' }
  const [a, b] = await Promise.all([desktopBlank(options, null, { root }), desktopBlank(options, null, { root })])
  assert.notEqual(a.source.id, b.source.id)
  assert.notEqual(a.path, b.path)
  assert.deepEqual(await readdir(root), ['blank-projects'])
  assert.deepEqual((await readdir(dirname(a.path))).sort(), [basename(a.path), basename(b.path)].sort())
  for (const { source, path } of [a, b]) {
    assert.equal(source.name, options.name)
    assert.equal(path, join(root, 'blank-projects', source.id + '.npprj'))
    assert.equal((await readFile(path)).subarray(0, 2).toString(), 'PK')
    const restored = await importProject(path)
    assert.deepEqual(restored, source)
    assert.equal(emptyWorld(restored).id, buildProject(source).id)
  }
  const game = gameController()
  try {
    await game.play(a.source)
    const save = game.download()
    const before = await game.play(b.source)
    assert.throws(() => game.recover(b.source, save), { code: 'BUILD_MISMATCH' })
    assert.equal(game.table.status().view.sessionId, before.view.sessionId)
  } finally { await game.close() }
})

test('BL01 · Maker возвращает черновик, Runner привязывает снимок к проекту профиля', async t => {
  const root = await temporary(t)
  const sample = await example('crossing')
  const maker = documentActions({}, null, null, {
    blankSource: (options, current) => desktopBlank(options, current, { root: null }),
  })
  const draft = await maker.blankDocument({ source: 'current' }, sample)
  assert.equal(emptyWorld(draft).projectId, draft.id)
  assert.deepEqual(await readdir(root), [])
  const recent = []
  const save = join(root, 'Игровой стол.npsave')
  const dialogs = { destination: async () => save, choose: async () => null }
  const seen = []
  async function shrink(name, png) {
    assert.deepEqual(png, await readFile(join(here, 'examples/art', name)))
    seen.push(name)
    return portrait(name, await readFile(join(here, 'web/portraits', name)))
  }
  const game = gameController()
  try {
    const runner = documentActions(dialogs, game, shrink, {
      recent: { remember(item) { recent.push(item) } },
      blankSource: options => desktopBlank(options, undefined, { root, dialogs, portrait: shrink }),
    })
    const start = await runner.blankGame({ source: 'example', key: 'arena', grid: 'auto', map: true })
    assert.deepEqual(seen.sort(), ['ira.png', 'lev.png'])
    assert.deepEqual(start.view.entities, {})
    assert.deepEqual(start.portraits, {})
    assert.equal(recent[0].section, 'play')
    const file = recent[0].path
    assert.equal(file, join(root, 'blank-projects', game.id + '.npprj'))
    const base = await importProject(file)
    assert.deepEqual(Object.keys(base.assets).sort(), ['ira', 'lev'])
    assert.equal(buildProject(base).id, game.buildId)
    assert.equal(await runner.blankGame({ source: 'file' }), null)
    assert.equal(game.table.status().view.sessionId, start.view.sessionId)
    const applied = await game.table.dispatch({ kind: 'time', amount: 4 })
    assert.ok(applied.ok, applied.message)
    assert.deepEqual(await runner.saveGame(), { path: save, profileProject: true })
    assert.equal(recent.at(-1).path, file)
    assert.equal(recent.at(-1).save, save)
    const loaded = await game.recover(base, await readFile(save))
    assert.equal(loaded.view.time, 4)
    assert.deepEqual(loaded.view.entities, {})
  } finally { await game.close() }
})

test('BL01 · чистый процесс Runner открывает пустой .npprj, следующий процесс продолжает его .npsave', async t => {
  const root = await temporary(t)
  const { source, path } = await desktopBlank({ source: 'empty', name: 'Мой пустой стол' }, undefined, { root })
  const save = join(root, 'Снимок.npsave')
  const original = await readFile(path)
  const script = `
    import assert from 'node:assert/strict'
    import { importProject } from './packages/project/index.js'
    import { gameController } from './desktop/game.js'
    const [mode, file, save] = process.argv.slice(1)
    const game = gameController()
    try {
      const first = await game.play(await importProject(file), { seed: 1 })
      const state = mode === 'new' ? first : await game.load(save)
      assert.equal(state.connection, 'local')
      assert.equal(state.view.role, 'gm')
      assert.equal(state.view.mode.flow, 'free')
      assert.deepEqual(state.view.entities, {})
      assert.deepEqual(state.view.roster, [])
      assert.deepEqual(state.view.pending, [])
      assert.equal(state.view.revision, mode === 'new' ? 0 : 1)
      assert.equal(state.view.time, mode === 'new' ? 0 : 3)
      const result = await game.table.dispatch({ kind: 'time', amount: 3 })
      assert.ok(result.ok, result.message)
      if (mode === 'new') await game.save(save)
      console.log(JSON.stringify({ id: game.buildId, session: result.view.sessionId, time: result.view.time }))
    } finally { await game.close() }
  `
  async function launch(mode) {
    const { stdout } = await run(process.execPath, ['--preserve-symlinks', '--input-type=module', '-e',
      script, mode, path, save], { cwd: here, windowsHide: true, timeout: 30000 })
    return JSON.parse(stdout)
  }
  const start = await launch('new')
  const bytes = await readFile(save)
  const restored = await launch('restore')
  assert.notEqual(start.session, restored.session)
  assert.equal(start.id, buildProject(source).id)
  assert.equal(start.id, restored.id)
  assert.deepEqual([start.time, restored.time], [3, 6])
  assert.deepEqual(await readFile(save), bytes)
  assert.deepEqual(await readFile(path), original)
})
