import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createSession } from '../index.js'
import { Engine } from '../../../script.js'
import { buildProject, readSave, writeSave } from '../../project/index.js'

function example(path) {
  return JSON.parse(readFileSync(new URL('../../../../npscript_core_engine/examples/' + path, import.meta.url), 'utf8'))
}

function workshop() {
  const script = example('links.json')
  return {
    id: 'links-1', name: script.name, script,
    scene: { id: 'workshop', mode: 'free', participants: ['а', 'б'], turnStart: null, hidden: [], map: null },
  }
}

function bar() {
  const script = example('barfight.npscript')
  return {
    id: 'bar-1', name: script.name, script,
    scene: {
      id: 'pub', mode: 'turns', participants: ['bartender', 'goblin', 'human'], turnStart: 'turn_start', hidden: [],
      map: { x: 'x', y: 'y', terrain: { id: 'pub', field: 'tiles' }, pieces: ['human', 'goblin', 'bartender'] },
    },
    ui: { actions: { 'Move.Walk': { label: 'Шаг', input: { kind: 'cell', x: 'x', y: 'y' } } } },
  }
}

function request(game, body, who = 'gm', requestId) {
  const { sessionId, revision } = game.view(who)
  return { sessionId, revision, requestId: requestId ?? revision + 1, ...body }
}

function run(game, body, who = 'gm', requestId) {
  const result = game.dispatch(who, request(game, body, who, requestId))
  assert.equal(result.ok, true, result.message)
  return result.view
}

const action = (actor, name, args = {}) => ({ kind: 'action', actor, action: name, args })
const end = actor => ({ kind: 'endTurn', actor })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const set = (actor, field, value) => ({ kind: 'set', actor, field, value })
const json = value => JSON.parse(JSON.stringify(value))

test('D — передача пропуска, проверка и срок статуса без боевой карты', () => {
  const build = workshop()
  const game = createSession(build)
  const initial = game.view('gm')
  assert.equal(initial.map, null)
  assert.deepEqual(initial.turns.order, [])
  assert.equal(initial.entities.а.actions[0].via.source, 'карта')
  const moved = run(game, set('карта', 'owner', 'б'))
  assert.deepEqual(moved.entities.а.actions, [])
  assert.equal(moved.entities.б.actions[0].name, 'Работа.Показать')
  const cmd = request(game, action('б', 'Работа.Показать'))
  const before = game.save()
  assert.deepEqual(game.check('gm', cmd), { ok: true, costs: [{ id: 'б', field: 'энергия', amount: 1 }] })
  assert.deepEqual(game.save(), before)
  const result = game.dispatch('gm', cmd)
  assert.equal(result.view.entities.б.fields.энергия, 2)
  assert.deepEqual(result.view.journal.at(-1).receipts[0].log, ['Уровень 24'])
  run(game, { kind: 'apply', actor: 'а', status: 'Бонус' })
  const ticked = run(game, { kind: 'tick', actor: 'а' })
  assert.equal(ticked.entities.а.statuses.Бонус.remaining, 1)
  assert.deepEqual(ticked.journal.at(-1).receipts[0].changes, [])
  const save = json(game.save())
  const resumed = createSession(build, { state: save })
  assert.deepEqual(resumed.save(), save)
  assert.equal(resumed.view('gm').entities.а.statuses.Бонус.remaining, 1)
  assert.equal(createSession(build).view('gm').entities.карта.fields.owner, 'а')
})

