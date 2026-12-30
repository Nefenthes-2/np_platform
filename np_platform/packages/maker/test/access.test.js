import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../../../desktop/inspect.js'
import { createSession } from '../../engine/index.js'
import { groupInstances } from '../../shared/entity-group.js'
import { blankProject, buildProject, decodeProject, encodeProject, upgradePacks } from '../../project/index.js'
import { sample } from '../../project/spec/sample.js'
import { family } from '../checks/entity-library-fixture.mjs'
import { accessName, actionInfo, gmOnly, instanceAccess, patchAccess, restricted, visibilityOptions, writeVisibility } from '../access.js'
import { applyGroup, applySample, createBlank, linkedSamples, saveTemplate } from '../entity-library.js'
import { bindPackManifest, Draft, entityInfo, fieldUI, setHidden, setMembership } from '../model.js'

const base = {
  team: 'Запад', visibility: 'protected', inventoryVisibility: 'private', description: '  Строка\r\n<Сохранить>  ',
}

function inspected(source) {
  const view = inspect(source)
  assert.deepEqual(view.errors, [])
  return view
}

test('AC01 · four author choices, gm compatibility and no implicit rights in the draft', () => {
  assert.deepEqual(visibilityOptions.map(([value]) => value), ['public', 'protected', 'owner', 'private'])
  assert.equal(accessName('gm'), accessName('private'))
  assert.equal(gmOnly('gm'), true)
  assert.equal(gmOnly('private'), true)
  assert.equal(restricted('protected'), true)
  assert.equal(restricted(), false)
  const draft = new Draft(sample())
  assert.equal(draft.edit('No change', s => {
    writeVisibility(s, 'заметка', 'gm', 'Работник')
    writeVisibility(s, 'Передать', undefined)
  }), false)
  assert.equal(draft.dirty, false)
  assert.deepEqual(instanceAccess(undefined, undefined), {})
})

test('AC01 · filling a blank compares effective policies including the default owner-only inventory', () => {
  const choices = [undefined, 'public', 'protected', 'owner', 'private', 'gm']
  for (const a of choices) for (const b of choices) {
    const next = instanceAccess({ visibility: a, inventoryVisibility: b }, { visibility: b, inventoryVisibility: a })
    for (const [field, fallback] of [['visibility', 'public'], ['inventoryVisibility', 'owner']]) {
      const rank = v => choices.indexOf(v === 'gm' ? 'private' : v ?? fallback)
      assert.equal(rank(next[field]), Math.max(rank(a), rank(b)))
    }
  }
  assert.equal(instanceAccess({ visibility: 'gm' }, { visibility: 'private' }).visibility, 'gm')
  assert.deepEqual(instanceAccess(base, { description: 'Ещё', team: 'Запад', visibility: 'public' }), base)
  assert.deepEqual(instanceAccess(base, { description: 'Ещё', team: 'Восток', visibility: 'public' }),
    { ...base, visibility: 'private' })
  const data = patchAccess({ ...base, label: 'Герой' }, { team: undefined, label: 'Другой', visibility: 'owner' })
  assert.deepEqual(data, { label: 'Герой', description: base.description, inventoryVisibility: 'private', visibility: 'owner' })
})

test('AC01 · changing field and action visibility in a layered project does not copy unrelated metadata', () => {
  const p = upgradePacks(sample()).upgraded
  p.packs.push({
    format: 2, id: 'права', version: '1', ui: {
      entities: { ник: base },
      actions: { Идти: { visibility: 'protected', hint: 'У причала' } },
      fields: { Работник: { опыт: { visibility: 'owner', label: 'Знания' } } },
    },
  })
  const before = structuredClone(p)
  bindPackManifest(p, inspected(p).packManifest)
  assert.equal(entityInfo(p, 'ник').team, 'Запад')
  const draft = new Draft(p)
  draft.edit('Изменения', s => {
    writeVisibility(s, 'опыт', 'private', 'Курьер')
    writeVisibility(s, 'Идти', 'owner')
  })
  assert.deepEqual(draft.value.campaign.ui.fields.Курьер.опыт, { visibility: 'private' })
  assert.deepEqual(draft.value.campaign.ui.actions.Идти, { ...before.campaign.ui.actions.Идти, visibility: 'owner' })
  assert.deepEqual(draft.value.packs, before.packs)
  assert.equal(fieldUI(draft.value, 'Курьер', 'опыт').label, 'Знания')
  assert.equal(actionInfo(draft.value, 'Идти').hint, 'У причала')
  const built = buildProject(draft.value)
  assert.deepEqual(actionInfo(draft.value, 'Идти'), built.ui.actions.Идти)
  assert.deepEqual(fieldUI(draft.value, 'Курьер', 'опыт'), built.ui.fields.Курьер.опыт)
  draft.travel(false)
  assert.deepEqual(draft.value, before)
  draft.travel(true)
  draft.edit('Снять поправки', s => {
    writeVisibility(s, 'опыт', undefined, 'Курьер')
    writeVisibility(s, 'Идти', undefined)
  })
  assert.equal(fieldUI(draft.value, 'Курьер', 'опыт').visibility, 'owner')
  assert.equal(actionInfo(draft.value, 'Идти').visibility, 'protected')
  assert.deepEqual(draft.value, before)
})

