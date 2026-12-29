import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { createSessionChanges } from '../desktop/session-changes.js'
import { prepareParameterUndo } from '../desktop/parameter-undo.js'
import { createSession, transferState } from '../packages/engine/index.js'
import { ship } from '../packages/engine/qa/atlas.js'
import { buildProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createRunnerService } from '../packages/runner/index.js'

const set = (field, value, actor = 'ira') => ({ kind: 'set', actor, field, value })
const assign = { kind: 'assign', actor: 'ira', player: 'a' }
const fight = { kind: 'route', actor: 'ira', action: 'Идти', args: { x: 4, y: 2 } }
const shoot = { kind: 'action', actor: 'ira', action: 'Бросок', args: { цель: 'goblin' } }

function bridge() {
  const p = JSON.parse(readFileSync(new URL('../examples/crossing.json', import.meta.url), 'utf8'))
  const hero = p.rules.types.Путник
  Object.assign(hero.fields, {
    множитель: 1, позывной: { type: 'String', default: 'Ира\r\nСмена 1' }, дозор: false,
    попадание: { type: 'Number', calc: 'self.множитель * self.урон' },
  })
  hero.actions.Бросок.do[0] = 'цель.щит -= self.попадание'
  // В снимке счётчика есть связь, но нет ни одного собственного поля.
  p.rules.types.Счётчик = {
    fields: { сейчас: { type: 'Number', calc: 'self.цель.попадание' } }, relations: { цель: 'Путник' },
  }
  p.campaign.entities.counter = { type: 'Счётчик', relations: { цель: 'ira' } }
  hero.statuses = {
    Напор: { duration: 3, modifiers: [{ field: 'множитель', add: 1 }] },
    Огонь: { duration: 3, modifiers: [{ field: 'урон', add: 2 }] },
  }
  p.campaign.ui.parameters = ['множитель', 'позывной', 'дозор', 'урон', 'силы', 'запас']
    .map(field => ({ id: 'ira', field }))
  return p
}

function table(build = buildProject(bridge()), state, saved) {
  const session = createSession(build, { seed: 414, state })
  const model = createSessionChanges(build, saved)
  const view = () => session.view('gm')
  function act(body, user = 'gm', author = 'Ольга') {
    const before = view()
    const { sessionId, revision } = before
    const command = { sessionId, revision, requestId: randomUUID(), ...body }
    const result = session.dispatch(user, command)
    model.record({ user, command, before, result, author })
    return result
  }
  function send(body, user) {
    const result = act(body, user)
    assert.equal(result.ok, true, result.message)
    return result.view
  }
  const plan = field => model.undo(model.list().find(row => row.field === field).key)
  const raw = field => session.save().world.entities.ira.fields[field]
  const snapshot = () => ({ session: session.save(), edits: model.save(), view: view() })
  function prepare(field, failure) {
    const row = plan(field)
    const previous = structuredClone(row)
    const live = snapshot()
    const call = () => prepareParameterUndo(session, row, build)
    let ready
    if (failure) assert.throws(call, failure)
    else {
      ready = call()
      assert.deepEqual(ready, { body: row.command, sessionId: live.view.sessionId, revision: live.view.revision })
    }
    assert.deepEqual(snapshot(), live)
    assert.deepEqual(row, previous)
    return ready
  }
  return { build, session, model, view, act, send, raw, plan, snapshot, prepare }
}

const commandOf = ({ body, sessionId, revision }) => ({ ...body, sessionId, revision })

async function until(ready) {
  const end = Date.now() + 8000
  while (!ready()) {
    assert.ok(Date.now() < end, 'Не обновилась роль или ревизия стола')
    await wait(5)
  }
}

