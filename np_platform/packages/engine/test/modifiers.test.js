import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { createSession, transferState } from '../index.js'
import { table } from '../qa/table.js'
import { modifierProject } from '../qa/modifiers.js'

const tune = { kind: 'action', actor: 'vera', action: 'Настроить' }
const intercept = { ...tune, action: 'Перехват', args: { цель: 'mark' } }
const seat = (player = 'a', actor = 'vera') => ({ kind: 'assign', actor, player })
const adjust = (by, options = {}) => ({ kind: 'modifier', actor: 'vera', action: 'Настроить', by, ...options })
const offer = (view, name = tune.action) => view.entities.vera.actions.find(a => a.name === name)
const amount = n => [{ id: 'vera', field: 'силы', amount: n }]

test('Следующая проверка · отказ, прогноз и повтор не списывают поправку, ресурс или кубик', () => {
  const t = table(modifierProject())
  t.send(seat())
  const before = t.save()
  const cmd = t.request(adjust(-1, { reason: 'Боковой ветер', visibility: 'owner' }))
  const shown = { field: 'навык', base: 6, by: -1, total: 5, reason: 'Боковой ветер', visibility: 'owner' }
  assert.deepEqual(t.check(cmd, 'gm'), { ok: true })
  assert.deepEqual(t.save(), before)
  t.send(cmd)
  assert.deepEqual(t.save().world, before.world)
  assert.deepEqual(offer(t.view()).params, {})
  assert.deepEqual(offer(t.view()).modifier, shown)
  assert.equal(t.session.dispatch('gm', cmd).duplicate, true)
  const pending = t.save()
  for (let i = 0; i < 3; i++) {
    const reply = t.check(tune)
    assert.deepEqual(reply, { ok: true, costs: amount(2), modifier: shown })
    reply.modifier.by = -8
  }
  assert.deepEqual(t.save(), pending)
  const attempt = t.request(tune)
  const view = t.send(attempt, 'a')
  const used = t.save()
  const last = used.journal.at(-1)
  assert.equal(last.command.args, undefined)
  assert.deepEqual(last.modifier, shown)
  assert.deepEqual(view.journal.at(-1).modifier, shown)
  assert.equal(last.receipts[0].rolls.length, 1)
  assert.equal(view.entities.vera.fields.сигнал, 5 + last.receipts[0].rolls[0].total)
  assert.equal(view.entities.vera.fields.навык, 6)
  assert.equal(view.entities.vera.fields.силы, 28)
  assert.equal(view.entities.vera.fields.отчёты, 1)
  assert.equal(used.modifiers, undefined)
  assert.equal(offer(view).modifier, undefined)
  assert.equal(t.session.dispatch('a', attempt).duplicate, true)
  assert.deepEqual(t.save(), used)

  t.send(adjust(2))
  const next = t.save()
  assert.equal(t.session.dispatch('a', attempt).duplicate, true)
  assert.equal(t.session.dispatch('gm', cmd).duplicate, true)
  assert.equal(t.session.dispatch('a', { ...attempt, args: {} }).code, 'CONFLICT')
  assert.deepEqual(t.save(), next)
  assert.equal(t.check(tune, 'gm').modifier.total, 8)
  t.send(adjust(null))
  assert.equal(t.save().modifiers, undefined)
  assert.deepEqual(t.check(tune), { ok: true, costs: amount(2) })
  t.send(tune, 'a')
  assert.equal(t.view().entities.vera.fields.сигнал, 6 + t.save().journal.at(-1).receipts[0].rolls[0].total)
})

