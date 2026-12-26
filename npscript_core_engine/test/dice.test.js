import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProject, parseDice } from '../src/index.js'

function diceProject(notations) {
  const commands = notations.map((notation) => `log(roll('${notation}'))`)
  return {
    types: { Стол: { actions: { Бросить: { do: commands } } } },
    entities: { стол: { type: 'Стол' } },
  }
}

test('Ведущий и автор используют одни и те же кубики от d1 до d1000 включительно', () => {
  const notations = Array.from({ length: 1000 }, (_, index) => 'd' + (index + 1))
  const game = compileProject(diceProject(notations), { seed: 175 })
  const { rolls, log } = game.run('стол', 'Бросить')
  assert.equal(rolls.length, notations.length)
  for (const [index, notation] of notations.entries()) {
    const sides = index + 1
    assert.deepEqual(parseDice(notation), { count: 1, sides, bonus: 0 })
    const { total } = rolls[index]
    assert.ok(Number.isInteger(total) && total >= 1 && total <= sides, notation)
    assert.deepEqual(rolls[index], { sides, dice: [total], bonus: 0, total })
    assert.equal(log[index], String(total))
  }
})

test('У d1 всегда одна грань. Следующие броски совпадают с последовательностью прежних правил', () => {
  const project = diceProject(['d1', 'd20', 'd1000', '2d6+1'])
  const game = compileProject(project, { seed: 175 })
  const before = game.save()
  assert.equal(game.check('стол', 'Бросить').ok, true)
  assert.deepEqual(game.save(), before)
  const first = game.run('стол', 'Бросить')
  assert.deepEqual(first.rolls.map((roll) => roll.total), [1, 20, 398, 3])
  assert.equal(game.save().seed, 567894648)
  const restored = compileProject(project, { state: JSON.parse(JSON.stringify(game.save())) })
  assert.deepEqual(restored.run('стол', 'Бросить'), game.run('стол', 'Бросить'))
  assert.throws(() => compileProject(diceProject(['d0'])), { code: 'DICE' })
})
