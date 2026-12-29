import assert from 'node:assert/strict'
import test from 'node:test'
import { inspect } from '../../../desktop/inspect.js'
import { inspectPacks } from '../../../desktop/pack-inspector.js'
import { buildProject, decodePack, decodeSave, encodePack, encodeSave, upgradePacks } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { makePack } from '../../project/src/make-pack.js'
import { bindPackManifest, catalogue, compatible, copy, Draft, entityLabel, fieldUI, inCampaign, move } from '../model.js'
import { AssetRegistry, ResourceDraft, resourceAPI, hasImageData } from '../asset-registry.js'
import { testImage } from '../checks/resource-fixture.mjs'
import { generatorContext, storeGenerator } from '../generator-library.js'
import { chooseBoard, configure, currentPatch, issuesOf, packRows, priorityOf, putPack, removePack,
  validateSourceTransition, writePatch } from '../pack-model.js'
import { entryValue, reportText, shownValue } from '../pack-report.js'
import { boost, crew, legacyGame, limitPath, oldOverride } from '../checks/pack-fixture.mjs'

const game = async () => upgradePacks(await legacyGame()).upgraded
const outcome = project => {
  const result = inspectPacks(project)
  assert.deepEqual(issuesOf(result), [])
  return result.report.entries.find(entry => entry.path.at(-1) === 'calc')
}

test('PK-14 · preview identifies a changed legacy override while the original save stays playable', async () => {
  const source = await oldOverride()
  const original = buildProject(source)
  const state = createSession(original).save()
  const bytes = encodeSave(original, state)
  const { upgraded, changes } = inspectPacks(source, { upgrade: true })
  assert.deepEqual(changes, [{ path: ['entities', 'ira', 'fields', 'подготовка'], after: 7 }])
  assert.equal(inspect(upgraded).entities.ira.fields.лимит, 9)
  assert.equal(inspect(source).entities.ira.fields.лимит, 4)
  const reopened = buildProject(source)
  assert.equal(reopened.id, original.id)
  const saved = decodeSave(bytes, reopened)
  assert.deepEqual(createSession(reopened, { state: saved }).save(), state)
  assert.throws(() => decodeSave(bytes, buildProject(upgraded)), { code: 'BUILD_MISMATCH' })
})

test('PK-03/04/34/37 · priority, order and atomic skipping follow the real Project manifest', async () => {
  const source = await game()
  const a = crew(source), b = boost('second', 4)
  putPack(source, a)
  putPack(source, b)
  const draft = new Draft(source)
  let result = inspectPacks(source)
  assert.equal(result.report.warnings, 1)
  assert.equal(outcome(source).winner, b.id)
  assert.deepEqual(packRows(source, result.report)[0].layer.skipped.path, limitPath)
  assert.deepEqual(result.available.maps, ['deck'])
  assert.ok(!result.available.entities.includes('new.ira'))
  assert.ok(!result.available.assets.includes('face.spare'))
  assert.equal(inspect(source).entities.ira.fields.лимит, 6)
  bindPackManifest(source, inspect(source).packManifest)
  assert.ok(!catalogue(source).has('new.ira'))
  assert.ok(!catalogue(copy(source)).has('new.ira'))
  draft.edit('Выше', p => move(p.packs, 1, -1))
  assert.equal(outcome(draft.value).winner, a.id)
  assert.equal(inspect(draft.value).entities.ira.fields.лимит, 5)
  assert.ok(inspectPacks(draft.value).available.maps.includes('island.2'))
  draft.edit('Приоритет', p => configure(p, b.id, 'priority', 12))
  assert.equal(outcome(draft.value).winner, b.id)
  assert.equal(outcome(draft.value).warning, false)
  assert.deepEqual(draft.value.packs, [b, a])
  draft.edit('Сброс', p => configure(p, b.id, 'priority', ''))
  assert.equal(draft.value.pack_settings, undefined)
  assert.equal(outcome(draft.value).winner, a.id)
  draft.edit('Перекрытие', p => putPack(p, boost('more', 7, { priority: 1 })))
  assert.equal(outcome(draft.value).warning, false)
  assert.deepEqual(outcome(draft.value).sources.map(row => row.id), ['rules', b.id, a.id, 'more'])
  draft.edit('Отключение', p => configure(p, 'more', 'enabled', false))
  assert.equal(outcome(draft.value).warning, true)
  draft.edit('Удаление', p => removePack(p, 2))
  assert.equal(draft.value.pack_settings, undefined)
  while (draft.travel()) { /* all local operations are reversible */ }
  assert.deepEqual(draft.value, source)
})

