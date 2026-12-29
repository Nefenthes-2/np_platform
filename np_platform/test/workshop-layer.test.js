import assert from 'node:assert/strict'
import test from 'node:test'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'
import { openRules } from '../desktop/open-rules.js'
import { blankProject, buildProject, decodeSave, encodeSave } from '../packages/project/index.js'

function start(t, source, save) {
  const game = gameController()
  t.after(() => game.close())
  if (save) game.recover(source, save)
  else game.play(source, { seed: 201 })
  const view = () => game.table.status().view
  const send = (op, data = {}) => game.exchange(op, data, view().sessionId)
  const list = () => send('workshop.list')
  async function edit(edit) {
    const { stamp } = await list()
    const before = game.download(), timeline = game.table.ownerGameId()
    const plan = await send('workshop.preview', { stamp, edit })
    assert.deepEqual(game.download(), before)
    const result = await send('workshop.apply', { token: plan.token })
    assert.equal(result.ok, true)
    assert.equal(game.table.ownerGameId(), timeline)
    assert.equal(result.id, plan.id)
    return plan
  }
  async function priority(settings) {
    const { id } = await send('packs.preview', { settings })
    await send('packs.confirm', { id })
  }
  return { game, list, send, edit, view, priority }
}

test('Второй визит в свои поля берёт живые значения, прежняя заготовка сохраняется отдельно', async t => {
  const source = blankProject()
  const { game, edit, list, view } = start(t, source)
  const fields = [{ name: 'слух', type: 'String', value: '' },
    { name: 'идти', type: 'Boolean', value: false }, { name: 'счёт', type: 'Number', value: 0 }]
  const { id } = await edit({ kind: 'create', source: null, custom: fields })
  assert.equal(id, 'empty_0')
  await edit({ kind: 'capture', id, label: 'Начало' })
  const update = await game.table.dispatch({ kind: 'set', actor: id, field: 'счёт', value: 7 })
  assert.ok(update.ok, update.message)
  const live = (await list()).entities[0].custom
  assert.deepEqual(live.map(x => x.value), ['', false, 7])
  const fourth = { name: 'цена', type: 'Number', value: 0 }
  await edit({ kind: 'convert', id, source: null, custom: [...live, fourth] })
  assert.deepEqual(view().entities[id].fields, { слух: '', идти: false, счёт: 7, цена: 0 })
  const previous = (await list()).sources.find(row => row.kind === 'personal')
  await edit({ kind: 'create', source: previous.id })
  assert.deepEqual(view().entities.empty_1.fields, { слух: '', идти: false, счёт: 0 })
  const restored = start(t, source, game.download())
  assert.deepEqual((await restored.list()).entities[0].custom, [...live, fourth])
  assert.deepEqual(restored.view().entities, view().entities)
  assert.deepEqual(game.project(), source)
})

for (const [key, count] of [['arena', 3], ['outpost', 6], ['tidegate', 3], ['expedition', 14]]) {
  test('Циклические связи при заполнении уже созданной заготовки · ' + key, async t => {
    const source = blankProject(await example(key), { map: true })
    const { game, edit, list, view } = start(t, source)
    if (key === 'expedition') {
      // Personal items are only admitted when their owner can already hold them.
      const other = start(t, source)
      const before = await other.edit({ kind: 'group', source: 'template:ira' })
      assert.equal(before.group.labels.length, 12)
    }
    const { id } = await edit({ kind: 'create', source: null, hidden: true, participant: true })
    await edit({ kind: 'rename', id, label: 'Черновик' })
    const actor = (await list()).sources.find(row => row.id === 'template:ira')
    assert.ok(actor.linked)
    const group = await edit({ kind: 'group', source: actor.id, id })
    assert.equal(group.group.labels.length, count)
    assert.equal(group.id, id)
    assert.equal(Object.keys(view().entities).length, count)
    assert.deepEqual(view().turns.participants, [id])
    assert.equal(view().entities[id].hidden, true)
    assert.equal(view().entities[id].type, actor.type)
    assert.equal(view().entities[id].label, actor.label)
    const saved = game.download()
    const loaded = start(t, source, saved)
    assert.deepEqual(loaded.view().entities, view().entities)
    await assert.rejects(edit({ kind: 'group', source: actor.id, id }))
    assert.deepEqual(saved, game.download())
  })
}