test('PK-12. После попадания возвращается только вход множителя. Статус и уже нанесённый урон сохраняются', () => {
  const t = table()
  t.send(assign)
  t.send(set('множитель', 2))
  t.send(fight, 'a')
  t.send(shoot, 'a')
  t.send({ kind: 'apply', actor: 'ira', status: 'Напор' })
  const initial = t.session.save()
  const ira = t.view().entities.ira
  assert.equal(ira.fields.множитель, 3)
  assert.equal(ira.fields.попадание, 6)
  assert.equal(t.raw('множитель'), 2)
  assert.equal(t.view().entities.goblin.fields.щит, 2)
  const ready = t.prepare('множитель')
  const after = t.send(commandOf(ready))
  assert.equal(after.revision, initial.revision + 1)
  assert.deepEqual(t.session.save().journal.slice(0, -1), initial.journal)
  assert.equal(after.journal.at(-1).kind, 'set')
  assert.equal(after.entities.goblin.fields.щит, 2)
  assert.deepEqual(after.entities.ira.statuses, ira.statuses)
  assert.equal(t.raw('множитель'), 1)
  assert.equal(after.entities.ira.fields.множитель, 2)
  assert.equal(after.entities.ira.fields.попадание, 4)
  assert.equal(after.entities.counter.fields.сейчас, 4)
  assert.equal(t.model.save(), undefined)
  assert.equal(t.act(commandOf(ready)).code, 'STALE')
  assert.equal(t.view().revision, after.revision)
})

test('Одинаковые видимые значения под статусом не дают отменить правку поверх изменившегося входа', () => {
  const t = table()
  t.send(assign)
  t.send(set('урон', 4))
  t.send(fight, 'a')
  t.send(shoot, 'a')
  t.send({ kind: 'apply', actor: 'ira', status: 'Огонь' })
  assert.equal(t.view().entities.ira.fields.урон, t.plan('урон').expected)
  assert.equal(t.raw('урон'), 2)
  t.prepare('урон', /уже изменилось/)
})

test('Динамическая граница не позволяет тихо обрезать исходное значение или запас другого поля', () => {
  const t = table()
  t.send(set('силы', 2))
  t.send(set('запас', 3))
  const branch = table(t.build, t.session.save())
  branch.send(t.plan('силы').command)
  assert.equal(branch.raw('силы'), 3)
  t.prepare('силы', /границы/)
  t.send(set('запас', 8))
  t.send(set('силы', 7))
  const limit = table(t.build, t.session.save())
  limit.send(t.plan('запас').command)
  assert.equal(limit.raw('запас'), 4)
  assert.equal(limit.raw('силы'), 4)
  t.prepare('запас', /другие значения/)
  t.send(set('силы', 4))
  t.send(commandOf(t.prepare('запас')))
  assert.equal(t.model.save(), undefined)
})

test('Строка с переводами строк и логический параметр восстанавливаются после загрузки без подтверждения игрока', () => {
  const first = table()
  first.send(assign)
  first.send(set('позывной', 'Сокол'))
  first.send(set('дозор', true))
  const { build, session, model } = first
  const bytes = encodeSave(build, { ...session.save(), sessionChanges: model.save() })
  const { sessionChanges, ...state } = decodeSave(bytes, build)
  const t = table(build, state, sessionChanges)
  assert.deepEqual(t.view().pending, ['ira'])
  t.send(commandOf(t.prepare('позывной')))
  assert.equal(t.raw('позывной'), 'Ира\r\nСмена 1')
  assert.equal(t.raw('дозор'), true)
  t.send(commandOf(t.prepare('дозор')))
  assert.deepEqual(t.view().pending, ['ira'])
  assert.equal(t.raw('дозор'), false)
  assert.equal(t.model.save(), undefined)
  assert.equal(t.view().revision, state.revision + 2)
})

test('Реакция в той же команде заменяет число или строку. Успешный set сам по себе ещё не означает отмену', () => {
  for (const [field, value, when, replace, lost] of [
    ['урон', 4, 'self.урон == 2', 'self.урон = 3', 3],
    ['позывной', 'Сокол', "self.позывной != 'Сокол'", "self.позывной = 'Скрыт'", 'Скрыт'],
  ]) {
    const source = bridge()
    source.rules.types.Путник.triggers.Смена = { event: 'change', field, when, do: [replace] }
    const t = table(buildProject(source))
    t.send(set(field, value))
    const branch = table(t.build, t.session.save())
    branch.send(t.plan(field).command)
    assert.equal(branch.raw(field), lost)
    assert.equal(t.raw(field), value)
    t.prepare(field, /реакция/)
  }
})

