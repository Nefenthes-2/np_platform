import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { createSession } from '../index.js'
import { expedition } from '../qa/expedition.js'
import { table } from '../qa/table.js'
import { guests } from '../qa/guests.js'

function dialogue() {
  const source = expedition()
  const { scene, entities, ui } = source.campaign
  delete scene.map.fog
  entities.ira.fields.силы = 4
  entities.lev.fields.силы = 3
  const actor = source.rules.types.Техник
  actor.actions.Окликнуть = {
    params: { цель: 'Щит' }, cost: { силы: 2 },
    do: ['цель.готовность = 2', "self.сигналы += roll('1d6')"],
  }
  actor.triggers.Начало.do.push('self.станция.смотритель.готовность = 0')
  ui.actions.Окликнуть = { input: { kind: 'entity', param: 'цель' } }
  ui.fields.Щит.свет.visibility = 'gm'
  scene.modes = {
    Travel: {
      flow: 'free', to: [], exitWhen: alarm,
      after: [
        { action: 'Сигнал', to: 'Camp' },
        { action: 'Окликнуть', to: 'Camp', when: { ...alarm, equals: false } },
        { action: 'Окликнуть', to: 'turns', when: alarm },
        { action: 'Окликнуть', to: 'Fight' },
      ],
    },
    Fight: {
      flow: 'turns', initiative: { field: 'силы' }, enterWhen: alarm,
      after: [{ action: 'Окликнуть', to: 'Camp' }],
    },
    Camp: { flow: 'free' },
  }
  return source
}

const assign = { kind: 'assign', actor: 'ira', player: 'a' }
const hail = { kind: 'action', actor: 'ira', action: 'Окликнуть', args: { цель: 'panel' } }
const alarm = { id: 'panel', field: 'свет' }

test('Диалог, ответ и начало боя занимают одну ревизию. Условие успевает измениться ещё раз в начале хода', () => {
  const t = table(dialogue())
  t.send(assign)
  assert.deepEqual(t.view().modes, [])
  t.deny({ kind: 'mode', actor: 'ira', mode: 'Fight' }, 'a')
  const before = t.save()
  const cmd = t.request(hail)
  for (let i = 0; i < 3; i++)
    assert.deepEqual(t.session.check('a', cmd), { ok: true, costs: [{ id: 'ira', field: 'силы', amount: 2 }] })
  assert.deepEqual(t.save(), before)
  const { ok, view } = t.session.dispatch('a', cmd)
  assert.ok(ok)
  assert.equal(view.revision, before.revision + 1)
  assert.equal(view.mode.id, 'Fight')
  assert.deepEqual(view.turns.order, ['lev', 'ira'])
  assert.equal(view.turns.round, 1)
  assert.equal(view.turns.current, 'lev')
  assert.equal(view.entities.ira.fields.силы, 2)
  assert.equal(view.entities.lev.fields.силы, 4)
  assert.equal(t.view('gm').entities.panel.fields.свет, false)
  assert.equal(view.entities.panel.fields.свет, undefined)
  assert.equal(view.journal.length, 1)
  assert.equal(view.journal[0].action, 'Окликнуть')
  assert.equal(view.journal[0].after, undefined)
  assert.doesNotMatch(JSON.stringify(view), /enterWhen|exitWhen|receipts|initiative|turn_start|Маяк горит!/)
  const saved = t.save()
  const entry = saved.journal.at(-1)
  assert.equal(entry.after, 2)
  assert.deepEqual(entry.initiative, [2, 3])
  assert.equal(entry.receipts.length, 2)
  assert.equal(entry.receipts[0].rolls.length, 1)
  assert.equal(entry.receipts[0].rolls[0].total, view.entities.ira.fields.сигналы)
  assert.equal(t.session.dispatch('a', cmd).duplicate, true)
  assert.deepEqual(t.save(), saved)
  const reference = table(dialogue())
  reference.send(assign)
  reference.send(hail, 'a')
  assert.deepEqual(reference.save().world, saved.world)
  t.send({ kind: 'endTurn', actor: 'lev' })
  t.send({ kind: 'set', actor: 'panel', field: 'готовность', value: 2 })
  t.reopen()
  assert.equal(t.view().mode.id, 'Fight')
  assert.equal(t.view().turns.current, 'ira')
  assert.deepEqual(t.view().turns.order, ['lev', 'ira'])
})

