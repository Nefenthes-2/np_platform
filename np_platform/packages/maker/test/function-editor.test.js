import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { compileProject, parseLambda } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { copy, Draft, newProject } from '../model.js'
import { functionBody, parametersOf, removeFunction, writeFunction } from '../function-model.js'

function market() {
  const s = newProject('Лавка', 'market')
  s.rules.types.Товар = { fields: {
    цена: 120, скидка: 20, итог: { calc: 'соСкидкой(self.цена, self.скидка)' },
  } }
  s.campaign.entities = { мел: { type: 'Товар' } }
  return s
}

test('Цена со скидкой пересчитывается после сборки и изменения исходных данных', () => {
  const s = market()
  const rows = [['цена', 'Number'], ['скидка', 'Number']]
  const body = 'цена - скидка'
  writeFunction(s, undefined, { name: 'соСкидкой', kind: 'calc', params: parametersOf(s, rows),
    result: 'Number', body })
  assert.deepEqual(s.rules.functions.соСкидкой, { params: { цена: 'Number', скидка: 'Number' }, calc: body })
  const loaded = decodeProject(encodeProject(s))
  const world = compileProject(buildProject(loaded).script)
  assert.equal(world.get('мел', 'итог'), 100)
  world.set('мел', 'скидка', 35)
  assert.equal(world.get('мел', 'итог'), 85)
  const draft = new Draft(loaded)
  draft.edit('Другой порядок', source => writeFunction(source, 'соСкидкой', {
    name: 'соСкидкой', kind: 'calc', params: parametersOf(source, rows.reverse()), result: 'Number', body,
  }))
  assert.deepEqual(Object.keys(draft.value.rules.functions.соСкидкой.params), ['скидка', 'цена'])
  assert.equal(compileProject(buildProject(draft.value).script).get('мел', 'итог'), -100)
  draft.travel()
  assert.equal(buildProject(draft.value).id, buildProject(loaded).id)
  draft.edit('Убрать функцию', source => removeFunction(source, 'соСкидкой'))
  assert.deepEqual(draft.value, market())
  draft.travel()
  assert.equal(draft.dirty, false)
})

test('Правка условия «Заслона» не меняет вложенные лямбды, вызовы, порядок и другие функции', async () => {
  const s = decodeProject(await readFile(new URL('../../../examples/outpost.json', import.meta.url)), 'outpost.json')
  const original = s.rules.functions.свободно
  const draft = new Draft(s)
  const update = body => draft.edit('Проверка клетки', data => writeFunction(data, 'свободно', {
    name: 'свободно', kind: 'when', result: 'Boolean', params: parametersOf(data, Object.entries(original.params)), body,
  }))
  assert.equal(update(original.when), false)
  const body = '(' + original.when + ') && x != 7'
  assert.equal(update(body), true)
  const expected = copy(s)
  expected.rules.functions.свободно.when = body
  assert.equal(JSON.stringify(draft.value), JSON.stringify(expected))
  const loaded = decodeProject(encodeProject(draft.value))
  assert.equal(loaded.rules.functions.свободно.when, body)
  buildProject(loaded)
  draft.travel()
  assert.equal(buildProject(s).id, buildProject(draft.value).id)
})

test('Переход между вычислением и условием сохраняет обёртку дерева и типы из исходника', () => {
  const s = newProject('Товары')
  s.rules.types.Товар = { fields: { цена: 20, доступен: { type: 'Boolean', calc: 'доступен(self)' } } }
  s.campaign.entities = { перо: { type: 'Товар' } }
  const params = { товар: ' EntityRef<Товар> ' }
  const original = { params, returns: 'Boolean', calc: parseLambda('expression', 'товар.цена < 50') }
  s.rules.functions = { доступен: copy(original) }
  const when = functionBody(original.calc, 'calc', 'when')
  writeFunction(s, 'доступен', { name: 'доступен', kind: 'when', result: 'Boolean', params, body: when })
  assert.deepEqual(s.rules.functions.доступен, { params, returns: 'Boolean', when: {
    category: 'predicate', tree: original.calc.tree,
  } })
  assert.equal(compileProject(buildProject(s).script).get('перо', 'доступен'), true)
  writeFunction(s, 'доступен', { name: 'доступен', kind: 'calc', result: 'Boolean',
    params, body: functionBody(when, 'when', 'calc') })
  assert.equal(JSON.stringify(s.rules.functions.доступен), JSON.stringify(original))
})

test('Ошибки при повторе параметра или имени функции не перезаписывают прежние данные', () => {
  const s = market()
  s.rules.enums = { Валюта: ['Марка', 'Рубль'] }
  s.rules.functions = { соСкидкой: { params: { цена: 'Number', скидка: 'Number' }, calc: 'цена - скидка' } }
  const original = copy(s)
  assert.throws(() => parametersOf(s, [['цена', 'Number'], [' цена ', 'Number']]), /Повтор/)
  for (const key of ['self', 'source', 'event', 'stacks', 'Валюта'])
    assert.throws(() => parametersOf(s, [[key, 'Number']]), /занято/)
  assert.throws(() => writeFunction(s, undefined,
    { name: 'соСкидкой', kind: 'calc', result: 'Number', params: {}, body: 0 }), /уже существует/)
  assert.deepEqual(s, original)
})
