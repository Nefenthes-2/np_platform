import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { ship } from '../qa/atlas.js'
import { table } from '../qa/table.js'
import { guests } from '../qa/guests.js'

function voyage() {
  const source = ship()
  const { types } = source.rules
  const { ui } = source.campaign
  Object.assign(types.Станция.fields, {
    шторм: { type: 'Boolean', default: false },
    темп: { default: 1, min: '-self.первая.подготовка', max: 'self.первая.лимит' },
    ход: { calc: 'self.шторм ? 0 : self.темп + self.первая.лимит' },
  })
  ui.fields.Станция.шторм = { visibility: 'gm' }
  types.Ключ.fields = { заряд: { default: 1, max: 'self.owner.лимит' } }
  types.Объект.statuses = { Вахта: { duration: 7 } }
  types.Техник.statuses = {
    Резерв: {
      duration: 3, maxStacks: 3, reapply: 'add',
      modifiers: [{ field: 'подготовка', add: '2 * stacks' }],
      grants: { Ускорить: { do: ['self.сигналы += stacks'] } },
      on_expire: ["self.сигналы += roll('1d6')", "log('Резерв снят', stacks)"],
    },
  }
  ui.parameters = [
    { id: 'crate', field: 'записка', label: 'Код груза', hint: 'Только для капитана' },
    { id: 'ira', field: 'силы' },
    { id: 'station', field: 'шторм', label: 'Ночная погода' },
    { id: 'station', field: 'темп' },
    { id: 'station', field: 'время' },
    { id: 'key', field: 'заряд', hint: 'Предел зависит от владельца' },
    { id: 'lev', field: 'силы' },
  ]
  return source
}

const assign = (actor, player) => ({ kind: 'assign', actor, player })
const set = (actor, field, value) => ({ kind: 'set', actor, field, value })
const apply = { kind: 'apply', actor: 'ira', status: 'Резерв' }
const clear = { ...apply, kind: 'clear' }
const boost = { kind: 'action', actor: 'ira', action: 'Ускорить' }
const hasAction = (view, actor, name) => view.entities[actor].actions.some(row => row.name === name)

function privateView(view) {
  assert.equal(Object.hasOwn(view, 'parameters'), false)
  assert.doesNotMatch(JSON.stringify(view),
    /Код груза|Только для капитана|Ночная погода|Предел зависит от владельца|Резерв снят|секретный груз|receipts|availableStatuses/)
  assert.equal(view.entities.station.fields.шторм, undefined)
  assert.ok(view.journal.every(row => !['set', 'apply', 'clear'].includes(row.kind)))
}

test('Ведущий видит параметры в авторском порядке. Границы и значения меняются через обычный set', () => {
  const source = voyage()
  const t = table(source)
  const params = structuredClone(source.campaign.ui.parameters)
  const first = t.view('gm')
  assert.deepEqual(first.parameters, [
    params[0], { ...params[1], min: 0, max: 4 }, params[2], { ...params[3], min: -2, max: 4 },
    params[4], { ...params[5], max: 4 }, { ...params[6], min: 0, max: 7 },
  ])
  assert.equal(first.entities.ira.fieldInfo.силы.label, 'Силы')
  assert.equal(first.entities.station.fields.ход, 5)
  assert.equal(first.entities.crate.position, undefined)
  assert.equal(Object.hasOwn(t.save(), 'parameters'), false)
  first.parameters[0].hint = 'Другая подсказка'
  first.parameters[1].max = 80
  first.parameters.pop()
  assert.deepEqual(t.view('gm').parameters[0], params[0])
  assert.equal(t.view('gm').parameters[1].max, 4)
  assert.equal(t.view('gm').parameters.length, params.length)

  t.send(assign('ira', 'a'))
  privateView(t.view())
  const stale = t.request({ ...set('station', 'темп', -1), requestId: 'earlier' }, 'gm')
  t.send({ kind: 'pause', paused: true })
  assert.equal(t.session.dispatch('gm', stale).code, 'STALE')
  assert.equal(t.send(set('station', 'шторм', true)).entities.station.fields.ход, 0)
  t.deny(set('station', 'шторм', 1))
  t.send(set('station', 'шторм', false))
  t.send(set('crate', 'записка', 'секретный груз'))
  t.send(set('station', 'темп', -1))
  // Подготовка доступна на полном листе, хотя её нет в параметрах.
  const changed = t.send(set('ira', 'подготовка', 4))
  assert.equal(changed.entities.ira.fields.лимит, 6)
  assert.equal(changed.entities.station.fields.ход, 5)
  assert.equal(changed.entities.crate.fields.записка, 'секретный груз')
  assert.deepEqual(changed.parameters[3], { ...params[3], min: -4, max: 6 })
  assert.equal(changed.parameters[1].max, 6)
  assert.equal(changed.parameters[5].max, 6)
  assert.deepEqual(t.build.ui.parameters, params)
  privateView(t.view())
  t.reopen()
  assert.deepEqual(t.view('gm').parameters, changed.parameters)
  assert.equal(t.view('gm').entities.station.fields.темп, -1)
  t.send({ kind: 'pause', paused: false })
  t.send(assign('ira', 'a'))
  const hold = t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  assert.equal(hold.map.board.id, 'hold')
  assert.ok(hold.entities.crate.position)
  assert.equal(hold.entities.crate.fields.записка, undefined)
  privateView(hold)
  assert.deepEqual(t.view('gm').parameters, changed.parameters)
})

