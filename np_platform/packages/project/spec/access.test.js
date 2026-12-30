import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  blankProject, buildProject, decodeEntity, decodePack, decodeProject, encodeEntity, encodePack, encodeProject,
  importEntity, readProject, upgradePacks, validatePack, writeProject,
} from '../index.js'
import { makePack } from '../src/make-pack.js'
import { folder, sample } from './sample.js'

const policy = {
  visibility: 'protected', team: 'Запад 1', inventoryVisibility: 'private',
  description: '  На пристани\r\n<Карта> & «Сохранить»  ',
}

function courier() {
  const doc = sample()
  const { ui } = doc.campaign
  Object.assign(ui.entities.вика, policy)
  ui.entities['письмо.1'] = { ownerField: 'owner', visibility: 'owner', description: 'Печать' }
  ui.fields.Работник.опыт = { visibility: 'protected' }
  ui.actions.Передать.visibility = 'private'
  return doc
}

test('AC01 · existing gm, missing inventory policy and archived IDs are not rewritten', () => {
  const old = sample()
  const digest = bytes => createHash('sha256').update(bytes).digest('hex')
  assert.equal(buildProject(old).id, '787e75d67c4b6eeda4ec2c138c8a4bce8cfebd8b249a987f4e3bd510bd2313a0')
  assert.equal(digest(encodeProject(old)), 'e48fbc7be9981fd3d8456b3f5d3b45b2a9374b059d62fa7d87c40f43a1b1928d')
  assert.equal(digest(encodeEntity(old, 'вика')), 'ea7984600c4d8d2d3ddf10341ddd4f22ef66b368be72d503baae79130dc939c0')
  old.campaign.ui.actions.Идти.visibility = 'gm'
  const built = buildProject(decodeProject(encodeProject(old)))
  assert.equal(built.id, 'd7dbfa6b3e3db65dcd23e9fb8486e88c7f6d3bd375026c4aaf1eec4c7bfff913')
  assert.equal(built.ui.fields.Курьер.заметка.visibility, 'gm')
  assert.equal(built.ui.actions.Идти.visibility, 'gm')
  assert.deepEqual(built.ui.entities.вика, { label: 'Вика', portrait: 'аватар' })
})

test('AC01 · policies apply independently to the card, inventory, inherited fields and named actions', () => {
  const ids = new Set()
  for (const mode of ['public', 'protected', 'owner', 'private', 'gm']) {
    const doc = courier()
    const { ui } = doc.campaign
    ui.entities.вика.visibility = ui.entities.вика.inventoryVisibility = mode
    ui.actions.Идти.visibility = ui.fields.Работник.опыт.visibility = mode
    const original = structuredClone(doc)
    const result = decodeProject(encodeProject(doc))
    const built = buildProject(result)
    ids.add(built.id)
    assert.deepEqual(doc, original)
    assert.deepEqual(result, original)
    assert.deepEqual(built.ui.entities, ui.entities)
    assert.equal(built.ui.fields.Курьер.опыт.visibility, mode)
    assert.equal(built.ui.fields.Курьер.заметка.visibility, 'gm')
    assert.deepEqual(built.ui.actions, ui.actions)
    assert.equal(built.script.entities.вика.description, undefined)
  }
  assert.equal(ids.size, 5)
})

test('AC01 · card limits and invalid policies report the exact property', () => {
  const doc = courier()
  const card = doc.campaign.ui.entities.вика
  card.description = 'ю'.repeat(2000)
  card.team = 'Я'.repeat(80)
  assert.deepEqual(buildProject(doc).ui.entities.вика, card)
  for (const [field, values, code] of [
    ['visibility', ['team', 'Protected', '', null, true], 'VISIBILITY'],
    ['inventoryVisibility', [false, 'all', ' owner', null], 'VISIBILITY'],
    ['description', [true, null, [], 'ю'.repeat(2001)], 'TEXT'],
    ['team', [false, '', '  ', ' Восток', 'Восток\t', 'a\0b', 'я'.repeat(81)], 'TEXT'],
  ]) for (const bad of values) {
    const next = structuredClone(doc)
    next.campaign.ui.entities.вика[field] = bad
    assert.throws(() => buildProject(next), { code, path: 'campaign.ui.entities.вика.' + field })
  }
  for (const [group, path] of [['actions', 'actions.Передать'], ['fields', 'fields.Работник.опыт']]) {
    for (const field of ['visibility', 'inventoryVisibility', 'team', 'description']) {
      const ui = courier()
      const target = group === 'actions' ? ui.campaign.ui.actions.Передать : ui.campaign.ui.fields.Работник.опыт
      target[field] = 'other'
      assert.throws(() => buildProject(ui), {
        code: field === 'visibility' ? 'VISIBILITY' : 'KEY', path: 'campaign.ui.' + path + '.' + field,
      })
    }
  }
})

