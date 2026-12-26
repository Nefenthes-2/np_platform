import test from 'node:test'
import assert from 'node:assert/strict'
import {
  Draft, ancestry, catalogue, compatible, copy, editableEntity, fieldUI, fieldsOf, group,
  identifier, inCampaign, move, newProject, readJSON, referencesTo, removeEntity, set,
  typedValue, valuesOf, writeAction,
} from '../model.js'
import {
  configureMap, grid, mapErrors, paint, place, placeable, positions, stepRecipe, terrainOf,
} from '../board.js'

function setup() {
  const s = newProject('Остров', 'island')
  s.rules.types = {
    Фигура: { abstract: true, fields: { столбец: 0, ряд: 0 }, statuses: { Усталость: { duration: 2 } } },
    Моряк: { extends: 'Фигура', fields: { запас: { default: 4, min: 0 }, предел: { calc: 'self.запас + 1' } },
      triggers: { Начало: { event: 'turn_start', do: ['self.запас = 4'] } } },
    Штурвал: { relations: { owner: 'Фигура?', команда: 'Set<Фигура>' }, grantTo: 'owner',
      grants: { 'Море.Руль': { params: { цель: 'Моряк' }, do: ['source.owner = цель'] } } },
  }
  s.rules.entities = { а: { type: 'Моряк' } }
  s.packs = [{ id: 'crew', version: '1', entities: { б: { type: 'Моряк', fields: { столбец: 2 } } } }]
  s.campaign.entities = { руль: { type: 'Штурвал', relations: { owner: 'а', команда: ['а', 'б'] } } }
  s.campaign.scene.participants = ['а', 'б']
  s.campaign.ui = { fields: { Фигура: { ряд: { visibility: 'gm' } }, Моряк: { ряд: { label: 'Вертикаль' } } },
    actions: { 'Море.Руль': { label: 'Отдать штурвал', input: { kind: 'entity', param: 'цель' } } } }
  configureMap(s, null, { x: 'столбец', y: 'ряд', width: 4, height: 2 })
  s.campaign.scene.map.pieces = ['а', 'б']
  return s
}

test('snapshot isolation, history, save mark, branching and failed transactions', () => {
  const original = setup()
  const draft = new Draft(original)
  assert.equal(draft.dirty, false)
  assert.equal(draft.edit('same', () => {}), false)
  draft.edit('formula', s => { s.rules.types.Моряк.fields.предел.calc = 'self.запас + 2' })
  assert.equal(original.rules.types.Моряк.fields.предел.calc, 'self.запас + 1')
  assert.deepEqual(draft.value.rules.types.Моряк.triggers, original.rules.types.Моряк.triggers)
  assert.deepEqual(draft.value.rules.types.Фигура.statuses, original.rules.types.Фигура.statuses)
  assert.equal(draft.dirty, true)
  assert.equal(draft.travel(), 'formula')
  assert.equal(draft.dirty, false)
  draft.travel(true)
  draft.saved = draft.value
  draft.travel()
  assert.equal(draft.dirty, true)
  draft.edit('rename', s => { s.name = 'Новая игра' })
  assert.equal(draft.future.length, 0)
  assert.throws(() => draft.edit('broken', s => { delete s.rules; throw new Error('mistake') }))
  assert.ok(draft.value.rules)
})

test('fallback schema keeps inheritance, required fields and visibility while a formula is broken', () => {
  const s = setup()
  const fields = fieldsOf(s, null, 'Моряк')
  assert.equal(fields.столбец.declaredIn, 'Фигура')
  assert.equal(fields.предел.writable, false)
  assert.deepEqual(fieldUI(s, 'Моряк', 'ряд'), { visibility: 'gm', label: 'Вертикаль' })
  assert.deepEqual(compatible(s, 'Set<Фигура>'), ['а', 'б'])
  assert.deepEqual(compatible(s, 'EntityRef<Моряк>?'), ['а', 'б'])
  assert.equal(valuesOf(s, null, 'а', s.rules.entities.а).запас, 4)
  assert.equal(valuesOf(s, { entities: { а: { fields: { предел: 5 } } } }, 'а').предел, 5)
  s.rules.types.Фигура.extends = 'Моряк'
  assert.deepEqual(ancestry(s, 'Моряк'), ['Моряк', 'Фигура'])
})

test('layer order, campaign overrides and deletion expose the next complete definition', () => {
  const s = setup()
  s.packs.push({ id: 'replacement', version: '1', entities: { б: { type: 'Моряк', fields: { запас: 2 } } } })
  assert.deepEqual(catalogue(s).get('б').entity.fields, { запас: 2 })
  move(s.packs, 1, -1)
  assert.deepEqual(catalogue(s).get('б').entity.fields, { столбец: 2 })
  inCampaign(s, 'б').fields.запас = 6
  assert.deepEqual(s.packs[1].entities.б.fields, { столбец: 2 })
  editableEntity(s, 'б', 'packs[1]').fields.ряд = 1
  assert.equal(catalogue(s).get('б').entity.fields.ряд, undefined)
  removeEntity(s, 'б', 'campaign')
  assert.equal(catalogue(s).get('б').entity.fields.ряд, 1)
  assert.deepEqual(s.campaign.scene.participants, ['а', 'б'])
  assert.equal(referencesTo(s, 'а').length, 4)
  removeEntity(s, 'а', 'rules')
  assert.deepEqual(s.campaign.scene.participants, ['б'])
  assert.deepEqual(s.campaign.scene.map.pieces, ['б'])
  assert.equal(s.campaign.entities.руль.relations.owner, 'а')
})

