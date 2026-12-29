import assert from 'node:assert/strict'
import test from 'node:test'
import { inspect } from '../../../desktop/inspect.js'
import { example } from '../../../desktop/examples.js'
import { blankProject, buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { groupInstances, planEntityGroup } from '../../shared/entity-group.js'
import { family, watch } from '../checks/entity-library-fixture.mjs'
import { copy, Draft, newProject, removeEntity, setMembership } from '../model.js'
import { resourceRows } from '../resources.js'
import { ResourceDraft, resourceAPI } from '../asset-registry.js'
import {
  applyGroup, applySample, createBlank, entityChoices, initialLink, isBlankEntity, isBlankType, linkedSamples, linkTargets,
  nextEntityId, removeTemplate, renameBlank, renameTemplate, saveTemplate, selfLink,
} from '../entity-library.js'

function inspected(p) {
  const result = inspect(p)
  assert.deepEqual(result.errors, [])
  return result
}

test('Older documents stay unchanged until creating a blank. One undo removes the type too', () => {
  const original = newProject('Новый мир')
  const before = buildProject(original)
  const draft = new Draft(original)
  assert.deepEqual(entityChoices(draft.value, inspected(draft.value)).types, [])
  assert.equal(draft.dirty, false)
  assert.equal('templates' in before, false)
  assert.throws(() => draft.edit('Ошибка', s => createBlank(s, '  ')), /имя/)
  assert.equal(draft.past.length, 0)
  draft.edit('Первая', s => assert.equal(createBlank(s), 'empty_0'))
  assert.deepEqual(draft.value.rules.types, { NPBlank: { fields: {} } })
  assert.deepEqual(draft.value.campaign.entities, { empty_0: { type: 'NPBlank' } })
  assert.deepEqual(draft.value.campaign.ui.entities.empty_0, { label: 'empty_0' })
  assert.deepEqual(draft.value.campaign.scene, original.campaign.scene)
  assert.deepEqual(inspected(draft.value).entities.empty_0.fields, {})
  draft.edit('Вторая', s => assert.equal(createBlank(s), 'empty_1'))
  draft.edit('Имя', s => renameBlank(s, 'empty_0', ' Фонарь '))
  assert.equal(draft.value.campaign.ui.entities.empty_0.label, 'Фонарь')
  assert.equal(nextEntityId(draft.value), 'empty_2')
  assert.equal(Object.keys(draft.value.rules.types).length, 1)
  for (let i = 0; i < 3; i++) draft.travel()
  assert.equal(draft.dirty, false)
  assert.deepEqual(draft.value, original)
  assert.equal(buildProject(draft.value).id, before.id)
  for (let i = 0; i < 3; i++) draft.travel(true)
  assert.equal(draft.value.campaign.ui.entities.empty_0.label, 'Фонарь')
})

test('Collisions account for authored rules, campaign, disabled packages, entity IDs and concrete NPBlank types', () => {
  const p = newProject()
  p.pack_format = 2
  p.rules.types.NPBlank = { fields: { цена: 4 } }
  p.rules.enums = { NPBlank_1: ['А', 'Б'] }
  p.rules.entities = { empty_0: { type: 'NPBlank' } }
  p.campaign.rules = { types: { NPBlank_2: { fields: { имя: 'А' } } } }
  p.packs = [{ format: 2, id: 'later', version: '1', rules: { types: { NPBlank_3: { fields: {} } } },
    entities: { empty_1: { type: 'NPBlank_3' } } }]
  p.pack_settings = { later: { enabled: false } }
  const packages = copy(p.packs)
  assert.equal(createBlank(p), 'empty_2')
  assert.equal(p.campaign.entities.empty_2.type, 'NPBlank_4')
  assert.deepEqual(p.rules.types.NPBlank, { fields: { цена: 4 } })
  assert.ok(isBlankEntity(p, 'empty_2'))
  assert.ok(!isBlankType(p, 'NPBlank') && !isBlankEntity(p, 'empty_0'))
  assert.ok(entityChoices(p, inspected(p)).types.some(t => t.id === 'NPBlank'))
  assert.deepEqual(p.packs, packages)
  p.pack_settings.later.enabled = true
  assert.ok(inspected(p).entities.empty_1)
  assert.throws(() => applySample(p, inspected(p), { kind: 'types', id: 'NPBlank' },
    { target: 'empty_0' }), /пустую сущность/)
})

test('Effective samples use the final Project composition including dynamic priorities, disabled and skipped packs', async () => {
  const p = await watch()
  const check = inspected(p)
  const before = buildProject(p)
  const all = entityChoices(p, check)
  assert.deepEqual(all.entities.map(e => e.id), Object.keys(before.script.entities))
  assert.ok(!all.types.some(t => ['Disabled', 'Объект'].includes(t.id)))
  assert.ok(check.packManifest.find(p => p.id === 'crew.extra').skipped)
  assert.ok(!all.entities.some(e => ['new.ira', 'hidden'].includes(e.id)))
  const original = all.entities.find(e => e.id === 'original')
  assert.equal(original.origin, 'Правила')
  assert.equal(all.entities.find(e => e.id === 'ira').origin, 'Кампания')
  for (const id of ['sailor', 'old', 'ira', 'original']) {
    const active = all.entities.find(row => row.id === id)
    assert.deepEqual(active.entity, before.script.entities[id])
    assert.deepEqual(active.ui, before.ui.entities[id])
    applySample(p, inspected(p), active, { id: 'copy_' + id })
    assert.deepEqual(p.campaign.entities['copy_' + id], before.script.entities[id])
  }
  assert.equal(p.campaign.ui.entities.copy_sailor.icon, 'shield')
  assert.equal(p.campaign.ui.entities.copy_sailor.portrait, 'face')
  assert.equal(p.campaign.entities.copy_old.fields.подготовка, 4)
  assert.equal('лимит' in p.campaign.entities.copy_ira.fields, false)
  assert.throws(() => applySample(p, inspected(p), { kind: 'entities', id: 'new.ira' }, { id: 'hidden2' }), /недоступен/)
  assert.throws(() => applySample(p, inspected(p), original, { id: 'hidden' }), /используется/)
  assert.equal(entityChoices(p, { ...check, packManifest: undefined }).ready, false)
  assert.deepEqual(entityChoices(p, { ...check, errors: [{ code: 'TYPE' }] }).entities, [])
  const template = saveTemplate(p, inspected(p), 'sailor', 'Из пакетов')
  p.pack_settings['crew.extra'] = { priority: 12 }
  const now = entityChoices(p, inspected(p))
  assert.ok(now.entities.some(row => row.id === 'new.ira'))
  assert.deepEqual(now.templates.find(t => t.id === template).entity, before.script.entities.sailor)
  const round = decodeProject(encodeProject(p))
  assert.deepEqual(round.campaign.templates, p.campaign.templates)
  assert.deepEqual(buildProject(round).templates, p.campaign.templates)
})

test('Self references survive two copies, strings and inherited fields keep their semantics, renaming and deletion only affect templates', () => {
  const p = family()
  const original = copy(p.campaign.entities.alpha)
  const id = saveTemplate(p, inspected(p), 'alpha', 'Старший')
  const snapshot = copy(p.campaign.templates[0])
  assert.equal(snapshot.entity.relations.главный, id)
  assert.deepEqual(snapshot.entity.relations.отряд, ['спутник', id, 'спутник'])
  assert.equal(snapshot.entity.fields.имя, 'alpha')
  assert.deepEqual(snapshot.ui, p.campaign.ui.entities.alpha)
  assert.ok(!inspected(p).entities[id])
  p.campaign.entities.alpha.fields.опыт = 5
  assert.deepEqual(p.campaign.templates[0], snapshot)
  removeEntity(p, 'alpha', 'campaign')
  assert.deepEqual(resourceRows(p).find(row => row.id === 'face').uses, ['Шаблон сущности · Старший'])
  renameTemplate(p, id, 'Проводник')
  const empty = createBlank(p, 'Новый проводник')
  p.campaign.scene.hidden.push(empty)
  const scene = copy(p.campaign.scene)
  const draft = new Draft(p)
  const i = inspected(p)
  const sample = entityChoices(p, i).templates[0]
  assert.equal(initialLink(sample, 'главный'), selfLink)
  assert.deepEqual(linkTargets(p, i, sample, 'главный', empty), [selfLink, 'спутник'])
  draft.edit('Назначить', s => applySample(s, i, sample, { target: empty }))
  const result = draft.value
  const expected = copy(original)
  expected.relations.главный = empty
  expected.relations.отряд[1] = empty
  expected.relations.друзья[0] = empty
  assert.deepEqual(result.campaign.entities[empty], expected)
  assert.deepEqual(result.campaign.ui.entities[empty], { ...snapshot.ui, label: 'Новый проводник' })
  assert.equal(inspected(result).entities[empty].fields.максимум, 5)
  assert.deepEqual(result.campaign.scene, scene)
  draft.travel()
  assert.deepEqual(draft.value, p)
  draft.travel(true)
  draft.edit('Второй', s => applySample(s, inspected(s), sample, { id: 'next', fields: { опыт: 7 } }))
  assert.equal(draft.value.campaign.ui.entities.next.label, 'Проводник')
  assert.equal(draft.value.campaign.entities.next.relations.главный, 'next')
  assert.equal(draft.value.campaign.entities[empty].fields.опыт, 4)
  const entities = copy(draft.value.campaign.entities)
  draft.edit('Удалить', s => removeTemplate(s, id))
  assert.ok(!('templates' in draft.value.campaign))
  assert.deepEqual(draft.value.campaign.entities, entities)
  assert.deepEqual(draft.value.assets, p.assets)
  inspected(draft.value)
  draft.travel()
  assert.equal(draft.value.campaign.templates[0].label, 'Проводник')
})

test('Inherited required fields, unresolved links, mismatched types and Set duplicates fail before any mutation', () => {
  const p = family()
  const target = createBlank(p)
  const id = saveTemplate(p, inspected(p), 'alpha', 'Старший')
  const template = p.campaign.templates[0]
  template.entity.relations.главный = 'потерян'
  const type = { kind: 'types', id: 'Гид' }
  const i = inspected(p)
  const immutable = copy(p)
  const fields = { имя: 'Мира', опыт: 5 }
  assert.throws(() => applySample(p, i, type, { target }), /поле/)
  assert.throws(() => applySample(p, i, type, { target, fields }), /связь/)
  assert.throws(() => applySample(p, i, type, { target, fields, relations: { главный: 'лодка' } }), /лодка/)
  assert.throws(() => applySample(p, i, type, { target, fields: { ...fields, максимум: 4 } }), /максимум/)
  assert.throws(() => applySample(p, i, type, { target, fields, relations: { главный: selfLink, друзья: ['alpha', 'alpha'] } }), /повторов/)
  const sample = { kind: 'templates', id }
  assert.throws(() => applySample(p, i, sample, { target }), /потерян/)
  assert.deepEqual(p, immutable)
  applySample(p, i, sample, { target, relations: { главный: 'спутник' } })
  assert.equal(inspected(p).entities[target].fields.главный, 'спутник')
  assert.equal(template.entity.relations.главный, 'потерян')
  applySample(p, inspected(p), type, { id: 'other', fields, relations: { главный: selfLink } })
  assert.equal(inspected(p).entities.other.fields.главный, 'other')
})

test('A private item keeps its owner rule, cannot replace a participant and offers only compatible participants', async () => {
  const source = await example('expedition')
  const target = createBlank(source)
  const template = saveTemplate(source, inspected(source), 'sabre', 'Запасная сабля')
  const sample = entityChoices(source, inspected(source)).templates.find(s => s.id === template)
  const scene = copy(source.campaign.scene)
  source.campaign.scene.participants.push(target)
  assert.throws(() => applySample(source, inspected(source), sample, { target }), /В составе участников/)
  source.campaign.scene.participants.pop()
  const check = inspected(source)
  assert.deepEqual(linkTargets(source, check, sample, 'хозяин', target), ['ira', 'lev'])
  assert.throws(() => applySample(source, check, sample, { target, relations: { хозяин: 'ranger' } }), /ranger/)
  applySample(source, check, sample, { target, relations: { хозяин: 'lev' } })
  const result = buildProject(source)
  assert.equal(result.ui.entities[target].ownerField, 'хозяин')
  assert.equal(result.script.entities[target].relations.хозяин, 'lev')
  assert.equal(result.script.entities.sabre.relations.хозяин, 'ira')
  assert.deepEqual(source.campaign.scene, scene)
})

test('Expedition can be rebuilt in two stages without assigning a party or changing inventory implicitly', async () => {
  const p = blankProject(await example('expedition'), { map: true })
  const initial = inspected(p)
  const root = entityChoices(p, initial).templates.find(s => s.id === 'ira')
  const plan = linkedSamples(p, initial, root)
  applyGroup(p, plan)
  assert.deepEqual(p.campaign.scene.participants, [])
  assert.deepEqual(p.campaign.entities.ira.relations.вещи, [])
  const first = inspected(p)
  const weapon = entityChoices(p, first).templates.find(s => s.id === 'sabre')
  assert.deepEqual(linkTargets(p, first, weapon, 'хозяин'), [])
  assert.throws(() => applySample(p, first, weapon, { id: 'sabre' }), /хозяин/)
  for (const id of ['ira', 'lev']) setMembership(p.campaign.scene, id, true)
  for (const id of plan.privateItems) applySample(p, inspected(p), { kind: 'templates', id }, { id })
  const build = buildProject(p)
  assert.equal(Object.keys(build.script.entities).length, 16)
  assert.equal(build.script.entities.sabre.relations.хозяин, 'ira')
  assert.equal(build.script.entities.shield.relations.хозяин, 'lev')
  assert.deepEqual(build.script.entities.ira.relations.вещи, [])
  assert.deepEqual(build.scene.map.pieces, [])
  assert.equal(buildProject(decodeProject(encodeProject(p))).id, build.id)
})

test('The blank project bridge sees real media from both layers without sharing registry descriptors with the next draft', async () => {
  const p = await watch()
  const draft = await ResourceDraft.open(p)
  const registry = () => draft.registry
  assert.equal(resourceAPI({}, registry).blankProject, undefined)
  const api = resourceAPI({ blankProject: raw => {
    assert.deepEqual(raw, p)
    const blank = newProject()
    blank.assets.face = raw.packs[0].assets['face.spare']
    return blank
  } }, registry)
  const source = await api.blankProject(draft.value)
  assert.deepEqual(source.assets.face, p.packs[0].assets['face.spare'])
  const next = await ResourceDraft.open(source, false)
  draft.registry.close()
  assert.ok(next.dirty)
  assert.ok(!next.value.assets.face.data)
  assert.deepEqual(next.document(), source)
  next.registry.close()
})

test('Connected templates produce complete cycles with a stable placeholder, no placement and independent undo', async () => {
  for (const [key, full, minimum] of [
    ['arena', 3, 3], ['outpost', 6, 4], ['tidegate', 3, 3], ['expedition', 12, 8],
  ]) {
    const source = blankProject(await example(key), { map: true, width: 9, height: 7 })
    const target = createBlank(source, 'Новая героиня')
    const before = copy(source)
    const i = inspected(source)
    const sample = entityChoices(source, i).templates.find(row => row.id === 'ira')
    const compact = linkedSamples(source, i, sample, target, true)
    const whole = linkedSamples(source, i, sample, target)
    assert.equal(compact.members.length, minimum)
    assert.equal(whole.members.length, full)
    assert.deepEqual(whole.missing, [])
    assert.deepEqual(whole.privateItems.sort(), key === 'expedition' ? ['glass', 'sabre', 'scope', 'shield'] : [])
    assert.deepEqual(source, before)
    for (const plan of [compact, whole]) {
      const draft = new Draft(source)
      draft.edit('Все связи', s => applyGroup(s, plan))
      const build = buildProject(draft.value)
      assert.equal(Object.keys(build.script.entities).length, plan.members.length)
      assert.equal(build.ui.entities[target].label, 'Новая героиня')
      assert.equal(build.script.entities[target].type, sample.entity.type)
      assert.ok(!build.script.entities.ira)
      assert.deepEqual(draft.value.campaign.scene, source.campaign.scene)
      assert.deepEqual(draft.value.campaign.templates, source.campaign.templates)
      const relations = Object.values(build.script.entities).flatMap(e => Object.values(e.relations ?? {})).flat()
      assert.ok(relations.includes(target))
      assert.ok(!relations.includes('ira'))
      draft.travel()
      assert.deepEqual(draft.value, before)
      draft.travel(true)
      assert.equal(buildProject(draft.value).id, build.id)
    }
  }
})

test('Group planning retains existing actors and explicit List repeats, handles missing mandatory targets and never mutates the library', () => {
  const p = blankProject(family())
  const i = inspected(p)
  const templates = copy(p.campaign.templates)
  const sample = entityChoices(p, i).templates.find(row => row.id === 'alpha')
  const plan = linkedSamples(p, i, sample)
  assert.deepEqual(plan.members.map(r => r.id), ['alpha', 'спутник'])
  assert.throws(() => groupInstances(plan, new Map()), /ID/)
  assert.throws(() => groupInstances(plan, new Map([['alpha', 'same'], ['спутник', 'same']])), /ID/)
  const [first] = groupInstances(plan, new Map([['alpha', 'lead'], ['спутник', 'other']]))
  assert.deepEqual(first.entity.relations.отряд, ['other', 'lead', 'other'])
  assert.equal(first.entity.fields.имя, 'alpha')
  first.entity.statuses.Укрытие.stacks = 3
  first.ui.greeting.range = 1
  assert.deepEqual(p.campaign.templates, templates)

  const existing = { type: 'Спутник', fields: { имя: 'Марен', опыт: 9 } }
  p.campaign.entities.спутник = copy(existing)
  const reuse = linkedSamples(p, inspected(p), sample)
  assert.deepEqual(reuse.existing, ['спутник'])
  assert.deepEqual(reuse.members.map(row => row.id), ['alpha'])
  applyGroup(p, reuse)
  assert.deepEqual(p.campaign.entities.спутник, existing)
  assert.deepEqual(p.campaign.entities.alpha.relations.отряд, ['спутник', 'alpha', 'спутник'])
  const prior = copy(p)
  assert.throws(() => applyGroup(p, reuse), /уже занят/)
  assert.deepEqual(p, prior)

  const broken = copy(templates)
  delete broken.find(row => row.id === 'alpha').entity.relations.главный
  const missing = planEntityGroup({ templates: broken, root: 'alpha', schema: i.schema })
  assert.deepEqual(missing.missing, [{ id: 'alpha', field: 'главный', target: null }])
  assert.throws(() => groupInstances(missing, new Map()), /обязательные/)
})

test('Generated IDs do not accidentally fill a missing template link with a placeholder of the wrong type', () => {
  const p = family()
  saveTemplate(p, inspected(p), 'alpha', 'Проводник')
  const template = p.campaign.templates[0]
  template.entity.relations.главный = 'empty_0'
  template.entity.relations.друзья = ['template_1']
  assert.equal(createBlank(p), 'empty_1')
  assert.equal(saveTemplate(p, inspected(p), 'спутник', 'Новый спутник'), 'template_2')
  inspected(p)
})

test('A source icon can replace a former portrait. Preserving art leaves the template greeting in place', () => {
  for (const keepArt of [false, true]) {
    const p = family()
    const target = createBlank(p, 'Своя подпись')
    delete p.campaign.ui.entities.alpha.portrait
    p.campaign.ui.entities[target].portrait = 'face'
    applySample(p, inspected(p), { id: 'alpha', kind: 'entities' }, { target, keepArt })
    const info = buildProject(p).ui.entities[target]
    assert.deepEqual(info, { label: 'Своя подпись', greeting: { field: 'имя', range: 3 },
      ...(keepArt ? { portrait: 'face' } : { icon: 'leaf' }) })
  }
})
