import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileProject } from '../src/index.js'

const project = JSON.parse(readFileSync(new URL('../examples/courier.npscript', import.meta.url), 'utf8'))
const order = { товар: 'шестерня' }
const inspect = (game, id) => game.actions(id).find((action) => action.name === 'Осмотреть')
const balances = (game) => ['гонец', 'лавка', 'мастер'].map((id) => game.get(id, 'монеты'))

function depart(seed) {
  const game = compileProject(project, { seed })
  game.run('гонец', 'ВзятьЗаказ')
  game.run('гонец', 'Купить', order)
  return game
}

test('Скидка зависит от репутации. Оплата и право осмотра переходят вместе с товаром', () => {
  const game = compileProject(project)
  const price = game.schema().types.Курьер.actions.Купить.cost.монеты
  assert.equal(game.source(price), 'цена(self, товар)')
  assert.deepEqual(game.describe('гонец', 'скидка').inputs, ['гонец.репутация'])
  assert.deepEqual(inspect(game, 'лавка').via, { source: 'шестерня' })
  game.set('гонец', 'репутация', 0)
  assert.equal(game.check('гонец', 'Купить', order).costs[0].amount, 10)
  game.set('гонец', 'репутация', 2)
  game.set('гонец', 'монеты', 8)
  const poor = game.save()
  assert.equal(game.check('гонец', 'Купить', order).code, 'COST')
  assert.throws(() => game.run('гонец', 'Купить', order), { code: 'COST' })
  assert.deepEqual(game.save(), poor)

  game.set('гонец', 'монеты', 12)
  const before = game.save()
  const check = game.check('гонец', 'Купить', order)
  assert.deepEqual(check.costs, [{ id: 'гонец', field: 'монеты', amount: 9 }])
  assert.deepEqual(game.save(), before)
  const receipt = game.run('гонец', 'Купить', order)
  assert.deepEqual(balances(game), [3, 19, 20])
  assert.equal(game.get('шестерня', 'владелец'), 'гонец')
  assert.equal(inspect(game, 'лавка'), undefined)
  assert.deepEqual(inspect(game, 'гонец').via, { source: 'шестерня' })
  assert.deepEqual(receipt.log, ['Цена 10 • скидка 10 % • уплачено 9'])
  assert.throws(() => game.run('гонец', 'Купить', order), { code: 'WHEN' })
  assert.deepEqual(balances(game), [3, 19, 20])
})

test('У заказа одна награда. Сбой после передачи возвращает владельца, деньги и право осмотра', () => {
  const game = depart(2)
  assert.equal(game.check('гонец', 'СдатьЗаказ').code, 'WHEN')
  for (let i = 0; i < 3; i++) game.run('гонец', 'Идти')
  assert.equal(game.check('гонец', 'Идти').code, 'WHEN')
  const reward = game.check('гонец', 'СдатьЗаказ')
  assert.deepEqual(reward.costs, [{ id: 'мастер', field: 'монеты', amount: 14 }])

  const state = game.save()
  const limited = compileProject(project, { state, maxSteps: 5 })
  assert.throws(() => limited.run('гонец', 'СдатьЗаказ'), { code: 'LIMIT' })
  assert.deepEqual(limited.save(), state)
  assert.deepEqual(inspect(limited, 'гонец').via, { source: 'шестерня' })
  assert.equal(inspect(limited, 'мастер'), undefined)

  const result = game.run('гонец', 'СдатьЗаказ')
  assert.deepEqual(balances(game), [17, 19, 6])
  assert.equal(game.get('гонец', 'этап'), 'Сдан')
  assert.equal(game.get('гонец', 'скидка'), 15)
  assert.ok(result.recomputed.includes('гонец.скидка'))
  assert.deepEqual(inspect(game, 'мастер').via, { source: 'шестерня' })
  const resumed = compileProject(project, { state: JSON.parse(JSON.stringify(game.save())) })
  // Даже если мастер вернул деталь и пополнил кассу, закрытый заказ не открывается снова.
  resumed.set('шестерня', 'владелец', 'гонец')
  resumed.set('мастер', 'монеты', 20)
  const closed = resumed.save()
  for (const action of ['ВзятьЗаказ', 'СдатьЗаказ'])
    assert.throws(() => resumed.run('гонец', action), { code: 'WHEN' })
  assert.deepEqual(resumed.save(), closed)
})

test('Страж учитывает прошлое решение. Отчёт ведущего совпадает с бросками и изменением щита', () => {
  const game = depart(2)
  const before = game.save()
  assert.equal(game.check('гонец', 'Идти').ok, true)
  assert.deepEqual(game.save(), before)
  const patrol = game.run('гонец', 'Идти')
  assert.deepEqual(patrol.rolls.map((roll) => roll.total), [735])
  assert.equal(game.get('дозорный', 'тактика'), 'Дозор')
  const chase = game.run('гонец', 'Идти')
  assert.deepEqual(chase.rolls.map((roll) => roll.total), [325, 2])
  assert.equal(game.get('гонец', 'щит'), 9)
  assert.equal(game.get('дозорный', 'порог'), 800)
  assert.deepEqual(game.describe('дозорный', 'порог').inputs, ['дозорный.тактика'])

  const resumed = compileProject(project, { state: JSON.parse(JSON.stringify(game.save())) })
  const report = resumed.run('гонец', 'Идти')
  assert.deepEqual(report, game.run('гонец', 'Идти'))
  assert.deepEqual(report.rolls.map((roll) => roll.total), [538, 6])
  assert.deepEqual(report.log, [
    'Тактика Погоня • порог 800 • бросок 538',
    'Кость 6 + сила 3 − броня 2 → урон по щиту 7',
  ])
  assert.deepEqual(report.changes.find((item) => item.field === 'щит'), {
    id: 'гонец',
    field: 'щит',
    before: 9,
    after: 2,
  })
})

test('Урон ограничен остатком щита. На отдыхе страж не расходует следующий бросок', () => {
  const game = depart(9)
  game.run('гонец', 'Идти')
  const hit = game.run('гонец', 'Идти')
  assert.equal(game.get('гонец', 'щит'), 0)
  assert.match(hit.log[1], /урон по щиту 5$/)
  const before = game.save()
  const rest = game.run('гонец', 'Идти')
  assert.deepEqual(rest.rolls, [])
  assert.equal(game.save().seed, before.seed)
  assert.equal(game.get('дозорный', 'тактика'), 'Отдых')
  assert.equal(game.get('дозорный', 'энергия'), 4)
})
