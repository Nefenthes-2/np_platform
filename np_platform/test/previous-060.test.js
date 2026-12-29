import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { library } from '../desktop/catalog.js'
import { example } from '../desktop/examples.js'
import { createSession } from '../packages/engine/index.js'
import {
  buildProject, exportProject, importProject, readSave, writeSave,
} from '../packages/project/index.js'
import { exportPrevious, exportTabletop, previousCampaign } from '../tools/travel/previous.mjs'

// Read from the original NP-0.6.0-win-x64/campaigns files. Keep this check
// independent of the archive byte checksums used by the packaging tool.
const ids060 = {
  arena: 'f170e1620b407f27865dfc4911ae93783560c9d79752b7d0a8e3b1e09afae14c',
  barfight: '68ae2f7b1c142cbf46ab82db26099329a22676ad0a45149c2e7579ab56653028',
  crossing: '6d11188a955298e55159a7bc7d00100b947ebef213c4005461b3fd820c6c8c05',
  expedition: '1beeeee2e7e82d2552cf4c12ba5b22bd6f5eda29c886200b7befc6ea77817857',
  'expedition-signal': 'dca0320f61ae47b251880a89bd7ecde2be287b6bbf7ea7b78d0904e56e4e2dee',
  lighthouse: 'af1a3495abb2d2b7b0bce8087c2878c78f3db1cbc0c85d5833fa0dbc4aa480b5',
  outpost: 'fd1673f46f9f92b658ce2ae256822419e9829ea49da3c784ee0e21b48824d461',
  parcel: 'db0d5349a8ac889d4ec2d275a02099521ab85fea84427d30bfa9a46ebbce0a98',
  relay: '2379f7357a55bb9c3268e0a73108c61bc4b2d68633b6a31e691ae4f395f49da1',
  'travel-five': 'ff0938ca1dd42b41bdd683bdaffb3b6fc28843773f42f2b6247f23029c166a1e',
}

const ids42b = {
  crossing: '291b890db1889260df96e74901fc50e6591178d510fbd307a64fdc2be2023e45',
  expedition: '3bf8dcb5d431c7477ef0bbe6800ee347252dfe7e6a7e63c8315449cde4b2d8d8',
  'expedition-signal': '5797cd41009371d8fcd40daff0dd950ce073b3568fb5a8a07b1549b60539c8ad',
}

const actions = {
  arena: ['ira', 'Стойка'],
  barfight: ['human', 'Move.Walk', { x: 2, y: 1 }],
  crossing: ['ira', 'Идти', { x: 2, y: 2 }],
  expedition: ['ira', 'Идти', { x: 13, y: 47 }],
  'expedition-signal': ['ira', 'Сигнал'],
  lighthouse: ['ira', 'Шаг', { x: 1, y: 1 }],
  outpost: ['ira', 'Залп', { цели: ['scout', 'thrower'] }],
  parcel: ['ira', 'Проводник'],
  relay: ['ira', 'Шаг', { x: 2, y: 1 }],
  'travel-five': ['p1', 'Walk', { x: 3, y: 2 }],
}

const nextTravelAction = {
  crossing: ['Идти', { x: 3, y: 2 }],
  expedition: ['Идти', { x: 14, y: 47 }],
  'expedition-signal': ['Идти', { x: 13, y: 47 }],
  parcel: ['Наблюдение'],
  'travel-five': ['Walk', { x: 4, y: 2 }],
}

function illustrated(key) {
  const portrait = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })
  return example(key, portrait, new URL('../web/portraits/', import.meta.url))
}

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'np-previous-060-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function nextTurn(game, key, actor) {
  const { sessionId, revision, turns } = game.view('gm')
  const [action, args = {}] = nextTravelAction[key] ?? []
  const command = turns.current ? { kind: 'endTurn' } : { kind: 'action', action, args }
  const answer = game.dispatch('gm', { sessionId, revision, requestId: 2, actor, ...command })
  assert.ok(answer.ok, key + ' · ' + answer.message)
  const after = game.save()
  assert.equal(after.revision, 2, key)
  // В новой партии отличается только ID сессии следующей команды.
  const recorded = after.journal.at(-1).command
  assert.equal(recorded.sessionId, sessionId)
  delete recorded.sessionId
  return after
}

async function playAndResume(build, key, slot, copy = build) {
  const game = createSession(build, { seed: 808 })
  const before = game.view('gm')
  const [actor, action, args = {}] = actions[key]
  const answer = game.dispatch('gm', {
    sessionId: before.sessionId, revision: before.revision, requestId: 1, kind: 'action', actor, action, args,
  })
  assert.ok(answer.ok, key + ' · ' + answer.message)
  assert.notDeepEqual(answer.view.entities[actor].fields, before.entities[actor].fields, key)
  await writeSave(slot, build, game.save())
  const restored = createSession(copy, { state: await readSave(slot, copy) })
  assert.deepEqual(restored.view('gm').entities[actor].fields, answer.view.entities[actor].fields, key)
  assert.deepEqual(restored.save(), game.save(), key)
  assert.deepEqual(nextTurn(restored, key, actor), nextTurn(game, key, actor), key)
}

