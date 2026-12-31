import test from 'node:test'
import assert from 'node:assert/strict'
import { tryAction } from '../desktop/try-action.js'
import { modifierProject } from '../packages/engine/qa/modifiers.js'
import { createSession } from '../packages/engine/index.js'
import { buildProject } from '../packages/project/index.js'

test('Проба поправки в Maker и исполнение в Runner берут одну основу, не меняя черновик', () => {
  const project = modifierProject()
  const original = structuredClone(project)
  const base = { actor: 'vera', action: 'Настроить', args: {}, seed: 782 }
  for (const by of [0, -2, 5, -3]) {
    const trial = tryAction(project, { ...base, adjustment: by, details: true })
    assert.deepEqual(trial.modifier, { base: 6, by, total: 6 + by })
    const session = createSession(buildProject(project), { seed: base.seed })
    const send = cmd => {
      const { sessionId, revision } = session.view('gm')
      return session.dispatch('gm', { ...cmd, revision, sessionId, requestId: revision + 1 })
    }
    if (by) assert.ok(send({ kind: 'modifier', actor: base.actor, action: base.action, by }).ok)
    const result = send({ kind: 'action', actor: base.actor, action: base.action, args: {} })
    assert.equal(result.ok, by >= -2)
    assert.equal(trial.ok, result.ok)
    const { fields } = session.view('gm').entities.vera
    assert.equal(fields.навык, 6)
    if (result.ok) assert.equal(trial.changes.find(change => change.field === 'сигнал').after, fields.сигнал)
    else assert.equal(trial.code, 'WHEN')
  }
  assert.deepEqual(project, original)
  assert.deepEqual(base.args, {})
})

test('Проба показывает вычисляемое поле и цель, отбрасывает подмену параметра и недопустимые поправки', () => {
  const project = modifierProject('hex')
  const options = { actor: 'vera', action: 'Перехват', args: { цель: 'mark' } }
  const trial = tryAction(project, { ...options, adjustment: -1 })
  assert.ok(trial.ok)
  assert.deepEqual(trial.modifier, { base: 18, by: -1, total: 17 })
  for (const adjustment of [0.5, '2', 10000, -10000, NaN, Infinity])
    assert.equal(tryAction(project, { ...options, adjustment }).code, 'MODIFIER')
  assert.equal(tryAction(project, { ...options, args: { цель: 'mark', итог: 18 } }).code, 'MODIFIER')
  assert.equal(tryAction(project, { actor: 'vera', action: 'Отдохнуть', adjustment: 4 }).code, 'MODIFIER')
  assert.ok(tryAction(project, { actor: 'vera', action: 'Отдохнуть' }).ok)
})