test('Восстановление сверяет индекс, в том числе при одинаковой цели, и историю вычисленного условия', () => {
  const t = table(dialogue())
  t.send(assign)
  t.send(hail, 'a')
  const before = t.save()
  for (const edit of [
    entry => { delete entry.after },
    entry => { entry.after = 3 },
    entry => { entry.after = '2' },
    entry => { entry.after = -1 },
    entry => { entry.receipts[1].changes.find(c => c.field === 'свет').after = true },
    entry => { entry.receipts.splice(0, 1) },
    entry => { entry.receipts = [] },
  ]) {
    const bad = structuredClone(before)
    edit(bad.journal.at(-1))
    assert.throws(() => t.session.restore(bad), { code: 'STATE' })
    assert.deepEqual(t.save(), before)
  }
  const bad = structuredClone(before)
  bad.journal[0].after = 0
  assert.throws(() => t.session.restore(bad), { code: 'STATE' })
  t.reopen()
})

test('Первая совпавшая строка при закрытом выходе или входе не пропускает к следующей. Ограничение относится и к ГМу', () => {
  for (const [mode, guard] of [['Fight', 'enterWhen'], ['Travel', 'exitWhen']]) {
    const source = dialogue()
    const { modes } = source.campaign.scene
    modes[mode][guard] = { ...alarm, equals: false }
    modes.Travel.after[3].to = 'Camp'
    for (const user of ['gm', 'a']) {
      const t = table(source)
      t.send(assign)
      const view = t.send(hail, user)
      assert.equal(view.mode.id, 'Travel')
      assert.equal(view.entities.ira.fields.силы, 2)
      assert.equal(t.save().journal.at(-1).after, undefined)
      t.reopen()
      assert.equal(t.view().mode.id, 'Travel')
    }
  }
})

test('Пауза исключает автоматический переход для ГМа. Запрет игрокам не мешает ведущему вне паузы', () => {
  const t = table(dialogue())
  t.send(assign)
  t.send({ kind: 'pause', paused: true })
  assert.equal(t.check(hail).code, 'PAUSED')
  t.deny(hail, 'a')
  assert.equal(t.send(hail).mode.id, 'Travel')
  assert.equal(t.save().journal.at(-1).after, undefined)
  t.send({ kind: 'pause', paused: false })
  t.send({ kind: 'modeAccess', allowed: false })
  assert.equal(t.send(hail).mode.id, 'Fight')
  t.reopen()
  assert.equal(t.view('gm').modeAccess, false)
  const blocked = table(dialogue())
  blocked.send(assign)
  blocked.send({ kind: 'modeAccess', allowed: false })
  assert.equal(blocked.send(hail, 'a').mode.id, 'Travel')
  assert.equal(blocked.save().journal.at(-1).after, undefined)
  blocked.reopen()
  assert.equal(blocked.view().mode.id, 'Travel')
})

test('Выданное предметом действие и equals=false. Индекс ноль сохраняется без to и карты', () => {
  const source = dialogue()
  delete source.campaign.scene.map
  delete source.campaign.ui.actions.Шаг
  delete source.campaign.ui.actions.Сигнал
  Object.assign(source.campaign.entities.panel.fields, { x: 2, y: 2 })
  source.campaign.scene.modes.Travel = { flow: 'free', after: [
    { action: 'Настроить', when: { ...alarm, equals: false }, to: 'Camp' },
  ] }
  source.campaign.scene.modes.Camp.after = [{ action: 'Метка', to: 'free' }]
  const t = table(source)
  t.send(assign)
  const open = { ...hail, action: 'Настроить', args: { target: 'panel' } }
  assert.equal(t.check(open).ok, true)
  assert.equal(t.send(open, 'a').mode.id, 'Camp')
  assert.equal(t.save().journal.at(-1).after, 0)
  t.reopen()
  t.send(assign)
  assert.equal(t.send({ ...hail, action: 'Метка' }, 'a').mode.id, 'Travel')
  assert.equal(t.save().journal.at(-1).after, 0)
  t.reopen()
})

