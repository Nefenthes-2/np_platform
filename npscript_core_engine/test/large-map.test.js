import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileProject } from '../src/index.js'

function largeMap() {
  const project = JSON.parse(readFileSync(new URL('../examples/barfight.npscript', import.meta.url), 'utf8'))
  const { pub, human, goblin } = project.entities
  const tiles = Array.from({ length: 96 }, () => Array(128).fill(1))
  tiles[94][0] = 0
  tiles[95][1] = 2
  pub.fields.tiles = tiles
  human.fields = { x: 0, y: 95 }
  goblin.fields = { x: 1, y: 94 }
  for (let x = 0; x < 29; x++) {
    const id = 'guard' + x
    project.entities[id] = { type: 'Goblin', fields: { x, y: 45 }, relations: { bar: 'pub' } }
    pub.relations.fighters.push(id)
  }
  return project
}

test('На поле 128 × 96 с 32 фигурами маршрут проходит при ограниченном бюджете', () => {
  const project = largeMap()
  const options = { seed: 175, maxSteps: 16, maxEvaluations: 16_384 }
  let game = compileProject(project, options)
  const start = game.save()
  for (const target of [{ x: 0, y: 94 }, { x: 1, y: 94 }, { x: -1, y: 95 }]) {
    assert.equal(game.check('human', 'Move.Walk', target).code, 'WHEN')
    assert.throws(() => game.run('human', 'Move.Walk', target), { code: 'WHEN' })
  }
  assert.deepEqual(game.save(), start)

  let spent = 0
  function move(x, y) {
    if (game.get('human', 'AP') === 0) game.emit('human', 'turn_start')
    const target = { x, y }
    const before = game.get('human', 'AP')
    const quote = game.check('human', 'Move.Walk', target)
    assert.equal(quote.ok, true, quote.reason)
    game.run('human', 'Move.Walk', target)
    const actual = before - game.get('human', 'AP')
    assert.equal(actual, quote.costs[0].amount)
    spent += actual
  }

  for (let x = 1; x < 128; x++) move(x, 95)
  assert.equal(spent, 128)
  const state = JSON.parse(JSON.stringify(game.save()))
  game = compileProject(project, { ...options, state }).fork()
  for (let y = 94; y >= 0; y--) move(127, y)
  assert.equal(spent, 223)
  assert.equal(game.get('human', 'x'), 127)
  assert.equal(game.get('human', 'y'), 0)
  assert.equal(game.get('human', 'AP'), 1)
  assert.deepEqual(game.get('pub', 'tiles'), project.entities.pub.fields.tiles)
})

test('Замена всей карты дороже шага. При отказе прежняя цена клетки остаётся в силе', () => {
  const project = largeMap()
  const game = compileProject(project, { maxEvaluations: 16_384 })
  const state = game.save()
  const edited = game.get('pub', 'tiles')
  edited[95][1] = 3
  assert.throws(() => game.set('pub', 'tiles', edited), { code: 'LIMIT', path: 'pub.tiles' })
  assert.deepEqual(game.save(), state)
  game.run('human', 'Move.Walk', { x: 1, y: 95 })
  assert.equal(game.get('human', 'AP'), 2)

  const standard = compileProject(project, { state })
  standard.set('pub', 'tiles', edited)
  standard.run('human', 'Move.Walk', { x: 1, y: 95 })
  assert.equal(standard.get('human', 'AP'), 1)
})