test('AC01 · saved templates are independent and an instance can override only one property', () => {
  const p = sample()
  Object.assign(p.campaign.ui.entities.вика, base)
  const template = saveTemplate(p, inspected(p), 'вика', 'Почта')
  const row = p.campaign.templates.find(s => s.id === template)
  row.ui.team = 'Восток'
  assert.equal(p.campaign.ui.entities.вика.team, 'Запад')
  applySample(p, inspected(p), { id: template, kind: 'templates' }, {
    id: 'новая', access: { inventoryVisibility: 'protected' },
  })
  const ui = buildProject(decodeProject(encodeProject(p))).ui.entities.новая
  assert.deepEqual(ui, { ...row.ui, label: ui.label, inventoryVisibility: 'protected' })
  assert.equal(row.ui.inventoryVisibility, 'private')
})

test('AC01 · filling a blank preserves its identity, scene hiding and access even with conflicting artwork', () => {
  const p = sample()
  Object.assign(p.campaign.ui.entities.вика, base)
  const target = createBlank(p, 'Моя заготовка')
  const card = p.campaign.ui.entities[target]
  Object.assign(card, { visibility: 'private', description: 'Текст заготовки', icon: 'flag' })
  p.campaign.scene.hidden.push(target)
  const before = structuredClone(p)
  const draft = new Draft(p)
  draft.edit('Заполнить', s => applySample(s, inspected(s), { kind: 'entities', id: 'вика' },
    { target, keepArt: true, access: { team: 'Охрана' } }))
  const build = buildProject(draft.value)
  assert.deepEqual(build.ui.entities[target], {
    ...card, inventoryVisibility: 'private', team: 'Охрана',
  })
  assert.deepEqual(build.scene.hidden, p.campaign.scene.hidden)
  assert.equal(build.script.entities[target].type, 'Курьер')
  draft.travel(false)
  assert.deepEqual(draft.value, before)
})

test('AC01 · a linked group uses the override only for its root and respects all child policies', () => {
  const old = family()
  Object.assign(old.campaign.ui.entities.alpha, base)
  old.campaign.ui.entities.спутник = { visibility: 'gm', inventoryVisibility: 'owner', team: 'Восток' }
  const doc = blankProject(old)
  const target = createBlank(doc, 'Первая')
  doc.campaign.ui.entities[target].team = 'Стража'
  const sample = doc.campaign.templates.find(t => t.id === 'alpha')
  const plan = linkedSamples(doc, inspected(doc), sample, target)
  assert.equal(plan.members.length, 2)
  applyGroup(doc, plan, false, { visibility: 'owner', description: undefined })
  const built = buildProject(decodeProject(encodeProject(doc)))
  assert.equal(built.ui.entities[target].visibility, 'owner')
  assert.equal(built.ui.entities[target].description, undefined)
  assert.equal(built.ui.entities[target].team, 'Стража')
  assert.equal(built.ui.entities[target].inventoryVisibility, 'private')
  assert.equal(built.ui.entities[target].greeting.field, 'имя')
  assert.equal(built.ui.entities[target].portrait, 'face')
  const child = built.ui.entities[plan.ids.get('спутник')]
  assert.equal(child.visibility, 'gm')
  assert.equal(child.team, 'Восток')
  assert.equal(child.inventoryVisibility, 'owner')
  assert.deepEqual(built.templates.find(row => row.id === 'alpha').ui, old.campaign.ui.entities.alpha)
})