test('Barfight — продолжение посреди хода с теми же бросками и ресурсами', () => {
  const build = bar()
  const game = createSession(build, { seed: 175 })
  assert.deepEqual(game.view('gm').turns.order, ['human', 'goblin', 'bartender'])
  const walk = (x, y) => action('human', 'Move.Walk', { x, y })
  for (const body of [walk(-1, 0), walk(0, 0), walk(1, 1), walk(1, 9), walk(2.1, 2)]) {
    const cmd = request(game, body)
    assert.equal(game.check('gm', cmd).ok, false)
    assert.equal(game.dispatch('gm', cmd).ok, false)
  }
  run(game, walk(2, 2))
  run(game, walk(2, 3))
  run(game, action('human', 'Attack.Punch', { target: 'goblin' }))
  run(game, end('human'))
  const bite = action('goblin', 'Attack.Bite', { target: 'human' })
  const first = run(game, bite)
  assert.equal(first.entities.human.fields.HP, 10)
  assert.equal(first.entities.goblin.fields.HP, 10)
  assert.equal(first.entities.goblin.fields.AP, 2)
  const saved = json(game.save())
  const restored = createSession(build, { state: saved, seed: 27 })
  assert.deepEqual(restored.save(), saved)
  assert.equal(restored.view('gm').turns.current, 'goblin')
  assert.equal(restored.view('gm').entities.goblin.fields.AP, 2)
  const a = run(game, bite), b = run(restored, bite)
  assert.deepEqual(a.entities, b.entities)
  assert.deepEqual(a.journal.at(-1).receipts, b.journal.at(-1).receipts)
  assert.deepEqual(b.journal.at(-1).receipts[0].rolls.map(r => r.total), [3, 1])
  assert.deepEqual(game.save().world, restored.save().world)
})

test('Barfight — диагональ, наследуемое пополнение и возвращение в очередь', () => {
  const build = bar()
  const game = createSession(build, { seed: 175 })
  const way = y => ({ kind: 'route', action: 'Move.Walk', actor: 'human', args: { x: 4, y } })
  const battle = game.check('gm', request(game, way(4)))
  assert.deepEqual(battle.costs, [{ id: 'human', field: 'AP', amount: 4 }])
  assert.deepEqual(battle.path[0], { x: 2, y: 2 })
  assert.equal(game.check('gm', request(game, way(8))).code, 'COST')
  run(game, { kind: 'mode', mode: 'free' })
  const path = game.check('gm', request(game, way(8)))
  assert.equal(path.path.length, 7)
  assert.deepEqual(path.costs, [{ id: 'human', field: 'AP', amount: 7 }])
  const moved = run(game, way(8))
  assert.deepEqual(moved.entities.human.position, { x: 4, y: 8 })
  assert.equal(moved.entities.human.fields.AP, 3)
  const restored = createSession(build, { state: json(game.save()) })
  const fight = run(restored, { kind: 'mode', mode: 'turns' })
  assert.deepEqual(fight.turns.order, ['human', 'goblin', 'bartender'])
  assert.equal(fight.entities.human.fields.AP, 4)
  assert.deepEqual(fight.entities.human.position, moved.entities.human.position)
})

test('Очередь — смена режима, пропуск, конец раунда, удаление и пустой состав', () => {
  const game = createSession(workshop())
  run(game, { kind: 'mode', mode: 'turns' })
  run(game, { kind: 'apply', actor: 'а', status: 'Бонус' })
  const skipped = run(game, { kind: 'skip' })
  assert.equal(skipped.turns.current, 'б')
  assert.equal(skipped.entities.а.statuses.Бонус.remaining, 1)
  const next = run(game, end('б'))
  assert.equal(next.turns.round, 2)
  assert.equal(next.turns.current, 'а')
  run(game, assign('а', 'p'))
  const left = run(game, { kind: 'remove', actor: 'а' })
  assert.equal(left.turns.current, 'б')
  assert.deepEqual(left.assignments, {})
  assert.deepEqual(left.entities.а.statuses, {})
  const empty = run(game, { kind: 'remove', actor: 'б' })
  assert.deepEqual(empty.turns.order, [])
  assert.equal(empty.turns.current, null)
  assert.equal(empty.turns.round, 0)
  assert.equal(game.dispatch('gm', request(game, { kind: 'skip' })).ok, false)
  assert.deepEqual(game.restore(game.save()).turns, empty.turns)
})

