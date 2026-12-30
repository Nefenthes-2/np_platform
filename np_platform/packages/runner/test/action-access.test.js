import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { actionAccess, actionButton, actionReason, directAction, singleTarget } from '../ui/action-access.js'
import { contextOffers, inspectOffer } from '../ui/context.js'
import { readLanguage, setLanguage, t } from '../locale.js'
import en from '../locales/action-access.js'

const offer = (actor, name = 'Стойка') => actor.actions.find(a => a.name === name)
const stance = { kind: 'action', actor: 'ira', action: 'Стойка', args: {} }
const set = (actor, player) => ({ kind: 'assign', actor, player })

async function arena(t, user = 'gm', configure) {
  const source = await example('arena')
  configure?.(source)
  const session = createSession(buildProject(source), { seed: 1 })
  const commands = []
  const status = () => ({ me: user, connection: user === 'gm' ? 'local' : 'client', view: session.view(user) })
  let state = status()
  const api = { check(cmd) { commands.push(cmd); return session.check(user, cmd) } }
  const access = actionAccess({ api, status: () => state })
  t.after(() => access.destroy())
  const update = () => access.update(state = status())
  const send = (body, as = 'gm') => {
    const { sessionId, revision } = session.view(as)
    const result = session.dispatch(as, { sessionId, revision, requestId: revision + 1, ...body })
    assert.ok(result.ok, result.message)
    update()
  }
  return { api, access, commands, send, update, snapshot: () => session.save(), view: () => state.view }
}

for (const user of ['gm', 'one']) {
  test('Арена · панель, клавиша, ПКМ и форма разделяют проверку — ' + user, async t => {
    const { view, api, access, send, update, commands, snapshot } = await arena(t, user)
    send(set('ira', 'one'))
    const before = snapshot()
    const ira = view().entities.ira, action = offer(ira)
    const context = contextOffers(view(), ira, { entity: ira }).find(row => row.action === action)
    assert.ok(context)
    const replies = []
    assert.equal(access.reason(ira, action, text => replies.push(text)), 'Проверка…')
    for (let i = 0; i < 20; i++) {
      update()
      const actor = view().entities.ira
      for (const value of actor.actions.filter(item => !singleTarget(item)))
        assert.equal(access.reason(actor, value), value.name === action.name ? 'Проверка…' : '')
    }
    const answers = await Promise.all([
      inspectOffer(api, view(), ira, context, () => true, access),
      access.check(view(), ira, action),
    ])
    assert.ok(answers.every(row => row.ok))
    assert.deepEqual(replies, [''])
    assert.equal(commands.length, 1)
    const { requestId, ...body } = commands[0]
    assert.ok(requestId)
    assert.deepEqual(body, { ...stance, sessionId: view().sessionId, revision: view().revision })
    assert.equal(access.reason(ira, action), '')
    assert.deepEqual(snapshot(), before)
    send(stance, user)
    const after = snapshot()
    const actor = view().entities.ira
    const refusal = await access.check(view(), actor, offer(actor))
    assert.equal(refusal.code, user === 'gm' ? 'WHEN' : 'RULE')
    assert.equal(access.reason(actor, offer(actor)), actionReason(refusal))
    assert.doesNotMatch(actionReason(refusal), /types\.|self\.|цель/i)
    const shot = offer(actor, 'Выстрел')
    assert.equal(access.reason(actor, shot), 'Проверка…')
    await tick()
    assert.equal(access.reason(actor, shot), actionReason({ code: 'NO_TARGET' }))
    assert.deepEqual(commands.filter(c => c.action === shot.name).map(c => c.args.цель).sort(), ['ira', 'lev'])
    assert.equal(commands.length, 4)
    assert.deepEqual(snapshot(), after)
    send({ kind: 'endTurn', actor: 'ira' }, user)
    const next = view().entities.ira
    assert.equal(view().turns.current, 'ira')
    assert.ok((await access.check(view(), next, offer(next))).ok)
    assert.equal(commands.length, 5)
    assert.equal(new Set(commands.map(c => c.requestId)).size, commands.length)
  })

  test('Арена · доступная цель, ПКМ и список используют один ответ — ' + user, async t => {
    const { api, access, view, send, commands, snapshot } = await arena(t, user)
    send(set('ira', 'one'))
    const before = snapshot()
    const { ira, lev } = view().entities
    const action = offer(ira, 'Выстрел')
    const responses = []
    assert.equal(access.reason(ira, action, text => responses.push(text)), 'Проверка…')
    const shot = contextOffers(view(), ira, { entity: lev }).find(o => o.action === action)
    const [context, picker] = await Promise.all([
      inspectOffer(api, view(), ira, shot, () => true, access),
      access.check(view(), ira, action, { цель: 'lev' }),
    ])
    assert.ok(context.ok)
    assert.deepEqual(context, picker)
    assert.deepEqual(responses, [''])
    assert.deepEqual(commands.map(c => c.args), [{ цель: 'lev' }])
    const self = await access.check(view(), ira, action, { цель: 'ira' })
    assert.equal(self.code, user === 'gm' ? 'WHEN' : 'RULE')
    assert.equal(access.reason(ira, action), '')
    assert.equal(commands.length, 2)
    send(stance, user)
    const locked = view().entities.ira
    const pressed = []
    assert.equal(access.reason(locked, offer(locked, action.name), text => pressed.push(text)), 'Проверка…')
    await tick()
    assert.deepEqual(pressed, [actionReason({ code: 'NO_TARGET' })])
    send({ kind: 'endTurn', actor: 'ira' }, user)
    const next = view().entities.ira
    assert.equal(access.reason(next, offer(next, action.name)), 'Проверка…')
    await tick()
    assert.equal(access.reason(next, offer(next, action.name)), '')
    assert.equal(commands.length, 5)
    assert.equal(snapshot().revision, before.revision + 2)
  })
}

