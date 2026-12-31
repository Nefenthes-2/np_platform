import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject, encodeProject, decodeProject } from '../../project/index.js'
import { captureInstances, cloneInstances, copyIssues, freeName, suggestCopies } from '../entity-clones.js'
import { catalogue, copy, entityInfo } from '../model.js'

function capture(source, ids) {
  const inspected = inspect(source)
  assert.deepEqual(inspected.errors, [])
  return captureInstances(source, inspected, source.campaign.scene.map, ids)
}

test('Второй следопыт начинает без вещей, получает новые значения и независимые ссылки', async () => {
  const source = await example('expedition')
  source.campaign.entities.ira.fields.сила = 4
  const bundle = capture(source, ['ira'])
  const initial = copy(source.campaign)
  const mapping = cloneInstances(source, bundle)
  assert.equal(mapping.size, 1)
  const id = mapping.get('ira')
  assert.equal(id, 'ira-2')
  const result = inspect(source)
  assert.deepEqual(result.errors, [])
  const { fields } = result.entities[id]
  assert.equal(fields.сила, 3)
  assert.equal(fields.надето, null)
  assert.deepEqual(fields.вещи, [])
  assert.equal(fields.край, 'world')
  assert.equal(fields.напарник, 'lev')
  assert.ok(!source.campaign.scene.participants.includes(id))
  for (const [key, entity] of Object.entries(initial.entities)) assert.deepEqual(source.campaign.entities[key], entity)
  assert.notEqual(entityInfo(source, id).label, entityInfo(source, 'ira').label)
})

test('У двух новых владельцев свои вещи и ссылки друг на друга, повторы независимы', async () => {
  const source = await example('expedition')
  source.campaign.entities.ira.fields.сила = 4
  const bundle = capture(source, ['lev', 'ira'])
  const before = copy(source.campaign)
  for (const n of [2, 3]) {
    const mapping = cloneInstances(source, bundle, { inventory: true, state: true })
    const actor = mapping.get('ira'), other = mapping.get('lev')
    assert.equal(actor, 'ira-' + n)
    const result = inspect(source)
    assert.deepEqual(result.errors, [])
    const { fields } = result.entities[actor]
    assert.equal(fields.напарник, other)
    assert.equal(result.entities[other].fields.напарник, actor)
    assert.equal(fields.сила, 4)
    assert.equal(fields.надето, mapping.get('sabre'))
    assert.deepEqual(new Set(fields.вещи), new Set([mapping.get('scope'), mapping.get('sabre')]))
    for (const [item, owner] of bundle.items) {
      if (!mapping.has(owner)) continue
      const id = mapping.get(item)
      assert.ok(id)
      assert.equal(result.entities[id].fields.хозяин, mapping.get(owner))
      assert.ok(!source.campaign.scene.map.pieces.includes(id))
      assert.ok(source.campaign.scene.participants.includes(mapping.get(owner)))
      assert.equal(entityInfo(source, id).ownerField, 'хозяин')
    }
    assert.deepEqual(before.scene.practice, source.campaign.scene.practice)
    for (const [key, entity] of Object.entries(before.entities)) assert.deepEqual(source.campaign.entities[key], entity)
  }
  assert.equal(buildProject(decodeProject(encodeProject(source))).id, buildProject(source).id)
})

test('Инвентарь и сохранение личных полей независимы, состояние на момент копирования', async () => {
  const source = await example('expedition')
  source.campaign.entities.ira.fields.сила = 4
  const bundle = capture(source, ['ira'])
  source.campaign.entities.ira.fields.сила = 2
  for (const [inventory, state] of [[true, false], [false, true]]) {
    const mapping = cloneInstances(source, bundle, { inventory, state })
    const actor = mapping.get('ira')
    const result = inspect(source)
    assert.deepEqual(result.errors, [])
    const { fields } = result.entities[actor]
    assert.equal(fields.сила, state ? 4 : 3)
    assert.equal(fields.надето, inventory ? mapping.get('sabre') : null)
    assert.equal(fields.вещи.length, inventory ? 2 : 0)
    assert.equal(result.entities.ira.fields.сила, 2)
  }
})

