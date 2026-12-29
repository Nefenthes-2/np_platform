import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'
import { createSession, transferState, transferWorkshop } from '../packages/engine/index.js'
import { blankProject, buildProject, decodeSave } from '../packages/project/index.js'
import { autosaves } from '../web/autosave.js'

function table(t, source, save, onChange) {
  const game = gameController({ onChange })
  t.after(() => game.close())
  if (save) game.recover(source, save)
  else game.play(source, { seed: 39 })
  const build = buildProject(source)
  const view = () => game.table.status().view
  const snapshot = () => decodeSave(game.download(), build)
  const ask = (op, data = {}) => game.exchange('workshop.' + op, data, view().sessionId)
  const list = () => ask('list')
  async function preview(edit) {
    const before = game.download(), { sessionId } = view()
    try {
      return await ask('preview', { stamp: (await list()).stamp, edit })
    } finally {
      assert.deepEqual(game.download(), before)
      assert.equal(view().sessionId, sessionId)
    }
  }
  async function change(edit) {
    const plan = await preview(edit)
    const { sessionId } = view()
    const result = await ask('apply', { token: plan.token })
    assert.equal(result.ok, true)
    assert.equal(result.id, plan.id)
    assert.notEqual(view().sessionId, sessionId)
    return result.id
  }
  async function play(command) {
    const result = await game.table.dispatch(command)
    assert.ok(result.ok, result.message)
  }
  const reopen = () => table(t, source, game.download())
  return { game, view, snapshot, list, preview, ask, change, play, reopen }
}

const debt = value => [{ name: 'долг', type: 'Number', value }]

for (const value of [0, 1]) {
  test('Загрузка · долг 7 → ' + value + ' при сохранённом шаблоне и новом названии', async t => {
    const first = table(t, blankProject())
    const id = await first.change({ kind: 'create', source: null, custom: debt(0) })
    await first.change({ kind: 'capture', id, label: 'Без долга' })
    await first.change({ kind: 'rename', id, label: 'Расписка' })
    await first.play({ kind: 'set', actor: id, field: 'долг', value: 7 })
    const restored = first.reopen()
    const before = restored.snapshot()
    const stamp = restored.game.changesStamp
    assert.equal(restored.view().entities[id].fields.долг, 7)
    assert.equal(await restored.change({ kind: 'convert', id, source: null, label: 'Расписка', custom: debt(value) }), id)
    assert.notEqual(restored.game.changesStamp, stamp, 'Web должен заметить правку без нового хода')
    assert.equal(restored.game.dirty, true)
    for (const stage of [restored, restored.reopen()]) {
      assert.equal(stage.view().entities[id].label, 'Расписка')
      assert.equal(stage.view().entities[id].fields.долг, value)
      assert.equal((await stage.list()).sources.find(row => row.kind === 'personal').fields[0].value, 0)
      const after = stage.snapshot()
      assert.equal(after.workshop.buildId === before.workshop.buildId, value === 0)
      assert.equal(after.revision, before.revision)
      assert.equal(after.world.seed, before.world.seed)
      assert.deepEqual(after.journal, before.journal)
    }
    await assert.rejects(restored.preview({ kind: 'convert', id, source: null, custom: debt(value) }), /не меняет партию/)
  })
}

test('Возврат к начальным полям меняет только выбранную заготовку и сохраняет действующие права', async t => {
  const first = table(t, blankProject())
  const custom = [...debt(0), { name: 'оплачен', type: 'Boolean', value: false }, { name: 'пометка', type: 'String', value: '' }]
  const create = { kind: 'create', source: null, participant: true, custom }
  const id = await first.change(create)
  const other = await first.change(create)
  const assign = { kind: 'assign', actor: id, player: 'one' }
  await first.play(assign)
  await first.play({ kind: 'assign', actor: other, player: 'two' })
  await first.play({ kind: 'set', actor: other, field: 'долг', value: 12 })
  await first.play({ kind: 'set', actor: id, field: 'оплачен', value: true })
  const loaded = first.reopen()
  await loaded.play(assign)
  const edit = { kind: 'convert', source: null, id, custom }
  const { token } = await loaded.preview(edit)
  await loaded.play({ kind: 'set', actor: id, field: 'пометка', value: 'Сверено' })
  const bytes = loaded.game.download()
  await assert.rejects(loaded.ask('apply', { token }), /Партия изменилась/)
  assert.deepEqual(loaded.game.download(), bytes)
  const before = loaded.snapshot()
  await loaded.change(edit)
  const after = loaded.snapshot()
  assert.deepEqual(after.pending, [other])
  assert.deepEqual(after.assignments, before.assignments)
  assert.deepEqual(after.journal, before.journal)
  assert.deepEqual(after.world.entities[other], before.world.entities[other])
  assert.deepEqual(after.world.entities[id].fields, { долг: 0, оплачен: false, пометка: '' })
  assert.deepEqual(loaded.reopen().snapshot().world, after.world)
})