test('Ошибка загрузки не меняет сессию и кэш подтверждений', () => {
  const game = createSession(workshop())
  const cmd = request(game, action('а', 'Работа.Показать'))
  assert.equal(game.dispatch('gm', cmd).ok, true)
  const before = game.view('gm')
  for (const mutate of [
    s => s.buildId += 'x', s => s.world.seed = -1, s => s.world.entities.карта.relations.owner = 'нет',
    s => s.turns.current = 'а', s => s.turns.round = 2, s => s.journal.length = 0, s => s.time = -1,
  ]) {
    const saved = game.save()
    mutate(saved)
    assert.throws(() => game.restore(saved))
    assert.deepEqual(game.view('gm'), before)
  }
  assert.equal(game.dispatch('gm', cmd).duplicate, true)
  run(game, { kind: 'time', amount: 15 })
  assert.equal(game.view('gm').time, 15)
})

test('Лимит в начале следующего хода откатывает тик, бросок, очередь и журнал', () => {
  const build = workshop()
  build.scene.mode = 'turns'
  build.scene.turnStart = 'start'
  build.script.types.Мастер.triggers = {
    Start: { event: 'start', do: [
      { if: 'self.опыт == 7', then: ["self.энергия += roll('1d6')", 'self.опыт += 1', 'self.опыт += 1'] },
    ] },
  }
  const game = createSession(build, { maxSteps: 5 })
  run(game, { kind: 'apply', actor: 'а', status: 'Бонус' })
  const before = game.save()
  const failed = game.dispatch('gm', request(game, end('а')))
  assert.equal(failed.code, 'LIMIT')
  assert.deepEqual(game.save(), before)
  assert.equal(failed.view.entities.а.statuses.Бонус.remaining, 2)
  run(game, set('б', 'опыт', 8))
  const next = run(game, end('а'))
  assert.equal(next.turns.current, 'б')
  assert.equal(next.entities.а.statuses.Бонус.remaining, 1)
})

test('Управление, отзыв и повторы изолированы по соединению и сессии', () => {
  const game = createSession(workshop())
  run(game, assign('а', 'p'))
  const cmd = request(game, action('а', 'Работа.Показать'), 'p', 7)
  const before = game.save()
  for (const [who, body, code] of [
    [' чужой', cmd, 'CONTROL'], ['p', { ...cmd, role: 'gm' }, 'INVALID'],
    ['p', { ...cmd, rolls: [] }, 'INVALID'], ['p', request(game, assign('б', 'p')), 'FORBIDDEN'],
    ['p', request(game, set('карта', 'owner', 'б')), 'FORBIDDEN'],
  ]) {
    assert.equal(game.dispatch(who, body).code, code)
    assert.deepEqual(game.save(), before)
  }
  const first = game.dispatch('p', cmd)
  assert.equal(first.ok, true)
  assert.equal(first.view.entities.а.fields.энергия, 2)
  assert.equal(first.view.journal.length, 1)
  const after = game.save()
  assert.equal(game.dispatch('p', { ...cmd, args: { x: 2 } }).code, 'CONFLICT')
  assert.equal(game.dispatch('p', { ...cmd, requestId: 8 }).code, 'STALE')
  assert.equal(game.dispatch('p', Object.fromEntries(Object.entries(cmd).reverse())).duplicate, true)
  assert.deepEqual(game.save(), after)
  run(game, assign('а', null))
  const ack = game.dispatch('p', cmd)
  assert.equal(ack.duplicate, true)
  assert.deepEqual(ack.view, game.view('p'))
  assert.equal(ack.view.entities.а.controlled, false)
  assert.deepEqual(ack.view.entities.а.actions, [])
  assert.equal(game.dispatch('p', request(game, action('а', 'Работа.Показать'))).code, 'CONTROL')
  const reloaded = game.restore(after)
  assert.notEqual(reloaded.sessionId, cmd.sessionId)
  assert.deepEqual(reloaded.pending, ['а'])
  assert.equal(game.dispatch('p', cmd).code, 'SESSION')
  assert.equal(game.view('p').entities.а.controlled, false)
  run(game, assign('а', 'p'))
  const second = run(game, action('а', 'Работа.Показать'), 'p', 7)
  assert.equal(second.entities.а.fields.энергия, 1)
})