test('У старого проекта и у пустого списка нет ключа параметров. На границе в 64 записи все поля доступны', () => {
  const source = ship()
  const original = table(source)
  for (const user of ['gm', 'a']) assert.equal(Object.hasOwn(original.view(user), 'parameters'), false)
  assert.equal(Object.hasOwn(original.build.ui, 'parameters'), false)
  original.reopen()
  assert.equal(Object.hasOwn(original.view('gm'), 'parameters'), false)
  source.campaign.ui.parameters = []
  assert.equal(Object.hasOwn(table(source).view('gm'), 'parameters'), false)
  for (let n = 0; n < 64; n++) {
    const field = 'ресурс' + n
    source.rules.types.Станция.fields[field] = n
    source.campaign.ui.parameters.push({ id: 'station', field })
  }
  const t = table(source)
  assert.deepEqual(t.view('gm').parameters, source.campaign.ui.parameters)
  assert.equal(t.send(set('station', 'ресурс63', 500)).entities.station.fields.ресурс63, 500)
  assert.equal(Object.hasOwn(t.view(), 'parameters'), false)
})

test('Хост отклоняет неоднозначный список, непригодные поля и координаты даже у отсутствующей фигуры на другой карте', () => {
  const source = voyage()
  source.campaign.scene.atlas.boards.hold.map.presence = { crate: 'свет' }
  source.rules.types.Техник.fields.старт = { calc: 'self.подготовка', constant: true }
  const build = buildProject(source)
  const good = { id: 'ira', field: 'силы' }
  for (const parameters of [
    null, {}, [null], [good, { ...good, label: 'Другая подпись' }], Array(65).fill(good),
    [{ ...good, min: 5 }], [{ ...good, label: '' }], [{ ...good, hint: 'я'.repeat(2049) }],
    [{ ...good, id: 'неизвестный' }], [{ ...good, field: 'нет' }], [{ ...good, field: 'лимит' }],
    [{ ...good, field: 'старт' }], [{ ...good, field: 'обзор' }], [{ id: 'key', field: 'owner' }],
    [{ id: 'station', field: 'настил' }], [{ id: 'ira', field: 'x' }], [{ id: 'crate', field: 'y' }],
  ]) {
    assert.throws(() => createSession({ ...build, ui: { ...build.ui, parameters } }), { code: 'PARAMETER' })
  }
  assert.deepEqual(createSession(build).view('gm').parameters[0], build.ui.parameters[0])
})

