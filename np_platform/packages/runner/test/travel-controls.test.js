import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { costText, directionPath, freeMovement, predictedPath, refusal, samePath, sameTravel, travelAction } from '../ui/actions.js'

const project = JSON.parse(readFileSync(new URL('../../../examples/travel-five.json', import.meta.url), 'utf8'))
const build = buildProject(project)
const walk = (actor, x, y, kind = 'action') => ({ kind, actor, action: 'Walk', args: { x, y } })

function table(game = build) {
  const session = createSession(game, { seed: 87 })
  const guest = 'guest'
  let seq = 0
  function request(who, command) {
    const { sessionId, revision } = session.view(who)
    return { ...command, sessionId, revision, requestId: 'test-' + ++seq }
  }
  function play(who, command) {
    const answer = session.dispatch(who, request(who, command))
    assert.ok(answer.ok, answer.message)
  }
  play('gm', { kind: 'assign', actor: 'p1', player: guest })
  play('gm', { kind: 'assign', actor: 'p2', player: 'other' })
  return { session, play, request, guest, see: () => session.view(guest) }
}

test('Цена пути показывает проверенную сумму без прогноза остатка и только для свободного движения', () => {
  const view = { mode: { flow: 'free' }, entities: { a: {
    fields: { fuel: 4 }, fieldInfo: { fuel: { label: 'Топливо' }, oil: { label: 'Масло' } },
  } } }
  const action = { input: { kind: 'cell', movement: true } }
  const costs = [{ id: 'a', field: 'fuel', amount: 17 }, { id: 'a', field: 'oil', amount: 2 }]
  assert.equal(freeMovement(view, action), true)
  assert.equal(costText(view, costs, true), 'Цена пути · Топливо 17 · Масло 2')
  assert.equal(costText(view, costs), 'Топливо −17 · Масло −2')
  assert.equal(costText(view, [], true), 'Без видимых затрат')
  assert.equal(costText(view, [{ id: 'a', field: 'вода', amount: 1 }], true), 'Цена пути · вода 1')
  assert.equal(freeMovement(view, { input: { kind: 'cell' } }), false)
  assert.equal(freeMovement(view, { input: { kind: 'entity' } }), false)
  assert.equal(freeMovement({ mode: { flow: 'turns' } }, action), false)
  assert.equal(freeMovement({ turns: { mode: 'free' } }, action), true)
})

test('Прогноз хранит исходное намерение и не трогает позицию, туман, цену или журнал', () => {
  const { session, see, play, guest, request } = table()
  const before = see()
  const original = structuredClone(before)
  const cmd = request(guest, walk('p1', 3, 2))
  const check = session.check(guest, cmd)
  assert.ok(check.ok)
  assert.deepEqual(check.costs, [{ id: 'p1', field: 'energy', amount: 1 }])
  assert.deepEqual(predictedPath(before, cmd), [{ x: 3, y: 2 }])
  play('other', walk('p2', 3, 4))
  const latest = see()
  assert.ok(sameTravel(before, latest, cmd.actor, cmd.action))
  assert.deepEqual(predictedPath(latest, cmd), [{ x: 3, y: 2 }])
  assert.deepEqual(before, original)
  assert.deepEqual(latest, see())
  assert.equal(cmd.revision, before.revision)
  assert.deepEqual(cmd.args, { x: 3, y: 2 })
  const confirmed = session.dispatch(guest, cmd)
  assert.ok(confirmed.ok, confirmed.message)
  assert.equal(confirmed.view.revision, before.revision + 2)
  assert.equal(confirmed.view.entities.p1.fields.energy, 1000)
  assert.equal(confirmed.view.entities.p1.fields.steps, 1)
  assert.equal(confirmed.view.entities.p2.fields.steps, 1)
  assert.equal(sameTravel(before, confirmed.view, cmd.actor, cmd.action), false)
  assert.equal(predictedPath(confirmed.view, cmd), undefined)
})