test('PK-02/05/35 · patch and reset a single calculation, dotted IDs, overlays and strict headers', async () => {
  const source = await game()
  const a = crew(source), b = boost('last', 4)
  delete a.conflict_policy
  putPack(source, a)
  putPack(source, b)
  assert.equal(packRows(source)[0].policy, 'fluid')
  assert.ok(inspectPacks(source).available.entities.includes('new.ira'))
  const old = copy(source)
  assert.equal(currentPatch(source, limitPath), undefined)
  writePatch(source, limitPath, '8 + self.подготовка')
  assert.equal(currentPatch(source, limitPath), '8 + self.подготовка')
  assert.equal(entryValue(outcome(source)), '8 + self.подготовка')
  assert.equal(outcome(source).warning, false)
  assert.equal(inspect(source).entities.ira.fields.лимит, 10)
  writePatch(source, limitPath, undefined)
  assert.deepEqual(source, old)
  const nested = ['entities', 'new.ira', 'fields', 'подготовка']
  writePatch(source, nested, 4)
  assert.equal(source.campaign.entities['new.ira'].fields.подготовка, 4)
  assert.equal(inspect(source).entities['new.ira'].fields.лимит, 8)
  const all = catalogue(source)
  assert.equal(all.get('new.ira').entity.type, 'Техник')
  assert.equal(all.get('new.ira').entity.fields.x, 1)
  writePatch(source, nested, undefined)
  assert.deepEqual(source, old)
  inCampaign(source, 'new.ira').fields = { x: 2 }
  assert.deepEqual(source.campaign.entities['new.ira'], { fields: { x: 2 } })
  assert.equal(inspect(source).entities['new.ira'].fields.y, 2)
  assert.throws(() => writePatch(source, ['rules', '__proto__', 'x'], true))
  assert.throws(() => putPack(source, b))
  assert.throws(() => putPack(source, { format: 2, id: 'bad', version: '1', rules: { entities: {} } }))
  for (const bad of [2.4, Infinity, '0x10', ' ', null, -2147483649, 2147483648]) assert.throws(() => priorityOf(bad))
  for (const n of [-2147483648, -1, 0, 2147483647]) assert.equal(priorityOf(String(n)), n)
  for (const wrong of [{ conflictPolicy: 'fluid' }, { conflict_policy: 'none' }]) {
    const result = inspectPacks({ ...source, packs: [{ ...a, ...wrong }, b] })
    assert.ok(issuesOf(result).some(e => e.path.startsWith('packs[0]')))
  }
})

test('a type and its parent from a pack keep their relation choices and inherited UI labels', async () => {
  const source = await game()
  putPack(source, {
    format: 2, id: 'tools', version: '1.0.0',
    rules: { types: {
      Прибор: { fields: { цена: 2 } }, Фонарь: { extends: 'Прибор', fields: { горит: false } },
    } },
    entities: { 'запас.1': { type: 'Фонарь' } },
    ui: { fields: { Прибор: { цена: { label: 'Стоимость', visibility: 'gm' } } },
      entities: { 'запас.1': { label: 'Запасной' } } },
  })
  source.campaign.ui.fields.Фонарь = { цена: { signed: true } }
  const inspection = inspect(source)
  assert.deepEqual(inspection.errors, [])
  bindPackManifest(source, inspection.packManifest)
  assert.deepEqual(compatible(source, 'Прибор?'), ['запас.1'])
  assert.deepEqual(inspection.entities['запас.1'].fields, { цена: 2, горит: false })
  assert.equal(entityLabel(source, 'запас.1'), 'Запасной')
  assert.deepEqual(fieldUI(source, 'Фонарь', 'цена'), { label: 'Стоимость', visibility: 'gm', signed: true })
})

test('compact defaults can be inspected, edited, expanded and reset without losing sibling rules', async () => {
  const source = await game()
  const path = ['rules', 'types', 'Техник', 'fields', 'подготовка', 'default']
  source.campaign.rules = { types: { Техник: { fields: { подготовка: 0 } } } }
  assert.equal(currentPatch(source, path), 0)
  writePatch(source, path, 4)
  assert.equal(source.campaign.rules.types.Техник.fields.подготовка, 4)
  assert.equal(inspect(source).entities.ira.fields.подготовка, 4)
  writePatch(source, [...path.slice(0, -1), 'min'], 1)
  assert.deepEqual(source.campaign.rules.types.Техник.fields.подготовка, { default: 4, min: 1 })
  writePatch(source, path, undefined)
  assert.deepEqual(source.campaign.rules.types.Техник.fields.подготовка, { min: 1 })
  assert.equal(inspect(source).entities.ira.fields.подготовка, 2)
  source.campaign.rules.types.Техник.fields.подготовка = 0
  writePatch(source, path, undefined)
  assert.ok(!Object.hasOwn(source.campaign, 'rules'))
})