test('Дуэль · чужой ход, пауза игрока и отзыв управления не требуют проверки', async t => {
  const { view, access, commands, send } = await arena(t, 'two')
  send({ kind: 'mode', mode: 'Duel' })
  send(set('lev', 'two'))
  const lev = view().entities.lev
  const action = offer(lev)
  assert.ok(lev.controlled && action)
  assert.equal(access.reason(lev, action), actionReason({ code: 'TURN' }))
  assert.equal(access.reason(lev, offer(lev, 'Шаг')), actionReason({ code: 'TURN' }))
  send({ kind: 'pause', paused: true })
  assert.equal(access.reason(lev, action), actionReason({ code: 'PAUSED' }))
  send({ kind: 'pause', paused: false })
  send(set('lev', null))
  assert.equal(access.reason(lev, action), actionReason({ code: 'CONTROL' }))
  assert.deepEqual(commands, [])
})

test('Пауза · вмешательство ведущего на карте сохраняет проверку правил', async t => {
  const { view, access, commands, send, snapshot } = await arena(t)
  send({ kind: 'mode', mode: 'Duel' })
  const prev = view().entities.lev
  assert.equal(access.reason(prev, offer(prev)), actionReason({ code: 'TURN' }))
  send({ kind: 'pause', paused: true })
  const lev = view().entities.lev
  const before = snapshot()
  assert.ok((await access.check(view(), lev, offer(lev))).ok)
  assert.equal(access.reason(lev, offer(lev)), '')
  assert.equal(commands.length, 1)
  assert.deepEqual(snapshot(), before)
})