test('Откат не включает дополнительные события, статусы, изменение других полей и незаконную расстановку', () => {
  for (const [effect, reason] of [
    ["emit(self, 'отбой')", /события/],
    ["emit(self, 'change')", /события/],
    ["apply(self, 'Напор')", /статусы/],
    ['self.берег.страж.щит -= 1', /другие значения/],
    ['self.x = 135', /Правила отклонили/],
  ]) {
    const source = bridge()
    source.rules.types.Путник.triggers.Смена = {
      event: 'change', field: 'урон', when: 'self.урон == 2', do: [effect],
    }
    const t = table(buildProject(source))
    t.send(set('урон', 4))
    t.prepare('урон', reason)
    assert.equal(t.view().entities.goblin.fields.щит, 6)
    assert.equal(t.raw('урон'), 4)
    assert.equal(t.model.list().length, 1)
  }
})

test('Пробный бросок остаётся на отдельной ветви. Следующий настоящий результат совпадает с контрольной партией', () => {
  const source = bridge()
  const hero = source.rules.types.Путник
  hero.triggers.Отбой = { event: 'change', field: 'урон', when: 'self.урон == 2', do: ["log(roll('1d6'))"] }
  hero.actions.Жребий = { do: ["log(roll('3d6'))"] }
  source.campaign.scene.modes.Travel.actions.push('Жребий')
  const t = table(buildProject(source))
  t.send(set('урон', 4))
  const control = table(t.build, t.session.save())
  t.prepare('урон', /броска/)
  const roll = { kind: 'action', actor: 'ira', action: 'Жребий' }
  const dice = t.send(roll).journal.at(-1).receipts[0].rolls
  assert.equal(dice.length, 1)
  assert.deepEqual(dice, control.send(roll).journal.at(-1).receipts[0].rolls)
  assert.deepEqual(t.session.save().world, control.session.save().world)
})

test('Выбранную доску нельзя сменить под видом возврата параметра. Другой параметр в атласе отменяется штатно', () => {
  const p = ship()
  p.campaign.ui.parameters = [{ id: 'station', field: 'место' }, { id: 'ira', field: 'подготовка' }]
  const t = table(buildProject(p))
  t.send(assign)
  t.send(set('место', 'hold', 'station'))
  t.send(set('подготовка', 7))
  const before = t.session.save()
  assert.equal(before.board, 'hold')
  t.prepare('место', /карту/)
  t.send(commandOf(t.prepare('подготовка')))
  assert.equal(t.raw('подготовка'), 2)
  assert.equal(t.session.save().board, 'hold')
  assert.deepEqual(t.view().pending, [])
  assert.equal(t.view().assignments.ira, 'a')
  assert.deepEqual(t.model.list().map(row => row.field), ['место'])
})

test('Смена приоритета. Прежний план не перезаписывает новый баланс при неизменном параметре в партии', () => {
  const p = bridge()
  p.pack_format = 2
  p.packs = [2, 3].map(урон => ({
    format: 2, id: 'damage.' + урон, version: '1', conflict_policy: 'fluid',
    priority: 10 - урон, entities: { ira: { fields: { урон } } },
  }))
  const t = table(buildProject(p))
  t.send(set('урон', 4))
  const old = t.plan('урон')
  assert.equal(old.command.value, 2)
  const next = buildProject({ ...p, pack_settings: { 'damage.3': { priority: 15 } } })
  const { state } = transferState(t.build, next, t.session.save())
  const fresh = table(next, state, t.model.rebase(next).save())
  const original = fresh.snapshot()
  assert.equal(fresh.plan('урон').expected, old.expected)
  assert.equal(fresh.plan('урон').command.value, 3)
  assert.throws(() => prepareParameterUndo(fresh.session, old, t.build), /редакция/)
  assert.throws(() => prepareParameterUndo(fresh.session, old, next), /план/)
  assert.deepEqual(fresh.snapshot(), original)
  fresh.send(commandOf(fresh.prepare('урон')))
  assert.equal(fresh.raw('урон'), 3)
  assert.equal(fresh.model.save(), undefined)
  assert.equal(t.raw('урон'), 4)
})

