import test from 'node:test'
import assert from 'node:assert/strict'
import { checkedLabel, dictionary, freeLabel, numberedNames, pickNames } from '../../shared/npc-names.js'
import { seriesIds } from '../names.js'

test('Свободные подписи заполняют пропуски, не меняя ID', () => {
  const taken = ['СТРАЖ 1', 'Страж 3', 'Страж 5']
  assert.deepEqual(numberedNames('Страж', 3, taken), ['Страж 2', 'Страж 4', 'Страж 6'])
  assert.deepEqual(numberedNames('Страж', 2, taken, 5), ['Страж 6', 'Страж 7'])
  assert.equal(freeLabel('Страж 5', taken), 'Страж 2')
  assert.equal(freeLabel('Страж', ['Страж', 'Страж 2']), 'Страж 3')
  assert.equal(freeLabel('Гавань 42', ['Гавань 42']), 'Гавань 42 2')
  assert.equal(freeLabel('Хранитель', taken), 'Хранитель')
  assert.deepEqual(seriesIds(new Set(['entity_0', 'entity_2']), 'entity_1', 3), ['entity_1', 'entity_3', 'entity_4'])
  assert.deepEqual(seriesIds(new Set(['entity_0']), 'guard', 2), ['guard', 'entity_1'])
  assert.throws(() => numberedNames('Страж', 3, [], 0))
  assert.throws(() => numberedNames('Страж', 3, [], 1.5))
  assert.deepEqual(taken, ['СТРАЖ 1', 'Страж 3', 'Страж 5'])
})

test('Словари и повторный подбор не вызывают игровых бросков', () => {
  const names = dictionary('  Яра\r\nСивер\n\nяра\n<Крошка>\nЛив ')
  assert.deepEqual(names, ['Яра', 'Сивер', '<Крошка>', 'Лив'])
  const choose = () => 0.99
  const first = pickNames(names, 3, ['Яра'], [], choose)
  assert.deepEqual(first, ['Сивер', '<Крошка>', 'Лив'])
  assert.notDeepEqual(pickNames(names, 3, ['Яра'], first, choose), first)
  const many = pickNames(['Сивер'], 64, ['Сивер 2'], [], choose)
  assert.equal(new Set(many).size, 64)
  assert.equal(many[1], 'Сивер 3')
  assert.notDeepEqual(pickNames(['Сивер'], 1, [], ['Сивер'], choose), ['Сивер'])
  assert.throws(() => dictionary('  \r\n'))
  assert.throws(() => dictionary(Array.from({ length: 2049 }, (_, i) => String(i)).join('\n')))
  for (const name of ['', ' \t ', 'X\nY', '\0', 'Н'.repeat(257), null]) assert.throws(() => checkedLabel(name))
  const long = 'Ю' + '𐐷'.repeat(127)
  for (const name of numberedNames(long, 12)) {
    assert.ok(name.length <= 256)
    assert.ok(!/[\uD800-\uDBFF] /u.test(name))
  }
})
