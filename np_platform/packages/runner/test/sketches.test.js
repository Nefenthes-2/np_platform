import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { knownStroke, receivedSketches } from '../src/sketches.js'
import { gameBuild } from '../qa/fixture.js'

const xy = (x, y) => ({ x, y })
const line = (shape = 'line') => ({ shape, color: '#41Acdf', from: xy(0.5, 0.5), to: xy(4.5, 0.5) })
const command = (op, args) => ({ kind: 'sketch', board: 'маяк', op, ...args })
const add = (requestId, shape) => command('add', { requestId, line: line(shape) })

test('knownStroke · конец, середина, угол, короткое пересечение и ребро проверяются в обоих направлениях', () => {
  const tiles = [[0, 7, 1], [1, null, 2], [1, 1, 1]]
  function verify(a, b, allowed) {
    assert.equal(knownStroke(tiles, a, b), allowed)
    assert.equal(knownStroke(tiles, b, a), allowed)
  }
  verify(xy(0, 0), xy(2.999, 0), true)
  verify(xy(0, 0), xy(0, 2.99), true)
  verify(xy(0.5, 1.5), xy(2.5, 1.5), false)
  verify(xy(1.1, 0.2), xy(1.1, 2.8), false)
  verify(xy(0, 0), xy(2, 2), false)
  verify(xy(0.5, 1.5), xy(1.5, 0.5), false)
  verify(xy(0.5, 1.5), xy(1.500000001, 0.5), false)
  verify(xy(0.5, 1.5), xy(1.499999999, 0.5), true)
  verify(xy(0, 2), xy(2.9, 2), false)
  verify(xy(2, 0), xy(2, 2.9), false)
  for (const point of [xy(1.9, 1.5), xy(0, -0.01), xy(3, 0), xy(0, 3), xy(NaN, 0), xy(0, Infinity),
    xy('0', 0), {}, null]) verify(xy(0.5, 0.5), point, false)
  for (const map of [undefined, [], [[]], [[1], []], [[1], null]])
    assert.equal(knownStroke(map, xy(0, 0), xy(0, 1)), false)
})

test('Клиент принимает только ограниченный список видимых штрихов и понимает старый ответ без списка', () => {
  const view = { map: { tiles: [[1, 0, 1, 2, 1]] } }
  const stroke = { id: 'a', owner: 'gm', ...line() }
  assert.deepEqual(receivedSketches(view), [])
  assert.deepEqual(receivedSketches(view, {}), [])
  assert.deepEqual(receivedSketches(view, Array(129).fill(stroke)), [])
  assert.deepEqual(receivedSketches(view, [null, { ...stroke, id: 1 }, { ...stroke, owner: '' },
    { ...stroke, role: 'gm' }, { ...stroke, to: { ...stroke.to, label: 'x' } }, stroke]), [stroke])
  view.map.tiles[0][1] = null
  assert.deepEqual(receivedSketches(view, [stroke]), [])
  assert.deepEqual(receivedSketches({ map: null }, [stroke]), [])
})

test('Локальные штрихи не зависят от хода, чата и снимка. Повтор не воскрешает удалённое', t => {
  const updates = []
  const runner = createRunnerService({ onChange: status => updates.push(status) })
  t.after(() => runner.close())
  const build = gameBuild()
  assert.deepEqual(runner.status().sketches, [])
  const { view } = runner.open(createSession(build), build)
  const before = runner.save()
  const original = add(0)
  assert.equal(runner.dispatch(original).ok, true)
  const first = structuredClone(updates.at(-1).sketches[0])
  assert.equal(typeof first.id, 'string')
  assert.deepEqual(first, { id: first.id, owner: 'gm', ...line() })
  original.line.to.x = 0
  updates.at(-1).sketches[0].from.y = -10
  runner.status().sketches.length = 0
  assert.deepEqual(runner.status().sketches, [first])

  const again = add(0)
  again.line = { to: again.line.to, from: again.line.from, color: again.line.color, shape: 'line' }
  assert.equal(runner.dispatch(again).duplicate, true)
  assert.equal(runner.dispatch(add(0, 'arrow')).code, 'CONFLICT')
  assert.equal(updates.length, 2)
  assert.equal(runner.dispatch(add('0', 'arrow')).ok, true)
  assert.equal(runner.dispatch(add('third', 'inward')).ok, true)
  const drawn = runner.status().sketches
  assert.deepEqual(drawn.map(s => s.shape), ['line', 'arrow', 'inward'])
  assert.equal(new Set(drawn.map(s => s.id)).size, 3)
  const remove = command('remove', { id: first.id, requestId: 'erase' })
  assert.equal(runner.dispatch(remove).ok, true)
  assert.equal(runner.dispatch(remove).duplicate, true)
  assert.equal(runner.dispatch(again).duplicate, true)
  assert.deepEqual(runner.status().sketches, drawn.slice(1))
  const clear = command('clear', { requestId: 'clear' })
  assert.equal(runner.dispatch(clear).ok, true)
  assert.deepEqual(runner.status().sketches, [])
  runner.dispatch(add(4))
  assert.equal(runner.dispatch(clear).duplicate, true)
  assert.equal(runner.status().sketches.length, 1)
  assert.deepEqual(runner.status().view, view)
  assert.deepEqual(runner.status().chat, [])
  assert.deepEqual(runner.save(), before)
  assert.equal(runner.dispatch({ kind: 'endTurn', actor: 'ира', requestId: 0 }).ok, true)
  assert.equal(runner.status().sketches.length, 1)
  assert.equal(runner.dispatch({ ...add(4), revision: view.revision }).duplicate, true)
  const afterTurn = runner.save()
  assert.equal(runner.dispatch({ ...add(5), revision: view.revision }).ok, true)
  const current = runner.status().sketches
  assert.equal(current.length, 2)
  for (const cmd of [command('remove', { id: current[0].id }), command('clear'), command('clearAll')])
    assert.equal(runner.dispatch({ ...cmd, revision: view.revision }).code, 'STALE')
  assert.deepEqual(runner.status().sketches, current)
  assert.deepEqual(runner.save(), afterTurn)
})

