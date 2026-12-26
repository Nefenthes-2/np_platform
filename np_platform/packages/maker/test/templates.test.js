import test from 'node:test'
import assert from 'node:assert/strict'
import { copy, Draft, newProject } from '../model.js'
import { acceptImport, importOptions, previewTemplate, suggestId } from '../templates.js'

function story() {
  const s = newProject('Остров', 'island')
  s.rules.types = {
    Житель: { abstract: true },
    Проводник: { extends: 'Житель' },
    Купец: { extends: 'Житель' },
    Дозор: { fields: { имя: '', сила: { type: 'Number' } }, relations: { все: 'List<Житель>', главный: 'Проводник?' } },
  }
  s.rules.entities = { лагерь: { type: 'Дозор' } }
  s.packs = [{ id: 'folk', version: '1', entities: { лагерь_2: { type: 'Дозор' }, Джо: { type: 'Купец' } } }]
  s.campaign.entities = { Лис: { type: 'Проводник' } }
  return s
}

const template = {
  id: 'лагерь', type: 'Дозор', fields: { имя: 'Застава' }, fieldTypes: { имя: 'String' },
  relations: { все: ['старый'], главный: 'старый' },
  relationTypes: { все: 'List<Житель>', главный: 'Проводник?' },
  links: [{ id: 'старый', type: 'Проводник', fields: ['все', 'главный'] }],
}

test('template ID respects all layers and each external target fits every relation simultaneously', () => {
  const s = story()
  const p = previewTemplate(s, null, template)
  assert.equal(p.id, 'лагерь_3')
  assert.deepEqual(p.links[0].targets, ['Лис'])
  assert.deepEqual(p.required.map(k => k.key), ['сила'])
  assert.deepEqual(p.values.map(k => k.key), ['имя'])
  const bindings = new Map()
  assert.throws(() => importOptions(s, p, 'лагерь', bindings, {}), /используется/)
  assert.throws(() => importOptions(s, p, p.id, bindings, {}), /совместимую/)
  bindings.set('старый', 'Джо')
  assert.throws(() => importOptions(s, p, p.id, bindings, {}), /совместимую/)
  bindings.set('старый', 'Лис')
  assert.deepEqual(importOptions(s, p, p.id, bindings, { сила: 9 }),
    { id: p.id, links: { старый: 'Лис' }, fields: { сила: 9 } })
  const original = 'a'.repeat(253) + '\ud841\udf0eZ'
  s.campaign.entities[original] = { type: 'Дозор' }
  assert.equal(suggestId(s, original), 'a'.repeat(253) + '_2')
  assert.ok(previewTemplate(s, null, { ...template, type: 'Житель' }).unavailable)
  assert.ok(previewTemplate(s, null, { ...template, type: 'Другой' }).unavailable)
  assert.deepEqual(s.rules.entities.лагерь, { type: 'Дозор' })
})

test('import is one reversible draft edit including assets and rejects a wrong project or entity', () => {
  const initial = story()
  const draft = new Draft(initial)
  const next = copy(initial)
  next.campaign.entities.башня = { type: 'Дозор' }
  next.assets.flag = { name: 'Флаг' }
  next.campaign.ui.entities = { башня: { portrait: 'flag' } }
  const apply = result => draft.edit('заготовка', s => acceptImport(s, result, 'башня', 'Дозор'))
  assert.throws(() => apply(initial), /результат/)
  assert.throws(() => apply({ ...next, id: 'другой' }), /результат/)
  assert.equal(draft.past.length, 0)
  apply(next)
  assert.deepEqual(draft.value, next)
  assert.equal(draft.past.length, 1)
  draft.travel(false)
  assert.deepEqual(draft.value, initial)
  assert.equal(draft.dirty, false)
})
