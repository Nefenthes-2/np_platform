import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { trainExample, outpostDrill } from '../desktop/training.js'
import { buildProject } from '../packages/project/index.js'

const project = await example('outpost')
const end = actor => ({ kind: 'endTurn', actor })
const act = (actor, action, args = {}) => ({ kind: 'action', actor, action, args })
const pair = act('ira', 'Залп', { цели: ['scout', 'thrower'] })
const spear = цель => act('lev', 'Копьё', { цель })

async function send(game, ...commands) {
  for (const cmd of commands) {
    const reply = await game.table.dispatch(cmd)
    assert.ok(reply.ok, JSON.stringify(cmd) + ' · ' + reply.message)
  }
  return game.table.status()
}

async function settle(game) {
  const start = Date.now()
  while (game.table.status().practiceTurn) {
    assert.ok(!game.table.status().practiceTurn.failed && Date.now() - start < 8000, 'Нет ответа противника')
    await wait(20)
  }
  return game.table.status()
}

async function practice(t, duration = 70) {
  const game = gameController()
  t.after(() => game.close())
  const { project: clone, opponent } = outpostDrill(project)
  await game.train(clone, { seed: 1, opponent: { ...opponent, duration } })
  return game
}

test('Встроенный «Заслон» · настоящий чужой ход на 4 с, без команд игрока или повторного урона', async t => {
  const game = gameController()
  t.after(() => game.close())
  const original = structuredClone(project)
  const first = await trainExample(game, 'outpost', project, { seed: 1 })
  assert.equal(first.view.role, 'player')
  assert.deepEqual(first.view.turns.order, ['ira', 'lev', 'opposition'])
  assert.deepEqual(project, original)
  const lev = await send(game, end('ira'))
  assert.equal(lev.view.turns.current, 'lev')
  assert.equal(lev.practiceTurn, undefined)
  const start = Date.now()
  const pending = await send(game, end('lev'))
  const { actor, until, failed } = pending.practiceTurn
  assert.equal(actor, 'opposition')
  assert.equal(pending.view.turns.current, actor)
  assert.ok(until - start >= 3990)
  assert.equal(failed, false)
  assert.equal(pending.view.entities[actor].controlled, false)
  assert.equal((await game.table.dispatch(end(actor))).code, 'CONTROL')
  assert.equal((await game.table.dispatch(act('lev', 'Заслон'))).code, 'TURN')
  await wait(3000)
  assert.equal(game.table.status().practiceTurn.until, until)
  assert.deepEqual(game.table.status().view, pending.view)
  const after = await settle(game)
  assert.ok(Date.now() >= until - 10)
  assert.equal(after.view.revision, pending.view.revision + 1)
  assert.equal(after.view.turns.round, 2)
  assert.equal(after.view.turns.current, 'ira')
  assert.equal(after.view.entities.lev.fields.здоровье, 8)
  assert.equal(after.practiceResult, undefined)
  assert.deepEqual(after.practiceReports, [{ actor, revision: after.view.revision, events: [
    { id: 'scout', target: 'lev', effect: 'урон 3' },
    { id: 'thrower', target: 'lev', effect: 'урон 3' },
  ] }])
  assert.doesNotMatch(JSON.stringify(after), /receipts|requestId|seed|password/)
  after.practiceReports[0].events.length = 0
  assert.equal(game.table.status().practiceReports[0].events.length, 2)
  assert.deepEqual(project, original)
})

test('Одинаковые попадания повторных раундов учитываются каждый раз, рана отдельно', async t => {
  const game = await practice(t)
  for (let i = 0; i < 2; i++) {
    const pending = await send(game, end('ira'), end('lev'))
    const after = await settle(game)
    assert.equal(pending.view.entities.lev.fields.здоровье, i ? 6 : 14)
    assert.equal(after.view.entities.lev.fields.здоровье, i ? 0 : 8)
    assert.equal(after.practiceReports.length, i + 1)
    assert.equal(after.practiceReports.at(-1).revision, after.view.revision)
    assert.deepEqual(after.practiceReports[0].events, after.practiceReports.at(-1).events)
  }
})

