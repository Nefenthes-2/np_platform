import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { copy } from '../model.js'
import { addBoard } from '../atlas.js'
import { baseCell, changeCell, changeField, inspectorFields } from '../inspector-values.js'

const project = key => example(key, (name, data) => ({ name, data: data.toString('base64'), mime: 'image/png' }))

test('a group writes a single compatible property without touching positions or siblings', async () => {
  const original = await project('lighthouse')
  original.campaign.entities.lev.fields.подготовка = 5
  const info = inspect(original)
  assert.deepEqual(info.errors, [])
  const both = inspectorFields(original, info, ['ira', 'lev'])
  assert.ok(!both.some(row => ['x', 'y'].includes(row.name)))
  const prep = both.find(row => row.name === 'подготовка')
  assert.equal(prep.mixed, true)
  assert.deepEqual(prep.values, [2, 5])
  const next = copy(original)
  changeField(original, info, prep, 2)(next)
  const expected = copy(original)
  expected.campaign.entities.lev.fields.подготовка = 2
  assert.deepEqual(next, expected, 'a matching inherited value must not become an explicit override')
  assert.deepEqual(inspect(next).errors, [])
  assert.throws(() => changeField(next, inspect(next), prep, 0), /изменилось/)
  assert.throws(() => changeField(original, info, prep, undefined), /обязательное/)
  const single = inspectorFields(original, info, ['ira'])
  const x = single.find(row => row.name === 'x')
  assert.equal(x.blocked, 'Положение')
  assert.throws(() => changeField(original, info, x, 2), /изменилось/)
  assert.equal(inspectorFields(original, info, ['ira', 'deleted']).length, 0)
})

test('personal links, formula results and map data have separate editors', async () => {
  const game = await project('loot')
  const info = inspect(game)
  const prop = (id, name) => inspectorFields(game, info, [id]).find(row => row.name === name)
  assert.equal(prop('rubyLens', 'хозяин').blocked, 'Владелец')
  assert.equal(prop('ira', 'несу').blocked, 'Формула')
  assert.ok(!inspectorFields(game, info, ['rubyLens', 'skyLens']).some(row => row.name === 'хозяин'))
  const partner = prop('ira', 'напарник')
  assert.equal(!!partner.relation, true)
  assert.throws(() => changeField(game, info, partner, null), /обязательное/)
  const other = await project('lighthouse')
  const grid = inspectorFields(other, inspect(other), ['station']).find(row => row.name === 'настил')
  assert.equal(grid.blocked, 'Сетка карты')
})

test('layered projects write only an override, legacy layers keep the complete original record', () => {
  for (const modern of [true, false]) {
    const source = {
      ...(modern && { pack_format: 2 }),
      packs: [{ id: 'crew', name: 'Экипаж', entities: { a: { type: 'T', fields: { n: 1, keep: 'x' } } } }],
      rules: { types: { T: { fields: { n: { type: 'Number' }, keep: { type: 'String' } } } } },
      campaign: { scene: {}, entities: {} },
    }
    const row = inspectorFields(source, null, ['a']).find(item => item.name === 'n')
    assert.deepEqual(row.origin, { pack: 'Экипаж' })
    const draft = copy(source)
    changeField(source, null, row, 0)(draft)
    assert.deepEqual(draft.campaign.entities.a, modern ? { fields: { n: 0 } } : { type: 'T', fields: { n: 0, keep: 'x' } })
    assert.deepEqual(draft.packs, source.packs)
  }
})

test('linked price grid survives a local visual edit, optional opacity uses a distinct variant', async () => {
  const game = await project('lighthouse')
  const info = inspect(game)
  const current = baseCell(game, info, null, { x: 2, y: 1 })
  const visual = copy(game)
  changeCell(game, info, current, { code: 'g', cost: current.cost, opaque: true })(visual)
  assert.deepEqual(visual.campaign.entities, game.campaign.entities)
  const { legend, rows } = visual.campaign.scene.map.landscape
  assert.notEqual(rows[1][2], 'g')
  assert.equal(legend[rows[1][2]].opaque, true)
  assert.equal(legend.g.opaque, undefined)
  assert.deepEqual(inspect(visual).errors, [])
  assert.throws(() => changeCell(visual, inspect(visual), current, { code: 'g', cost: 0 }), /изменилась/)
  const next = copy(game)
  changeCell(game, info, current, { code: '', cost: 0 })(next)
  assert.equal(next.campaign.entities.station.fields.настил[1][2], 0)
  assert.deepEqual(next.campaign.scene.map, game.campaign.scene.map)
  assert.throws(() => changeCell(game, info, current, { cost: -1 }), /цену/)
})

test('an atlas edit cannot affect the main board or a second member of a shared material', async () => {
  const game = await project('lighthouse')
  game.rules.grid = 'both'
  addBoard(game, inspect(game), { key: 'island', label: 'Остров', width: 7, height: 5 })
  game.campaign.scene.atlas.boards.island.map.grid = 'hex'
  const info = inspect(game)
  const current = baseCell(game, info, 'island', { x: 2, y: 1 })
  const draft = copy(game)
  changeCell(game, info, current, { code: 't', cost: 3, opaque: false })(draft)
  assert.deepEqual(draft.campaign.scene.map, game.campaign.scene.map)
  assert.deepEqual(draft.campaign.entities, game.campaign.entities)
  const { map } = draft.campaign.scene.atlas.boards.island
  assert.equal(map.terrain[1][2], 3)
  assert.equal(map.terrain[2][1], 1)
  assert.deepEqual(inspect(draft).errors, [])
})