test('Одиночная клетка заклинания допускает переход, шаг и маршрут с неявным движением его игнорируют', () => {
  const source = dialogue()
  source.campaign.scene.modes.Travel = { flow: 'free', after: [
    { action: 'Шаг', to: 'Camp' }, { action: 'Сигнал', to: 'Camp' },
  ] }
  const t = table(source)
  t.send(assign)
  for (const [kind, x] of [['action', 2], ['route', 4]]) {
    const cmd = { ...hail, kind, action: 'Шаг', args: { x, y: 2 } }
    assert.ok(t.check(cmd).ok)
    assert.equal(t.send(cmd, 'a').mode.id, 'Travel')
    assert.ok(t.save().journal.at(-1).motion)
    assert.equal(t.save().journal.at(-1).after, undefined)
  }
  const cast = { ...hail, action: 'Сигнал', args: { x: 11, y: 2 } }
  assert.equal(t.check(cast).ok, true)
  const v = t.send(cast, 'a')
  assert.equal(v.mode.id, 'Camp')
  assert.deepEqual(v.entities.ira.position, { x: 4, y: 2 })
  assert.equal(t.save().journal.at(-1).after, 1)
  t.reopen()
})

test('Сбой расстановки в начале боя исключает только плохую цель. Другие клетки в пакете независимы', () => {
  const source = dialogue()
  source.campaign.scene.modes.Travel = { flow: 'free', after: [{ action: 'Сигнал', to: 'Fight' }] }
  source.rules.types.Техник.actions.Сигнал.do.push('self.станция.смотритель.готовность = x == 2 ? 2 : 0')
  source.rules.types.Техник.triggers.Начало.do.push('self.x = 11')
  const t = table(source)
  t.send(assign)
  const bad = { ...hail, action: 'Сигнал', args: { x: 2, y: 2 } }
  const good = { ...bad, args: { x: 4, y: 2 } }
  const before = t.save()
  const check = t.check(bad)
  assert.equal(check.code, 'RULE')
  assert.equal(t.check(bad, 'gm').code, 'MAP')
  assert.equal(t.deny(bad, 'a').code, check.code)
  assert.deepEqual(t.check({ ...bad, kind: 'cells', cells: [bad.args, good.args] }).cells, [
    { x: 4, y: 2, costs: [] },
  ])
  assert.equal(t.check(good).ok, true)
  assert.deepEqual(t.save(), before)
  const result = t.send(good, 'a')
  assert.equal(result.mode.id, 'Travel')
  assert.equal(result.entities.ira.fields.сигналы, 1)
  t.reopen()
})

test('Лимит события первого хода откатывает расход, броски, режим, очередь и журнал даже при прогнозе', () => {
  const source = dialogue()
  source.rules.types.Техник.triggers.Начало.do.push(...Array(40).fill('self.сигналы += 1'))
  const game = createSession(buildProject(source), { seed: 414, maxSteps: 16 })
  const { sessionId } = game.view('gm')
  assert.equal(game.dispatch('gm', { ...assign, sessionId, requestId: 1, revision: 0 }).ok, true)
  const cmd = { ...hail, sessionId, requestId: 2, revision: 1 }
  const before = game.save()
  for (const user of ['gm', 'a']) {
    const code = user === 'gm' ? 'LIMIT' : 'RULE'
    const check = game.check(user, cmd)
    assert.equal(check.code, code)
    assert.deepEqual(game.save(), before)
    const result = game.dispatch(user, cmd)
    assert.equal(result.code, code)
    assert.equal(result.message, check.message)
    assert.deepEqual(game.save(), before)
    if (user === 'a') assert.doesNotMatch(JSON.stringify(result), /LIMIT|turn_start|triggers|receipts|seed/)
  }
})

test('Валидация after на хосте, включая предел 64, псевдонимы, имена действий и типы условий', () => {
  const base = buildProject(dialogue())
  const row = { action: 'Окликнуть', to: 'Fight' }
  for (const patch of [
    { after: null }, { after: [null] }, { after: Array(65).fill(row) },
    { after: [{ ...row, to: 'free' }] }, { after: [{ ...row, to: 'unknown' }] },
    { after: [{ ...row, action: 'НетВДокументе' }] },
    { after: [{ ...row, when: { ...alarm, equals: 'true' } }] },
    { after: [{ ...row, when: { ...alarm, field: 'готовность' } }] },
    { after: [{ ...row, when: { ...alarm, id: 'несуществующий' } }] },
    { actions: ['Сигнал'], after: [row] },
    { movement: ['Шаг'], after: [{ ...row, action: 'Шаг' }] },
  ]) {
    const build = structuredClone(base)
    Object.assign(build.scene.modes.Travel, patch)
    assert.throws(() => createSession(build), { code: 'MODE' })
  }
  const build = structuredClone(base)
  build.scene.modes.Travel.after = Array(64).fill(row)
  assert.doesNotThrow(() => createSession(build))
})

