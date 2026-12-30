import assert from 'node:assert/strict'
import test from 'node:test'
import { inspect } from '../../../desktop/inspect.js'
import { example } from '../../../desktop/examples.js'
import { blankProject, buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { watch } from '../checks/entity-library-fixture.mjs'
import { addBoard } from '../atlas.js'
import { copy, Draft, newProject } from '../model.js'
import {
  applyGroup, applySample, createBlank, isBlankEntity, linkedSamples, markerCoordinates, saveTemplate,
} from '../entity-library.js'
import { blankFigure, mapChoices, mapDestination, needsValues, placeChoice } from '../map-catalog.js'

function checked(source) {
  const inspected = inspect(source)
  assert.deepEqual(inspected.errors, [])
  return inspected
}

function position(source, x, y, key = null) {
  return mapDestination(source, key, { x, y })
}

function board() {
  const project = newProject('Расстановка')
  project.campaign.scene.map = { x: 'колонка', y: 'ряд', pieces: [], terrain: [[1, 1, 0], [1, 1, 1]] }
  return project
}

test('A drop on a blank campaign needs no pre-existing types, keeps custom axes and is one undoable edit', () => {
  const original = board()
  const draft = new Draft(original)
  const before = checked(original)
  assert.deepEqual(mapChoices(original, before, null), [blankFigure])
  draft.edit('Фигура', source => placeChoice(source, before, blankFigure, position(source, 1, 0)))
  const next = draft.value
  assert.deepEqual(next.campaign.scene.map.pieces, ['empty_0'])
  assert.deepEqual(next.campaign.scene.participants, [])
  assert.deepEqual(checked(next).entities.empty_0.fields, { колонка: 1, ряд: 0 })
  assert.equal(isBlankEntity(next, 'empty_0'), true)
  assert.deepEqual(markerCoordinates(next, 'empty_0'), { колонка: 1, ряд: 0 })
  assert.deepEqual(decodeProject(encodeProject(next)), next)
  assert.deepEqual(original.rules.types, {})
  draft.travel(false)
  assert.deepEqual(draft.value, original)
  draft.travel(true)
  assert.equal(buildProject(draft.value).id, buildProject(next).id)
  for (const [x, y, problem] of [[1, 0, /занята/], [2, 0, /закрыта/], [0, -1, /пределами/]]) {
    assert.throws(() => draft.edit('Отказ', s => placeChoice(s, checked(next), blankFigure, position(s, x, y))), problem)
    assert.equal(draft.value, next)
  }
  assert.equal(draft.past.length, 1)
})

test('Reuse only technical types, reserve disabled package names and move an unplaced blank without changing its ID', () => {
  const p = board()
  p.rules.types.NPBlank_field_0 = { fields: { колонка: 0, ряд: 0, код: 2 } }
  p.pack_format = 2
  p.packs.push({ format: 2, id: 'later', version: '1', rules: { types: { NPBlank_field_1: { fields: {} } } } })
  p.pack_settings = { later: { enabled: false } }
  const id = createBlank(p, 'Находка')
  p.campaign.scene.hidden.push(id)
  const original = copy(p.rules.types)
  const move = mapChoices(p, checked(p), null).find(item => item.kind === 'move' && item.id === id)
  assert.equal(placeChoice(p, checked(p), move, position(p, 0, 0)), id)
  const next = placeChoice(p, checked(p), blankFigure, position(p, 1, 1))
  assert.equal(p.campaign.entities[id].type, 'NPBlank_field_2')
  assert.equal(p.campaign.entities[next].type, p.campaign.entities[id].type)
  assert.deepEqual(p.campaign.scene.hidden, [id])
  assert.equal(p.campaign.ui.entities[id].label, 'Находка')
  assert.deepEqual(p.rules.types.NPBlank_field_0, original.NPBlank_field_0)
  assert.ok(!mapChoices(p, checked(p), null).some(item => item.kind === 'types' && item.id === 'NPBlank_field_2'))
})

test('The catalogue sees resolved layers and places a copy of their merged sample with all artwork and no edits to packs', async () => {
  const p = await watch()
  const original = copy(p)
  const inspection = checked(p)
  const choices = mapChoices(p, inspection, null)
  for (const id of ['hidden', 'Disabled', 'Смена']) assert.equal(choices.some(row => row.id === id), false)
  const sailor = choices.find(row => row.kind === 'entities' && row.id === 'sailor')
  const target = position(p, 1, 0)
  assert.equal(needsValues(p, inspection, sailor, target), false)
  assert.equal(needsValues(p, inspection, choices.find(row => row.id === 'Техник'), target), true)
  const id = placeChoice(p, inspection, sailor, target)
  assert.deepEqual(p.campaign.entities[id].fields, { x: 1, y: 0, подготовка: 3 })
  assert.deepEqual(p.campaign.entities[id].relations, { станция: 'station' })
  assert.equal(p.campaign.ui.entities[id].portrait, 'face')
  assert.equal(p.campaign.ui.entities[id].icon, 'shield')
  assert.deepEqual(p.packs, original.packs)
  checked(p)
})

test('Filling an existing marker keeps label, position and stricter access when the sample lives on another board', async () => {
  const p = await example('lighthouse')
  addBoard(p, checked(p), { key: 'island', label: 'Дальний остров', width: 7, height: 5 })
  const before = copy(p.campaign.scene.map)
  const target = placeChoice(p, checked(p), blankFigure, position(p, 5, 3, 'island'))
  p.campaign.ui.entities[target] = { label: 'Застава', visibility: 'private' }
  p.campaign.scene.hidden.push('lev')
  const template = saveTemplate(p, checked(p), 'lev', 'Скрытый наблюдатель')
  const library = copy(p.campaign.templates)
  applySample(p, checked(p), { kind: 'templates', id: template }, { target, fields: { x: 0, y: 1 } })
  assert.equal(p.campaign.entities[target].type, 'Техник')
  assert.deepEqual(p.campaign.entities[target].fields, { ...p.campaign.entities.lev.fields, x: 5, y: 3 })
  assert.equal(p.campaign.ui.entities[target].label, 'Застава')
  assert.equal(p.campaign.ui.entities[target].visibility, 'private')
  assert.ok(p.campaign.scene.hidden.includes(target))
  assert.deepEqual(p.campaign.scene.atlas.boards.island.map.pieces, [target])
  assert.deepEqual(p.campaign.scene.map, before)
  assert.deepEqual(p.campaign.templates, library)
  checked(p)
})

test('Unresolved links need a form. Rebuilding the group keeps the root cell and other members off the board', async () => {
  const p = blankProject(await example('lighthouse'), { width: 7, height: 5 })
  const destination = position(p, 4, 3)
  const id = placeChoice(p, checked(p), blankFigure, destination)
  const before = checked(p)
  const sample = mapChoices(p, before, null).find(row => row.kind === 'templates' && row.id === 'ira')
  assert.equal(needsValues(p, before, sample, destination), true)
  assert.throws(() => applySample(p, before, sample, { target: id }), /станция/)
  assert.ok(isBlankEntity(p, id))
  const plan = linkedSamples(p, before, sample, id)
  assert.ok(plan.members.length > 1)
  applyGroup(p, plan)
  assert.deepEqual(p.campaign.scene.map.pieces, [id])
  const result = checked(p)
  assert.equal(result.entities[id].fields.x, 4)
  assert.equal(result.entities[id].fields.y, 3)
  assert.equal(result.entities[id].fields.станция, plan.ids.get('station'))
  assert.deepEqual(p.campaign.scene.participants, [])
})

test('No catalogue action can place a personal item, overwrite a blocked cell or expose a shared piece on another board', async () => {
  const p = await example('lighthouse')
  p.rules.types.Ключ.fields = { ...p.rules.types.Ключ.fields, x: 0, y: 0 }
  p.campaign.ui.entities.key = { ownerField: 'owner' }
  addBoard(p, checked(p), { key: 'island', label: 'Дальний остров', clone: true, pieces: 'all' })
  const board = p.campaign.scene.atlas.boards.island
  board.zones = [{ id: 'trap', label: 'Ограда', logic: { passable: false }, cells: [{ x: 1, y: 0 }] }]
  const before = checked(p)
  const choices = mapChoices(p, before, 'island')
  assert.ok(!choices.some(entry => entry.id === 'key'))
  const hero = choices.find(row => row.kind === 'move' && row.id === 'ira')
  assert.throws(() => placeChoice(copy(p), before, { kind: 'move', id: 'key' }, position(p, 0, 0)), /Личные предметы/)
  assert.throws(() => placeChoice(copy(p), before, hero, position(p, 1, 0)), /Дальний остров/)
  assert.throws(() => placeChoice(copy(p), before, hero, position(p, 1, 0, 'island')), /закрыта/)
  const clean = copy(p)
  assert.equal(placeChoice(p, before, hero, position(p, 3, 0, 'island')), 'ira')
  assert.deepEqual(p.campaign.scene, clean.campaign.scene)
  assert.equal(checked(p).entities.ira.fields.x, 3)
})