test('PK-07 · dependencies give actionable errors without mutating the working source', async () => {
  const base = await game()
  const before = buildProject(base)
  const proposal = new Draft(base)
  const req = id => ({ id, version: '1.0.0' })
  proposal.edit('А', p => putPack(p, boost('a', 2, { requires: [req('b')] })))
  const checkError = code => {
    const result = inspectPacks(proposal.value, { base })
    const errors = issuesOf(result)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].code, code)
    assert.ok(errors[0].path.includes('requires'))
    assert.equal(buildProject(base).id, before.id)
  }
  checkError('DEPENDENCY')
  proposal.edit('Б', p => putPack(p, boost('b', 3)))
  checkError('ORDER')
  proposal.edit('Цикл', p => { p.packs[1].requires = [req('a')] })
  checkError('CYCLE')
  proposal.travel()
  proposal.edit('Зависимость раньше', p => move(p.packs, 1, -1))
  assert.equal(issuesOf(inspectPacks(proposal.value)).length, 0)
  proposal.edit('Отключить', p => configure(p, 'b', 'enabled', false))
  checkError('DEPENDENCY')
})


test('PK-14/15 · preview and exchange only whole portable records, discard a candidate without holding bytes', async () => {
  const prior = await legacyGame()
  const draft = await ResourceDraft.open(prior)
  const source = draft.value
  const bag = []
  const api = resourceAPI({
    inspectPacks: (value, options) => {
      assert.equal(value.assets.face.data, prior.assets.face.data)
      if (options.base) assert.deepEqual(options.base, prior)
      return inspectPacks(value, options)
    },
    makePack, exportPack(pack) { bag.push(encodePack(pack)); return { path: 'example.nppack' } },
    importPack() { return decodePack(bag.at(-1)) },
  }, () => draft.registry)
  const result = await api.inspectPacks(source, { upgrade: true })
  assert.equal(hasImageData(result), false)
  const { upgraded, suggestedIds, available } = result
  assert.deepEqual(result.errors, [])
  assert.equal(suggestedIds.length, 1)
  assert.equal(upgraded.campaign.generators[0].id, suggestedIds[0].id)
  assert.equal(upgraded.pack_format, 2)
  assert.deepEqual(draft.document(), prior)
  assert.throws(() => validateSourceTransition(source, upgraded))
  assert.throws(() => validateSourceTransition(source, { ...source, packs: [boost('other', 8)] }))
  assert.doesNotThrow(() => validateSourceTransition(source, copy(source)))
  const selection = {
    entities: ['ira'], types: ['Техник'], maps: ['deck'], modes: ['Travel'],
    generators: available.generators, assets: ['twin'],
  }
  const pack = await api.makePack(upgraded, { id: 'travel', version: '1.0', selection })
  assert.equal(hasImageData(pack), false)
  assert.equal(pack.ui.entities.ira.portrait, 'face')
  assert.deepEqual(Object.keys(pack.assets), ['face', 'twin', 'coast'])
  await api.exportPack(pack)
  const arrived = await api.importPack()
  assert.deepEqual(arrived, pack)
  putPack(upgraded, arrived)
  const checked = await api.inspectPacks(upgraded, { base: source })
  assert.deepEqual(checked.errors, [])
  assert.equal(hasImageData(checked), false)
  assert.equal(checked.maps.deck.map.background, 'coast')
  const target = draft.registry.restore(upgraded)
  assert.deepEqual(target.packs[0].assets.coast, prior.assets.coast)
  assert.equal(draft.registry.size, 2)
  assert.equal(buildProject(target).scene.id, prior.campaign.scene.id)
  assert.equal(draft.dirty, false)
  assert.equal(draft.past.length, 0)
})

test('catalog maps need explicit bindings, can be detached or copied with their zones', async () => {
  const source = await game()
  const addon = crew(source)
  addon.maps['island.2'].zones = []
  putPack(source, addon)
  const original = copy(source.campaign.scene)
  const { maps } = inspectPacks(source)
  const id = original.id
  assert.equal(buildProject(source).scene.map.background, 'coast')
  chooseBoard(source, id, 'island.2', maps, 'bind')
  assert.deepEqual(source.campaign.scene, original)
  assert.equal(buildProject(source).scene.map.background, 'face.spare')
  chooseBoard(source, id, '', {}, 'unbind')
  assert.equal(source.campaign.map_bindings, undefined)
  assert.equal(buildProject(source).scene.map.background, 'coast')
  chooseBoard(source, id, 'island.2', maps, 'bind')
  chooseBoard(source, id, 'island.2', maps, 'copy')
  assert.equal(source.campaign.map_bindings, undefined)
  assert.deepEqual(source.campaign.scene.map, maps['island.2'].map)
  assert.deepEqual(source.campaign.scene.zones, [])
  assert.notEqual(source.campaign.scene.map, maps['island.2'].map)
  source.campaign.scene.map.pieces.pop()
  assert.deepEqual(addon.maps['island.2'].map.pieces, maps['island.2'].map.pieces)
})