test('rename a grant while preserving binding and action order', () => {
  const s = setup()
  const old = 'Море.Руль'
  const grant = s.rules.types.Штурвал.grants
  grant.Звонок = { do: [] }
  writeAction(s, 'Штурвал', 'grants', old, 'Море.Смена', grant[old],
    { ...s.campaign.ui.actions[old], label: 'Смена вахты' })
  assert.deepEqual(Object.keys(s.rules.types.Штурвал.grants), ['Море.Смена', 'Звонок'])
  assert.equal(s.campaign.ui.actions[old], undefined)
  assert.deepEqual(s.campaign.ui.actions['Море.Смена'].input, { kind: 'entity', param: 'цель' })
})

test('custom axes, blocked cells, collisions and resize do not silently move pieces', () => {
  const s = setup()
  assert.equal(placeable(s, null, 'Моряк'), true)
  assert.equal(placeable(s, null, 'Штурвал'), false)
  assert.deepEqual(mapErrors(s), [])
  paint(s, null, [{ x: 1, y: 1 }, { x: 0, y: 1 }], 0)
  assert.throws(() => place(s, null, 'а', 0, 1), /закрыта/)
  assert.throws(() => place(s, null, 'а', 2, 0), /занята/)
  assert.throws(() => place(s, null, 'а', -1, 0), /пределами/)
  place(s, null, 'а', 3, 1)
  assert.deepEqual(s.campaign.entities.а.fields, { столбец: 3, ряд: 1 })
  assert.deepEqual(s.rules.entities.а, { type: 'Моряк' })
  configureMap(s, null, { x: 'столбец', y: 'ряд', width: 3, height: 3 })
  assert.deepEqual(terrainOf(s)[1], [0, 0, 1])
  assert.equal(mapErrors(s)[0].id, 'а')
  s.campaign.entities.а.fields = { столбец: 2, ряд: 0 }
  assert.deepEqual(positions(s).cells.get('2,0'), ['а', 'б'])
  assert.equal(mapErrors(s).length, 2)
  assert.throws(() => grid(0, 2))
  assert.throws(() => grid(1.1, 2))
  assert.throws(() => paint(s, null, [{ x: 0, y: 1 }], -1))
})

test('referenced terrain is edited as a campaign override, including a full stroke undo', () => {
  const s = setup()
  s.rules.types.Поле = { fields: { цены: { type: 'List<List<Number>>' } } }
  s.packs[0].entities.зал = { type: 'Поле', fields: { цены: grid(4, 2) } }
  s.campaign.scene.map.terrain = { id: 'зал', field: 'цены' }
  const d = new Draft(s)
  d.edit('select', next => configureMap(next, null,
    { x: 'столбец', y: 'ряд', width: 4, height: 2, ref: { id: 'зал', field: 'цены' } }))
  assert.equal(d.dirty, false)
  assert.equal(d.value.campaign.entities.зал, undefined)
  d.edit('brush', next => paint(next, null, [{ x: 0, y: 0 }, { x: 2, y: 0 }], 0))
  assert.deepEqual(terrainOf(d.value)[0], [0, 1, 0, 1])
  assert.equal(mapErrors(d.value).length, 2)
  assert.deepEqual(d.value.packs, s.packs)
  d.travel()
  assert.deepEqual(d.value, s)
})

test('step recipe uses a shared price source without rewriting lower layers', () => {
  const s = setup()
  const base = copy(s)
  stepRecipe(s, null, 'Моряк', 'Шаг', 'запас')
  assert.deepEqual(s.rules.entities, base.rules.entities)
  assert.deepEqual(s.packs, base.packs)
  assert.equal(s.campaign.entities.а.relations.местность, s.campaign.scene.map.terrain.id)
  assert.equal(s.campaign.entities.б.relations.местность, s.campaign.scene.map.terrain.id)
  assert.deepEqual(s.rules.types.Моряк.actions.Шаг.do, ['self.столбец = x', 'self.ряд = y'])
  paint(s, null, [{ x: 1, y: 0 }], 2)
  assert.equal(terrainOf(s)[0][1], 2)
})

test('JSON text, numbers and dictionary IDs remain data', () => {
  const s = setup()
  for (const value of ['constructor', 'prototype', '__proto__', 'bad name', 'null']) assert.throws(() => identifier(value))
  assert.equal(identifier('Работа.Показать', true), 'Работа.Показать')
  assert.throws(() => readJSON('{"__proto__":{"bad":true}}'))
  assert.throws(() => readJSON('1e9999'))
  assert.throws(() => readJSON('{"id":1,"\\u0069d":2}'), /дважды/)
  assert.deepEqual(readJSON('[{"id":"\\"{}"},{"id":1}]'), [{ id: '"{}' }, { id: 1 }])
  assert.throws(() => typedValue('Number', ''))
  assert.equal(typedValue('Boolean', 'false'), false)
  assert.equal(typedValue('String', '<b>'), '<b>')
  set(group(s.campaign, 'entities'), 'toString', { type: 'Моряк' })
  assert.equal(catalogue(s).get('toString').entity.type, 'Моряк')
  assert.equal({}.bad, undefined)
})