test('Строгая форма команд и геометрия, граница 0.12, только текущая карта и сессия', t => {
  const gm = createRunnerService()
  t.after(() => gm.close())
  const build = gameBuild()
  gm.open(createSession(build), build)
  const original = add(10)
  const invalid = [
    { owner: 'gm' }, { actor: 'ира' }, { op: 'clearAll' }, { op: 'append' }, { requestId: -1 },
    { requestId: '' }, { requestId: {} }, { revision: NaN }, { line: [] }, { line: null },
    ...[{ owner: 'gm' }, { id: 'my-id' }, { shape: 'text' }, { color: '#abc' }, { color: '#11111111' },
      { color: 'red' }, { color: '#ffffff\n' }, { color: ['#ffffff'] },
      { from: { x: 0, y: 1, label: 'x' } }, { from: null }, { from: xy(0, -1) },
      { from: xy(5, 1) }, { to: xy(0, 3) }, { to: xy(null, 0) }, { to: xy(Infinity, 1) },
      { to: xy(NaN, 1) }, { to: xy(0.61999, 0.5) }].map(patch => ({ line: { ...line(), ...patch } })),
  ]
  for (const extra of invalid) assert.equal(gm.dispatch({ ...original, ...extra }).code, 'INVALID')
  for (const cmd of [command('remove'), command('remove', { id: 1 }), command('clear', { id: 'x' }),
    command('clearAll', { owner: 'gm' })]) assert.equal(gm.dispatch(cmd).code, 'INVALID')
  assert.equal(gm.dispatch({ ...original, board: 'архив' }).code, 'BOARD')
  assert.equal(gm.dispatch({ ...original, sessionId: 'old' }).code, 'SESSION')
  assert.equal(gm.dispatch({ ...original, revision: 1 }).code, 'STALE')
  assert.equal(gm.check(original).ok, false)
  assert.deepEqual(gm.status().sketches, [])
  assert.equal(gm.dispatch({ ...original, line: { ...line(), from: xy(0, 0), to: xy(0.12, 0) } }).ok, true)
  delete build.scene.map
  gm.open(createSession(build), build)
  assert.equal(gm.status().view.map, null)
  assert.equal(gm.dispatch(original).code, 'BOARD')
})

test('32 своих, удаление освобождает место. Загрузка, замена редакции и закрытие очищают слой', t => {
  const runner = createRunnerService()
  t.after(() => runner.close())
  const build = gameBuild()
  const session = createSession(build)
  const { view } = runner.open(session, build)
  for (let i = 0; i < 32; i++) assert.equal(runner.dispatch(add(i)).ok, true)
  const lines = runner.status().sketches
  assert.equal(runner.dispatch(add(31)).duplicate, true)
  assert.equal(runner.dispatch(add(32)).code, 'LIMIT')
  assert.deepEqual(runner.status().sketches, lines)
  runner.dispatch(command('remove', { id: lines[3].id }))
  assert.equal(runner.dispatch(add(32)).ok, true)
  session.restore(runner.save())
  assert.deepEqual(runner.status().sketches, [])
  assert.equal(runner.dispatch({ ...add(1), sessionId: view.sessionId }).code, 'SESSION')
  assert.equal(runner.dispatch(add(1, 'inward')).ok, true)
  assert.equal(runner.status().sketches.length, 1)
  assert.throws(() => runner.replace(createSession(build), build, () => { throw Error('отмена') }), /отмена/)
  assert.equal(runner.status().sketches.length, 1)
  const next = runner.replace(createSession(build), build, () => {})
  assert.deepEqual(next.sketches, [])
  assert.equal(runner.dispatch(add(1)).ok, true)
  assert.deepEqual(runner.close().sketches, [])
})