test('Только ведущий. Служебный параметр закрыт даже для прямой команды, обычные действия не затронуты', () => {
  const t = table(modifierProject('hex'))
  assert.equal(t.check(tune).code, 'CONTROL')
  t.send(seat())
  assert.equal(t.check(adjust(2)).code, 'FORBIDDEN')
  assert.equal(t.deny(adjust(2), 'a').code, 'FORBIDDEN')
  for (const bad of [adjust(0), adjust(-10000), adjust(1.5), adjust('2'), adjust(null),
    adjust(1, { reason: ' ' }), adjust(1, { reason: 'Два\nабзаца' }), adjust(1, { reason: 'a'.repeat(121) }),
    adjust(1, { visibility: 'any' }), adjust(1, { action: 'Отдохнуть' }), adjust(1, { action: 'Нет' })]) {
    assert.equal(t.check(bad, 'gm').code, 'MODIFIER')
    assert.equal(t.deny(bad).code, 'MODIFIER')
  }
  t.send(adjust(-3))
  const pending = t.save().modifiers
  for (const who of ['gm', 'a']) {
    const forged = { ...tune, args: { проверка: 777 } }
    const refusal = t.check(forged, who)
    assert.equal(refusal.code, who === 'gm' ? 'MODIFIER' : 'RULE')
    if (who !== 'gm') assert.deepEqual(refusal, t.check({ ...tune, args: { нет: 777 } }, who))
    assert.equal(t.deny(forged, who).code, refusal.code)
  }
  t.deny({ ...tune, by: 2 }, 'a')
  t.deny(adjust(null, { reason: 'Лишняя причина' }))
  assert.equal(t.check(tune).ok, false)
  t.deny(tune, 'a')
  t.deny({ ...tune, kind: 'route', args: {} }, 'a')
  t.send({ ...tune, action: 'Отдохнуть' }, 'a')
  t.send({ ...tune, actor: 'mark' })
  assert.deepEqual(t.save().modifiers, pending)
  const saved = t.save()
  t.reopen()
  assert.deepEqual(t.save().modifiers, saved.modifiers)
  assert.equal(t.check(tune).code, 'CONTROL')
  assert.equal(t.session.dispatch('gm', saved.journal[1].command).code, 'SESSION')
  t.send(seat())
  t.send(adjust(-1))
  assert.equal(t.save().modifiers.length, 1)
  t.send(tune, 'a')
  assert.equal(t.save().modifiers, undefined)
})

test('Граница применения · актуальное поле со статусом, неудачный исход и откат поздней ошибки', () => {
  const p = modifierProject()
  p.rules.types.Связист.statuses = { Связь: { duration: 2, modifiers: [{ field: 'навык', add: 2 }] } }
  const t = table(p)
  t.send(seat())
  t.send(adjust(-3, { visibility: 'public' }))
  t.deny(tune, 'a')
  t.send({ kind: 'apply', actor: 'vera', status: 'Связь' })
  const before = t.save()
  assert.equal(t.check(tune).modifier.total, 5)
  assert.deepEqual(t.save(), before)
  const applied = t.send(tune, 'a')
  assert.equal(applied.journal.at(-1).modifier.base, 8)
  assert.equal(applied.entities.vera.fields.навык, 8)
  assert.equal(t.save().world.entities.vera.fields.навык, 6)
  t.send(adjust(-1, { action: 'Перехват' }))
  t.deny({ ...intercept, args: { цель: 'vera' } }, 'a')
  assert.equal(t.check(intercept, 'gm').modifier.total, 17)
  t.send(intercept, 'a')
  // Отрицательный ответ проверки — всё равно успешно выполненная команда.
  assert.equal(t.view('gm').entities.vera.fields.принято, false)
  assert.equal(t.save().modifiers, undefined)
  t.send(intercept, 'a')
  assert.equal(t.view('gm').entities.vera.fields.принято, true)

  // Только после броска и списания цены обнаружится занятая Марком клетка.
  p.rules.types.Связист.actions.Настроить.do.push('self.x = self.отчёты == 1 ? 2 : 1')
  const error = table(p)
  error.send(seat())
  error.send(adjust(2))
  const prior = error.save()
  assert.equal(error.check(tune).ok, false)
  error.deny(tune, 'a')
  assert.deepEqual(error.save(), prior)
  error.send(intercept, 'a')
  error.send(tune, 'a')
  assert.equal(error.save().journal.at(-1).modifier.total, 8)
})

test('Закрытые расчёты · приватное поле за формулой, цена, причина, доступ к действию и журналу', () => {
  const p = modifierProject()
  p.rules.types.Связист.fields.заряд = 4
  p.rules.types.Связист.actions.Перехват.cost = { силы: 'итог', заряд: 1 }
  const t = table(p)
  t.send(seat())
  t.send(seat('b', 'mark'))
  const reason = 'Закрытый канал'
  t.send(adjust(-1, { action: 'Перехват', reason, visibility: 'public' }))
  assert.deepEqual(offer(t.view(), 'Перехват').params, { цель: 'Связист' })
  const closed = /Закрытый канал|чутьё|помехи|modifier|итог/
  for (const who of ['a', 'b']) assert.doesNotMatch(JSON.stringify(t.view(who)), closed)
  assert.deepEqual(t.check(intercept), { ok: true, costs: [{ id: 'vera', field: 'заряд', amount: 1 }] })
  const gm = t.check(intercept, 'gm')
  assert.equal(gm.modifier.total, 17)
  assert.ok(gm.costs.some(row => row.field === 'силы' && row.amount === 17))
  t.send(intercept, 'a')
  assert.equal(t.view('gm').journal.at(-1).modifier.reason, reason)
  assert.equal(t.view().entities.vera.fields.силы, 13)
  for (const who of ['a', 'b']) assert.doesNotMatch(JSON.stringify(t.view(who)), closed)
  t.reopen()
  t.send(seat())
  assert.doesNotMatch(JSON.stringify(t.view()), closed)

  p.campaign.ui.actions.Настроить.visibility = 'private'
  const secret = table(p)
  secret.send(seat())
  secret.send(adjust(2, { reason, visibility: 'public' }))
  assert.equal(secret.check(tune).code, 'ACTION')
  secret.send(tune)
  assert.doesNotMatch(JSON.stringify(secret.view()), /Настроить|Закрытый канал|modifier/)
})

