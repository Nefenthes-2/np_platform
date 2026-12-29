import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProject } from '../src/index.js'

function market() {
  return compileProject({
    enums: { Color: ['red', 'green'] },
    structs: { Price: { cost: 'Number', color: 'Color?' } },
    types: { Item: { fields: { price: 4 } }, Sword: { extends: 'Item' }, Book: {} },
    entities: { sword: { type: 'Sword' }, book: { type: 'Book' } },
  }, { seed: 5 })
}

test('Вариант значения проверяется по схеме, без пересчёта и записи в мир', () => {
  const world = market()
  const before = world.save()
  const value = { basic: [{ cost: 0 }, { cost: 8, color: 'green' }] }
  assert.equal(world.validateValue('Map<String, List<Price>>', value), true)
  assert.equal(world.validateValue('Boolean', false), true)
  assert.equal(world.validateValue('String?', null), true)
  assert.throws(() => world.validateValue('Number', null), { code: 'TYPE', path: 'value' })
  assert.throws(() => world.validateValue('Gone', 1), { code: 'TYPE', path: 'type' })
  value.basic[1].color = 'blue'
  assert.throws(() => world.validateValue('Map<String,List<Price>>', value),
    { code: 'ENUM', path: 'value.basic[1].color' })
  assert.deepEqual(world.save(), before)
})

test('Кандидат ссылки проверяет подтип и существование в текущей ветви', () => {
  const world = market()
  const branch = world.fork()
  assert.equal(world.validateValue('Set<Item>', ['sword']), true)
  assert.throws(() => world.validateValue('Item', 'book'), { code: 'REF_TYPE' })
  branch.insert({ other: { type: 'Sword' } })
  assert.equal(branch.validateValue('Item', 'other'), true)
  assert.throws(() => world.validateValue('List<Item>', ['sword', 'other']),
    { code: 'MISSING_REF', path: 'value[1]' })
  assert.equal(world.validateValue('Item?', null), true)
})

test('Проверка отклоняет невалидный ввод до чтения свойства и не сохраняет ветвь', () => {
  const world = market()
  let invoked = false, saved
  const input = { get cost() { invoked = true; return 3 } }
  assert.throws(() => world.validateValue('Price', input), { code: 'TYPE', path: 'value' })
  assert.equal(invoked, false)
  const trial = world.createTrial()
  trial(branch => {
    saved = branch
    assert.equal(branch.validateValue('Number', 3), true)
  })
  assert.throws(() => saved.validateValue('Number', 3), { code: 'TRIAL' })
})
