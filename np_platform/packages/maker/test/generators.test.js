import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { decodeGenerator, encodeGenerator } from '../../../desktop/generator-file.js'
import { excursionSources } from '../../../desktop/excursion-entities.js'
import { inspect } from '../../../desktop/inspect.js'
import { createSession } from '../../engine/index.js'
import { generateLocation, presetGenerator } from '../../engine/wilderness.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { validateGenerator } from '../../project/generators.js'
import { Draft, referencesTo } from '../model.js'
import { generatorConflicts, writePolicy } from '../grid-settings.js'
import { generatorContext, generatorFile, storeGenerator } from '../generator-library.js'
import {
  changeRows, effectiveGrid, freeName, GeneratorDraft, generatorAssets, groups, quota, sectorLine,
} from '../../shared/generator-model.js'

const tab = { page: 'general', index: 0, section: 'properties' }

test('Preset edits are local, continuous changes coalesce and a reset is undoable', () => {
  const template = presetGenerator('forest')
  const original = JSON.stringify(template)
  const draft = new GeneratorDraft(template)
  const drag = {}
  for (const n of [20, 33, 75]) draft.edit(tab, value => { value.density = n }, drag)
  assert.equal(draft.past.length, 1)
  assert.equal(draft.value.density, 75)
  const area = { ...tab, page: 'palette', section: 'area' }
  draft.edit(area, value => { value.palette[0].heat[0] = 0 })
  const changed = structuredClone(draft.value)
  draft.reset(area)
  assert.equal(JSON.stringify(draft.value), original)
  assert.equal(draft.travel(tab), area)
  assert.deepEqual(draft.value, changed)
  draft.travel(area)
  assert.equal(draft.value.density, 75)
  assert.equal(draft.value.palette[0].heat[0], template.palette[0].heat[0])
  draft.travel(tab)
  assert.equal(JSON.stringify(draft.value), original)
  draft.travel(tab, true)
  assert.equal(draft.value.density, 75)
  draft.edit(tab, value => { value.fog = !value.fog })
  assert.equal(draft.future.length, 0)
  assert.equal(JSON.stringify(template), original)
  assert.equal(JSON.stringify(presetGenerator('forest')), original)
})

test('Empty to playable, disabled weights, ordering, independent copies, counts and limits', () => {
  const template = presetGenerator('blank')
  const assets = { wood: {}, tower: {} }
  for (const key of Object.keys(groups)) {
    assert.equal(changeRows(template, key, 0, 'add', assets), 0)
    validateGenerator(template, { assets })
  }
  assert.equal(template.siteCount, 1)
  assert.equal(template.entityCount, 1)
  changeRows(template, 'backgrounds', 0, 'add', assets)
  assert.deepEqual([...generatorAssets(template)], ['wood', 'tower'])
  const first = template.entities[0]
  first.min = first.max = 1
  first.heat = Array(25).fill(60)
  changeRows(template, 'entities', 0, 'copy', assets)
  assert.equal(template.entityCount, 2)
  assert.notEqual(template.entities[1].label, first.label)
  template.entities[1].heat[0] = 30
  assert.equal(first.heat[0], 60)
  assert.equal(changeRows(template, 'entities', 1, 'up', assets), 0)
  assert.equal(template.entities[1], first)
  changeRows(template, 'entities', 1, 'remove', assets)
  assert.equal(template.entityCount, 1)
  Object.assign(template.entities[0], { min: 0, max: 24, weight: 0 })
  assert.deepEqual(quota(template, 'entities'), { min: 0, max: 0 })
  changeRows(template, 'entities', 0, 'remove', assets)
  assert.equal(template.entityCount, 0)
  for (const [key, { limit }] of Object.entries(groups)) {
    for (let i = 0; i <= limit; i++) changeRows(template, key, 0, 'add', assets)
    assert.equal(template[key].length, limit)
  }
  assert.equal(quota(template, 'sites').max, 9)
  validateGenerator(template, { assets })
})

test('A fast drag paints intermediate sectors and preserves row-major order', () => {
  assert.deepEqual(sectorLine(0, 0), [0])
  assert.deepEqual(sectorLine(0, 24), [6, 12, 18, 24])
  assert.deepEqual(sectorLine(5, 9), [6, 7, 8, 9])
  assert.deepEqual(sectorLine(21, 1), [16, 11, 6, 1])
  const t = presetGenerator('blank')
  changeRows(t, 'entities', 0, 'add', {})
  t.entities[0].heat = Array(25).fill(0)
  t.entities[0].heat[13] = 100
  for (const grid of ['hex', 'square']) {
    const area = generateLocation({ template: t, grid, count: 2, seed: '1' })
    const { x, y } = area.spawns[0]
    assert.equal(Math.floor(x * 5 / area.terrain[0].length), 3)
    assert.equal(Math.floor(y * 5 / area.terrain.length), 2)
  }
})

test('Name collisions use trimmed case-insensitive comparison without splitting UTF-16 pairs', () => {
  const first = 'В'.repeat(77) + '𐐀' + 'x'
  const second = freeName(first, [first])
  assert.equal(second, 'В'.repeat(77) + ' 2')
  assert.equal(freeName(' Лес ', ['лЕС', ' лес 2 ']), 'Лес 3')
})