test('AC01 · hidden linked templates, a renamed blank and its copies stay invisible after a project round trip', () => {
  const original = family()
  original.campaign.ui.entities.alpha.description = 'Тайна проводника'
  original.campaign.ui.entities.спутник = { description: 'Тайна спутника' }
  setHidden(original.campaign.scene, 'спутник', true)
  const before = structuredClone(original)
  const doc = blankProject(original)
  assert.deepEqual(original, before)
  const target = createBlank(doc, 'Новый проводник')
  const template = doc.campaign.templates.find(t => t.id === 'alpha')
  const plan = linkedSamples(doc, inspected(doc), template, target)
  assert.deepEqual(groupInstances(plan, plan.ids).map(row => [row.id, row.hidden]), [[target, true], ['спутник', true]])
  assert.ok(!Object.hasOwn(doc.campaign.templates.find(t => t.id === 'лодка'), 'hidden'))
  const draft = new Draft(doc)
  draft.edit('Группа', s => applyGroup(s, plan))
  assert.deepEqual(draft.value.campaign.scene.hidden, [target, 'спутник'])
  draft.travel(false)
  assert.deepEqual(draft.value, doc)
  draft.travel(true)
  draft.edit('Снимок и копии', s => {
    const id = saveTemplate(s, inspected(s), target, 'Проводник')
    assert.equal(s.campaign.templates.find(t => t.id === id).hidden, true)
    applySample(s, inspected(s), { kind: 'templates', id }, { id: 'copy' })
    applySample(s, inspected(s), { kind: 'entities', id: target }, { id: 'direct' })
  })
  const build = buildProject(decodeProject(encodeProject(draft.value)))
  assert.deepEqual(build.scene.hidden, [target, 'спутник', 'copy', 'direct'])
  const game = createSession(build)
  const gm = game.view('gm'), guest = game.view('guest')
  for (const id of build.scene.hidden) {
    assert.match(gm.entities[id].description, /Тайна/)
    assert.equal(guest.entities[id], undefined)
  }
  assert.doesNotMatch(JSON.stringify(guest), /Тайна|Новый проводник/)
})

test('AC01 · visible samples never reveal hidden targets and false is opt-in compatible with old templates', () => {
  for (const grouped of [false, true]) for (const hidden of [false, undefined]) {
    const doc = blankProject(family())
    const root = doc.campaign.templates.find(t => t.id === 'alpha')
    if (hidden === undefined) delete root.hidden
    else root.hidden = hidden
    const before = structuredClone(doc.campaign.templates)
    const target = createBlank(doc)
    setHidden(doc.campaign.scene, target, true)
    if (grouped) {
      const plan = linkedSamples(doc, inspected(doc), root, target)
      assert.ok(groupInstances(plan, plan.ids).every(item => !Object.hasOwn(item, 'hidden')))
      applyGroup(doc, plan)
    } else {
      applySample(doc, inspected(doc), { kind: 'templates', id: 'спутник' }, { id: 'спутник' })
      applySample(doc, inspected(doc), { kind: 'templates', id: root.id }, { target })
    }
    applySample(doc, inspected(doc), { kind: 'templates', id: root.id }, { id: 'visible' })
    const saved = saveTemplate(doc, inspected(doc), 'visible', 'Открытый экземпляр')
    const result = buildProject(doc)
    assert.deepEqual(result.scene.hidden, [target])
    assert.deepEqual(result.templates.slice(0, before.length), before)
    assert.ok(!Object.hasOwn(result.templates.find(t => t.id === saved), 'hidden'))
  }
})

test('AC01 · hiding a group cannot silently empty practice or leave a partial instance', () => {
  const doc = blankProject(family())
  const target = createBlank(doc)
  setMembership(doc.campaign.scene, target, true)
  doc.campaign.scene.practice = [target]
  const root = doc.campaign.templates.find(t => t.id === 'alpha')
  const plan = linkedSamples(doc, inspected(doc), root, target)
  const before = structuredClone(doc)
  assert.throws(() => applyGroup(doc, plan), /последний герой тренировки/)
  assert.deepEqual(doc, before)
})

test('AC01 · the default closes an old public inventory and a recreated letter only reaches its owner', () => {
  const p = sample()
  p.campaign.ui.entities['письмо.1'] = { ownerField: 'owner', description: 'Личное письмо' }
  const doc = blankProject(p, { map: true })
  const actor = createBlank(doc)
  doc.campaign.ui.entities[actor].inventoryVisibility = 'public'
  applySample(doc, inspected(doc), { kind: 'templates', id: 'вика' }, { target: actor })
  assert.ok(!Object.hasOwn(doc.campaign.ui.entities[actor], 'inventoryVisibility'))
  setMembership(doc.campaign.scene, actor, true)
  const item = createBlank(doc)
  applySample(doc, inspected(doc), { kind: 'templates', id: 'письмо.1' }, { target: item, relations: { owner: actor } })
  const build = buildProject(decodeProject(encodeProject(doc)))
  assert.equal(build.ui.entities[item].ownerField, 'owner')
  const game = createSession(build)
  const { sessionId, revision } = game.view('gm')
  const assign = game.dispatch('gm', { kind: 'assign', actor, player: 'a', requestId: 1, sessionId, revision })
  assert.equal(assign.ok, true, assign.message)
  assert.equal(game.view('a').entities[item].description, 'Личное письмо')
  assert.equal(game.view('b').entities[item], undefined)
})