test('Одинаковая сборка · только одна заготовка живого стола, без переноса из файла и потери публичной истории', () => {
  const source = blankProject(undefined, { map: true })
  source.rules.types = {
    NPBlank_token: { fields: { x: 1, y: 1, долг: 0 } },
    Герой: { fields: {}, actions: { Занять: { params: { цель: 'NPBlank_token' }, do: ['цель.долг += 7'] } } },
  }
  source.campaign.entities = { note: { type: 'NPBlank_token' }, other: { type: 'NPBlank_token' }, hero: { type: 'Герой' } }
  source.campaign.scene.participants = ['note', 'other', 'hero']
  source.campaign.scene.map.pieces = ['note']
  const build = buildProject(source)
  const live = createSession(build, { seed: 39 })
  function play(user, command) {
    const { sessionId, revision } = live.view(user)
    const result = live.dispatch(user, { ...command, sessionId, revision, requestId: revision + 1 })
    assert.ok(result.ok, result.message)
  }
  play('gm', { kind: 'assign', actor: 'note', player: 'one' })
  play('gm', { kind: 'assign', actor: 'hero', player: 'two' })
  play('two', { kind: 'action', actor: 'hero', action: 'Занять', args: { цель: 'note' } })
  const before = live.save()
  assert.equal(before.world.entities.note.fields.долг, 7)
  assert.ok(before.journal.at(-1).public)
  const reset = { replace: ['note'] }
  const refused = { code: 'INCOMPATIBLE' }
  for (const to of [build, buildProject(source)]) {
    assert.throws(() => transferState(build, to, before), refused)
    assert.throws(() => transferWorkshop(build, to, before, reset), refused)
  }
  assert.throws(() => live.workshop(build, buildProject(source), reset), refused)
  for (const replace of [[], ['note', 'other'], ['note', 'note'], ['hero'], ['other'], ['missing']])
    assert.throws(() => live.workshop(build, build, { replace }), refused)
  const { session } = live.workshop(build, build, reset)
  assert.deepEqual(live.save(), before)
  assert.equal(session.view('one').entities.note.controlled, true)
  assert.equal(session.view('two').entities.note.controlled, false)
  assert.deepEqual(session.view('two').journal, live.view('two').journal)
  assert.deepEqual(session.view('gm').entities.note.position, { x: 1, y: 1 })
  const expected = structuredClone(before)
  expected.world.entities.note.fields.долг = 0
  assert.deepEqual(session.save(), expected)
})

test('Web · возврат к нулю без следующего хода создаёт одну восстанавливаемую копию', async t => {
  const source = blankProject()
  const first = table(t, source)
  const id = await first.change({ kind: 'create', source: null, custom: debt(0) })
  await first.play({ kind: 'set', actor: id, field: 'долг', value: 7 })
  const copies = []
  const backups = autosaves({ store: { write: pair => copies.push(pair) }, secondMs: 1 })
  let watch
  const loaded = table(t, source, first.game.download(), state => watch?.observe(state))
  watch = backups.follow(loaded.game, () => {})
  t.after(() => watch.close())
  watch.observe(loaded.game.table.status())
  const revision = loaded.view().revision
  await loaded.change({ kind: 'convert', id, source: null, custom: debt(0) })
  await pause(80)
  await backups.drain()
  assert.deepEqual(copies.map(pair => pair.reason), ['travel'])
  assert.equal(copies[0].revision, revision)
  const restored = table(t, source, copies[0].save)
  assert.equal(restored.view().entities[id].fields.долг, 0)
  assert.deepEqual(restored.view().journal, loaded.view().journal)
})

