import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileProject, limits } from '../src/index.js'

function workshop() {
  const p = JSON.parse(readFileSync(new URL('../examples/links.json', import.meta.url), 'utf8'))
  p.types.Мастер.triggers = {
    Выплата: { event: 'премия', do: ["self.энергия += roll('2d6')"] },
  }
  return p
}

test('Прогноз разных получателей. Бросок, владелец, подписки, статус и действие совпадают с независимой партией', () => {
  const live = compileProject(workshop(), { seed: 414 })
  const baseline = live.save()
  const trial = live.createTrial()
  function possible(w, index) {
    const target = index % 2 ? 'б' : 'а'
    assert.deepEqual(w.save(), baseline)
    const result = []
    result.push(w.set('карта', 'owner', target), w.apply(target, 'Бонус'))
    result.push(w.run(target, 'Работа.Показать'), w.emit(target, 'премия'))
    for (let j = 0; j < index % 3; j++) result.push(w.tick())
    result.push(w.describe('карта', 'уровень'), w.actions('а'), w.actions('б'))
    return { result, snapshot: w.save() }
  }
  for (let i = 0; i < 12; i++)
    assert.deepEqual(trial(w => possible(w, i)), possible(live.fork(), i))
  assert.deepEqual(live.save(), baseline)
  live.set('а', 'опыт', 42)
  assert.deepEqual(trial(w => w.save()), baseline)
  assert.equal(live.get('карта', 'уровень'), 94)
  assert.equal(live.createTrial()(w => w.get('карта', 'уровень')), 94)
})

test('Отклонение после броска и смены владельца не меняет ни следующую цель, ни живую партию', () => {
  const live = compileProject(workshop(), { seed: 175 })
  const trial = live.createTrial()
  assert.throws(() => trial(w => {
    w.emit('а', 'премия')
    w.set('карта', 'owner', 'б')
    w.apply('б', 'Бонус')
    w.run('а', 'Работа.Показать')
  }))
  assert.throws(() => trial(w => {
    w.insert({ '1': { type: 'Мастер' } })
    w.remove('а', { replaceWith: '1' })
    w.set('1', 'опыт', 12)
    assert.equal(w.get('карта', 'уровень'), 34)
    throw Error('Клетка занята')
  }), /Клетка занята/)
  assert.deepEqual(trial(w => w.save()), live.save())
  assert.deepEqual(trial(w => w.actions('а')), live.actions('а'))
  assert.deepEqual(trial(w => w.emit('а', 'премия')), live.emit('а', 'премия'))
})

test('Каждая проба получает исходные лимиты, в том числе при вставке и удалении', () => {
  const text = 'x'.repeat(Math.floor(limits.characters / 3) + 1)
  const p = { types: { T: { fields: { note: text } } }, entities: { a: { type: 'T' }, b: { type: 'T' } } }
  const live = compileProject(p)
  const trial = live.createTrial()
  for (let n = 0; n < 3; n++) {
    trial(w => { w.set('a', 'note', ''); w.insert({ c: { type: 'T' } }) })
    assert.throws(() => trial(w => w.insert({ c: { type: 'T' } })), { code: 'LIMIT' })
    trial(w => { w.remove('b'); w.insert({ c: { type: 'T' } }) })
    assert.deepEqual(trial(w => w.ids), ['a', 'b'])
  }
})

test('Отложенная обработка подсказки не удерживает живой доступ к пробной ветви', async () => {
  const live = compileProject(workshop())
  const trial = live.createTrial()
  let previous
  const snapshot = trial(w => {
    previous = w
    w.apply('б', 'Бонус')
    return w.fork()
  })
  assert.equal(snapshot.get('б', 'опыт'), 10)
  assert.throws(() => previous.set('б', 'опыт', 1), { code: 'TRIAL' })
  assert.throws(() => trial(() => trial(w => w.save())), { code: 'TRIAL' })
  let rejected
  assert.throws(() => trial(async w => {
    await Promise.resolve()
    try { w.apply('б', 'Бонус') } catch (e) { rejected = e.code }
  }), { code: 'TRIAL' })
  await Promise.resolve()
  assert.equal(rejected, 'TRIAL')
  assert.deepEqual(trial(w => w.save()), live.save())
})
