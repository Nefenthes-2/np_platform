import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProject } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { tryAction } from '../../../desktop/try-action.js'
import { workshop } from '../checks/structured-fixture.mjs'
import { authorText, collectionValue, structuredPlan } from '../structured-model.js'
import { structuredValue } from '../structured-value.js'

test('Адрес · отсутствие поля отличается от явного null и от нуля даже после .npprj', () => {
  const source = workshop()
  for (const address of [{ город: 'Омск' }, { комната: null, город: 'Омск' }, { комната: 0, город: 'Омск' }]) {
    source.rules.types.Цех.fields.адрес.default = address
    const saved = decodeProject(encodeProject(source), 'цех.npprj')
    const value = saved.rules.types.Цех.fields.адрес.default
    assert.deepEqual(Object.entries(value), Object.entries(address))
    const plan = structuredPlan(saved, 'Адрес', value)
    assert.deepEqual(plan.members.filter(([, field]) => field.value !== undefined)
      .map(([key, field]) => [key, field.value]), Object.entries(address))
    const world = compileProject(buildProject(saved).script)
    assert.deepEqual(world.get('цех_1', 'адрес'), { город: 'Омск', комната: address.комната ?? null })
  }
})

test('Черновик заявки принимает вложенный адрес, перечисление, флаг и набор строк', () => {
  const source = workshop()
  const value = { режим: 'Доступен', метки: ['срочно'], адрес: { город: 'Томск' }, срочно: false }
  const plan = structuredPlan(source, 'Заявка', value)
  assert.deepEqual(plan.members.map(([key]) => key), [...Object.keys(value), 'примечание'])
  assert.deepEqual(plan.members.map(([, p]) => p.kind), ['scalar', 'Set', 'struct', 'scalar', 'scalar'])
  assert.equal(structuredPlan(source, 'Адрес?', null).value, null)
  assert.equal(structuredPlan(source, 'Адрес', undefined).members.length, 2)
  assert.equal(structuredPlan(source, 'Заявка', { ...value, режим: 'Архив' }), null)
})

test('Безопасный возврат к исходнику для матриц, связей, неизвестных и неполных значений', () => {
  const source = workshop()
  source.rules.structs.Цепочка = { далее: 'Цепочка?' }
  for (const [type, value] of [
    ['Адрес', { город: 'Пермь', индекс: 12 }], ['Адрес', { комната: 2 }],
    ['Адрес', { город: 'Пермь', комната: '2' }], ['Адрес', null], ['Цепочка', {}],
    ['Адрес', { город: 'А'.repeat(5000) }], ['Set<String>', ['тег', 'тег']],
    ['List<List<Number>>', [[1, 2], [3, 4]]], ['List<List<Number>>', undefined],
    ['List<Number>', Array(128).fill(1)], ['Set<Цех>', []], ['List<EntityRef<Цех>>', ['цех_1']],
    ['Map<String,Цех>', {}], ['List<Number>', [1, null]], ['Map<String,Number>', [['a', 1]]],
    ['List<Number>', [Infinity]], ['String', 'обычный текст'], ['Режим', 'Занят'], ['toString', {}],
  ]) assert.equal(structuredValue(source, type, value, () => assert.fail(type)), null, type)
})

test('Порядок списков, уникальность набора и словаря, необязательные элементы и ключи без обрезки', () => {
  const source = workshop()
  const rows = [{ value: 0 }, { value: 2 }, { value: 0 }]
  assert.deepEqual(collectionValue('List', rows), [0, 2, 0])
  assert.throws(() => collectionValue('Set', rows), /1 и 3/)
  assert.throws(() => collectionValue('Map', [{ key: 'год', value: 1 }, { key: 'год', value: 4 }]), /1 и 2/)
  assert.throws(() => collectionValue('Map', [{ key: '__proto__', value: 5 }]), /ключ/)
  const entries = [['ночь', 0], [' день ', 4], ['toString', 8], ['constructor', null]]
  const value = collectionValue('Map', entries.map(([key, value]) => ({ key, value })))
  assert.deepEqual(Object.entries(value), entries)
  assert.deepEqual(structuredPlan(source, ' Map < String, Number? > ', value).rows, entries)
  assert.ok(structuredPlan(source, 'Set<String?>?', [null, '', ' ']))
})

test('Многострочный текст сохраняет исходные разделители, включая CRLF и одиночный CR', () => {
  const original = 'Левый вход\r\nЭтаж 1\rДверь 2\n'
  assert.equal(authorText(original, 'Левый вход\nЭтаж 1\nДверь 2\n'), original)
  assert.equal(authorText(original, original), original)
  assert.equal(authorText('Цех\r\nСклад', 'Цех\r\nКасса'), 'Цех\r\nКасса')
  assert.equal(authorText('Цех\r\nСклад', 'Цех\nСклад 1\nКасса'), 'Цех\r\nСклад 1\r\nКасса')
  assert.equal(authorText(undefined, 'Склад 1\nКасса'), 'Склад 1\nКасса')
})

test('Заявка из справки NP Script · проба получает четыре составных аргумента и пересчитывает город', () => {
  const source = workshop()
  const args = { куда: { город: 'Пермь' }, пометки: ['пломба', 'стекло'], груз: [2, 2, 5], цены: { день: 4, ночь: 6 } }
  for (const [key, type] of Object.entries(source.rules.types.Цех.actions.Принять.params)) {
    assert.ok(structuredPlan(source, type, args[key]), type)
  }
  const result = tryAction(source, { actor: 'цех_1', action: 'Принять', args })
  assert.equal(result.ok, true, result.message)
  assert.deepEqual(result.log, ['Отправка Пермь'])
  assert.deepEqual(result.changes.find(row => row.field === 'вес').after, args.груз)
  assert.equal(result.changes.find(row => row.field === 'город').after, 'Пермь')
  assert.equal(source.rules.types.Цех.fields.адрес.default.город, 'Омск')
})
