import test from 'node:test'
import assert from 'node:assert/strict'
import { foreignEntry, sameSeat, turnChanges } from '../ui/turns.js'

function pair() {
  const view = {
    sessionId: 'А', role: 'player', revision: 6, scene: 'башня', map: { board: { id: 'зал' } },
    turns: { mode: 'turns', round: 1, participants: ['bird', 'watch'], current: 'watch' },
    entities: {
      bird: { id: 'bird', label: 'Чайка', controlled: true, assigned: true,
        fields: { сила: 8, рана: false, скрытый: 92 },
        fieldInfo: { сила: { type: 'Number', label: 'Силы', maxField: 'предел' },
          рана: { type: 'Boolean', label: 'Пробоина' }, скрытый: { type: 'Number', compact: false } },
        statuses: {},
      },
      watch: { id: 'watch', label: 'Дозор', fields: {}, fieldInfo: {}, statuses: {}, controlled: false, assigned: false },
    },
  }
  const after = structuredClone(view)
  after.revision++
  after.turns.current = 'bird'
  after.turns.round++
  after.entities.bird.statuses.Пробоина = { remaining: 2 }
  after.entities.bird.fields = { сила: 3, рана: true, скрытый: 45 }
  const entry = { kind: 'endTurn', revision: 7, actor: 'watch', text: 'Дозор завершает ход' }
  return { view, after, entry }
}

test('В сводке только видимые изменения. Один статус не дублирует текст на листе', () => {
  const { view, after, entry } = pair()
  assert.ok(foreignEntry(after, entry))
  const result = turnChanges(view, after, entry)
  assert.equal(result.next, 'bird')
  assert.equal(result.other, true)
  assert.equal(result.round, 2)
  assert.deepEqual(result.changes[0].items.map(i => [i.label, i.before, i.after]), [
    ['Силы', 8, 3], ['Пробоина', undefined, 'наложен'],
  ])
  assert.equal(result.changes.length, 1)
  assert.doesNotMatch(JSON.stringify(result), /скрытый/)
})

test('Один человек за двух героев и автоответ без изменения current не считаются ходом чужого игрока', () => {
  const { view, after, entry } = pair()
  view.entities.watch.assigned = after.entities.watch.assigned = true
  assert.ok(!foreignEntry(after, entry))
  after.turns.current = 'watch'
  const result = turnChanges(view, after, entry)
  assert.ok(result.ended && !result.other)
  assert.equal(result.next, 'watch')
  assert.equal(result.changes[0].items[0].after, 3)
})

test('Устаревшая запись, разрыв, другое место, смена доски или прав не создают ложную историю', () => {
  const { view, after, entry } = pair()
  assert.ok(sameSeat(view, after))
  assert.equal(turnChanges(view, after, { ...entry, revision: 6 }), undefined)
  assert.equal(turnChanges(view, after, undefined), undefined)
  for (const change of [
    { revision: 9 }, { sessionId: 'Б' }, { role: 'gm' }, { scene: 'двор' },
    { map: { board: { id: 'башня' } } }, { entities: { watch: view.entities.watch } },
  ]) {
    const next = { ...after, ...change }
    assert.ok(!sameSeat(view, next))
    assert.equal(turnChanges(view, next, { ...entry, revision: next.revision }), undefined)
  }
  delete after.entities.watch
  assert.equal(turnChanges(view, after, entry), undefined)
})

test('Туман и открытие характеристик не пересказывают закрытые данные', () => {
  const { view, after, entry } = pair()
  delete after.entities.bird.fieldInfo.сила
  delete view.entities.bird.statuses
  delete view.entities.bird.fieldInfo.рана
  assert.deepEqual(turnChanges(view, after, entry).changes, [])
  after.turns.mode = 'free'
  assert.equal(turnChanges(view, after, entry), undefined)
})

test('Промежуточные чужие действия отмечаются отдельно, без имитации конца хода и без дублирования своих', () => {
  const { view, after, entry } = pair()
  const action = { ...entry, kind: 'action' }
  const result = turnChanges(view, after, action)
  assert.ok(result.other && !result.ended)
  assert.equal(result.next, null)
  assert.equal(turnChanges(view, after, { ...action, actor: 'bird' }), undefined)
  assert.ok(!foreignEntry({ ...after, role: 'gm' }, entry))
})