test('До первой карты участник использует числовой ввод, потом возвращается выбор клетки', async t => {
  const source = blankProject(await example('arena'))
  const { game, edit, view } = start(t, source)
  const { id } = await edit({ kind: 'create', source: null, participant: true })
  await edit({ kind: 'group', source: 'template:ira', id })
  assert.equal(view().map, null)
  assert.equal(view().entities[id].actions.find(a => a.name === 'Шаг').input, null)
  assert.ok(view().entities[id].type === 'Искра')
  assert.deepEqual(game.project(), source)
  const empty = start(t, source, game.download())
  await empty.edit({ kind: 'map', width: 10, height: 8, grid: 'square' })
  assert.equal(empty.view().map.tiles.length, 8)
  const mapped = start(t, source, empty.game.download())
  assert.equal(mapped.view().entities[id].type, 'Искра')
  assert.equal(mapped.view().map.tiles[0].length, 10)
  assert.deepEqual(mapped.view().entities[id].actions.find(a => a.name === 'Шаг').input,
    source.campaign.ui.actions.Шаг.input)
})

test('Подготовка до первой команды, приоритеты, другая редакция и её отмена сохраняют слой', async t => {
  const source = await example('crossing')
  source.pack_format = 2
  source.packs = [2,3].map(урон => ({ id: 'value' + урон, version: '1', format: 2,
    entities: { ira: { fields: { урон } } } }))
  const { game, edit, priority, view } = start(t, source)
  const { id } = await edit({ kind: 'create', source: null, label: 'Второй ключ' })
  await edit({ kind: 'capture', id, label: 'Копия ключа' })
  assert.equal(view().entities.ira.fields.урон, 3)
  await priority({ value2: { priority: 10 } })
  assert.equal(view().entities.ira.fields.урон, 2)
  const original = game.download()
  const restored = start(t, source, original)
  assert.equal(restored.view().entities.ira.fields.урон, 2)
  assert.equal((await restored.list()).sources.find(row => row.kind === 'personal').label, 'Копия ключа')
  const later = { ...source, name: 'Другая редакция' }
  game.applyEdition(game.compareEdition(later).token)
  assert.equal(view().name, later.name)
  const copy = start(t, later, game.download())
  assert.equal(copy.view().entities[id].label, 'Второй ключ')
  game.applyEdition(game.comparePrevious().token)
  assert.deepEqual(game.download(), original)
  const result = await game.table.dispatch({ kind: 'set', actor: 'ira', field: 'урон', value: 4 })
  assert.ok(result.ok, result.message)
  await priority({ value3: { priority: 12 } })
  assert.equal(view().entities.ira.fields.урон, 4)
})

test('Откат формулы возвращает исходное правило и оставляет личные шаблоны', async t => {
  const source = openRules({ map: false })
  const { game, edit, list } = start(t, source)
  const { id } = await edit({ kind: 'create', source: null })
  await edit({ kind: 'capture', id, label: 'Страж' })
  const damage = (await list()).formulas.find(row => row.label.startsWith('Character.damage '))
  await edit({ kind: 'formula', id: damage.id, expression: '44' })
  const current = start(t, source, game.download())
  const changed = (await current.list()).formulas.find(row => row.id === damage.id)
  assert.equal(changed.original, damage.expression)
  assert.equal(changed.expression, '44')
  await current.edit({ kind: 'formula', id: damage.id, expression: changed.original })
  const data = decodeSave(current.game.download(), buildProject(source))
  assert.deepEqual(data.workshop.layer.formulas, [])
  assert.equal(data.workshop.layer.templates.length, 1)
})

test('Повреждение слоя, повтор ID и попытка подменить исходную сущность оставляют действующий стол', async t => {
  const source = await example('crossing')
  const build = buildProject(source)
  const { game, edit, view } = start(t, source)
  await edit({ kind: 'create', source: null })
  const save = game.download(), { sessionId } = view()
  for (const corrupt of [
    w => { w.buildId = build.id },
    w => { w.stockId = w.buildId },
    w => { w.layer.objects[0].id = 'ira' },
    w => { w.layer.objects.push(structuredClone(w.layer.objects[0])) },
    w => { w.layer.objects[0].ui.label = 'Подмена' },
    w => { w.layer.other = {} },
    w => { w.layer.version = 2 },
    w => { w.layer.types[0].fields.extra = 'Unsupported' },
  ]) {
    const modified = decodeSave(save, build)
    corrupt(modified.workshop)
    const bytes = encodeSave(build, modified)
    assert.throws(() => game.restore(bytes))
    assert.equal(view().sessionId, sessionId)
    assert.deepEqual(game.download(), save)
  }
})