test('Получатели · ведущий, владелец и свидетели при назначении, отзыве, загрузке и смене героя', () => {
  const t = table(modifierProject())
  t.send(seat())
  t.send(seat('b', 'mark'))
  t.send(adjust(1, { reason: 'Шум грозы' }))
  assert.doesNotMatch(JSON.stringify(t.view()), /Шум грозы|modifier/)
  t.send(tune, 'a')
  assert.equal(t.view('gm').journal.at(-1).modifier.reason, 'Шум грозы')
  t.send(adjust(2, { visibility: 'owner', reason: 'Наушники' }))
  assert.equal(offer(t.view()).modifier.reason, 'Наушники')
  assert.doesNotMatch(JSON.stringify(t.view('b')), /Наушники|Шум грозы/)
  t.reopen()
  assert.doesNotMatch(JSON.stringify(t.view()), /Наушники|Шум грозы/)
  t.send(seat())
  t.send(tune, 'a')
  assert.equal(t.view().journal.at(-1).modifier.reason, 'Наушники')
  t.send(seat('b'))
  for (const who of ['a', 'b']) assert.doesNotMatch(JSON.stringify(t.view(who)), /Наушники|Шум грозы/)
  t.send(adjust(1, { reason: 'Подсказка', visibility: 'public' }))
  assert.equal(t.view('a').entities.vera.modifiers[0].modifier.reason, 'Подсказка')
  t.send(tune, 'b')
  t.reopen()
  for (const who of ['a', 'b']) assert.equal(t.view(who).journal.at(-1).modifier.reason, 'Подсказка')
})

test('Снимок проверяет расход и границы, перенос хранит поправку и не подменяет привязку', () => {
  const p = modifierProject()
  const t = table(p)
  t.send(seat())
  t.send(adjust(2, { visibility: 'owner', reason: 'Две антенны' }))
  t.send(tune, 'a')
  t.send(adjust(-1))
  const original = t.save()
  for (const damage of [
    state => { delete state.modifiers },
    state => { state.modifiers[0].by = 9 },
    state => { state.journal[2].modifier.total++ },
    state => { state.journal[2].modifier.reason = 'Замена' },
    state => { state.journal[2].modifierReaders = [null] },
    state => { state.journal[2].witnesses = {} },
    state => { state.journal[1].receipts.push({}) },
    state => { delete state.journal[2].modifier },
    state => { state.journal[2].command.args = { проверка: 8 } },
  ]) {
    const bad = structuredClone(original)
    damage(bad)
    assert.throws(() => t.session.restore(bad), { code: 'STATE' })
    assert.deepEqual(t.save(), original)
  }
  p.version = '1.0.1'
  p.campaign.ui.actions.Настроить.label = 'Поймать сигнал'
  const next = buildProject(p)
  const { state } = transferState(t.build, next, original)
  const migrated = createSession(next, { state })
  assert.deepEqual(migrated.save().world, original.world)
  assert.deepEqual(migrated.save().modifiers, original.modifiers)
  p.campaign.ui.actions.Настроить.modifier.field = 'силы'
  assert.throws(() => transferState(t.build, buildProject(p), original), { code: 'INCOMPATIBLE' })
  assert.deepEqual(t.save(), original)
})

test('Обычные действия и сохранения без настройки сохраняют параметры. Ошибочные привязки отклоняются', () => {
  const p = modifierProject()
  for (const action of Object.values(p.campaign.ui.actions)) delete action.modifier
  const t = table(p)
  t.send(seat())
  t.send({ ...tune, args: { проверка: 7 } }, 'a')
  const before = t.save()
  assert.equal('modifiers' in before, false)
  t.reopen()
  assert.deepEqual(t.save(), { ...before, pending: ['vera'] })
  t.send(seat())
  assert.deepEqual(offer(t.view()).params, { проверка: 'Number' })
  assert.equal(t.deny(adjust(1)).code, 'MODIFIER')
  for (const point of [null, {}, { field: 'принято', param: 'проверка' },
    { field: 'навык', param: 'нет' }, { field: 'навык', param: 'проверка', by: 8 }]) {
    const build = structuredClone(t.build)
    build.ui.actions.Настроить.modifier = point
    assert.throws(() => createSession(build), { code: 'MODIFIER' })
  }
  const build = structuredClone(t.build)
  build.ui.actions.Настроить.modifier = { field: 'навык', param: 'проверка' }
  build.ui.actions.Настроить.input = { kind: 'cell', x: 'x', y: 'y' }
  assert.throws(() => createSession(build), { code: 'MODIFIER' })
})