test('Пять путников · цена проверяется до шага, энергия возвращается после шага и в свой ход', () => {
  const { session, play, request, guest, see } = table()
  const actor = () => see().entities.p1.fields
  const empty = () => play('gm', { kind: 'set', actor: 'p1', field: 'energy', value: 0 })
  const check = (cmd, amount) => {
    const before = see()
    const result = session.check(guest, request(guest, cmd))
    assert.ok(result.ok, result.message)
    assert.deepEqual(result.costs, [{ id: 'p1', field: 'energy', amount }])
    assert.deepEqual(see(), before)
    return result
  }
  empty()
  const route = walk('p1', 5, 2, 'route')
  assert.equal(check(route, 3).path.length, 3)
  assert.equal(actor().energy, 0)
  play(guest, route)
  assert.equal(actor().energy, 1000)
  assert.equal(actor().steps, 3)
  empty()
  play('gm', { kind: 'mode', mode: 'Fight', participants: ['p1', 'p2'] })
  assert.equal(actor().energy, 1000)
  const step = walk('p1', 6, 2)
  check(step, 1)
  play(guest, step)
  assert.equal(actor().energy, 999)
  assert.equal(actor().steps, 4)
  play(guest, { kind: 'endTurn', actor: 'p1' })
  assert.equal(see().turns.current, 'p2')
  assert.equal(actor().energy, 999)
  play('other', { kind: 'endTurn', actor: 'p2' })
  assert.equal(see().turns.current, 'p1')
  assert.equal(actor().energy, 1000)
  assert.equal(actor().steps, 4)
})

test('Без событий пополнения прежняя цена списывается один раз даже при повторной доставке', () => {
  const legacy = structuredClone(project)
  const { Travel, Fight } = legacy.campaign.scene.modes
  Travel.stepStart = null
  delete Travel.stepEnd
  Fight.turnStart = null
  const { session, guest, request, see } = table(buildProject(legacy))
  const cmd = request(guest, walk('p1', 5, 2, 'route'))
  const check = session.check(guest, cmd)
  assert.deepEqual(check.costs, [{ id: 'p1', field: 'energy', amount: 3 }])
  assert.ok(session.dispatch(guest, cmd).ok)
  assert.equal(session.dispatch(guest, cmd).duplicate, true)
  assert.equal(see().entities.p1.fields.energy, 997)
  assert.equal(see().entities.p1.fields.steps, 3)
})

test('Утрата контроля, другая доска, пауза, замена способности и бой отменяют прогноз', () => {
  const { see, play, request, guest } = table()
  const view = see(), cmd = request(guest, walk('p1', 3, 2))
  const keeps = next => sameTravel(view, next, 'p1', 'Walk')
  for (const change of [
    next => next.sessionId = 'new-session',
    next => next.role = 'gm',
    next => next.mode.id = 'Camp',
    next => next.map.board = { id: 'island' },
    next => next.entities.p1.actions[0].via = { source: 'other-item' },
    next => next.entities.p1.actions[0].input.movement = false,
    next => next.entities.p1.controlled = false,
    next => next.entities.p1.position = { x: 3, y: 2 },
    next => next.paused = true,
    next => next.revision--,
  ]) {
    const next = structuredClone(view)
    change(next)
    assert.equal(keeps(next), false)
  }
  assert.equal(travelAction(view, 'p2', 'Walk'), undefined)
  assert.equal(travelAction(view, 'p1', 'Signal'), undefined)
  assert.equal(predictedPath(view, { ...cmd, actor: 'p2' }), undefined)
  assert.equal(predictedPath(view, { ...cmd, kind: 'place' }), undefined)
  assert.equal(predictedPath(view, { ...cmd, revision: view.revision + 1 }), undefined)
  play('gm', { kind: 'mode', mode: 'Fight', participants: ['p1', 'p2'] })
  const fight = see()
  assert.equal(fight.turns.mode, 'turns')
  assert.equal(fight.entities.p1.actions.find(a => a.name === 'Walk').input.movement, true)
  assert.equal(keeps(fight), false)
  assert.equal(predictedPath(fight, request(guest, walk('p1', 3, 2))), undefined)
})