for (const hidden of [true, false]) {
  test('Арена · группа Иры после загрузки ' + (hidden ? 'раскрытой' : 'изначально открытой') + ' заготовки', async t => {
    const first = table(t, blankProject(await example('arena')))
    const id = await first.change({ kind: 'create', source: null, hidden })
    if (hidden) await first.play({ kind: 'hide', actor: id, hidden: false })
    const restored = first.reopen()
    const before = restored.snapshot()
    assert.deepEqual(before.hidden, [])
    assert.equal(await restored.change({ kind: 'group', source: 'template:ira', id }), id)
    for (const stage of [restored, restored.reopen()]) {
      const row = (await stage.list()).entities.find(e => e.id === id)
      assert.equal(row.label, 'Ира')
      assert.equal(row.hidden, false)
      assert.equal(row.position, undefined)
      const after = stage.snapshot()
      assert.deepEqual(after.hidden, before.hidden)
      assert.deepEqual(after.journal.map(e => e.command), before.journal.map(e => e.command))
      assert.equal(after.revision, before.revision)
    }
  })
}

for (const kind of ['convert', 'group']) {
  for (const initiallyHidden of [true, false]) {
    test(kind + ' · видимость из журнала при исходном hidden=' + initiallyHidden, async t => {
      const first = table(t, blankProject(await example('arena'), { map: true }))
      const id = await first.change({ kind: 'create', source: null, hidden: initiallyHidden, participant: true })
      const other = await first.change({ kind: 'create', source: null, hidden: true })
      await first.play({ kind: 'hide', actor: id, hidden: !initiallyHidden })
      await first.play({ kind: 'batch', op: initiallyHidden ? 'hide' : 'show', actors: [id] })
      await first.play({ kind: 'undoBrush' })
      const loaded = first.reopen()
      const before = loaded.snapshot()
      const expected = initiallyHidden ? [other] : [other, id]
      assert.deepEqual(before.hidden, expected)
      const edit = kind === 'group' ? { kind, id, source: 'template:ira' }
        : { kind, id, source: null, custom: debt(1), hidden: !initiallyHidden }
      await loaded.change(edit)
      for (const stage of [loaded, loaded.reopen()]) {
        const after = stage.snapshot()
        assert.deepEqual(after.hidden, expected)
        assert.deepEqual(after.journal.map(e => e.command), before.journal.map(e => e.command))
        assert.equal(after.workshop.layer.objects.find(row => row.id === id).concealed, initiallyHidden)
        assert.equal(stage.view().entities[id].hidden, !initiallyHidden)
        assert.equal(stage.view().entities[other].hidden, true)
        assert.deepEqual(after.roster, [id])
      }
    })
  }
}

test('Группа не забирает фигуру с карты и не подтверждает чужие места', async t => {
  const first = table(t, blankProject(await example('arena'), { map: true }))
  const custom = ['x', 'y'].map(name => ({ name, type: 'Number', value: 0 }))
  const id = await first.change({ kind: 'create', source: null, custom, hidden: true, participant: true })
  await first.change({ kind: 'capture', id, label: 'Метка' })
  const source = (await first.list()).sources.find(row => row.kind === 'personal').id
  const piece = await first.change({ kind: 'create', source, position: { x: 2, y: 1 }, participant: true })
  const assign = { kind: 'assign', actor: id, player: 'one' }
  await first.play(assign)
  await first.play({ kind: 'assign', actor: piece, player: 'two' })
  await first.play({ kind: 'place', actor: piece, x: 5, y: 4 })
  await assert.rejects(first.preview({ kind: 'convert', id, source: null, hidden: false }), /Снимите скрытие/)
  await first.play({ kind: 'hide', actor: id, hidden: false })
  const restored = first.reopen()
  await restored.play(assign)
  const before = restored.view()
  assert.deepEqual(before.pending, [piece])
  const group = { kind: 'group', source: 'template:ira' }
  await assert.rejects(restored.preview({ ...group, id: piece }), /заготовку вне карты/)
  await assert.rejects(restored.preview({ kind: 'convert', id, source: null, hidden: true }), /Сначала скройте/)
  await restored.change({ ...group, id })
  assert.deepEqual(restored.view().pending, before.pending)
  const saved = restored.reopen()
  assert.deepEqual(new Set(saved.view().pending), new Set([id, piece]))
  for (const stage of [restored, saved]) {
    const after = stage.view()
    assert.deepEqual(after.assignments, before.assignments)
    assert.deepEqual(after.entities[piece].position, { x: 5, y: 4 })
    assert.equal(after.entities[id].position, undefined)
    assert.equal(after.entities[id].hidden, false)
    assert.deepEqual(after.journal.map(row => row.command), before.journal.map(row => row.command))
  }
})