test('Два гостя TLS. Появление и начало боя атомарны, условия и индекс остаются у ведущего', async t => {
  const source = dialogue()
  const { scene, entities } = source.campaign
  scene.map.fog = { radius: 2 }
  scene.map.presence = { panel: 'свет' }
  Object.assign(entities.panel.fields, { x: 1, y: 2 })
  const actor = source.rules.types.Техник
  actor.actions.Позвать = { cost: { силы: 2 }, do: ['self.станция.смотритель.готовность = 2'] }
  actor.triggers.Начало.do = ['self.силы = self.лимит']
  scene.modes.Travel.after = [{ action: 'Позвать', to: 'Fight', when: alarm }]
  const build = buildProject(source)
  const { gm, a, b, one, two, send } = await guests(t, build)
  await send(gm, { ...assign, player: one.me })
  await send(gm, { ...assign, actor: 'lev', player: two.me })
  const cmd = { kind: 'action', actor: 'ira', action: 'Позвать' }
  const first = gm.save()
  assert.equal((await a.check(cmd)).code, 'RULE')
  assert.equal((await a.dispatch(cmd)).code, 'RULE')
  assert.deepEqual(gm.save(), first)
  await send(gm, { kind: 'set', actor: 'panel', field: 'x', value: 2 })
  const before = gm.save()
  assert.deepEqual((await a.check(cmd)).costs, [{ id: 'ira', field: 'силы', amount: 2 }])
  assert.deepEqual(gm.save(), before)
  const revision = gm.status().view.revision
  await send(a, cmd)
  for (const guest of [a, b]) {
    const { view } = guest.status()
    assert.equal(view.revision, revision + 1)
    assert.equal(view.mode.id, 'Fight')
    assert.deepEqual(view.journal, [])
    assert.doesNotMatch(JSON.stringify(view), /"after"|enterWhen|exitWhen|receipts|initiative|turn_start/)
  }
  assert.equal(gm.status().view.journal.at(-1).after, 0)
  assert.deepEqual(a.status().view.entities.panel.position, { x: 2, y: 2 })
  assert.doesNotMatch(JSON.stringify(b.status().view), /"panel"|Щит маяка/)
  assert.equal(b.status().view.turns.current, 'lev')
  assert.equal(a.status().view.turns.current, null)
  assert.equal(a.status().view.entities.ira.fields.силы, 2)
  assert.equal((await a.check(cmd)).code, 'TURN')
})

test('Событие первого хода не может замаскировать появление на занятой клетке', () => {
  const source = dialogue()
  const { scene, entities } = source.campaign
  scene.map.presence = { panel: 'свет' }
  Object.assign(entities.panel.fields, { x: 1, y: 2 })
  source.rules.types.Техник.actions.Позвать = {
    cost: { силы: 2 }, do: ['self.станция.смотритель.готовность = 2'],
  }
  scene.modes.Travel.after = [{ action: 'Позвать', to: 'Fight', when: alarm }]
  const cmd = { kind: 'action', actor: 'ira', action: 'Позвать' }
  const t = table(source)
  t.send(assign)
  assert.equal(t.check(cmd, 'gm').code, 'MAP')
  assert.equal(t.check(cmd).code, 'RULE')
  t.deny(cmd, 'a')
  t.send({ kind: 'set', actor: 'panel', field: 'x', value: 2 })
  const v = t.send(cmd, 'a')
  assert.equal(v.mode.id, 'Fight')
  assert.equal(v.entities.panel, undefined)
  assert.deepEqual(v.journal, [])
  t.reopen()
  assert.equal(t.view('gm').entities.panel.position, undefined)
  assert.equal(t.view('gm').mode.id, 'Fight')
})