test('Команда ограничена открытым параметром. Нельзя передать чужой конверт, подменить адрес или вид операции', () => {
  const t = table()
  t.send(set('урон', 4))
  t.send(set('урон', 4, 'lev'))
  const plan = t.plan('урон')
  const original = t.snapshot()
  for (const changed of [
    { ...plan, kind: 'library' },
    { ...plan, expected: 2 },
    { ...plan, command: set('урон', 2, 'lev') },
    { ...plan, command: set('урон', '2') },
    { ...plan, command: { ...plan.command, kind: 'time' } },
    { ...plan, command: { ...plan.command, revision: 1 } },
    { ...plan, command: { ...plan.command, sessionId: 'позже' } },
    { ...plan, command: { ...plan.command, requestId: 'чужой' } },
  ]) assert.throws(() => prepareParameterUndo(t.session, changed, t.build), /новом запуске/)
  assert.deepEqual(t.snapshot(), original)
  const ready = t.prepare('урон')
  t.send({ kind: 'pause', paused: true })
  assert.equal(t.act(commandOf(ready)).code, 'STALE')
  assert.equal(t.raw('урон'), 4)
  assert.equal(t.model.list().length, 1)
  t.send(commandOf(t.prepare('урон')))
  assert.equal(t.raw('урон'), 2)
  assert.equal(t.view().paused, true)
})

test('Передача роли по TLS меняет sessionId без новой ревизии. Старый план нельзя исполнить на новой сессии', async test => {
  const t = table()
  const calls = []
  let frozen = false
  const owner = createRunnerService({ extensions: {
    frozen: () => frozen,
    accepted(seat, command, result, before) {
      const user = seat.gm ? 'gm' : seat.id
      t.model.record({ user, command, before, result, author: seat.name })
      calls.push([seat.name, command.kind, command.value])
    },
  } })
  const apply = ({ body, sessionId, revision }) => owner.gmCommand(body, sessionId, revision)
  const remote = createRunnerService()
  test.after(() => { remote.close(); owner.close() })
  const password = randomUUID()
  const waitView = role => until(() => {
    const { view } = remote.status()
    return view?.role === role && view.revision === t.view().revision
  })
  owner.open(t.session, t.build)
  const { endpoint } = await owner.host({ host: '127.0.0.1', port: 0, name: 'Ольга', password })
  const { me } = await remote.join({ ...endpoint, name: 'Вера', password })
  assert.equal(owner.dispatch(set('урон', 3)).ok, true)
  const old = t.prepare('урон')
  assert.equal(owner.dispatch({ kind: 'delegate', player: me }).ok, true)
  await waitView('gm')
  assert.equal(t.view().revision, old.revision)
  assert.notEqual(t.view().sessionId, old.sessionId)
  assert.equal(owner.dispatch(commandOf(old)).code, 'FORBIDDEN')
  assert.equal((await remote.dispatch(commandOf(old))).code, 'SESSION')
  assert.equal(apply(old).code, 'SESSION')
  const now = t.prepare('урон')
  assert.equal(t.model.list()[0].author, 'Ольга')
  assert.throws(() => remote.gmCommand(now.body, now.sessionId, now.revision))
  const saved = t.snapshot()
  frozen = true
  assert.equal(apply(now).ok, false)
  assert.deepEqual(t.snapshot(), saved)
  frozen = false
  assert.equal(apply(t.prepare('урон')).ok, true)
  await waitView('gm')
  assert.equal(remote.status().view.entities.ira.fields.урон, 2)
  assert.equal(t.raw('урон'), 2)
  assert.equal(t.model.save(), undefined)
  assert.equal((await remote.dispatch(set('позывной', 'Сокол'))).ok, true)
  assert.equal(t.model.list()[0].author, 'Вера')
  const pending = t.prepare('позывной')
  assert.equal(owner.dispatch({ kind: 'delegate', player: owner.status().hostId }).ok, true)
  await waitView('player')
  assert.equal((await remote.dispatch(commandOf(pending))).code, 'FORBIDDEN')
  assert.equal(apply(pending).code, 'SESSION')
  assert.equal(t.raw('позывной'), 'Сокол')
  assert.equal(apply(t.prepare('позывной')).ok, true)
  await waitView('player')
  assert.deepEqual(calls, [
    ['Ольга', 'set', 3], ['Вера', 'set', 2], ['Вера', 'set', 'Сокол'], ['Ольга', 'set', 'Ира\r\nСмена 1'],
  ])
  assert.equal(t.model.save(), undefined)
  assert.equal(t.view().revision, 4)
  assert.equal(t.session.save().journal.length, 4)
  assert.equal(remote.status().view.parameters, undefined)
})

