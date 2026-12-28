import test from 'node:test'
import assert from 'node:assert/strict'
import { targets } from '../ui/widgets.js'

test('Одинаковые цели различимы по видимым координатам, другие типы и скрытые объекты не учитываются', () => {
  const box = (id, x) => ({ id, label: 'Ящик', type: 'Груз', ancestors: ['Вещь'], position: { x, y: 1 } })
  const a = box('a', 1), b = box('b', 5), c = { ...box('c', 7), type: 'Дверь' }
  const view = { entities: { a, b, c } }
  assert.deepEqual(targets(view, 'Груз?').map(e => e.label), ['Ящик · 1, 1', 'Ящик · 5, 1'])
  assert.deepEqual(targets(view, 'Вещь').map(e => e.id), ['a', 'b', 'c'])
  b.position.x = 1
  assert.deepEqual(targets(view, 'Груз').map(e => e.label), ['Ящик · 1, 1 · №1', 'Ящик · 1, 1 · №2'])
  assert.equal(a.label, 'Ящик')
  delete view.entities.b
  assert.deepEqual(targets(view, 'Груз'), [a])
})
