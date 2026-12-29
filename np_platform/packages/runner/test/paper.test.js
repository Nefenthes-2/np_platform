import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../../engine/index.js'
import { gameBuild } from '../qa/fixture.js'
import { createRunnerService } from '../index.js'
import { createPaper } from '../src/paper.js'

const line = { points: [0, 0, 1024, 640], color: '#b84124', size: 12 }

function book() {
  const members = ['gm', 'a', 'b', 'c']
  const service = createPaper(() => [...members])
  let counter = 0
  const view = { sessionId: 'session', revision: 5 }
  const query = { kind: 'paper', paperId: service.summary('gm').id, page: 'common',
    revision: 0, sessionId: view.sessionId, members: [] }
  const send = (me, args, read = false) => service.run(me, read,
    { ...query, requestId: ++counter, ...args }, { ...view, role: me === 'gm' ? 'gm' : 'player' })
  const read = (me, args) => send(me, args, true)
  const add = (me, extra = {}) => send(me, { op: 'add', line, version: 0, ...extra })
  return { service, members, send, read, add }
}

test('Листочек · локальный рисунок, точка, смена стола и изоляция от сохранения и карты', t => {
  let changes = 0
  const table = createRunnerService({ onChange: () => { changes++ } })
  t.after(() => table.close())
  assert.equal(table.status().paper, null)
  const build = gameBuild()
  const opened = table.open(createSession(build), build)
  const initial = table.save()
  const page = { kind: 'paper', paperId: opened.paper.id, page: 'personal', members: [] }
  const dot = { ...line, points: [10, 30] }
  const command = { ...page, version: 0, op: 'add', line: dot, requestId: 'draw-one' }
  assert.equal(table.dispatch(command).ok, true)
  assert.equal(table.dispatch(command).duplicate, true)
  assert.equal(changes, 2)
  dot.points[0] = 900
  const read = () => table.check(page).sheet.lines
  assert.deepEqual(read()[0].points, [10, 30])
  read()[0].points[0] = 900
  table.status().paper.pages[0].mine = 100
  assert.deepEqual(read()[0].points, [10, 30])
  assert.equal(table.status().paper.pages[0].mine, 1)
  assert.deepEqual(table.check({ ...page, page: 'common' }).sheet.lines, [])
  assert.deepEqual(table.status().sketches, [])
  assert.deepEqual(table.status().view, opened.view)
  assert.deepEqual(table.save(), initial)
  const next = table.open(createSession(build), build)
  assert.notEqual(next.paper.id, opened.paper.id)
  assert.deepEqual(next.paper.pages, [])
  assert.equal(table.check(page).code, 'SESSION')
  assert.equal(table.dispatch(command).code, 'SESSION')
})

test('Листочек · проверки формы, прав, защиты от повторов и устаревших сессий', () => {
  const { add, read, send, service } = book()
  for (const bad of [null, {}, { ...line, owner: 'gm' }, { ...line, id: 1 }, { ...line, color: 'red' },
    { ...line, size: 0 }, { ...line, size: 41 }, { ...line, size: 2.5 }, { ...line, points: [] },
    { ...line, points: [2, 1, 0] }, { ...line, points: [0, 641] }, { ...line, points: [1025, 0] },
    { ...line, points: [-1, 0] }, { ...line, points: [1, Infinity] }, { ...line, points: [1, NaN] },
    { ...line, points: [1.01, 2] }, { ...line, points: new Array(4) }, { ...line, points: Array(1026).fill(0) }])
    assert.equal(add('a', { line: bad }).code, 'INVALID')
  for (const bad of [{ owner: 'gm' }, { actor: 'gm' }, { role: 'gm' }, { page: 'private' },
    { op: 'undo' }, { page: 'personal', members: ['b'] }, { page: 'group', members: ['a'] },
    { page: 'group', members: ['a', 'a'] }, { requestId: '' }])
    assert.equal(add('a', bad).code, 'INVALID')
  assert.equal(read('a', { page: 'personal', owner: 'b' }).code, 'INVALID')
  assert.equal(read('a', { page: 'group', members: ['a', 'absent'] }).code, 'FORBIDDEN')
  assert.equal(read('a', { paperId: 'old' }).code, 'SESSION')
  assert.equal(add('a', { sessionId: 'old' }).code, 'SESSION')
  assert.equal(add('a', { revision: 6 }).code, 'STALE')
  assert.deepEqual(service.summary('a').pages, [])
  assert.equal(add('a', { requestId: 25 }).ok, true)
  assert.equal(add('a', { requestId: 25 }).duplicate, true)
  assert.equal(add('a', { requestId: 25, line: { ...line, size: 2 } }).code, 'CONFLICT')
  assert.equal(add('b', { requestId: 25 }).ok, true)
  assert.equal(send('a', { op: 'remove', ids: [1, 2], version: 2 }).code, 'FORBIDDEN')
  assert.equal(send('a', { op: 'clearAll', version: 2 }).code, 'FORBIDDEN')
  assert.deepEqual(read('a').sheet.lines.map(l => l.owner), ['a', 'b'])
})

test('Листочек · ластик, очистка и отмена меняют только свои штрихи и сохраняют порядок', () => {
  const { add, read, send } = book()
  for (const me of ['a', 'b', 'a']) assert.equal(add(me).ok, true)
  const ids = () => read('a').sheet.lines.map(l => l.id)
  assert.equal(send('a', { op: 'remove', ids: [1, 3], version: 3 }).ok, true)
  assert.deepEqual(ids(), [2])
  assert.equal(add('b').ok, true)
  assert.equal(send('a', { op: 'undo', version: 5 }).ok, true)
  assert.deepEqual(ids(), [1, 2, 3, 5])
  assert.equal(send('a', { op: 'clear', version: 5 }).code, 'STALE')
  assert.equal(send('a', { op: 'clear', version: 6 }).ok, true)
  assert.deepEqual(ids(), [2, 5])
  assert.equal(send('a', { op: 'undo', version: 7 }).ok, true)
  assert.equal(send('a', { op: 'undo', version: 8 }).ok, true)
  assert.deepEqual(ids(), [1, 2, 5])
  assert.equal(send('gm', { op: 'undo', version: 9 }).code, 'EMPTY')
  assert.equal(send('gm', { op: 'clearAll', version: 9 }).ok, true)
  assert.deepEqual(ids(), [])
  assert.equal(send('a', { op: 'undo', version: 10 }).code, 'EMPTY')
  assert.equal(add('a', { version: 9 }).code, 'STALE')
  assert.equal(add('a', { version: 10 }).ok, true)
})

test('Листочек · ограничение суммарных точек без усечения, после стирания можно продолжить', () => {
  const { add, read, send } = book()
  const points = Array.from({ length: 1024 }, (_, i) => i % 470)
  for (let i = 0; i < 32; i++) assert.equal(add('a', { line: { ...line, points } }).ok, true)
  assert.equal(add('b').code, 'LIMIT')
  assert.equal(read('a').sheet.lines.length, 32)
  assert.equal(send('a', { op: 'clear', version: 32 }).ok, true)
  assert.equal(add('b', { version: 33 }).ok, true)
  assert.equal(send('a', { op: 'undo', version: 34 }).code, 'LIMIT')
  assert.deepEqual(read('a').sheet.lines.map(l => l.owner), ['b'])
})