test('Щит, резерв и победа не подменяют цель или ответ. Результат исходных правил совпадает', async t => {
  const game = await practice(t)
  const plain = gameController()
  t.after(() => plain.close())
  await plain.train(project, { seed: 1 })
  const turns = [
    [pair, end('ira'), act('lev', 'Заслон'), act('lev', 'Таран', { цель: 'thrower' }), end('lev')],
    [pair, end('ira'), spear('scout'), end('lev')],
    [act('ira', 'Залп', { цели: ['reserve'] }), act('ira', 'Перевязка'), end('ira'), spear('reserve'), end('lev')],
  ]
  for (const [i, commands] of turns.entries()) {
    await send(game, ...commands)
    const result = await settle(game)
    const baseline = await send(plain, ...commands)
    const report = result.practiceReports.at(-1)
    assert.equal(baseline.practiceTurn, undefined)
    assert.equal(baseline.practiceReports, undefined)
    for (const id of ['ira', 'lev']) {
      const expected = baseline.view.entities[id]
      const actual = result.view.entities[id]
      assert.deepEqual(actual.fields, expected.fields)
      for (const key of ['Рана', 'Щит']) assert.deepEqual(actual.statuses[key], expected.statuses[key])
    }
    if (i === 0) assert.deepEqual(report.events.map(e => e.effect), ['Щит · урон 0', 'Щит · урон 0'])
    if (i === 1) assert.deepEqual(report.events.map(e => e.id), ['reserve'])
    if (i === 2) {
      assert.equal(result.view.entities.ira.fields.монеты, 12)
      assert.equal(result.view.entities.lev.fields.монеты, 12)
      assert.deepEqual(result.practiceResult, { text: 'Победа · каждому 12 монет', revision: result.view.revision - 2 })
      assert.equal(baseline.practiceResult, undefined)
      assert.equal(result.practiceReports.length, 2)
      assert.ok(report.revision < result.view.revision)
    }
  }
})

test('Итог поражения относится к ответу противника. Выход из тренировки очищает его', async t => {
  const game = await practice(t)
  for (let round = 1; round <= 4; round++) {
    const pending = await send(game, end('ira'), end('lev'))
    assert.equal(pending.practiceResult, undefined)
    const after = await settle(game)
    if (round < 4) assert.equal(after.practiceResult, undefined)
    else {
      assert.deepEqual(after.practiceResult, { revision: after.view.revision, text: 'Отряд выбыл' })
      assert.equal(after.view.entities.ira.fields.итог, after.practiceResult.text)
      assert.equal(after.practiceReports.at(-1).revision, after.practiceResult.revision)
      after.practiceResult.text = 'Изменено в клиенте'
      assert.equal(game.table.status().practiceResult.text, 'Отряд выбыл')
    }
  }
  game.play(project)
  assert.equal(game.table.status().practiceResult, undefined)
})

test('Неудачная замена стола возвращает отложенный ход, но не запускает его повторно', async t => {
  const game = await practice(t, 240)
  const pending = await send(game, end('ira'), end('lev'))
  await assert.rejects(game.train({}))
  const after = await settle(game)
  assert.equal(after.view.revision, pending.view.revision + 1)
  assert.equal(after.view.sessionId, pending.view.sessionId)
  assert.equal(after.practiceReports.length, 1)
})

test('Смена стола отменяет ответ. Другая тренировка и авторский проект сохраняют свои очереди', async t => {
  const arena = await example('arena')
  const initialId = buildProject(project).id
  for (const next of ['play', 'outpost', 'arena', 'close']) {
    const game = await practice(t, 180)
    const prior = await send(game, end('ira'), end('lev'))
    assert.ok(prior.practiceTurn)
    if (next === 'play') game.play(project)
    if (next === 'outpost') await game.train(project)
    if (next === 'arena') await trainExample(game, 'arena', arena)
    if (next === 'close') game.close()
    const before = game.table.status()
    assert.equal(before.practiceTurn, undefined)
    if (next === 'outpost' || next === 'play') assert.deepEqual(before.view.turns.order, ['ira', 'lev'])
    await wait(220)
    assert.deepEqual(game.table.status().view, before.view)
  }
  assert.equal(buildProject(project).id, initialId)
})