test('new and copied generators keep stable IDs, including on an author rename, without converting old games', async () => {
  const source = await game(), legacy = await legacyGame()
  const original = copy(source.campaign.generators[0])
  const context = generatorContext(source, inspect(source))
  const changed = { ...original, name: 'Таёжный путь' }
  delete changed.id
  storeGenerator(source, changed, 0, {}, context)
  assert.equal(source.campaign.generators[0].id, original.id)
  storeGenerator(source, original, -1, {}, context)
  assert.notEqual(source.campaign.generators[1].id, original.id)
  const fresh = { ...changed, name: 'Край света' }
  storeGenerator(source, fresh, -1, {}, context)
  assert.equal(new Set(buildProject(source).generators.map(g => g.id)).size, 3)
  storeGenerator(legacy, fresh, -1, {}, generatorContext(legacy, inspect(legacy)))
  assert.equal('id' in legacy.campaign.generators[1], false)
})

test('the text report keeps layers, reasons and dotted addresses but never embeds image bytes or private values', async () => {
  const source = await game()
  putPack(source, crew(source))
  putPack(source, boost('winner', 4))
  const result = inspectPacks(source)
  const example = {
    path: ['entities', 'entity.key', 'fields', 'note'], winner: 'winner', reason: 'Исправлено',
    sources: [{ id: 'winner', value: { data: 'hidden-bytes', password: 'bad-password', token: 'bad-token',
      local: 'C:\\Users\\Private\\source.png', extra: [{ directory: '/home/user/game' }] } }],
  }
  result.report.entries.push(example, {
    ...example, path: ['a', 'token'], sources: [{ id: 'winner', value: 'extra-secret' }],
  })
  const text = reportText(result)
  assert.ok(text.includes(result.buildId))
  assert.ok(text.includes('crew.extra') && text.includes('winner') && text.includes('entity.key'))
  assert.ok(text.includes('4 + self.подготовка'))
  assert.ok(text.includes('пропущен'))
  assert.doesNotMatch(text, /hidden-bytes|bad-password|bad-token|extra-secret|Private|home\/user|;base64,/)
  for (const key of ['access_token', 'userPassWord', 'auth-cookie', 'data', 'filePath', 'clientSecret'])
    assert.ok(!shownValue(['ui', 'note'], { nested: [{ [key]: 'sensitive' }] }).includes('sensitive'))
  for (const value of ['C:/Local/j.json', '/private/tmp/f.txt', 'Bearer sensitive', 'token=sensitive', 'assets/test.jpg'])
    assert.ok(!shownValue(['ui', 'note'], value).includes(value))
  assert.match(shownValue(['rules', 'types', 'power', 'calc'], '12 / 3'), /12 \/ 3/)
  assert.ok(!text.includes(source.assets.face.data))
  assert.equal(shownValue(['assets', 'face'], { name: 'data', checksum: 'xyz', data: 'ignored' }), 'SHA-256 · xyz')
})

test('repeated archive replacements release obsolete files but leave the parent undo and redo usable', async () => {
  const registry = new AssetRegistry({ historyBytes: 1 })
  const project = await game()
  const initial = await registry.ingest(project)
  const d = new ResourceDraft(initial, true, registry)
  const picture = testImage('Портрет.png', 17)
  const alternate = await registry.stage(picture)
  d.edit('Замена', next => { next.assets.face = alternate })
  d.travel()
  assert.equal(registry.size, 3)
  const proposed = new Draft(d.value)
  for (let i = 0; i < 10; i++) {
    const pack = await registry.ingest({ format: 2, id: 'media', version: '1', assets: {
      extra: testImage('Дополнение.png', 140 + i),
    } })
    proposed.edit('Подключить', next => { next.packs = [pack] })
    registry.collect(proposed, d)
  }
  assert.equal(registry.size, 5)
  assert.equal(proposed.past.length, 1)
  proposed.travel()
  assert.deepEqual(registry.restore(proposed.value).packs[0].assets.extra, testImage('Дополнение.png', 148))
  registry.collect(d)
  assert.equal(registry.size, 3)
  assert.deepEqual(d.document(), project)
  d.travel(true)
  assert.deepEqual(d.document().assets.face, picture)
  d.travel()
  assert.deepEqual(d.document(), project)
})
