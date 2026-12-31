import test from 'node:test'
import assert from 'node:assert/strict'
import { gameController } from '../../../desktop/game.js'
import { example } from '../../../desktop/examples.js'
import { batchCommand, brushCommand, fieldsFor } from '../ui/world-tools.js'
import { changeNumber, numberNotice, numberRow, numberText } from '../ui/workshop-number.js'
import { objectEdit, parseField } from '../ui/workshop-model.js'
import { readLanguage, setLanguage } from '../locale.js'

test('Runner · отрицательное исходное значение, относительная правка и границы', t => {
  const prior = readLanguage()
  t.after(() => setLanguage(prior))
  const field = { name: 'Эхо', label: 'Эхо', type: 'Number', required: true, min: -10, max: 10, value: -7 }
  assert.equal(numberText(field.value), '=-7')
  assert.equal(parseField(field, numberText(field.value)), -7)
  assert.equal(parseField(field, '-2'), -9)
  assert.equal(parseField(field, '4,5'), 4.5)
  assert.equal(parseField(field, '+5'), -2)
  assert.throws(() => parseField(field, '*2'))
  assert.throws(() => parseField({ ...field, value: null }, '/2'))
  const draft = { custom: [{ type: 'Number', name: field.name, raw: '+3', before: -7 }], label: 'Туман' }
  assert.deepEqual(objectEdit({}, draft).custom, [{ type: 'Number', name: 'Эхо', value: -4 }])
  setLanguage('en')
  assert.throws(() => changeNumber('/0', field), /Эхо · Cannot divide by zero/)
  assert.equal(numberNotice('Максимум 6'), 'Maximum 6')
  assert.equal(numberNotice('Минимум -1.5e+21'), 'Minimum -1.5e+21')
  assert.equal(numberNotice('Максимум людей'), 'Максимум людей')
  assert.match(numberNotice('Правила ограничивают начальное значение «Туман.яркость».'), /limit.*Туман\.яркость/)
})

test('Runner · изменения группы атомарны, кисть не теряет операцию и исключает чужие поля', async context => {
  const home = gameController()
  context.after(() => home.close())
  const doc = await example('lighthouse')
  Object.assign(doc.campaign.entities.lev.fields, { силы: 3, подготовка: 4 })
  home.play(doc, { seed: 1 })
  const view = () => home.table.status().view
  const ids = ['ira', 'lev'], amounts = () => ids.map(id => view().entities[id].fields.силы)
  const entities = ids.map(id => view().entities[id])
  const field = fieldsFor(entities).find(f => f.name === 'силы')
  const batch = expression => batchCommand(view(), ids, { op: 'set', field, expression })
  assert.deepEqual(amounts(), [4, 3])
  assert.equal(numberRow(view(), entities[0], 'силы').value, 4)
  assert.throws(() => batch('/0'))
  assert.throws(() => batch('3; alert()'))
  assert.throws(() => batchCommand(view(), ids, { op: 'set', field, value: 3, expression: '+5' }))
  assert.throws(() => batchCommand({ ...view(), role: 'player' }, ids, { op: 'set', field, expression: '+1' }))
  const ground = entities.map(e => e.position)
  const byBrush = brushCommand(view(), { mode: 'set', field, expression: '/2' }, [...ground, ground[0]])
  assert.deepEqual(byBrush, batch('/2'))
  assert.deepEqual(byBrush, { kind: 'batch', op: 'set', actors: ids, field: 'силы', expression: '/2' })
  assert.ok((await home.table.dispatch(byBrush)).ok)
  assert.deepEqual(amounts(), [2, 1.5])
  const before = home.download()
  const refused = await home.table.dispatch(batchCommand(view(), ['lev', 'ira'], { op: 'set', field, expression: '*3' }))
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'NUMBER_MAX')
  assert.deepEqual(amounts(), [2, 1.5])
  assert.deepEqual(home.download(), before)
  assert.ok((await home.table.dispatch({ kind: 'undoBrush' })).ok)
  assert.deepEqual(amounts(), [4, 3])
})

test('Мастерская · границы из схемы и проверка вычисляемого максимума до применения всех копий', async context => {
  const home = gameController()
  context.after(() => home.close())
  home.play(await example('lighthouse'), { seed: 1 })
  const { sessionId } = home.table.status().view
  const { sources, stamp } = await home.exchange('workshop.list', {}, sessionId)
  const source = sources.find(item => item.id === 'campaign:ira')
  const field = source.fields.find(f => f.name === 'подготовка')
  assert.equal(field.min, 0)
  assert.equal(field.max, 10)
  const before = home.download()
  const edit = { kind: 'create', source: source.id, count: 3, fields: { силы: 5 } }
  await assert.rejects(home.exchange('workshop.preview', { stamp, edit }, sessionId), /ограничивают.*силы/)
  assert.deepEqual(home.download(), before)
})

test('Именованная серия · неверный элемент отменяет всю группу, подпись не становится ID', async t => {
  const game = gameController(), restored = gameController()
  t.after(() => Promise.all([game.close(), restored.close()]))
  const doc = await example('lighthouse')
  doc.rules.types.Узел = { fields: { сила: 2 }, relations: { напарник: 'Узел', наСмене: 'Техник' } }
  doc.campaign.entities.empty_1 = { type: 'Узел', relations: { напарник: 'empty_1', наСмене: 'ira' } }
  game.play(doc)
  const { sessionId } = game.table.status().view
  const { stamp, sources } = await game.exchange('workshop.list', {}, sessionId)
  const source = sources.find(item => item.id === 'type:Узел')
  const self = source.fields.find(field => field.name === 'напарник').options[0].id
  const edit = { kind: 'create', source: source.id, count: 3, hidden: true, fields: { напарник: self, наСмене: 'ira' } }
  const preview = value => game.exchange('workshop.preview', { stamp, edit: value }, sessionId)
  const saved = game.download()
  const labels = ['Вахта 2', '<Лина>', 'ira']
  for (const invalid of [null, 3, [], 'Кира', ['Кира'], labels.concat('Новое имя'), ['Один', 2, 'Три'],
    ['Один', '', 'Три'], ['А', 'Б', 'В\nГ'], ['А', 'Б', 'В'.repeat(257)]])
    await assert.rejects(preview({ ...edit, labels: invalid }))
  await assert.rejects(preview({ ...edit, count: 1, labels: ['А'] }))
  await assert.rejects(preview({ ...edit, labels, label: 'Два варианта' }))
  const plan = await preview({ ...edit, labels })
  assert.deepEqual(game.download(), saved)
  const result = await game.exchange('workshop.apply', { token: plan.token }, sessionId)
  assert.ok(result.ok)
  restored.recover(doc, game.download())
  for (const current of [game, restored]) {
    const { entities } = current.table.status().view
    const ids = ['empty_0', 'empty_2', 'empty_3']
    assert.deepEqual(ids.map(id => entities[id].label), labels)
    for (const id of ids) {
      assert.equal(entities[id].fields.напарник, id)
      assert.equal(entities[id].fields.наСмене, 'ira')
      assert.equal(entities[id].hidden, true)
    }
  }
})