test('Ожидание режима и пауза · невидимое действие не появляется у игрока. Ведущий может отменить поправку', () => {
  const p = modifierProject()
  p.campaign.scene.modes = {
    Travel: { flow: 'free', actions: ['Настроить', 'Перехват', 'Отдохнуть'] },
    Fight: { flow: 'turns', actions: ['Отдохнуть'] },
  }
  const t = table(p)
  t.send(seat())
  t.send(adjust(1, { visibility: 'public', reason: 'Ретранслятор' }))
  const otherMode = t.send({ kind: 'mode', mode: 'Fight' })
  assert.equal(otherMode.entities.vera.modifiers[0].modifier.reason, 'Ретранслятор')
  assert.doesNotMatch(JSON.stringify(t.view()), /Ретранслятор|Настроить/)
  t.deny(tune, 'a')
  t.reopen()
  t.send(seat())
  t.send({ kind: 'mode', mode: 'Travel' })
  assert.equal(offer(t.view()).modifier.total, 7)
  t.send({ kind: 'pause', paused: true })
  assert.doesNotMatch(JSON.stringify(t.view()), /Ретранслятор|Настроить/)
  assert.equal(t.deny(tune, 'a').code, 'PAUSED')
  t.send(tune)
  assert.equal(t.save().modifiers, undefined)
  assert.equal(t.view('gm').paused, true)
  t.send({ kind: 'pause', paused: false })
  t.send(adjust(1))
  t.send({ kind: 'mode', mode: 'Fight' })
  t.send(adjust(null))
  t.reopen()
  assert.equal(t.save().modifiers, undefined)
})

test('У копии собственная поправка. Перед удалением копии её можно снять и после загрузки', () => {
  const t = table(modifierProject())
  const [actor] = t.send({ kind: 'stamp', source: 'vera', cells: [{ x: 1, y: 0 }] }).worldTools.created
  t.send({ kind: 'pause', paused: true })
  t.send(adjust(2, { actor }))
  t.send({ kind: 'pause', paused: false })
  t.reopen()
  assert.equal(t.view('gm').entities[actor].modifiers[0].modifier.total, 8)
  assert.equal(offer(t.view('gm')).modifier.by, 0)
  const erase = { kind: 'batch', op: 'erase', actors: [actor] }
  assert.equal(t.deny(erase).code, 'ERASE')
  t.send(adjust(null, { actor }))
  t.send(erase)
  t.reopen()
  assert.equal(t.view('gm').entities[actor], undefined)
  assert.equal(t.save().modifiers, undefined)
})

test('Закрытая поправка к открытому полю не выдаёт итог через цену или текст о скрытом герое', () => {
  const p = modifierProject()
  p.rules.types.Связист.actions.Настроить.cost.силы = 'проверка'
  p.campaign.ui.entities.mark.visibility = 'private'
  const t = table(p)
  t.send(seat())
  assert.deepEqual(t.check(tune).costs, amount(6))
  t.send(adjust(1, { reason: 'Дождь' }))
  assert.deepEqual(t.check(tune), { ok: true, costs: [] })
  assert.deepEqual(t.check(tune, 'gm').costs, amount(7))
  t.send(adjust(2, { visibility: 'public', reason: 'Помог Марк' }))
  assert.deepEqual(t.check(tune), { ok: true, costs: [] })
  assert.doesNotMatch(JSON.stringify(t.view()), /Помог Марк|modifier/)
  t.send(tune, 'a')
  assert.doesNotMatch(JSON.stringify(t.view()), /Помог Марк|modifier/)
  assert.equal(t.view('gm').journal.at(-1).modifier.total, 8)
})

test('Поправки к разным действиям не вытесняют друг друга. Отказ по цене не меняет ни одну', () => {
  const t = table(modifierProject())
  t.send(seat())
  t.send(adjust(-1))
  t.send(adjust(2, { action: 'Перехват' }))
  t.send({ kind: 'set', actor: 'vera', field: 'силы', value: 1 })
  const before = t.save()
  assert.equal(t.check(tune).ok, false)
  assert.equal(t.deny(tune, 'gm').code, 'COST')
  assert.deepEqual(t.save(), before)
  t.send(intercept, 'a')
  assert.equal(t.save().modifiers.length, 1)
  t.send({ ...tune, action: 'Отдохнуть' }, 'a')
  t.send(tune, 'a')
  assert.equal(t.save().journal.at(-1).modifier.total, 5)
  assert.equal(t.save().modifiers, undefined)
  t.reopen()
})