test('Цена действия без цели сверяется с текущими правилами и не списывается при проверке', async t => {
  const { view, access, send, snapshot } = await arena(t, 'gm', source => {
    source.rules.types.Боец.actions.Стойка.cost = { силы: 10 }
  })
  send({ kind: 'set', actor: 'ira', field: 'силы', value: 9 })
  const actor = view().entities.ira, before = snapshot()
  assert.equal((await access.check(view(), actor, offer(actor))).code, 'COST')
  assert.equal(access.reason(actor, offer(actor)), 'Недостаточно ресурсов для действия.')
  assert.deepEqual(snapshot(), before)
  send({ kind: 'set', actor: 'ira', field: 'силы', value: 10 })
  const next = view().entities.ira
  assert.ok((await access.check(view(), next, offer(next))).ok)
  assert.equal(view().entities.ira.fields.силы, 10)
})

const direct = { name: 'Флаг', params: {}, input: null, via: { source: 'post' } }
function sample(actions = [direct]) {
  const actor = { id: 'hero', actions, controlled: true }
  return { me: 'one', connection: 'client', view: { sessionId: 'live', revision: 3, role: 'player',
    entities: { hero: actor }, turns: { mode: 'free' } } }
}

const aimed = { name: 'Фокус', params: { цель: 'Боец' }, input: { kind: 'entity', param: 'цель' } }

test('Проверка одной цели не перебирает клетки и прекращается на первом подходящем объекте', async t => {
  const state = sample([aimed])
  const actor = state.view.entities.hero
  const calls = []
  state.view.map = { get tiles() { throw Error('Клетки не нужны для выбора фигуры') } }
  state.view.entities.masked = { id: 'masked', anonymous: true }
  state.view.entities.ally = { id: 'ally', type: 'Лучник', ancestors: ['Боец'] }
  for (let i = 0; i < 1000; i++) state.view.entities['n' + i] = { id: 'n' + i, type: 'Боец' }
  const api = { check(cmd) { calls.push(cmd); return cmd.args.цель === 'ally' ? { ok: true } : { ok: false, code: 'RULE' } } }
  const access = actionAccess({ api, status: () => state })
  t.after(() => access.destroy())
  for (let n = 0; n < 20; n++) assert.equal(access.reason(actor, aimed), 'Проверка…')
  await tick()
  assert.equal(access.reason(actor, aimed), '')
  assert.deepEqual(calls.map(c => c.args.цель), ['masked', 'ally'])
  for (const args of [{}, { цель: 'not-visible' }, { цель: 'ally', лишнее: 1 }])
    assert.equal((await access.check(state.view, actor, aimed, args)).ok, false)
  assert.equal(calls.length, 2)
})

test('Нет видимых целей · запрет без запросов. Задержавшийся ответ после отзыва прав ничего не открывает', async t => {
  const state = sample([aimed]), actor = state.view.entities.hero, pending = [], answers = []
  const api = { check: () => new Promise(resolve => pending.push(resolve)) }
  const access = actionAccess({ api, status: () => state })
  t.after(() => access.destroy())
  assert.equal(access.reason(actor, aimed), actionReason({ code: 'NO_TARGET' }))
  assert.equal(pending.length, 0)
  state.view.entities.other = { id: 'other', type: 'Боец' }
  state.view.revision++
  access.update(state)
  access.reason(actor, aimed, text => answers.push(text))
  await tick()
  assert.equal(pending.length, 1)
  actor.controlled = false
  access.update(state)
  pending[0]({ ok: true })
  await tick()
  assert.deepEqual(answers, [])
  assert.equal(access.reason(actor, aimed), actionReason({ code: 'CONTROL' }))
})