test('Снятие всего накопленного статуса убирает способность, пересчитывает связи и один раз запускает on_expire', () => {
  const t = table(voyage())
  t.send(assign('ira', 'a'))
  assert.equal(t.deny(clear).code, 'STATUS')
  assert.equal(t.deny({ ...clear, status: 'Неизвестный' }).code, 'STATUS')
  assert.equal(t.deny({ ...clear, status: 'toString' }).code, 'STATUS')
  assert.equal(t.deny({ ...clear, status: '' }).code, 'INVALID')
  t.deny({ ...clear, actor: 'нет' })
  t.deny({ ...clear, stacks: 1 })
  t.send({ kind: 'mode', mode: 'Fight' })
  t.send({ ...apply, status: 'Вахта' })
  t.send(apply)
  t.send(apply)
  assert.equal(t.view('gm').turns.current, 'lev')
  assert.equal(t.view('gm').parameters[1].max, 8)
  assert.equal(t.view('gm').parameters[5].max, 8)
  assert.equal(t.view('gm').entities.station.fields.ход, 9)
  assert.ok(hasAction(t.view(), 'ira', 'Ускорить'))
  assert.equal(t.deny(clear, 'a').code, 'FORBIDDEN')
  assert.equal(t.deny({ ...clear, status: 'Вымысел' }, 'a').code, 'FORBIDDEN')
  t.reopen()
  t.send(assign('ira', 'a'))
  t.send({ kind: 'pause', paused: true })
  const before = t.save()
  const cmd = t.request(clear, 'gm')
  const result = t.session.dispatch('gm', cmd)
  assert.equal(result.ok, true, result.message)
  const { view } = result
  assert.deepEqual(view.turns, before.turns)
  assert.equal(view.revision, before.revision + 1)
  assert.deepEqual(view.entities.ira.statuses, { Вахта: { stacks: 1, remaining: 7 } })
  assert.equal(view.entities.ira.fields.лимит, 4)
  assert.equal(view.entities.station.fields.ход, 5)
  assert.equal(view.parameters[1].max, 4)
  assert.equal(view.parameters[5].max, 4)
  assert.ok(view.entities.ira.availableStatuses.includes('Резерв'))
  assert.equal(hasAction(view, 'ira', 'Ускорить'), false)
  const entry = view.journal.at(-1)
  assert.equal(entry.kind, 'clear')
  assert.match(entry.text, /Ира.*снят статус Резерв/)
  assert.equal(entry.public, undefined)
  assert.deepEqual(entry.command, cmd)
  assert.deepEqual(entry.refs, ['ira'])
  assert.equal(entry.receipts.length, 1)
  assert.deepEqual(entry.receipts[0].log, ['Резерв снят 2'])
  assert.equal(entry.receipts[0].rolls.length, 1)
  assert.equal(view.entities.ira.fields.сигналы, entry.receipts[0].rolls[0].total)
  const saved = t.save()
  assert.equal(t.session.dispatch('gm', cmd).duplicate, true)
  assert.equal(t.deny(clear).code, 'STATUS')
  assert.deepEqual(t.save(), saved)
  privateView(t.view())
  t.reopen()
  assert.deepEqual(t.save().world, saved.world)
  assert.deepEqual(t.save().journal, saved.journal)
  assert.deepEqual(t.view('gm').parameters, view.parameters)
  assert.equal(t.deny(clear).code, 'STATUS')
  t.send({ ...clear, status: 'Вахта' })
  t.reopen()
  assert.deepEqual(t.view('gm').entities.ira.statuses, {})
})

test('Откат снятия при столкновении после броска сохраняет статус, генератор, очередь и журнал', () => {
  const source = voyage()
  source.rules.types.Техник.statuses.Резерв.on_expire.push('self.x = 3')
  const t = table(source)
  t.send(assign('ira', 'a'))
  t.send(apply)
  const before = t.save()
  assert.equal(t.deny(clear).code, 'MAP')
  assert.deepEqual(t.save(), before)
  assert.equal(t.view('gm').parameters[1].max, 6)
  assert.ok(hasAction(t.view(), 'ira', 'Ускорить'))
  const free = { kind: 'place', actor: 'lev', x: 4, y: 2 }
  t.send(free)
  const after = t.send(clear)
  const control = table(source)
  control.send(assign('ira', 'a'))
  control.send(apply)
  control.send(free)
  control.send(clear)
  assert.deepEqual(t.save().world, control.save().world)
  assert.deepEqual(after.entities.ira.position, { x: 3, y: 2 })
  assert.equal(after.parameters[1].max, 4)
  assert.equal(t.check(boost).code, 'ACTION')
  t.reopen()
})