test('Списание и возврат ресурса в одной реакции не скрываются за совпадающими итоговыми полями', () => {
  const p = bridge()
  const actor = p.rules.types.Путник
  actor.fields.монеты = 15
  actor.triggers.Смена = {
    event: 'change', field: 'урон', when: 'self.урон == 2',
    do: ['self.монеты -= 1', 'self.монеты += 1'],
  }
  const t = table(buildProject(p))
  t.send(set('урон', 4))
  const branch = table(t.build, t.session.save())
  const { journal } = branch.send(t.plan('урон').command)
  assert.equal(branch.raw('монеты'), t.raw('монеты'))
  const writes = journal.at(-1).receipts[0].changes.filter(c => c.field === 'монеты')
  assert.deepEqual(writes.map(r => r.after), [14, 15])
  t.prepare('урон', /повторно/)
})

test('Северный тракт. Перед отменой сохраняются разведка, право на откат штриха и активное назначение', () => {
  const p = JSON.parse(readFileSync(new URL('../examples/expedition.json', import.meta.url), 'utf8'))
  p.campaign.ui.parameters = [{ id: 'ira', field: 'сила' }]
  const t = table(buildProject(p))
  const initial = t.raw('сила')
  t.send(assign)
  t.send(set('сила', initial + 1))
  const [copy] = t.send({ kind: 'stamp', source: 'ira', count: 1 }).worldTools.created
  assert.ok(copy)
  const before = t.session.save()
  assert.ok(before.explored.ira.length)
  t.prepare('сила')
  assert.deepEqual(t.session.save(), before)
  t.send({ kind: 'undoBrush' })
  assert.equal(t.view().entities[copy], undefined)
  t.send(commandOf(t.prepare('сила')))
  assert.equal(t.raw('сила'), initial)
  assert.ok(t.session.view('a').entities.ira.controlled)
  assert.deepEqual(t.view().pending, [])
  assert.equal(t.model.save(), undefined)
})

test('Скрытый модификатором возврат входного числа допустим, даже если на листе осталось прежнее значение', () => {
  const t = table()
  t.send(set('урон', 4))
  t.send({ kind: 'apply', actor: 'ira', status: 'Огонь' })
  const before = t.view().entities.ira
  assert.equal(before.fields.урон, 4)
  t.send(commandOf(t.prepare('урон')))
  assert.equal(t.raw('урон'), 2)
  assert.equal(t.view().entities.ira.fields.урон, 4)
  assert.deepEqual(t.view().entities.ira.statuses, before.statuses)
  assert.equal(t.model.save(), undefined)
})

test('PK-16. Текущий минимум вырос. После отказа и перезагрузки мир, журнал и план в точности сохранены', () => {
  const p = bridge()
  p.rules.types.Путник.fields.порог = 2
  p.rules.types.Путник.fields.урон.min = 'self.порог'
  const t = table(buildProject(p))
  t.send(set('урон', 4))
  t.send(set('порог', 3))
  const before = t.snapshot()
  t.prepare('урон', /границы/)
  const save = encodeSave(t.build, { ...t.session.save(), sessionChanges: t.model.save() })
  const { sessionChanges, ...state } = decodeSave(save, t.build)
  const restored = table(t.build, state, sessionChanges)
  assert.deepEqual(restored.session.save(), before.session)
  assert.deepEqual(restored.model.save(), before.edits)
  restored.prepare('урон', /границы/)
  restored.send(set('порог', 2))
  restored.send(commandOf(restored.prepare('урон')))
  assert.equal(restored.raw('урон'), 2)
  assert.equal(restored.model.save(), undefined)
})