test('Задержка подсказок · ручная цель проходит вперёд и сохраняет приоритет после отказа по соседней', async t => {
  const actions = Array.from({ length: 10 }, (_, n) => ({ ...aimed, name: 'Фокус' + n }))
  const state = sample(actions), actor = state.view.entities.hero
  state.view.entities.a = { id: 'a', type: 'Боец', label: 'Первая' }
  state.view.entities.b = { id: 'b', type: 'Боец', label: 'Вторая' }
  const pending = [], answers = []
  const api = { check: cmd => new Promise(resolve => pending.push({ cmd, resolve })) }
  const access = actionAccess({ api, status: () => state })
  t.after(() => access.destroy())
  for (const action of actions) access.reason(actor, action, text => answers.push(text))
  await tick()
  assert.equal(pending.length, 2)
  const manual = access.check(state.view, actor, actions[0], { цель: 'b' })
  await tick()
  assert.equal(pending.length, 3)
  assert.equal(pending[2].cmd.args.цель, 'b')
  pending[2].resolve({ ok: true })
  assert.ok((await manual).ok)
  assert.deepEqual(answers, [''])
  pending[0].resolve({ ok: false, code: 'RULE' })
  await tick()
  assert.equal(access.reason(actor, actions[0]), '')
  assert.deepEqual(answers, [''])
  access.destroy()
  const count = pending.length
  for (const task of pending) task.resolve({ ok: true })
  await tick()
  assert.equal(pending.length, count)
  assert.deepEqual(answers, [''])
})

test('Сетевой сбой не равен запрету всех целей, ручная перепроверка остаётся доступной', async t => {
  const state = sample([aimed]), actor = state.view.entities.hero
  state.view.entities.other = { id: 'other', type: 'Боец' }
  let calls = 0
  const api = { check() { if (!calls++) throw Error('offline'); return { ok: false, code: 'RULE' } } }
  const access = actionAccess({ api, status: () => state })
  t.after(() => access.destroy())
  assert.equal(access.reason(actor, aimed), 'Проверка…')
  await tick()
  assert.equal(access.reason(actor, aimed), '')
  assert.equal(calls, 1)
  await access.check(state.view, actor, aimed, { цель: 'other' })
  assert.equal(calls, 2)
  assert.equal(access.reason(actor, aimed), actionReason({ code: 'NO_TARGET' }))
})

test('Не подставлять ни лишние параметры, ни null, ни пустой набор, ни координаты за пользователя', async () => {
  const actions = [
    { params: { кто: 'Боец?' } }, { params: { цели: 'Set<Боец>?' }, groupParams: ['цели'] },
    { params: { шаг: 'Number' } }, { params: { кто: 'Боец?' }, input: { kind: 'entity', param: 'кто' } },
    { params: { кто: 'Боец', сколько: 'Number' }, input: { kind: 'entity', param: 'кто' } },
    { params: { x: 'Number', y: 'Number' }, input: { kind: 'cell', x: 'x', y: 'y' } },
  ].map((row, i) => ({ name: 'Ввод' + i, ...row }))
  const state = sample(actions)
  const calls = []
  const api = { check(cmd) { calls.push(cmd); return { ok: true } } }
  const access = actionAccess({ api, status: () => state })
  for (const action of actions) {
    assert.equal(directAction(action), false)
    assert.equal(access.reason(state.view.entities.hero, action), '')
    assert.equal((await access.check(state.view, state.view.entities.hero, action)).ok, false)
  }
  await tick()
  assert.deepEqual(calls, [])
  access.destroy()
})

test('Старый ответ не открывает кнопку после смены роли, прав, источника, сессии, доски или хода', async () => {
  for (const change of [
    s => { s.me = 'two' }, s => { s.gmId = 'three' }, s => { s.view.role = 'gm' },
    s => { s.view.revision++ }, s => { s.view.sessionId = 'restored' },
    s => { s.view.map = { board: { id: 'elsewhere' } } },
    s => { s.view.entities.hero.actions = [{ ...direct, via: { status: 'Сигнал' } }] },
    s => { s.view.entities.hero.controlled = false }, s => { s.view.entities.hero.actions = [] },
    s => { s.connection = 'disconnected' },
  ]) {
    let state = sample()
    const pending = [], answers = []
    const api = { check: cmd => new Promise(resolve => pending.push({ resolve, cmd })) }
    const access = actionAccess({ api, status: () => state })
    const actor = state.view.entities.hero
    access.reason(actor, direct, text => answers.push(text))
    const first = access.check(state.view, actor, direct)
    await tick()
    assert.equal(pending.length, 1)
    assert.equal(pending[0].cmd.actor, 'hero')
    state = structuredClone(state)
    change(state)
    access.update(state)
    state = sample()
    access.update(state)
    const next = state.view.entities.hero
    access.reason(next, direct, text => answers.push(text))
    const second = access.check(state.view, next, direct)
    await tick()
    assert.equal(pending.length, 2)
    pending[1].resolve({ ok: false, code: 'COST' })
    await second
    pending[0].resolve({ ok: true })
    assert.equal((await first).code, 'STALE')
    assert.deepEqual(answers, [actionReason({ code: 'COST' })])
    assert.equal(access.reason(next, direct), answers[0])
    access.destroy()
  }
})

