import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSession, transferState } from '../packages/engine/index.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { buildProject, buildForParty, decodePack, decodeSave, encodeSave } from '../packages/project/index.js'
import { prepareParty, proposedParty, partyBytes, previewSelection, selectedMaterial } from '../desktop/party-state.js'

function setup(modern = true) {
  const source = JSON.parse(readFileSync(new URL('../examples/crossing.json', import.meta.url)))
  source.campaign.ui.parameters = [{ id: 'ira', field: 'урон', label: 'Урон' }]
  if (modern) {
    source.pack_format = 2
    source.packs = [2, 3].map(урон => ({format: 2, version: '1', id: 'p' + урон,
      entities: { ira: { fields: { урон } } } }))
  }
  const basis = buildProject(source)
  return prepareParty({source, basis, seed: 70}).home
}

function edit(home, value = 4) {
  const before = home.session.view('gm')
  const command = {sessionId: before.sessionId, revision: before.revision, requestId: 'p' + before.revision,
    kind: 'set', actor: 'ira', field: 'урон', value}
  const result = home.session.dispatch('gm', command)
  assert.equal(result.ok, true, result.message)
  assert.equal(home.changes.record({user: 'gm', command, result, before, author: 'Анна'}), true)
}

test('Сборка, приоритеты, значение ГМа и мир загружаются одной редакцией', () => {
  const home = setup()
  const {source, basis} = home
  assert.equal(basis.packReport.warnings, 1)
  edit(home)
  const choices = { settings: { p2: { priority: 8 } } }
  const build = buildForParty(source, choices)
  const session = createSession(build, transferState(basis, build, home.session.save()))
  const next = proposedParty(home, {build, source, session, choices, basis})
  const bytes = partyBytes(next)
  const state = decodeSave(bytes, basis)
  assert.equal(state.buildId, basis.id)
  assert.equal(state.packChoices.buildId, build.id)
  assert.equal(state.sessionChanges.buildId, build.id)
  const restored = prepareParty({source, basis, state}).home
  assert.equal(restored.session.view('gm').entities.ira.fields.урон, 4)
  assert.deepEqual(restored.session.save(), next.session.save())
  assert.equal(restored.changes.list()[0].before, 2)
  assert.equal(restored.changes.list()[0].source, 'p2')
  assert.equal(restored.changes.list()[0].author, 'Анна')
  assert.equal(home.changes.list()[0].before, 3)
  assert.equal(source.pack_settings, undefined)
  assert.equal(restored.session.save().journal.length, 1)
  for (const breakIt of [
    s => { delete s.packChoices },
    s => { s.packChoices.choices.settings.p2.priority = 1 },
    s => { s.packChoices.manifest[0].checksum = 'a' },
    s => { s.sessionChanges.buildId = basis.id },
    s => { s.packChoices.buildId = basis.id },
    s => { s.packChoices.choices.settings.p2.enabled = true },
  ]) {
    const changed = structuredClone(state)
    breakIt(changed)
    assert.throws(() => prepareParty({source, basis, state: changed}))
  }
  assert.deepEqual(partyBytes(next), bytes)
})

test('Обычная партия сохраняет прежний формат до первой правки. Снятую правку нельзя вернуть старой кнопкой', () => {
  const home = setup(false)
  const {basis, source} = home
  assert.deepEqual(partyBytes(home), encodeSave(basis, home.session.save()))
  edit(home)
  const state = decodeSave(partyBytes(home), basis)
  const {home: copy} = prepareParty({source, basis, state})
  assert.deepEqual(home.changes.list(), copy.changes.list())
  const [row] = copy.changes.list()
  const fork = copy.changes.fork()
  fork.remove(row.key)
  assert.equal(fork.count, 0)
  assert.equal(fork.fork().revision, fork.revision)
  assert.equal(copy.changes.count, 1)
  assert.equal(state.packChoices, undefined)
  state.packChoices = {}
  assert.throws(() => prepareParty({source, basis, state}))
})

test('PK-10. Выборочный пакет имеет новый ID, переносит только нужный бинарный ресурс и совместимую правку', () => {
  const home = setup()
  edit(home)
  const asset = {name: 'd.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='}
  const template = presetGenerator('forest')
  template.backgrounds = [{asset: 'art', weight: 100}]
  template.entities[0].secret = 'Проверка скрытой записи'
  home.library = {templates: [template], assets: {art: asset}}
  home.changes.library({templates: home.library.templates, author: 'Анна'})
  const rows = home.changes.list(), keys = rows.map(r => r.key)
  assert.equal(keys.length, 2)
  assert.deepEqual(previewSelection(home, keys).assetIds, ['art'])
  const file = selectedMaterial(home, {keys, conflict_policy: 'atomic', priority: 12})
  assert.ok(!file.bytes.includes(asset.data))
  assert.ok(!file.bytes.includes('Проверка скрытой записи'))
  const pack = decodePack(file.bytes)
  assert.equal(pack.conflict_policy,'atomic')
  assert.equal(pack.priority, 12)
  assert.deepEqual(pack.assets, {art: asset})
  const {source, basis} = home
  const loaded = buildProject({...source, packs: [...source.packs, pack]})
  assert.equal(loaded.script.entities.ira.fields.урон, 4)
  assert.equal(loaded.generators.length, 1)
  home.changes.exclude(keys[1], true)
  assert.throws(() => selectedMaterial(home,{keys}),/исключена/)
  const single = decodePack(selectedMaterial(home,{keys: keys.slice(0,1)}).bytes)
  assert.notEqual(single.id, pack.id)
  assert.equal(single.assets, undefined)
  assert.deepEqual(single.entities,{ira: {fields: {урон: 4}}})
  assert.equal(single.generators, undefined)
  const state = decodeSave(partyBytes(home), basis)
  assert.deepEqual(prepareParty({source, basis, state}).home.changes.list(), home.changes.list())
  state.generatorLibrary.templates[0].name = 'подмена'
  assert.throws(() => prepareParty({source, basis, state}),/Библиотека сохранения/)
})