test('Нет утечки закрытых полей, причин отказа, grants и служебного журнала', () => {
  const build = workshop()
  build.script.types.Мастер.fields.записка = { type: 'String', default: 'Запасная линза' }
  build.ui = {
    entities: { карта: { label: 'Пропуск', portrait: 'privateAsset' } },
    fields: { Мастер: {
      записка: { label: 'Секрет', visibility: 'gm' },
      опыт: { label: 'Ранг', visibility: 'owner' },
      энергия: { label: 'Силы', maxField: 'записка', visibility: 'public' },
    } },
  }
  const game = createSession(build)
  run(game, assign('а', 'p'))
  const cmd = request(game, action('а', 'Работа.Показать'), 'p')
  const first = game.dispatch('p', cmd)
  assert.equal(first.ok, true)
  assert.equal(first.view.entities.а.fields.опыт, 5)
  assert.equal(first.view.entities.б.fields.опыт, undefined)
  assert.equal(first.view.entities.а.fieldInfo.энергия.maxField, undefined)
  assert.equal(first.view.entities.карта.portrait, 'privateAsset')
  assert.equal(game.view('gm').entities.а.fields.записка, 'Запасная линза')
  run(game, { kind: 'hide', actor: 'карта', hidden: true })
  const bad = request(game, action('а', 'Работа.Показать'), 'p')
  const responses = [game.view('p'), game.dispatch('p', cmd), game.check('p', bad), game.dispatch('p', bad)]
  for (const reply of responses)
    assert.doesNotMatch(JSON.stringify(reply), /карта|privateAsset|Пропуск|Показать|записка|Запасная|Секрет|Уровень|receipts|seed|trace|recomputed/)
  assert.equal(game.dispatch('p', cmd).duplicate, true)
  assert.equal(game.check('p', bad).ok, false)
  assert.equal(game.dispatch('p', bad).ok, false)
})

test('Скрытая цель, чужой ход и ссылка в списке не обходят фильтрацию', () => {
  const game = createSession(bar(), { seed: 175 })
  run(game, assign('human', 'p'))
  run(game, assign('goblin', 'q'))
  run(game, { kind: 'place', actor: 'human', x: 2, y: 3 })
  const wrong = request(game, action('goblin', 'Attack.Bite', { target: 'human' }), 'q')
  assert.equal(game.check('q', wrong).code, 'TURN')
  assert.equal(game.dispatch('q', wrong).code, 'TURN')
  run(game, { kind: 'hide', actor: 'goblin', hidden: true })
  const before = game.save()
  const strike = request(game, action('human', 'Attack.Punch', { target: 'goblin' }), 'p')
  assert.equal(game.check('p', strike).ok, false)
  const response = game.dispatch('p', strike)
  assert.equal(response.ok, false)
  assert.doesNotMatch(JSON.stringify(response), /goblin|fighters|trace|seed/)
  assert.deepEqual(game.save(), before)
  assert.deepEqual(response.view.entities.human.ancestors, ['Animate'])
  assert.equal(game.view('q').entities.goblin, undefined)
  run(game, { kind: 'hide', actor: 'goblin', hidden: false })
  run(game, action('human', 'Attack.Punch', { target: 'goblin' }), 'p')
  assert.equal(game.view('p').journal.length, 1)
  run(game, { kind: 'hide', actor: 'goblin', hidden: true })
  assert.equal(game.view('p').journal.length, 0)
})


function lighthouse() {
  const doc = JSON.parse(readFileSync(new URL('../../../examples/lighthouse.json', import.meta.url), 'utf8'))
  return buildProject(doc)
}