test('Ведущий открывает все десять кампаний 0.6.0 и три прежних архива .42b после обновления библиотеки', async t => {
  const out = await folder(t)
  const legacy = join(out, 'legacy')
  const tabletop = join(legacy, '0.6.0')
  for (const { key } of library) {
    const source = await illustrated(key)
    const original = JSON.stringify(source)
    await exportTabletop(out, key, source)
    if (key === 'crossing' || key === 'expedition') await exportPrevious(out, source)
    assert.ok(JSON.stringify(source) === original, key + ' · изменился исходник')
  }
  const names = ids => Object.keys(ids).map(key => key + '.npprj').sort()
  assert.deepEqual((await readdir(legacy)).sort(), ['0.6.0', ...names(ids42b)])
  assert.deepEqual((await readdir(tabletop)).sort(), names(ids060))
  for (const [dir, ids] of [[tabletop, ids060], [legacy, ids42b]]) {
    for (const [key, id] of Object.entries(ids)) {
      const file = join(dir, key + '.npprj')
      const original = await readFile(file)
      const source = await importProject(file)
      const build = buildProject(source)
      assert.equal(build.id, id, key)
      const target = join(out, id + '.npprj')
      await exportProject(target, source)
      assert.equal((await readFile(target)).readUInt32LE(0), 0x04034b50, key + ' · ожидается ZIP')
      const copy = buildProject(await importProject(target))
      assert.equal(copy.id, id, key)
      await playAndResume(build, key, join(out, id + '.npsave'), copy)
      assert.ok(original.equals(await readFile(file)), key + ' · исходный архив изменился')
    }
  }
})

test('В прежних «Двух дозорах» ведущий переключает эстафету в Travel и сохраняет потраченные силы', async t => {
  const out = await folder(t)
  const current = await illustrated('relay')
  await exportTabletop(out, 'relay', current)
  const file = join(out, 'legacy', '0.6.0', 'relay.npprj')
  const build = buildProject(await importProject(file))
  const game = createSession(build)
  const start = game.view('gm')
  assert.equal(start.mode.id, 'Fight')
  const travel = game.dispatch('gm', {
    sessionId: start.sessionId, revision: start.revision, requestId: 1, kind: 'mode', mode: 'Travel',
  })
  assert.ok(travel.ok, travel.message)
  const step = game.dispatch('gm', {
    sessionId: start.sessionId, revision: travel.view.revision, requestId: 2,
    kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 2, y: 1 },
  })
  assert.ok(step.ok, step.message)
  const slot = join(out, 'эстафета.npsave')
  await writeSave(slot, build, game.save())
  const restored = createSession(build, { state: await readSave(slot, build) }).view('gm')
  assert.equal(restored.mode.id, 'Travel')
  assert.deepEqual(restored.entities.ira.position, { x: 2, y: 1 })
  assert.equal(restored.entities.ira.fields.силы, 2)
  await assert.rejects(readSave(slot, buildProject(current)), { code: 'BUILD_MISMATCH' })
})

test('У нового и прежнего «Моста» разные сохранения при одинаковом ID кампании', async t => {
  const out = await folder(t)
  const source = await illustrated('crossing')
  const file = join(out, 'crossing.npprj')
  await exportProject(file, source)
  const current = buildProject(await importProject(file))
  const slot = join(out, 'новый.npsave')
  await playAndResume(current, 'crossing', slot)

  // A new background, library order and display names must not leak into the old edition.
  source.assets = { план: source.assets.panel, ...Object.fromEntries(Object.entries(source.assets).reverse()) }
  source.assets.ira.name = 'Иллюстрации/Ира.png'
  await exportTabletop(out, 'crossing', source)
  const archive = join(out, 'legacy', '0.6.0', 'crossing.npprj')
  const old = buildProject(await importProject(archive))
  assert.equal(old.id, ids060.crossing)
  assert.equal(old.projectId, current.projectId)
  assert.notEqual(old.id, current.id)
  await assert.rejects(readSave(slot, old), { code: 'BUILD_MISMATCH' })
  await assert.rejects(exportTabletop(out, 'crossing', source), { code: 'EEXIST' })
})

test('Подменённый портрет останавливает упаковку, а пример без иллюстраций по-прежнему открывается отдельно', async t => {
  const out = await folder(t)
  const source = await illustrated('expedition')
  source.assets.ira.data = source.assets.lev.data
  await assert.rejects(exportTabletop(out, 'expedition', source), /Unexpected legacy archive/)
  await assert.rejects(exportPrevious(out, source), /Unexpected legacy archive/)
  assert.deepEqual(await readdir(out), [])
  const bare = await example('crossing')
  bare.assets.план = source.assets.lev
  const plain = previousCampaign(bare)
  assert.deepEqual(plain.assets, {})
  assert.equal(buildProject(plain).version, '1.0.0')
  await assert.rejects(exportTabletop(out, 'crossing', bare), /Missing portrait/)
  assert.deepEqual(await readdir(out), [])
})
