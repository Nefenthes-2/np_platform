import test from 'node:test'
import assert from 'node:assert/strict'
import { copy, Draft, move, newProject, referencesTo, removeEntity } from '../model.js'
import {
  parameterErrors, parameterFields, parameterLimit, removeParameter, unusedParameters, writeParameter,
} from '../parameters.js'

function story() {
  const s = newProject('Переправа')
  s.rules.types = {
    Предмет: { fields: { цена: 2 } },
    Основа: {
      fields: { ряд: 1, столбец: 2, сила: 4, активен: false, заметка: '', предел: { calc: 'self.сила + 1' },
        первый: { calc: 'self.сила', constant: true }, метка: { type: 'String?', default: null },
        журнал: { type: 'List<String>', default: [] } },
      relations: { владелец: 'Основа?' },
    },
    Страж: { extends: 'Основа', fields: { запас: 2 } },
  }
  s.rules.entities = { якорь: { type: 'Предмет' }, груз: { type: 'Предмет' } }
  s.packs = [{ id: 'отряд', version: '1.0.0', entities: {
    лис: { type: 'Страж' }, груз: { type: 'Страж' }, копьё: { type: 'Предмет' },
  } }]
  s.campaign.entities = { ива: { type: 'Страж' }, груз: { type: 'Основа' }, toString: { type: 'Предмет' } }
  s.campaign.scene.map = { x: 'столбец', y: 'ряд', pieces: ['лис'] }
  s.campaign.scene.atlas = { boards: { двор: {
    map: { x: 'столбец', y: 'ряд', pieces: ['ива'], presence: { ива: 'активен' } },
  } } }
  s.campaign.scene.hidden = ['груз']
  s.campaign.ui.entities = { груз: { label: 'Груз', icon: 'bag' } }
  return s
}

test('choices use effective layers, inherited scalar fields and per-piece axes across the atlas', () => {
  const s = story()
  const choices = parameterFields(s)
  assert.deepEqual([...choices.keys()], ['якорь', 'груз', 'лис', 'копьё', 'ива', 'toString'])
  for (const id of ['лис', 'ива'])
    assert.deepEqual([...choices.get(id).fields.keys()], ['сила', 'активен', 'заметка', 'запас'])
  assert.deepEqual([...choices.get('груз').fields.keys()], ['ряд', 'столбец', 'сила', 'активен', 'заметка'])
  assert.deepEqual([...choices.get('копьё').fields.keys()], ['цена'])
  const schema = { types: { Предмет: { fields: {
    текст: { type: 'String', writable: true }, чтение: { type: 'String', writable: false },
    связь: { type: 'Number', writable: true, relation: true },
    формула: { type: 'Number', writable: true, computed: true },
    константа: { type: 'Boolean', writable: true, constant: true },
    дата: { type: 'Number?', writable: true }, список: { type: 'List<Number>', writable: true },
  } } } }
  assert.deepEqual([...parameterFields(s, { schema }).get('якорь').fields.keys()], ['текст'])
  for (const field of ['ряд', 'столбец', 'предел', 'первый', 'метка', 'журнал', 'владелец'])
    assert.throws(() => writeParameter(s, null, undefined, { id: 'ива', field }), /изменяемое/)
  assert.equal(Object.hasOwn(s.campaign.ui, 'parameters'), false)
})