test('Одна копия мира на игровой ход, без копий при проверке, отказе и смене прав', t => {
  const game = createSession(lighthouse())
  const fork = t.mock.method(Engine.prototype, 'fork')
  run(game, assign('ira', 'p'))
  run(game, { kind: 'hide', actor: 'panel', hidden: true })
  run(game, { kind: 'time', amount: 1 })
  const cmd = request(game, action('ira', 'Шаг', { x: 1, y: 1 }), 'p')
  assert.equal(game.check('p', cmd).ok, true)
  assert.equal(game.dispatch('q', cmd).code, 'CONTROL')
  assert.equal(fork.mock.callCount(), 0)
  assert.equal(game.dispatch('p', cmd).ok, true)
  assert.equal(game.dispatch('p', cmd).duplicate, true)
  assert.equal(fork.mock.callCount(), 1)
  const { this: original, result: moved } = fork.mock.calls[0]
  assert.equal(original.get('ira', 'x'), 0)
  assert.equal(moved.get('ira', 'x'), 1)
  run(game, end('ira'), 'p')
  assert.equal(fork.mock.callCount(), 2)
  assert.equal(fork.mock.calls[1].this, moved)
})

test('Лимит вычислений после броска в копии не меняет следующий бросок и номер запроса', () => {
  const build = workshop()
  const master = build.script.types.Мастер
  master.fields.набор = { type: 'List<Number>', default: Array(20).fill(1) }
  const roll = "self.опыт += roll('1d6')"
  master.actions = {
    Бросить: { do: [roll] },
    Перерасход: { do: [roll, 'self.опыт += sum(self.набор, a => sum(self.набор, b => a*b))'] },
  }
  const limits = { seed: 175, maxEvaluations: 250 }
  const game = createSession(build, limits)
  const cmd = request(game, action('а', 'Перерасход'))
  const before = game.save()
  assert.equal(game.check('gm', cmd).ok, true)
  assert.equal(game.dispatch('gm', cmd).code, 'LIMIT')
  assert.deepEqual(game.save(), before)
  const result = run(game, action('а', 'Бросить'))
  const control = createSession(build, limits)
  const reference = run(control, action('а', 'Бросить'))
  assert.deepEqual(result.journal[0].receipts, reference.journal[0].receipts)
  assert.deepEqual(game.save().world, control.save().world)
})