test('Текст правила записывается один раз только при принятии, подготовка не выдаёт закрытые строки игроку', () => {
  const p = bridge()
  p.rules.types.Путник.triggers.Смена = {
    event: 'change', field: 'позывной', do: ["log('Смена связи', self.позывной)"],
  }
  const t = table(buildProject(p))
  t.send(assign)
  t.send(set('позывной', 'Сокол'))
  const history = () => t.session.save().journal.flatMap(entry => entry.receipts.flatMap(r => r.log))
  const previous = history()
  assert.equal(previous.length, 1)
  t.prepare('позывной')
  const ready = t.prepare('позывной')
  assert.deepEqual(history(), previous)
  t.send(commandOf(ready))
  assert.equal(history().length, 2)
  assert.equal(history()[0], previous[0])
  assert.match(history()[1], /Ира/)
  assert.doesNotMatch(JSON.stringify(t.session.view('a').journal), /Смена связи|Сокол/)
})

test('Локальный gmCommand принимает ровно одну команду и фиксирует отмену только через accepted', t => {
  const local = table()
  const accepted = []
  const runner = createRunnerService({ extensions: {
    accepted(seat, command, result, before) {
      const row = { user: seat.gm ? 'gm' : seat.id, author: seat.name, command, result, before }
      const changed = local.model.record(row)
      accepted.push([command.kind, before.revision, result.view.revision, changed])
    },
  } })
  t.after(() => runner.close())
  runner.open(local.session, local.build)
  assert.equal(runner.dispatch(set('позывной', 'Река')).ok, true)
  const { body, sessionId, revision } = local.prepare('позывной')
  assert.deepEqual(accepted, [['set', 0, 1, true]])
  assert.equal(runner.gmCommand(body, sessionId, revision).ok, true)
  assert.equal(runner.gmCommand(body, sessionId, revision).code, 'STALE')
  assert.equal(local.raw('позывной'), 'Ира\r\nСмена 1')
  assert.deepEqual(accepted, [['set', 0, 1, true], ['set', 1, 2, true]])
  assert.equal(local.model.save(), undefined)
  assert.equal(local.view().journal.length, 2)
})

test('Реальный changes.undo через TLS. Отказ не меняет байты сохранения, при передаче роли и новой редакции меняются права', async t => {
  const host = gameController(), client = gameController()
  t.after(() => { client.close(); host.close() })
  const password = randomUUID()
  const status = game => game.table.status()
  const exchange = (game, op, data = {}) => game.exchange('changes.' + op, data, status(game).view.sessionId)
  const list = game => exchange(game, 'list')
  const undo = (game, revision, key) => exchange(game, 'undo', { revision, key })
  host.play(bridge(), { seed: 414 })
  const { endpoint } = await host.table.host({ host: '127.0.0.1', port: 0, name: 'Мастер', password })
  const { me } = await client.table.join({ ...endpoint, name: 'Вера', password })
  assert.ok(host.table.dispatch(set('урон', 4)).ok)
  assert.ok(host.table.dispatch({ kind: 'delegate', player: me }).ok)
  await until(() => status(client).view?.role === 'gm')
  await assert.rejects(list(host))
  const old = await list(client)
  assert.equal(old.items[0].author, 'Мастер')
  assert.ok((await undo(client, old.revision, old.items[0].key)).ok)
  await until(() => status(client).view?.revision === 2)
  assert.equal(status(client).view.entities.ira.fields.урон, 2)
  assert.deepEqual((await list(client)).items, [])
  assert.ok((await client.table.dispatch(set('силы', 2))).ok)
  assert.ok((await client.table.dispatch(set('запас', 3))).ok)
  const { items, revision } = await list(client)
  assert.equal(items.length, 2)
  assert.equal(items[0].author, 'Вера')
  const energy = items.find(row => row.field === 'силы').key
  const limit = items.find(row => row.field === 'запас').key
  const bytes = host.download()
  await assert.rejects(undo(client, revision, energy), /границы/)
  assert.deepEqual(host.download(), bytes)
  assert.ok(host.table.dispatch({ kind: 'delegate', player: status(host).hostId }).ok)
  await until(() => status(client).view?.role === 'player')
  await assert.rejects(list(client))
  assert.ok((await undo(host, revision, limit)).ok)
  await assert.rejects(undo(host, revision, energy))
  const current = await list(host)
  assert.ok((await undo(host, current.revision, energy)).ok)
  assert.deepEqual((await list(host)).items, [])
  assert.equal(status(host).view.revision, 6)
})
