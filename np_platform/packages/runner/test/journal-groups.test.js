import test from 'node:test'
import assert from 'node:assert/strict'
import { travelLog, travelTitle } from '../ui/travel-log.js'

const view = { entities: { a: { label: 'Ира' }, b: { label: 'Лев' } } }
const walk = (revision, actor) => ({ kind: 'action', text: 'Шаг', actor, revision, travel: true })

test('Five alternating guest moves are one display row, all original entries remain available', () => {
  const entries = [walk(1,'a'), walk(2,'b'), walk(6,'a'), { ...walk(7,'a'), kind: 'route' }, walk(8,'b')]
  const original = structuredClone(entries)
  const rows = travelLog(entries)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].revision, 8)
  assert.equal(travelTitle(rows[0],view), 'Путь · Ира, Лев · 5 команд')
  assert.deepEqual(rows[0].entries, original)
  assert.deepEqual(entries, original)
})

test('Pauses, encounters, other effects and Fight keep separate rows in both views', () => {
  const first = walk(1,'a'), last = walk(3,'a')
  for (const event of [
    { ...walk(2,'b'), travel: undefined }, { kind: 'pause', revision: 2 },
    { ...walk(2,'a'), changes: [{ id: 'b', field: 'HP', before: 12, after: 10 }] },
    { kind: 'route', motion: { free: true, zone: 'Fight' }, revision: 2 },
    ...[{ log: ['Звон'] }, { rolls: [{ total: 6 }] }, { warnings: ['Деление на ноль'] }]
      .map(receipt => ({ kind: 'action', motion: { free: true }, receipts: [receipt], revision: 2 })),
  ]) assert.deepEqual(travelLog([first,event,last]), [first,event,last])
})

test('Long host walks retain command order, public labels and the original receipts', () => {
  const entries = Array.from({ length: 170 }, (_, i) => ({
    command: { actor: 'b' }, motion: { free: true }, kind: 'route', revision: i+1, receipts: [{ changes: [] }],
  }))
  const [row] = travelLog(entries)
  assert.equal(travelTitle(row,view), 'Путь · Лев · 170 команд')
  assert.equal(row.entries[169], entries[169])
  assert.deepEqual(travelLog([]), [])
})