test('A–C — «Маяк» от старта до потери ответа, загрузки и победы', async t => {
  const build = lighthouse()
  const game = createSession(build)
  run(game, assign('ira', 'alice'))
  run(game, assign('lev', 'bob'))
  const start = game.view('alice')
  assert.equal(start.turns.current, 'ira')
  assert.equal(start.entities.ira.fields.силы, 4)
  assert.equal(start.entities.ira.fieldInfo.силы.maxField, 'лимит')
  const walk = (x, y) => action('ira', 'Шаг', { x, y })
  const tune = actor => action(actor, 'Настроить', { target: 'panel' })
  assert.equal(game.check('alice', request(game, tune('ira'))).ok, false)
  const before = game.save()
  const cells = []
  for (const [y, row] of start.map.tiles.entries()) {
    for (const x of row.keys()) {
      const result = game.check('alice', request(game, walk(x, y)))
      if (result.ok) cells.push([x, y, result.costs[0].amount])
    }
  }
  assert.deepEqual(cells, [[0, 0, 1], [1, 1, 2], [0, 2, 1]])
  assert.deepEqual(game.save(), before)
  assert.equal(run(game, walk(1, 1), 'alice').entities.ira.fields.силы, 2)
  assert.equal(run(game, walk(2, 1), 'alice').entities.ira.fields.силы, 1)
  for (const body of [walk(2, 0), walk(3, 1), walk(-1, 1), action('ira', 'Передать', { target: 'ira' })]) {
    const unchanged = game.save()
    assert.equal(game.dispatch('alice', request(game, body)).ok, false)
    assert.deepEqual(game.save(), unchanged)
  }
  const transfer = run(game, action('ira', 'Передать', { target: 'lev' }), 'alice')
  assert.equal(transfer.entities.ira.fields.силы, 0)
  assert.equal(transfer.entities.key.fields.owner, 'lev')
  assert.equal(transfer.entities.lev.controlled, false)
  assert.equal(game.check('bob', request(game, tune('lev'))).code, 'TURN')
  run(game, end('ira'), 'alice')
  const cmd = request(game, tune('lev'), 'bob', 7)
  const preview = game.check('bob', cmd)
  assert.deepEqual(preview.costs, [{ id: 'lev', field: 'силы', amount: 2 }])
  const first = game.dispatch('bob', cmd)
  const retry = game.dispatch('bob', cmd)
  assert.equal(first.ok, true)
  assert.equal(retry.duplicate, true)
  assert.deepEqual(first.view, retry.view)
  for (const view of [retry.view, game.view('gm')]) {
    assert.equal(view.turns.current, 'lev')
    assert.equal(view.turns.round, 1)
    assert.equal(view.entities.lev.fields.силы, 2)
    assert.equal(view.entities.panel.fields.готовность, 1)
    assert.equal(view.entities.panel.fields.свет, false)
    assert.equal(view.journal.filter(entry => entry.text.includes('Настроить')).length, 1)
  }
  assert.match(game.view('gm').entities.panel.fields.записка, /линза/)
  assert.doesNotMatch(JSON.stringify([preview, first, retry]), /записка|Записка|лестницей|линза|seed|receipts/)
  const dir = await mkdtemp(join(tmpdir(), 'np-engine-'))
  const file = join(dir, 'lighthouse.npsave')
  t.after(async () => {
    await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error })
    await rmdir(dir)
  })
  await writeSave(file, build, game.save())
  const save = await readSave(file, lighthouse())
  assert.deepEqual(save, game.save())
  const continuous = run(game, tune('lev'), 'bob', 8)
  const resumed = createSession(build, { state: save })
  assert.equal(resumed.view('gm').entities.lev.fields.силы, 2)
  assert.equal(resumed.view('gm').turns.current, 'lev')
  assert.equal(resumed.view('gm').entities.key.fields.owner, 'lev')
  run(resumed, assign('lev', 'bob'))
  const victory = run(resumed, tune('lev'), 'bob', 8)
  assert.deepEqual(victory.entities, continuous.entities)
  assert.equal(victory.entities.lev.fields.силы, 0)
  assert.equal(victory.entities.panel.fields.готовность, 2)
  assert.equal(victory.entities.panel.fields.свет, true)
  run(resumed, set('lev', 'силы', 4))
  assert.equal(resumed.dispatch('bob', request(resumed, tune('lev'))).ok, false)
  assert.equal(createSession(build).view('gm').entities.panel.fields.готовность, 0)
})

test('Переименование действия и изменение формулы в отдельной пробной партии', () => {
  const build = lighthouse()
  const original = createSession(build)
  const tech = build.script.types.Техник
  tech.fields.лимит.calc = '3 + self.подготовка'
  tech.actions.Идти = tech.actions.Шаг
  delete tech.actions.Шаг
  build.ui.actions.Идти = { ...build.ui.actions.Шаг, label: 'Перейти' }
  delete build.ui.actions.Шаг
  build.scene.modes.Travel.movement = ['Идти']
  const preview = createSession(build)
  const ira = preview.view('gm').entities.ira
  assert.equal(ira.fields.лимит, 5)
  assert.equal(ira.actions.find(a => a.name === 'Идти').input.kind, 'cell')
  const moved = run(preview, action('ira', 'Идти', { x: 1, y: 1 }))
  assert.equal(moved.journal.at(-1).text, 'Ира — Перейти')
  assert.equal(moved.entities.ira.fields.силы, 3)
  assert.equal(original.view('gm').entities.ira.fields.силы, 4)
  assert.equal(original.view('gm').entities.ira.position.x, 0)
})


