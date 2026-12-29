import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { appendPoint, touches } from '../ui/paper-board.js'
import { createPaper } from '../src/paper.js'
import { commandLimit, snapshotLimit } from '../src/channel.js'
import en from '../locales/en.js'

test('Ластик пересекает штрих даже при быстром движении, учитывает точки, размер и края', () => {
  const horizontal = { size: 2, points: [10, 300, 900, 300] }
  assert.ok(touches(horizontal, 420, 20, 430, 590, 6))
  assert.ok(touches(horizontal, 430, 590, 420, 20, 6))
  assert.equal(touches(horizontal, 480, 308, 790, 308, 6), false)
  assert.ok(touches(horizontal, 480, 307, 790, 307, 6))
  assert.ok(touches(horizontal, 6, 300, 6, 300, 3))
  assert.equal(touches(horizontal, 5, 300, 5, 300, 3), false)
  const dot = { size: 40, points: [512, 333] }
  assert.ok(touches(dot, 0, 360, 1024, 360, 7))
  assert.equal(touches(dot, 0, 360, 1024, 360, 6), false)
})

test('Длинный жест сохраняет начало и конец, умещается в запрос Web и TLS при 25 участниках', () => {
  const points = []
  for (let i = 0; i < 10496; i++) {
    appendPoint(points, i % 1025, i % 641)
    const n = points.length
    appendPoint(points, i % 1025, i % 641)
    assert.equal(points.length, n)
    assert.ok(n <= 1024)
  }
  assert.deepEqual(points.slice(0, 2), [0, 0])
  assert.deepEqual(points.slice(-2), [10495 % 1025, 10495 % 641])
  const members = Array.from({ length: 25 }, () => randomUUID())
  const book = createPaper(() => [...members])
  const me = members.at(-1), view = { role: 'player', sessionId: randomUUID(), revision: 45 }
  const read = { kind: 'paper', page: 'group', paperId: book.summary(me).id, members,
    sessionId: view.sessionId, revision: view.revision, requestId: randomUUID() }
  const line = { points, color: '#334433', size: 40 }
  const cmd = { ...read, op: 'add', requestId: randomUUID(), version: 0, line }
  const bytes = item => Buffer.byteLength(JSON.stringify(item))
  assert.ok(bytes({ type: 'dispatch', rpc: randomUUID(), cmd }) < Math.min(commandLimit, 128 * 1024))
  assert.equal(book.run(me, false, cmd, view).ok, true)
  const result = book.run(members[0], true, { ...read, members: [...members].reverse() }, view)
  assert.equal(result.sheet.lines[0].owner, me)
  assert.deepEqual(result.sheet.lines[0].points, points)
  assert.ok(bytes(result) < snapshotLimit)
  for (let i = 1; i < 12; i++)
    assert.ok(book.run(me, false, { ...cmd, members: members.slice(i), requestId: randomUUID() }, view).ok)
  assert.equal(book.run(me, false, { ...cmd, members: members.slice(12), requestId: randomUUID() }, view).code, 'LIMIT')
  assert.equal(book.summary(me).pages.length, 12)
  assert.equal(book.summary(members[0]).pages.length, 1)
  assert.ok(bytes(book.summary(me)) < commandLimit)
  assert.ok(book.run(me, false, { ...cmd, requestId: randomUUID(), version: 1 }, view).ok)
})

test('Английские подписи и ошибки листочка доступны в общей локализации с теми же подстановками', async () => {
  const tokens = s => (s.match(/\{\w+\}/g) ?? []).sort()
  for (const file of ['../ui/paper.js', '../src/paper.js']) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')
    for (const [, key] of source.matchAll(/'([^'\n]*[а-яё][^'\n]*)'/giu)) {
      assert.ok(Object.hasOwn(en, key), key)
      assert.doesNotMatch(en[key], /[а-яё]/iu, key)
      assert.deepEqual(tokens(en[key]), tokens(key), key)
    }
  }
})
