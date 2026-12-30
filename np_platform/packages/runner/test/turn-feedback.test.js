import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { readLanguage, setLanguage } from '../locale.js'
import { turnControls } from '../ui/turn-feedback.js'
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
  assert.ok(result.again && result.newRound)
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

async function room(story) {
  const session = createSession(buildProject(await example(story)), { seed: 1 })
  const view = (user = 'a') => session.view(user)
  function send(user, command) {
    const { sessionId, revision } = view(user)
    const result = session.dispatch(user, { sessionId, revision, requestId: 'turn-' + revision, ...command })
    assert.ok(result.ok, result.message)
  }
  send('gm', { kind: 'assign', actor: 'ira', player: 'a' })
  return { send, view }
}

test('Два владельца. Передача одному герою и завершение хода команды имеют разные последствия', async () => {
  const { view, send } = await room('relay')
  send('gm', { kind: 'assign', actor: 'lev', player: 'b' })
  const before = view()
  const controls = turnControls(before)
  assert.equal(controls.label, 'Передать ход · Лев')
  assert.equal(controls.allLabel, 'Завершить ход команды')
  assert.equal(controls.last, false)
  assert.equal(before.turns.team.canEnd, false)
  assert.match(controls.allTitle, /других игроков/)
  assert.match(turnControls(view('gm')).allTitle, /подтверждение/)
  send('a', { kind: 'endTurn', actor: 'ira' })
  const after = view()
  const summary = turnChanges(before, after, after.journal.at(-1))
  assert.equal(summary.next, 'lev')
  assert.ok(!summary.again && !summary.newRound)
  const lev = turnControls(view('b'))
  assert.ok(lev.last)
  assert.equal(lev.label, lev.allLabel)
  assert.match(lev.title, /Восток/)
  send('b', { kind: 'endTeam', actor: 'lev' })
  const next = view()
  const change = turnChanges(after, next, next.journal.at(-1))
  assert.ok(change.other && change.ended)
  assert.equal(change.next, 'nina')
})

test('По сокращённой очереди нельзя называть адресата, ведущего или последнего в команде', async () => {
  const { view, send } = await room('relay')
  send('gm', { kind: 'assign', actor: 'lev', player: 'b' })
  send('gm', { kind: 'hide', actor: 'lev', hidden: true })
  const before = view(), controls = turnControls(before)
  assert.equal(before.turns.order[1], 'nina')
  assert.equal(controls.label, 'Передать ход')
  assert.equal(controls.last, false)
  assert.doesNotMatch(JSON.stringify(controls), /Лев|Нина/)
  send('a', { kind: 'endTurn', actor: 'ira' })
  const after = view()
  assert.equal(after.turns.current, null)
  assert.equal(turnControls(after).unknown, 'Другой участник')
  const summary = turnChanges(before, after, after.journal.at(-1))
  assert.equal(summary.next, null)
  assert.doesNotMatch(JSON.stringify(summary), /lev|Лев|Нина/)
})

test('Арена. Реальный ответ заканчивает раунд. Чужой текст на листе не служит указанием игроку', async () => {
  const { view, send } = await room('arena')
  const before = view()
  assert.equal(turnControls(before).label, 'Завершить ход')
  send('a', { kind: 'endTurn', actor: 'ira' })
  const next = view(), summary = turnChanges(before, next, next.journal.at(-1))
  assert.ok(summary.again && summary.newRound)
  assert.equal(summary.round, 2)
  assert.equal(summary.next, 'ira')
  assert.ok(summary.changes.find(({ id }) => id === 'ira').items.some(i =>
    i.field === 'силы' && i.before === before.entities.ira.fields.силы && i.after === next.entities.ira.fields.силы))
  assert.doesNotMatch(JSON.stringify(summary), /Ориентир|Нажмите|Завершить ход/)
})

test('Подписи меняют язык, имена остаются авторскими. Безымянный получатель не называется', () => {
  const { view } = pair(), previous = readLanguage()
  view.turns.team = { canEnd: false, nextActor: 'bird' }
  view.entities.bird.label = 'Чайка {name}'
  const snapshot = structuredClone(view)
  try {
    setLanguage('en')
    const en = turnControls(view)
    assert.equal(en.label, 'Pass turn · Чайка {name}')
    assert.equal(en.unknown, 'Another participant')
    assert.doesNotMatch(en.allLabel + en.allTitle + en.waiting, /[а-яё]/i)
    assert.deepEqual(view, snapshot)
    view.entities.bird.anonymous = true
    assert.doesNotMatch(JSON.stringify(turnControls(view)), /Чайка/)
    const { after, entry } = pair()
    assert.deepEqual(turnChanges(view, after, entry).changes, [])
  } finally { setLanguage(previous) }
})