test('Повреждённые записи журнала, состав мира и порядок участников отклоняются до публикации', () => {
  const game = createSession(lighthouse())
  run(game, action('ira', 'Шаг', { x: 1, y: 1 }))
  const before = game.view('gm')
  for (const mutate of [
    s => s.journal[0].public.note = 'Запасная линза',
    s => s.journal[0].public.text = 'Запасная линза',
    s => s.journal[0].refs = [],
    s => s.journal[0].command.revision++,
    s => s.turns.current = 'lev',
    s => s.turns.round = 2,
    s => s.hidden.push('panel'),
    s => s.assignments.ira = 'bob',
    s => s.time = 10,
    s => { delete s.world.entities.key },
    s => s.world.entities.extra = s.world.entities.key,
    s => { s.turns.participants.reverse(); s.turns.order.reverse() },
    s => s.world.entities.ira.fields.x = 3,
  ]) {
    const saved = json(game.save())
    mutate(saved)
    assert.throws(() => game.restore(saved))
    assert.deepEqual(game.view('gm'), before)
  }
})

test('Ограничения родительского типа и закрытые координаты сохраняются в представлении', () => {
  const build = bar()
  build.ui.fields = { Animate: { x: { visibility: 'gm' }, AP: { visibility: 'gm' } } }
  build.ui.actions['Move.Walk'].input.internal = 'Черновик ведущего'
  const game = createSession(build)
  run(game, assign('human', 'p'))
  const view = game.view('p')
  const human = view.entities.human
  assert.equal(human.position, undefined)
  assert.equal(human.fields.x, undefined)
  assert.equal(human.fields.AP, undefined)
  assert.equal(view.entities.bartender.fields.AP, undefined)
  assert.doesNotMatch(JSON.stringify(view), /Черновик/)
  const walk = request(game, action('human', 'Move.Walk', { x: 2, y: 2 }))
  assert.deepEqual(game.check('p', walk), { ok: true, costs: [] })
  assert.equal(game.check('gm', walk).costs[0].field, 'AP')
})


test('Личное действие и его запись в журнале видны только действующему управляющему', () => {
  const build = workshop()
  build.ui = { actions: { 'Работа.Показать': { label: 'Личная проверка', visibility: 'owner' } } }
  const game = createSession(build)
  run(game, assign('а', 'p'))
  const cmd = request(game, action('а', 'Работа.Показать'), 'p', 7)
  const first = game.dispatch('p', cmd)
  assert.equal(first.view.journal[0].text, 'а — Личная проверка')
  assert.doesNotMatch(JSON.stringify(game.view('q')), /Показать|Личная/)
  run(game, assign('а', null))
  assert.doesNotMatch(JSON.stringify(game.dispatch('p', cmd)), /Показать|Личная/)
  assert.match(JSON.stringify(game.view('gm')), /Личная проверка/)
})

test('Скрытие источника карты убирает сетку, подсказку и связанную запись', () => {
  const game = createSession(lighthouse())
  run(game, assign('ira', 'p'))
  const cmd = request(game, action('ira', 'Шаг', { x: 1, y: 1 }), 'p')
  assert.equal(game.dispatch('p', cmd).ok, true)
  run(game, { kind: 'hide', actor: 'station', hidden: true })
  const retry = game.dispatch('p', cmd)
  assert.equal(retry.view.map, null)
  assert.doesNotMatch(JSON.stringify(retry), /station|Шаг|tiles/)
  assert.equal(game.check('p', request(game, action('ira', 'Шаг', { x: 2, y: 1 }))).ok, false)
  assert.equal(game.view('gm').map.tiles[1][1], 2)
})

test('Проверка и подтверждение не различают наугад названную и скрытую цель', () => {
  const game = createSession(bar())
  run(game, assign('human', 'p'))
  run(game, { kind: 'hide', actor: 'goblin', hidden: true })
  for (const method of ['check', 'dispatch']) {
    const attempt = target => game[method]('p', request(game, action('human', 'Attack.Punch', { target })))
    assert.deepEqual(attempt('goblin'), attempt('unknown'))
  }
})