test('Занятые имена, пересечение ID и отключённые пакеты проверяются до записи', async () => {
  const source = await example('expedition')
  const bundle = capture(source, ['ira', 'lev'])
  const original = copy(source)
  const choices = suggestCopies(source, bundle)
  choices.get('ira').id = choices.get('lev').id
  assert.deepEqual([...copyIssues(source, bundle, { choices }).keys()].sort(), ['ira', 'lev'])
  for (const id of ['lev', '__proto__', '', 'abc\n', 'x'.repeat(257)]) {
    choices.get('ira').id = id
    assert.throws(() => cloneInstances(source, bundle, { choices }), /ID/)
    assert.deepEqual(source, original)
  }
  source.packs ??= []
  source.packs.push({ id: 'later', entities: { 'ira-2': {} } })
  source.pack_settings = { later: { enabled: false } }
  assert.notEqual(suggestCopies(source, bundle).get('ira').id, 'ira-2')
  const taken = new Set(catalogue(source).keys())
  const name = freeName(taken, 'Я'.repeat(253) + '🪶')
  assert.ok(name.length <= 256 && !/[\ud800-\udbff]$/u.test(name.slice(0, -2)))
})

test('Циклические связи, скрытость и ручной выбор имени не меняют исходники', async () => {
  const source = await example('expedition')
  const { campaign } = source
  campaign.entities.ira.relations.напарник = 'ira'
  campaign.scene.practice = ['lev']
  campaign.scene.hidden = [...new Set([...(campaign.scene.hidden || []), 'ira'])]
  const bundle = capture(source, ['ira'])
  const choices = suggestCopies(source, bundle)
  choices.set('ira', { id: 'toString', label: 'Другая вахта' })
  const result = cloneInstances(source, bundle, { choices, members: true, state: true })
  const id = result.get('ira')
  assert.equal(id, 'toString')
  assert.ok(campaign.scene.participants.includes(id))
  assert.ok(campaign.scene.hidden.includes(id))
  assert.ok(!campaign.scene.practice.includes(id))
  assert.equal(entityInfo(source, id).label, 'Другая вахта')
  assert.equal(campaign.entities[id].relations.напарник, id)
  assert.equal(campaign.entities.ira.relations.напарник, 'ira')
  assert.deepEqual(inspect(source).errors, [])
})

test('Копия копии продолжает ряд, самодостаточные номера оригинала остаются частью имени', () => {
  const keys = new Set(['brigade-19', 'Ира', 'Ира 2', 'Ира 3'])
  assert.equal(freeName(keys, 'brigade-19'), 'brigade-19-2')
  assert.equal(freeName(keys, 'brigade-19-2'), 'brigade-19-3')
  assert.equal(freeName(keys, 'Ира 2', ' '), 'Ира 4')
})
test('Одна вещь в каталоге сохраняет действующего владельца без второго героя', async () => {
  const source = await example('expedition')
  const bundle = capture(source, ['sabre'])
  const owner = source.campaign.entities.sabre.relations.хозяин
  const mapping = cloneInstances(source, bundle, { state: true })
  assert.equal(mapping.size, 1)
  assert.equal(source.campaign.entities['sabre-2'].relations.хозяин, owner)
  assert.equal(source.campaign.entities.sabre.relations.хозяин, owner)
  assert.deepEqual(inspect(source).errors, [])
})

test('У отдельной копии ручная ссылка на оригинал и новый владелец вещей', async () => {
  const source = await example('expedition')
  const bundle = capture(source, ['ira'])
  const entity = copy(source.campaign.entities.ira)
  entity.relations.напарник = 'ira'
  entity.fields.сила = 5
  const edited = new Map([['ira', { entity }]])
  const mapping = cloneInstances(source, bundle, { inventory: true, edited })
  const id = mapping.get('ira')
  const result = inspect(source)
  assert.deepEqual(result.errors, [])
  assert.equal(result.entities[id].fields.сила, 5)
  assert.equal(result.entities[id].fields.напарник, 'ira')
  assert.equal(result.entities[id].fields.надето, mapping.get('sabre'))
  assert.equal(result.entities[mapping.get('sabre')].fields.хозяин, id)
  assert.deepEqual(source.campaign.entities.ira, bundle.rows.get('ira').entity)
})