test('Большая панель ограничивает одновременные запросы и отменяет оставшиеся при закрытии', async () => {
  const state = sample(Array.from({ length: 80 }, (_, i) => ({ ...direct, name: String(i) })))
  const pending = []
  const api = { check: () => new Promise(resolve => pending.push(resolve)) }
  const access = actionAccess({ api, status: () => state })
  const actor = state.view.entities.hero
  const all = actor.actions.map(action => access.check(state.view, actor, action))
  await tick()
  assert.equal(pending.length, 3)
  access.destroy()
  for (const resolve of pending) resolve({ ok: true })
  assert.ok((await Promise.all(all)).every(reply => reply.code === 'STALE'))
  assert.equal(pending.length, 3)
})

test('После обрыва ручная проверка может повториться. Перерисовка сама не повторяет запрос', async () => {
  const state = sample()
  let calls = 0
  const api = { check() { if (!calls++) throw Error('offline'); return { ok: true } } }
  const access = actionAccess({ api, status: () => state })
  const actor = state.view.entities.hero
  assert.equal((await access.check(state.view, actor, direct)).code, 'RETRY')
  for (let n = 0; n < 20; n++) assert.equal(access.reason(actor, direct), '')
  assert.equal(calls, 1)
  assert.ok((await access.check(state.view, actor, direct)).ok)
  assert.equal(calls, 2)
  access.destroy()
})

test('Если после обрыва ручная проверка получила отказ, обе кнопки получают новую причину', async () => {
  const state = sample()
  const actor = state.view.entities.hero
  const replies = []
  let calls = 0
  const api = { check() { if (!calls++) throw Error('offline'); return { ok: false, code: 'WHEN' } } }
  const access = actionAccess({ api, status: () => state })
  access.reason(actor, direct, text => replies.push(text))
  await tick()
  assert.deepEqual(replies, [''])
  const latest = []
  access.reason(actor, direct, text => latest.push(text))
  const retry = await access.check(state.view, actor, direct)
  assert.equal(retry.code, 'WHEN')
  assert.deepEqual(latest, [actionReason(retry)])
  assert.deepEqual(replies, [''])
  assert.equal(calls, 2)
  access.destroy()
})

test('Кнопка объясняет запрет и при восстановлении возвращает описание автора', ctx => {
  const language = readLanguage()
  ctx.after(() => setLanguage(language))
  setLanguage('ru')
  const b = { dataset: {}, setAttribute(name, value) { this[name] = value }, removeAttribute(name) { delete this[name] } }
  const text = 'Щит <b>текст</b>'
  const reason = actionReason({ code: 'WHEN' })
  assert.ok(en[reason])
  actionButton(b, reason, text)
  assert.ok(b.disabled)
  assert.equal(b.dataset.npHint, reason)
  assert.equal(b['aria-description'], text + ' · ' + reason)
  actionButton(b, '', text)
  assert.equal(b.disabled, false)
  assert.equal(b.dataset.npHint, undefined)
  assert.equal(b['aria-description'], text)
  setLanguage('en')
  for (const [source, translation] of Object.entries(en)) assert.equal(t(source), translation)
  assert.equal(actionReason({ code: 'TURN' }), 'Wait for your turn.')
  assert.equal(actionReason({ code: 'CONTROL' }), t('Управление изменилось. Проверьте персонажа в комнате.'))
})