test('Невалидный итог эффекта на карте откатывает расход, перемещение и бросок', () => {
  const build = bar()
  build.script.types.Human.actions.Рывок = {
    cost: { AP: 1 },
    do: ["self.STR += roll('1d6')", 'self.x = 3', 'self.y = 4'],
  }
  const game = createSession(build)
  const before = game.save()
  const cmd = request(game, action('human', 'Рывок'))
  assert.equal(game.check('gm', cmd).ok, true)
  assert.equal(game.dispatch('gm', cmd).code, 'MAP')
  assert.deepEqual(game.save(), before)
  assert.equal(run(game, action('human', 'Move.Walk', { x: 2, y: 2 })).entities.human.position.y, 2)
})


test('Запросы разных участников с одним номером не мешают друг другу, устаревшие не выполняются', () => {
  const build = workshop()
  build.script.entities.вторая = { type: 'Пропуск', relations: { owner: 'б' } }
  const game = createSession(build)
  run(game, assign('а', 'one'))
  run(game, assign('б', 'two'))
  const a = request(game, action('а', 'Работа.Показать'), 'one', 7)
  const b = request(game, action('б', 'Работа.Показать'), 'two', 7)
  assert.equal(game.dispatch('one', a).ok, true)
  const stale = game.dispatch('two', b)
  assert.equal(stale.code, 'STALE')
  assert.equal(stale.view.entities.б.fields.энергия, 3)
  const second = { ...b, revision: stale.view.revision }
  assert.equal(game.dispatch('two', second).ok, true)
  assert.equal(game.dispatch('one', a).duplicate, true)
  assert.equal(game.dispatch('two', second).duplicate, true)
  assert.deepEqual(['а', 'б'].map(id => game.view('gm').entities[id].fields.энергия), [2, 2])
})

test('Копии запросов, представлений, подсказок и снимка изолированы от живой сессии', () => {
  const game = createSession(lighthouse())
  const cmd = request(game, action('ira', 'Шаг', { x: 1, y: 1 }))
  const check = game.check('gm', cmd)
  check.costs[0].amount = 0
  const result = game.dispatch('gm', cmd)
  const before = game.save()
  const pristine = game.view('gm')
  cmd.args.x = 99
  result.view.journal[0].command.args.y = 99
  result.view.entities.ira.actions[0].input.x = 'other'
  result.view.map.tiles[1][1] = 0
  result.view.entities.ira.position.x = -1
  game.save().world.entities.ira.fields.силы = 99
  assert.deepEqual(game.save(), before)
  assert.deepEqual(game.view('gm'), pristine)
  assert.equal(pristine.entities.ira.fields.силы, 2)
  assert.equal(game.dispatch('gm', cmd).code, 'CONFLICT')
})

test('ID скрытого объекта может совпадать с именем параметра клетки', () => {
  const build = lighthouse()
  build.script.entities.x = { type: 'Ключ', relations: { owner: 'lev' } }
  build.scene.hidden.push('x')
  const game = createSession(build)
  run(game, assign('ira', 'p'))
  const moved = run(game, action('ira', 'Шаг', { x: 1, y: 1 }), 'p')
  assert.equal(moved.journal.length, 1)
  assert.equal(moved.entities.ira.position.x, 1)
  assert.equal(moved.entities.x, undefined)
})


test('Порядок числовых и строковых ID из снимка NP Script не теряется при следующей команде', () => {
  const build = workshop()
  build.script.entities['10'] = { type: 'Мастер' }
  const saved = createSession(build).save()
  saved.world.entityOrder = ['а', 'б', 'карта', '10']
  const game = createSession(build, { state: json(saved) })
  assert.deepEqual(game.save(), saved)
  run(game, set('10', 'опыт', 9))
  assert.deepEqual(game.save().world.entityOrder, saved.world.entityOrder)
  const broken = game.save()
  broken.world.entityOrder = ['10', '10', 'а', 'б']
  assert.throws(() => game.restore(broken))
  assert.equal(game.view('gm').entities['10'].fields.опыт, 9)
})

