import assert from 'node:assert/strict'
import test from 'node:test'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { formulaCatalog } from '../desktop/workshop-formulas.js'
import { emptyLayer, workshopBuild } from '../desktop/workshop-layer.js'
import { blankProject, buildProject, decodeSave, encodeSave } from '../packages/project/index.js'

function runner(t, source, save) {
  const game = gameController()
  t.after(() => game.close())
  if (save) game.recover(source, save)
  else game.play(source, { seed: 1 })
  const view = () => game.table.status().view
  const send = (op, data = {}) => game.exchange('workshop.' + op, data, view().sessionId)
  const list = () => send('list')
  async function change(field, expression) {
    const { stamp, formulas } = await list()
    const row = formulas.find(f => f.label.startsWith('Следопыт.' + field + ' · расчёт'))
    assert.ok(row, field)
    const edit = { kind: 'formula', id: row.id, expression }
    const { token } = await send('preview', { stamp, edit })
    assert.equal((await send('apply', { token })).ok, true)
  }
  async function play(command) {
    const result = await game.table.dispatch(command)
    assert.ok(result.ok, result.message)
  }
  return { game, view, change, list, play }
}

test('Северный тракт · после загрузки ранг можно вычислять из уже независимых очков', async t => {
  const source = await example('expedition')
  const original = structuredClone(source)
  const first = runner(t, source)
  const assign = { kind: 'assign', actor: 'ira', player: 'one' }
  await first.play(assign)
  await first.play({ kind: 'assign', actor: 'lev', player: 'two' })
  await first.play({ kind: 'set', actor: 'ira', field: 'опыт', value: 8 })
  await first.change('ранг', '1 + floor(self.опыт / 8)')
  await first.change('очки', '0')
  assert.equal(first.view().entities.ira.fields.ранг, 2)

  const current = runner(t, source, first.game.download())
  await current.play(assign)
  const before = current.view()
  assert.deepEqual(before.pending, ['lev'])
  assert.deepEqual(before.assignments, { ira: 'one', lev: 'two' })
  // The original points formula reads rank. Only the two final edits are live.
  await current.change('ранг', '1 + self.очки')
  const after = current.view()
  assert.equal(after.entities.ira.fields.опыт, 8)
  assert.equal(after.entities.ira.fields.очки, 0)
  assert.equal(after.entities.ira.fields.ранг, 1)
  assert.deepEqual(after.assignments, before.assignments)
  assert.deepEqual(after.pending, before.pending)
  assert.deepEqual(after.journal, before.journal)
  assert.equal(after.revision, before.revision)

  const saved = current.game.download()
  const layer = decodeSave(saved, buildProject(source)).workshop.layer
  assert.deepEqual(layer.formulas.map(row => row.expression), ['1 + self.очки', '0'])
  const restored = runner(t, source, saved)
  assert.deepEqual(restored.view().entities, after.entities)
  assert.deepEqual(restored.view().assignments, after.assignments)
  assert.deepEqual([...restored.view().pending].sort(), ['ira', 'lev'])
  assert.deepEqual((await restored.list()).formulas, (await current.list()).formulas)
  assert.deepEqual(source, original)
})

test('Северный тракт · действительный цикл не меняет ни стол, ни сохранение', async t => {
  const source = await example('expedition')
  const first = runner(t, source)
  await first.change('очки', '0')
  await first.change('ранг', '1 + self.очки')
  const current = runner(t, source, first.game.download())
  const bytes = current.game.download()
  const before = current.view()
  await assert.rejects(current.change('очки', 'self.ранг + 1'), /цикл зависимостей/)
  const basis = buildProject(source)
  const broken = decodeSave(bytes, basis)
  broken.workshop.layer.formulas.find(row => row.expression === '0').expression = 'self.ранг + 1'
  const invalid = encodeSave(basis, broken)
  assert.throws(() => current.game.recover(source, invalid), { code: 'CYCLE' })
  assert.deepEqual(current.view(), before)
  assert.deepEqual(current.game.download(), bytes)
  await current.change('очки', '2')
  assert.equal(current.view().entities.ira.fields.ранг, 3)
})

test('Цепочка из трёх расчётов · порядок записей не меняет сборку и не скрывает ошибки', () => {
  const source = blankProject()
  source.rules.types.Шкала = { fields: {
    начало: { calc: '1' }, середина: { calc: 'self.начало' }, конец: { calc: 'self.середина' },
  } }
  const stock = buildProject(source)
  const [a, b, c] = formulaCatalog(stock.script).map(row => row.id)
  const layer = emptyLayer()
  layer.formulas = [
    { id: a, expression: 'self.середина' },
    { id: b, expression: 'self.конец' },
    { id: c, expression: '0' },
  ]
  const original = structuredClone(layer)
  const build = edits => workshopBuild(stock, source, undefined, edits)
  const expected = build({ ...layer, formulas: [...layer.formulas].reverse() })
  assert.equal(build(layer).id, expected.id)
  assert.deepEqual(layer, original)
  layer.formulas[2].expression = 'self.начало'
  assert.throws(() => build(layer), { code: 'CYCLE' })
  layer.formulas[2].expression = 'self.нетТакогоПоля'
  assert.throws(() => build(layer), /нетТакогоПоля/)
  assert.deepEqual(stock, buildProject(source))
})
