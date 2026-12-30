import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectPacks } from '../../../desktop/pack-inspector.js'
import { buildProject, decodePack, encodePack, upgradePacks } from '../../project/index.js'
import { makePack } from '../../project/src/make-pack.js'
import { sample } from '../../project/spec/sample.js'
import { externalOwners, inventoryLinks } from '../export-access.js'

const item = 'письмо.1'
const choose = (source, entities) => decodePack(encodePack(makePack(source, {
  id: 'почта', version: '1', selection: { entities },
})))

test('A selection follows the inspected owner and skips disabled and conflicting layers', () => {
  const doc = upgradePacks(sample()).upgraded
  delete doc.campaign.entities[item]
  doc.packs.push({
    format: 2, id: 'письма', version: '1', priority: 10,
    entities: { [item]: { type: 'Письмо', relations: { owner: 'вика' } } },
    ui: { entities: { [item]: { ownerField: 'owner' }, вика: { inventoryVisibility: 'private' } } },
  }, {
    format: 2, id: 'замена', version: '1', priority: 1, conflict_policy: 'atomic',
    entities: { [item]: { relations: { owner: 'ник' } } },
  }, {
    format: 2, id: 'позже', version: '1', priority: 20,
    entities: { [item]: { relations: { owner: 'ник' } } },
  })
  doc.pack_settings = { позже: { enabled: false } }
  const original = structuredClone(doc)
  const { report, errors } = inspectPacks(doc)
  assert.deepEqual(errors, [])
  assert.ok(report.layers.find(l => l.id === 'замена').skipped)
  assert.deepEqual([...inventoryLinks(doc, report)], [[item, { field: 'owner', owner: 'вика' }]])
  const single = choose(doc, [item])
  assert.deepEqual([...externalOwners(single)], [[item, 'вика']])
  assert.deepEqual([...externalOwners(choose(doc, [item, 'ник']))], [[item, 'вика']])
  const both = choose(doc, [item, 'вика'])
  assert.deepEqual([...externalOwners(both)], [])
  assert.equal(both.ui.entities.вика.inventoryVisibility, 'private')
  assert.deepEqual(doc, original)
  doc.campaign.entities[item] = { relations: { owner: 'ник' } }
  assert.deepEqual(inventoryLinks(doc, inspectPacks(doc).report).get(item), { field: 'owner', owner: 'ник' })
})

test('Only an actual inventory binding to an external object requires a pack warning', () => {
  const doc = upgradePacks(sample()).upgraded
  assert.deepEqual([...externalOwners(choose(doc, [item]))], [])
  doc.campaign.ui.entities[item] = { ownerField: 'owner' }
  doc.rules.types.Письмо.relations.owner = 'Курьер?'
  doc.campaign.entities[item].relations.owner = null
  assert.deepEqual([...inventoryLinks(doc, inspectPacks(doc).report)], [])
  assert.deepEqual([...externalOwners(choose(doc, [item]))], [])
  assert.deepEqual([...externalOwners(choose(doc, ['вика']))], [])
  doc.campaign.entities[item].relations.owner = 'вика'
  doc.campaign.entities['письмо.2'] = { type: 'Письмо', relations: { owner: 'вика' } }
  doc.campaign.ui.entities['письмо.2'] = { ownerField: 'owner' }
  const pack = choose(doc, [item, 'письмо.2'])
  assert.deepEqual([...externalOwners(pack)], [[item, 'вика'], ['письмо.2', 'вика']])
  const template = makePack(doc, { id: 'набор', version: '1', selection: { types: ['Письмо'] } })
  assert.deepEqual([...externalOwners(template)], [])
  assert.ok(buildProject(doc).ui.entities[item].ownerField)
})

test('A campaign may mark a package item as personal, or a selected board may carry the policy', () => {
  const doc = upgradePacks(sample()).upgraded
  doc.campaign.ui.entities.вика.inventoryVisibility = 'private'
  doc.campaign.ui.entities[item] = { ownerField: 'owner' }
  const raw = { format: 2, id: 'письма', version: '1', entities: { [item]: doc.campaign.entities[item] } }
  delete doc.campaign.entities[item]
  doc.packs.push(raw)
  const { report, errors } = inspectPacks(doc)
  assert.deepEqual(errors, [])
  assert.deepEqual([...externalOwners(raw, doc, report)], [[item, 'вика']])
  assert.deepEqual([...externalOwners(raw)], [])
  const complete = makePack(doc, {
    id: 'причал', version: '1', selection: { entities: [item], maps: ['pier'] },
  })
  assert.equal(complete.entities.вика, undefined)
  assert.equal(complete.ui.entities.вика.inventoryVisibility, 'private')
  assert.equal(externalOwners(complete, doc, report).size, 0)
  doc.campaign.entities[item] = { relations: { owner: 'ник' } }
  assert.equal(externalOwners(raw, doc, inspectPacks(doc).report).size, 0)
})