test('old drafts stay intact, stable pair identity, edits and ordering are undoable', () => {
  const s = story()
  const draft = new Draft(s)
  const add = row => draft.edit('добавление', d => writeParameter(d, null, undefined, row))
  const a = { id: 'лис', field: 'сила', label: 'Усилие', hint: 'Утро\r\nВечер' }
  const b = { id: 'ива', field: 'сила' }
  const c = { id: 'лис', field: 'активен' }
  assert.deepEqual(parameterErrors(s), [])
  assert.equal(Object.hasOwn(s.campaign.ui, 'parameters'), false)
  add(a)
  add(b)
  add(c)
  const before = draft.value
  assert.deepEqual(before.campaign.ui.parameters, [a, b, c])
  const available = parameterFields(before), rows = before.campaign.ui.parameters
  assert.equal(unusedParameters(available, rows).get('лис').fields.has('сила'), false)
  assert.equal(unusedParameters(available, rows, 0).get('лис').fields.has('сила'), true)
  assert.equal(unusedParameters(available, rows, 0).get('ива').fields.has('сила'), false)
  assert.equal(available.get('лис').fields.has('сила'), true)
  assert.throws(() => add({ ...a, label: 'Ещё' }), /уже выбрано/)
  assert.throws(() => draft.edit('дубликат', d => writeParameter(d, null, 0, c)), /уже выбрано/)
  assert.equal(draft.edit('без изменений', d => writeParameter(d, null, 0, copy(a))), false)
  assert.equal(draft.value, before)
  assert.throws(() => draft.edit('выход за границу', d => writeParameter(d, null, 2, c, 3)), /позицию/)
  const first = { ...c, label: 'Дежурный' }
  draft.edit('перенос', d => writeParameter(d, null, 2, first, 0))
  assert.deepEqual(draft.value.campaign.ui.parameters, [first, a, b])
  draft.travel()
  assert.equal(draft.value, before)
  draft.edit('выше', d => move(d.campaign.ui.parameters, 2, -1))
  assert.deepEqual(draft.value.campaign.ui.parameters, [a, c, b])
  assert.equal(draft.travel(), 'выше')
  assert.equal(draft.value, before)
  draft.travel(true)
  assert.equal(draft.value.campaign.scene, before.campaign.scene)
  assert.equal(draft.value.campaign.ui.entities, before.campaign.ui.entities)
  for (let i = 0; i < 3; i++) draft.edit('удаление', d => removeParameter(d, 0))
  assert.deepEqual(draft.value, s)
  assert.equal(draft.dirty, false)
  draft.travel()
  assert.deepEqual(draft.value.campaign.ui.parameters, [b])
})

test('invalid links remain repairable with the original captions after a field or entity disappears', () => {
  const s = story()
  const row = { id: 'ива', field: 'запас', label: 'Запас', hint: 'У стража' }
  writeParameter(s, null, undefined, row)
  assert.ok(referencesTo(s, 'ива').some(link => link.includes('Параметр партии № 1')))
  delete s.rules.types.Страж.fields.запас
  assert.equal(parameterErrors(s)[0].path, 'campaign.ui.parameters[0]')
  removeEntity(s, 'ива', 'campaign')
  assert.deepEqual(s.campaign.ui.parameters, [row])
  assert.match(parameterErrors(s)[0].message, /сущность/)
  writeParameter(s, null, 0, { ...row, id: 'лис', field: 'сила' })
  assert.deepEqual(parameterErrors(s), [])
  assert.equal(s.campaign.ui.parameters[0].hint, row.hint)
  s.campaign.ui.parameters.push(copy(s.campaign.ui.parameters[0]), null)
  assert.deepEqual(parameterErrors(s).map(e => e.path), ['campaign.ui.parameters[1]', 'campaign.ui.parameters[2]'])
  s.campaign.ui.parameters = { wrong: 'shape' }
  assert.throws(() => writeParameter(s, null, undefined, row), /список/)
  assert.deepEqual(s.campaign.ui.parameters, { wrong: 'shape' })
})

test('up to 64 entries, no blank metadata, explicit empty lists and absent ui are respected', () => {
  const s = story()
  delete s.campaign.ui
  assert.deepEqual(parameterErrors(s), [])
  assert.equal(Object.hasOwn(s.campaign, 'ui'), false)
  const row = { id: 'якорь', field: 'цена' }
  for (const override of [{ label: ' ' }, { hint: '\0' }, { label: 1 }, { label: 'а'.repeat(257) }, { hint: 'а'.repeat(2049) }])
    assert.throws(() => writeParameter(s, null, undefined, { ...row, ...override }), /символов/)
  assert.equal(Object.hasOwn(s.campaign, 'ui'), false)
  writeParameter(s, null, undefined, { ...row, label: 'а'.repeat(256), hint: 'я'.repeat(2048) })
  for (let i = 1; i < parameterLimit; i++) {
    const id = 'ящик' + i
    s.campaign.entities[id] = { type: 'Предмет' }
    writeParameter(s, null, undefined, { id, field: 'цена' })
  }
  assert.equal(s.campaign.ui.parameters.length, 64)
  assert.throws(() => writeParameter(s, null, undefined, { id: 'лис', field: 'сила' }), /64/)
  writeParameter(s, null, 0, row)
  assert.deepEqual(parameterErrors(s), [])
  s.campaign.ui.parameters.push({ id: 'лис', field: 'сила' })
  assert.equal(parameterErrors(s)[0].path, 'campaign.ui.parameters')
  s.campaign.ui.parameters = []
  assert.deepEqual(parameterErrors(s), [])
  assert.deepEqual(s.campaign.ui, { parameters: [] })
})
