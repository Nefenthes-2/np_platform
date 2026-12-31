import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../index.js'
import { createSession } from '../../engine/index.js'
import { modifierProject } from '../../engine/qa/modifiers.js'

const path = 'campaign.ui.actions.Настроить.modifier'

test('Привязка живёт в оформлении проекта. Архив сохраняет исходник, партия — отдельную поправку', () => {
  const doc = modifierProject('hex')
  doc.rules.types.Диспетчер = { extends: 'Связист', fields: { этаж: 2 } }
  doc.campaign.entities.vera.type = 'Диспетчер'
  const original = structuredClone(doc)
  const copy = decodeProject(encodeProject(doc))
  assert.deepEqual(copy, original)
  const built = buildProject(copy)
  assert.deepEqual(built.ui.actions.Настроить.modifier, { field: 'навык', param: 'проверка' })
  const game = createSession(built)
  const { sessionId } = game.view('gm')
  const result = game.dispatch('gm', {
    kind: 'modifier', actor: 'vera', action: 'Настроить', by: -1, reason: 'Ливень',
    sessionId, requestId: 'rain', revision: 0,
  })
  assert.ok(result.ok, result.message)
  const saved = decodeSave(encodeSave(built, game.save()), built)
  const restored = createSession(built, { state: saved })
  assert.equal(restored.view('gm').entities.vera.actions.find(a => a.name === 'Настроить').modifier.total, 5)
  delete copy.campaign.ui.actions.Настроить.modifier
  const plain = buildProject(copy)
  assert.notEqual(plain.id, built.id)
  assert.deepEqual(plain.script, built.script)
  assert.equal(Object.hasOwn(plain.ui.actions.Настроить, 'modifier'), false)
  assert.deepEqual(doc, original)
})

test('У автора и движка одинаковые ограничения поля, параметра, цели и одноимённых действий', () => {
  const cases = [
    [null, ''], [true, ''], [{}, '.field'], [{ field: 'навык' }, '.param'],
    [{ field: 'принято', param: 'проверка' }, '.field'],
    [{ field: 'несуществующее', param: 'проверка' }, '.field'],
    [{ field: 'навык', param: 'неизвестный' }, '.param'],
    [{ field: 'навык', param: 'проверка', by: 1 }, ''],
  ]
  for (const [invalid, suffix] of cases) {
    const doc = modifierProject()
    const build = structuredClone(buildProject(doc))
    doc.campaign.ui.actions.Настроить.modifier = invalid
    build.ui.actions.Настроить.modifier = invalid
    assert.throws(() => buildProject(doc), { code: 'INPUT', path: path + suffix })
    assert.throws(() => createSession(build), { code: 'MODIFIER' })
  }
  const doc = modifierProject()
  const wrong = { params: { проверка: 'Number' }, do: [] }
  // Незаполненный тип тоже может впоследствии появиться в игре.
  doc.rules.types.Дрон = { fields: { заряд: 3 }, actions: { Настроить: wrong } }
  assert.throws(() => buildProject(doc), { code: 'INPUT', path: path + '.field' })
  doc.rules.types.Дрон.fields.навык = 5
  wrong.params.проверка = 'Number?'
  assert.throws(() => buildProject(doc), { code: 'INPUT', path: path + '.param' })
  wrong.params.проверка = 'Number'
  assert.doesNotThrow(() => buildProject(doc))
  doc.rules.types.Дрон = { fields: { заряд: 3 }, statuses: { Передача: { duration: 1, grants: { Настроить: wrong } } } }
  assert.throws(() => buildProject(doc), { code: 'INPUT', path })
  doc.rules.types.Дрон = { fields: { заряд: 3 }, relations: { носит: 'Связист' },
    grantTo: 'носит', grants: { Настроить: wrong } }
  assert.throws(() => buildProject(doc), { code: 'INPUT', path })
})

test('Нельзя превратить координату клетки или адрес цели в служебный параметр проверки', () => {
  const doc = modifierProject()
  const check = doc.campaign.ui.actions.Настроить
  const action = doc.rules.types.Связист.actions.Настроить
  action.params.y = 'Number'
  check.input = { kind: 'cell', x: 'проверка', y: 'y' }
  assert.throws(() => buildProject(doc), { code: 'INPUT', path })
  delete check.input
  doc.campaign.ui.actions.Перехват.modifier.param = 'цель'
  assert.throws(() => buildProject(doc), { code: 'INPUT', path: 'campaign.ui.actions.Перехват.modifier.param' })
})