test('Портрет не рисуется через туман, закрытую клетку или разрыв траектории', () => {
  const { session, see, play, guest, request } = table()
  const cmd = request(guest, walk('p1', 6, 2, 'route'))
  const check = session.check(guest, cmd)
  assert.ok(check.ok)
  const view = see()
  assert.deepEqual(predictedPath(view, cmd, check.path), check.path)
  assert.equal(predictedPath(view, cmd, check.path.slice(1)), undefined)
  assert.equal(predictedPath(view, cmd, []), undefined)
  const blocked = structuredClone(view)
  blocked.map.tiles[check.path[1].y][check.path[1].x] = 0
  assert.equal(predictedPath(blocked, cmd, check.path), undefined)
  play(guest, walk('p1', 8, 2, 'route'))
  play(guest, walk('p1', 14, 2, 'route'))
  const back = request(guest, walk('p1', 2, 2, 'route'))
  const memory = session.check(guest, back)
  assert.ok(memory.ok)
  assert.equal(see().map.fog.rows[2][2], '1')
  assert.equal(predictedPath(see(), back, memory.path), undefined)
  assert.equal(see().map.fog.rows[2][22], '0')
})

test('Прогноз прохода и общей клетки следует разрешению хоста на видимом маршруте', () => {
  const closed = structuredClone(project)
  closed.campaign.scene.modes.Travel.blockPieces = true
  for (const [game, pass] of [[build, true], [buildProject(closed), false]]) {
    const { session, play, request, guest, see } = table(game)
    play('gm', { kind: 'place', actor: 'p2', x: 4, y: 4 })
    const view = see()
    assert.equal(travelAction(view, 'p1', 'Walk').input.passThrough === true, pass)
    const goal = request(guest, walk('p1', 6, 6, 'route'))
    const route = session.check(guest, goal)
    assert.ok(route.ok, route.message)
    assert.equal(route.path.some(({ x, y }) => x === 4 && y === 4), pass)
    assert.deepEqual(predictedPath(view, goal, route.path), route.path)
    const direct = [{ x: 3, y: 3 }, { x: 4, y: 4 }, { x: 5, y: 5 }, { x: 6, y: 6 }]
    assert.equal(!!predictedPath(view, goal, direct), pass)
    const occupied = request(guest, walk('p1', 4, 4, 'route'))
    const landing = session.check(guest, occupied)
    assert.equal(landing.ok, pass)
    assert.equal(!!travelAction(view, 'p1', 'Walk').input.stackable, pass)
    assert.deepEqual(predictedPath(view, occupied, direct.slice(0, 2)), pass ? landing.path : undefined)
    assert.deepEqual(view, see())
  }
})

test('Стрелка предлагает прямой проход до ближайшей видимой свободной клетки и отклоняет обход', () => {
  const from = { x: 2, y: 4 }
  const at = (x, y) => ({ x, y, light: 2, cost: 1, entity: x === 3 || x === 4 ? { id: 'ally' + x } : undefined })
  const planned = directionPath(from, [1, 0], at, true)
  assert.deepEqual(planned.path, [{ x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }])
  assert.ok(samePath(planned.path, structuredClone(planned.path)))
  assert.ok(!samePath(planned.path, planned.path.slice(0, 2)))
  assert.ok(!samePath(planned.path, [{ x: 3, y: 5 }, ...planned.path.slice(1)]))
  assert.ok(!samePath(planned.path, undefined))
  assert.match(directionPath(from, [1, 0], at, false).message, /занята/)
  assert.match(directionPath(from, [1, 0], at).message, /занята/)
  for (const barrier of [null, { light: 1 }, { light: 0 }, { light: 2, cost: 0 }]) {
    const calls = []
    const result = directionPath(from, [1, 0], (x, y) => {
      calls.push(x)
      return x === 4 ? barrier : at(x, y)
    }, true)
    assert.deepEqual(calls, [3, 4])
    assert.equal(result.target, undefined)
    assert.ok(result.message)
  }
})

test('Видимый конфликт, устаревший выбор и защищённый отказ различаются без догадок о причине', () => {
  const conflict = refusal({ code: 'OCCUPIED', message: 'p5' }, true)
  assert.match(conflict, /занята/)
  assert.doesNotMatch(conflict, /p5/)
  assert.match(refusal({ code: 'STALE' }, true), /изменилось/)
  assert.doesNotMatch(refusal({ code: 'RULE' }, true), /занята|видим|скрыт|герой|p5/)
})
