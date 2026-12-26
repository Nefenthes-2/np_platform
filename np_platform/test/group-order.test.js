import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../desktop/examples.js'
import { tryAction } from '../desktop/try-action.js'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../packages/project/index.js'

const seed = 1

function dispatch(table, user, requestId, command) {
  const { sessionId, revision } = table.view(user)
  const packet = { sessionId, revision, requestId, ...command }
  const answer = table.dispatch(user, packet)
  assert.ok(answer.ok, answer.message)
  return answer.view
}

test('Залп · общий бросок и броски по порядку выбора совпадают в пробе, за столом и после загрузки', async () => {
  for (const shared of [false, true]) {
    const source = await example('outpost')
    const block = source.rules.types.Стрелок.actions.Залп.do[1]
    if (shared) block.let.сила = "roll('1d6')"
    else block.do[0].do[0].let.урон = "min(враг.здоровье, roll('1d6'))"
    const build = buildProject(decodeProject(encodeProject(source)))
    for (const цели of [['thrower', 'scout'], ['scout', 'thrower']]) {
      const command = { kind: 'action', actor: 'ira', action: 'Залп', args: { цели } }
      const trial = tryAction(source, { ...command, seed, details: true })
      assert.ok(trial.ok, trial.message)
      assert.deepEqual(trial.rolls.map(r => r.total), shared ? [4] : [4, 1])
      const hits = trial.details.writes.filter(w => w.field === 'здоровье')
      assert.deepEqual(hits.map(w => w.id), цели)
      assert.deepEqual(hits.map(w => w.before - w.after), shared ? [4, 4] : [4, 1])

      const session = createSession(build, { seed })
      dispatch(session, 'gm', 1, { kind: 'assign', player: 'guest', actor: 'ira' })
      const before = session.save()
      const request = { ...command, sessionId: session.view('guest').sessionId, revision: before.revision, requestId: 2 }
      assert.ok(session.check('guest', request).ok)
      assert.deepEqual(session.save(), before)
      const result = dispatch(session, 'guest', 2, command)
      assert.equal(result.entities.ira.fields.силы, 1)
      for (const hit of hits) assert.equal(result.entities[hit.id].fields.здоровье, hit.after)
      const state = decodeSave(encodeSave(build, session.save()), build)
      const restored = createSession(build, { state }).view('gm')
      const reports = restored.journal.at(-1).receipts
      assert.deepEqual(reports.flatMap(r => r.rolls ?? []), trial.rolls)
      assert.deepEqual(reports.flatMap(r => r.log ?? []), trial.log)
      for (const hit of hits) assert.equal(restored.entities[hit.id].fields.здоровье, hit.after)
    }
  }
})

test('Выбор группы · параметры с текстом остаются значениями, невидимых целей нет в описании действия', async () => {
  const source = await example('outpost')
  const actions = source.rules.types.Стрелок.actions
  actions.Отметить = { params: { кто: 'Set<Противник>', кроме: 'Set<Противник>?', теги: 'Set<String>' },
    do: ["log('Готово')"] }
  const table = createSession(buildProject(source))
  dispatch(table, 'gm', 1, { kind: 'assign', player: 'guest', actor: 'ira' })
  dispatch(table, 'gm', 2, { kind: 'hide', actor: 'scout', hidden: true })
  dispatch(table, 'gm', 3, { kind: 'hide', actor: 'thrower', hidden: true })
  dispatch(table, 'gm', 4, { kind: 'hide', actor: 'reserve', hidden: true })
  const { entities } = table.view('guest')
  const pick = entities.ira.actions.find(item => item.name === 'Отметить')
  assert.deepEqual(pick.groupParams, ['кто', 'кроме'])
  assert.deepEqual(pick.params, actions.Отметить.params)
  for (const id of ['scout', 'thrower', 'reserve']) {
    assert.ok(!Object.hasOwn(entities, id))
    assert.ok(!JSON.stringify(pick).includes(id))
  }
  assert.ok(!Object.hasOwn(entities.ira.actions.find(item => item.name === 'Перевязка'), 'groupParams'))
})