test('AC01 · copy into a blank campaign, save a draft and reopen templates with their own UI', async t => {
  const original = courier()
  const doc = blankProject(original)
  const dir = await folder(t)
  await writeProject(dir, doc)
  const opened = await readProject(dir)
  assert.deepEqual(opened, doc)
  const built = buildProject(decodeProject(encodeProject(opened)))
  const byId = Object.fromEntries(built.templates.map(sample => [sample.id, sample]))
  assert.deepEqual(byId.вика.ui, original.campaign.ui.entities.вика)
  assert.deepEqual(byId['письмо.1'].ui, original.campaign.ui.entities['письмо.1'])
  assert.deepEqual(built.ui.entities, {})
  assert.equal(built.ui.actions.Передать.visibility, 'private')
  assert.equal(built.ui.fields.Курьер.опыт.visibility, 'protected')
  const i = opened.campaign.templates.findIndex(row => row.id === 'вика')
  opened.campaign.templates[i].ui.team = ' Запад'
  assert.throws(() => buildProject(opened), { code: 'TEXT', path: 'campaign.templates[' + i + '].ui.team' })
})

test('AC01 · .npent carries the authored card settings without a player assignment or owner binding', () => {
  const doc = courier()
  const template = decodeEntity(encodeEntity(doc, 'вика'))
  const next = importEntity(doc, template, { id: 'смена' })
  for (const [key, value] of Object.entries(policy)) {
    assert.equal(template[key], value)
    assert.equal(buildProject(next).ui.entities.смена[key], value)
  }
  assert.deepEqual(next.campaign.scene, doc.campaign.scene)
  const letter = decodeEntity(encodeEntity(doc, 'письмо.1'))
  assert.equal(letter.ownerField, undefined)
  assert.equal(letter.visibility, 'owner')
  assert.throws(() => importEntity(doc, { ...template, visibility: 'group' }, { id: 'смена' }),
    { code: 'VISIBILITY', path: 'template.visibility' })
})

test('AC01 · independent pack properties, inheritance, local overrides and portable exports', () => {
  const doc = upgradePacks(sample()).upgraded
  const pack = { id: 'доступ', format: 2, version: '1', ui: {
    entities: { вика: policy }, fields: { Работник: { опыт: { visibility: 'protected' } } },
    actions: { Идти: { visibility: 'private' } },
  } }
  doc.packs.push(decodePack(encodePack(pack)))
  doc.campaign.ui.entities.вика.visibility = 'owner'
  doc.campaign.ui.fields.Курьер.опыт = { compact: false }
  const built = buildProject(doc)
  assert.deepEqual(built.ui.entities.вика, { ...policy, ...doc.campaign.ui.entities.вика })
  assert.deepEqual(built.ui.fields.Курьер.опыт, { visibility: 'protected', compact: false })
  assert.equal(built.ui.actions.Идти.visibility, 'private')
  const selected = makePack(doc, { id: 'смена', version: '2', selection: { entities: ['вика'], types: ['Курьер'] } })
  const { ui } = decodePack(encodePack(selected))
  assert.deepEqual(ui.entities.вика, built.ui.entities.вика)
  assert.deepEqual(ui.fields.Курьер, built.ui.fields.Курьер)
  assert.deepEqual(ui.actions.Идти, built.ui.actions.Идти)
  assert.deepEqual(decodeProject(encodeProject(doc)), doc)
  delete doc.campaign.ui.entities.вика.visibility
  assert.equal(buildProject(doc).ui.entities.вика.visibility, 'protected')
  doc.pack_settings = { доступ: { enabled: false } }
  assert.equal(buildProject(doc).ui.entities.вика.visibility, undefined)
})

test('AC01 · standalone and shadowed access patches are checked before merging', () => {
  const doc = upgradePacks(courier()).upgraded
  const pack = { format: 2, id: 'ошибка', version: '1', ui: { entities: { вика: { visibility: 'hidden' } } } }
  doc.packs.push(pack)
  assert.throws(() => validatePack(pack), { code: 'VISIBILITY', path: 'pack.ui.entities.вика.visibility' })
  assert.throws(() => buildProject(doc), { code: 'VISIBILITY', path: 'packs[1].ui.entities.вика.visibility' })
  pack.ui = { fields: { Работник: { опыт: { visibility: 'all' } } } }
  assert.throws(() => encodePack(pack), { code: 'VISIBILITY', path: 'pack.ui.fields.Работник.опыт.visibility' })
  pack.ui = { actions: { Передать: { team: 'Восток' } } }
  assert.throws(() => validatePack(pack), { code: 'KEY', path: 'pack.ui.actions.Передать.team' })
})