test('A template is an atomic campaign edit, portable in .npprj, with no change to legacy projects', async () => {
  const source = await example('crossing')
  const original = buildProject(source)
  const draft = new Draft(source)
  const context = generatorContext(source)
  const t = presetGenerator('ruins')
  draft.edit(t.name, s => storeGenerator(s, t, -1, {}, context))
  const build = buildProject(draft.value)
  assert.deepEqual(build.generators, [t])
  assert.notEqual(build.id, original.id)
  assert.deepEqual(build.script, original.script)
  assert.deepEqual(decodeProject(encodeProject(draft.value), 'проект.npprj'), draft.value)
  draft.edit('no changes', s => storeGenerator(s, structuredClone(t), 0, {}, context))
  assert.equal(draft.past.length, 1)
  assert.throws(() => draft.edit('bad name', s => storeGenerator(s, { ...t, name: '  РУИНЫ  ' }, -1, {}, context)), /именем/)
  draft.travel(false)
  assert.deepEqual(draft.value, source)
  assert.equal(Object.hasOwn(draft.value.campaign, 'generators'), false)
  assert.equal(buildProject(draft.value).id, original.id)
  assert.equal(draft.dirty, false)
  draft.travel(true)
  assert.equal(buildProject(draft.value).id, build.id)
})

test('Grid policy respects the current board and asks before changing incompatible templates', async () => {
  const source = await example('tidegate')
  const automatic = presetGenerator('forest')
  const hex = { ...presetGenerator('cave'), grid: 'hex' }
  source.campaign.generators = [automatic, hex]
  assert.equal(effectiveGrid(automatic, generatorContext(source, null, 'court')), 'hex')
  assert.equal(effectiveGrid(automatic, generatorContext(source)), 'square')
  assert.deepEqual(generatorConflicts(source, 'square'), [hex])
  assert.equal(generatorConflicts(source, 'both').length, 0)
  assert.throws(() => writePolicy(source, 'square'), /Подтвердите/)
  assert.equal(hex.grid, 'hex')
  writePolicy(source, 'square', true)
  assert.equal(hex.grid, 'auto')
  assert.equal(effectiveGrid(hex, generatorContext(source, null, 'court')), 'square')
  assert.deepEqual(buildProject(source).generators, [automatic, hex])
})

test('Only used staged art is committed. A portable generator strips the source and retains the chosen look', async () => {
  const source = await example('lighthouse')
  const template = presetGenerator('blank')
  const art = (await example('tidegate')).assets
  const image = Object.keys(art)[0]
  changeRows(template, 'entities', 0, 'add', {})
  template.entities[0].source = 'ira'
  template.entities[0].secret = 'Только ведущему'
  source.campaign.ui.entities.ira.icon = 'bow'
  template.backgrounds.push({ asset: image, weight: 70 })
  storeGenerator(source, template, -1, art, generatorContext(source))
  assert.deepEqual(Object.keys(source.assets), [image])
  assert.ok(referencesTo(source, 'ira').some(r => r.includes(template.name)))
  const pack = encodeGenerator(generatorFile(source, null, template))
  const received = decodeGenerator(pack, source.assets)
  assert.equal(received.template.entities[0].icon, 'bow')
  assert.equal(received.template.entities[0].secret, 'Только ведущему')
  assert.equal(Object.hasOwn(received.template.entities[0], 'source'), false)
  assert.deepEqual(received.assets, {})
  assert.equal(template.entities[0].source, 'ira')
  assert.throws(() => storeGenerator(source, template, 0, art, generatorContext(source)), /уже есть/)
})

test('Hidden objects, personal items and absent reinforcements do not supply a look', async () => {
  const source = await example('expedition')
  source.campaign.scene.hidden.push('chest')
  const context = generatorContext(source, inspect(source))
  for (const id of ['chest', 'scope', 'watch']) assert.deepEqual(context.entities[id], { hidden: true })
  assert.equal(context.entities.ranger.icon, 'chat')
  const template = presetGenerator('blank')
  changeRows(template, 'entities', 0, 'add', {})
  template.entities[0].source = 'chest'
  validateGenerator(template, context)
  const file = generatorFile(source, null, template)
  assert.equal(Object.hasOwn(file.entities, 'chest'), false)
  assert.equal(Object.hasOwn(decodeGenerator(encodeGenerator(file)).template.entities[0], 'icon'), false)
})

test('Appearance choices match the GM on the starting board and follow the selected map on export', async () => {
  for (const id of ['parcel', 'tidegate']) {
    const source = await example(id)
    const build = buildProject(source)
    const host = excursionSources({ build, session: createSession(build, { seed: 1 }) })
    const choices = generatorContext(source, inspect(source)).entities
    assert.deepEqual(Object.keys(choices).filter(key => !choices[key].hidden).sort(), Object.keys(host).sort(), id)
  }
  const source = await example('parcel')
  const info = inspect(source)
  const depot = generatorContext(source, info, 'depot').entities
  assert.equal(depot.safe.icon, 'chest')
  assert.equal(depot.gate.hidden, true)
  assert.equal(depot.ira.label, 'Ира')
  const t = presetGenerator('blank')
  changeRows(t, 'entities', 0, 'add', {})
  t.entities[0].source = 'safe'
  const port = key => decodeGenerator(encodeGenerator(generatorFile(source, info, t, key))).template.entities[0]
  assert.equal(port('depot').icon, 'chest')
  assert.equal(port(null).icon, undefined)
  assert.equal(t.entities[0].source, 'safe')
})