test('Сверка закрытого журнала не принимает подмену роли, статуса, отчёта или публичную копию команды', () => {
  const t = table(voyage())
  t.send(apply)
  t.send(clear)
  const before = t.save()
  const previous = t.view('gm')
  for (const edit of [
    entry => { entry.user = 'a' },
    entry => { entry.receipts = [] },
    entry => {
      entry.command.status = 'Отсутствует'
      entry.text = 'Ира — снят статус Отсутствует'
    },
    entry => { entry.public = { revision: entry.revision, kind: 'clear', actor: 'ira', text: entry.text } },
  ]) {
    const bad = structuredClone(before)
    edit(bad.journal.at(-1))
    assert.throws(() => t.session.restore(bad))
    assert.deepEqual(t.save(), before)
    assert.deepEqual(t.view('gm'), previous)
  }
})

test('Лимит обработчика завершения откатывает снятие статуса вместе с броском', () => {
  const source = voyage()
  source.rules.types.Техник.statuses.Резерв.on_expire.push(...Array(40).fill('self.сигналы += 1'))
  const game = createSession(buildProject(source), { seed: 319, maxSteps: 16 })
  const { sessionId } = game.view('gm')
  const active = game.dispatch('gm', { ...apply, sessionId, requestId: 1, revision: 0 })
  assert.equal(active.ok, true, active.message)
  const before = game.save()
  const denied = game.dispatch('gm', { ...clear, sessionId, requestId: 2, revision: 1 })
  assert.equal(denied.code, 'LIMIT')
  assert.deepEqual(denied.view, active.view)
  assert.deepEqual(game.save(), before)
})

test('Два гостя TLS. Только ведущий меняет параметры и снимает эффект. У владельца обновляются выданные действия', async t => {
  const build = buildProject(voyage())
  const { gm, a, b, send, one, two } = await guests(t, build, { seed: 414 })
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  await send(gm, set('crate', 'записка', 'секретный груз'))
  await send(gm, set('station', 'шторм', true))
  await send(gm, apply)
  assert.equal(gm.status().view.entities.station.fields.ход, 0)
  assert.equal(gm.status().view.parameters[5].max, 6)
  assert.equal(a.status().view.entities.ira.fields.лимит, 6)
  assert.ok(hasAction(a.status().view, 'ira', 'Ускорить'))
  assert.ok(hasAction(a.status().view, 'ira', 'Настроить'))
  assert.equal((await a.check(boost)).ok, true)
  const before = gm.save()
  for (const guest of [a, b]) {
    privateView(guest.status().view)
    for (const cmd of [clear, { ...clear, actor: 'crate', status: 'Вахта' }, set('station', 'шторм', false)]) {
      const denied = await guest.dispatch(cmd)
      assert.equal(denied.code, 'FORBIDDEN')
      assert.doesNotMatch(JSON.stringify(denied), /Код груза|Ночная погода|секретный груз|receipts|parameters/)
    }
  }
  assert.deepEqual(gm.save(), before)
  assert.equal((await gm.dispatch(set('key', 'owner', 'panel'))).ok, false)
  assert.deepEqual(gm.save(), before)
  await send(gm, set('key', 'owner', 'lev'))
  assert.equal(gm.status().view.parameters[5].max, 7)
  assert.equal(a.status().view.entities.key, undefined)
  assert.equal(hasAction(a.status().view, 'ira', 'Настроить'), false)
  assert.ok(hasAction(b.status().view, 'lev', 'Настроить'))
  await send(gm, clear)
  const state = gm.save()
  assert.equal(gm.status().view.parameters[1].max, 4)
  assert.equal(gm.status().view.parameters[5].max, 7)
  assert.equal(a.status().view.entities.ira.fields.лимит, 4)
  assert.equal(hasAction(a.status().view, 'ira', 'Ускорить'), false)
  assert.equal((await a.check(boost)).code, 'ACTION')
  assert.equal((await a.dispatch(boost)).code, 'ACTION')
  assert.equal((await gm.dispatch(clear)).code, 'STATUS')
  assert.deepEqual(gm.save(), state)
  for (const guest of [a, b]) privateView(guest.status().view)

  const snapshot = decodeSave(encodeSave(build, state), build)
  const restored = await guests(t, build, { state: snapshot })
  assert.deepEqual(restored.gm.save().world, state.world)
  assert.deepEqual(restored.gm.status().view.parameters, gm.status().view.parameters)
  assert.equal(restored.one.view.entities.key, undefined)
  await restored.send(restored.gm, assign('lev', restored.two.me))
  assert.ok(hasAction(restored.b.status().view, 'lev', 'Настроить'))
  privateView(restored.b.status().view)
})
