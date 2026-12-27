import test from 'node:test'
import assert from 'node:assert/strict'
import { contextOffers, inspectOffer } from '../ui/context.js'

const arm = { id: 'm', actions: [
  { name: 'Шаг', params: { x: 'Number', y: 'Number' }, input: { kind: 'cell', x: 'x', y: 'y', movement: true } },
  { name: 'Волна', params: { col: 'Number', row: 'Number' }, input: { kind: 'cell', x: 'col', y: 'row' } },
  { name: 'Дать', params: { кому: 'Боец?' }, input: { kind: 'entity', param: 'кому' } },
  { name: 'Крик', params: { цель: 'Страж' }, via: { source: 'предмет' } },
  { name: 'Залп', params: { враги: 'Set<Боец>?' }, groupParams: ['враги'] },
  { name: 'Отряд', params: { враги: 'Set<Боец>' }, panelOnly: true },
  { name: 'Числа', params: { враги: 'Set<Number>' } },
  { name: 'Без привязки', params: { x: 'Number', y: 'Number' } },
  { name: 'Двое', params: { кто: 'Боец', кому: 'Боец' } },
  { name: 'Добавка', params: { кому: 'Боец', расход: 'Number' }, input: { kind: 'entity', param: 'кому' } },
  { name: 'Связь', params: { кто: 'Боец' }, input: { kind: 'entity', param: 'кто' }, panelOnly: true },
  { name: 'Отдых', params: {} },
] }
const guard = { id: 's', type: 'Страж', ancestors: ['Боец'] }
const view = { sessionId: 'session', revision: 3, map: {}, turns: { mode: 'turns' }, entities: { m: arm, s: guard } }
const target = { x: 2, y: 1, cost: 1, entity: guard }
const offers = contextOffers(view, arm, target)

test('ПКМ · тип предка, ссылка без привязки, набор и область. Только полные команды', () => {
  assert.deepEqual(offers.map(o => [o.action.name, o.args]), [
    ['Волна', { col: 2, row: 1 }], ['Дать', { кому: 's' }], ['Крик', { цель: 's' }], ['Залп', { враги: ['s'] }],
  ])
  assert.equal(offers[2].pick, false)
  assert.equal(offers[3].group, true)
  assert.deepEqual(contextOffers(view, arm, { entity: arm }).map(o => o.action.name), ['Отдых'])
  assert.deepEqual(contextOffers(view, arm, { entity: guard }).map(o => o.action.name), ['Дать', 'Крик', 'Залп'])
})

test('Нет подсказок на скрытых фигурах и неразведанных клетках. На пустой видимой есть проход и область', () => {
  assert.deepEqual(contextOffers(view, null, target), [])
  assert.deepEqual(contextOffers(view, arm, { ...target, entity: { ...guard, id: 'hidden' } }), [])
  assert.deepEqual(contextOffers(view, arm, { x: 2, y: 1, cost: null }), [])
  assert.deepEqual(contextOffers(view, arm, { x: 2, y: 1, cost: 1 }).map(o => o.action.name), ['Шаг', 'Волна'])
})

test('На занятой клетке шаг предлагается только при разрешении совместной остановки', () => {
  const travel = { ...view, turns: { mode: 'free' }, roster: ['m', 's', 'u'] }
  const actor = structuredClone(arm)
  actor.actions[0].input.stackable = true
  const canStep = t => contextOffers(travel, actor, t).some(o => o.action.name === 'Шаг')
  assert.ok(canStep(target))
  assert.ok(canStep({ ...target, stack: [guard, { id: 'u' }] }))
  assert.ok(!canStep({ ...target, stack: [guard, { id: 'not-in-roster' }] }))
  assert.ok(!canStep({ ...target, stack: [guard, actor] }))
})

test('Проверка идёт от исполнителя на текущей версии. Отказ эффекта не вызывает пробу маршрута', async () => {
  const checked = []
  const api = { check(cmd) { checked.push(cmd); return { ok: false, code: 'RULE' } } }
  for (const offer of offers) {
    await inspectOffer(api, view, arm, offer, () => true)
    assert.equal(checked.at(-1).kind, 'action')
  }
  assert.equal(checked.length, 4)
  assert.ok(checked.every(c => c.actor === arm.id && c.sessionId === 'session' && c.revision === 3))
  assert.deepEqual(checked[2].args, { цель: 's' })
  const step = contextOffers(view, arm, { x: 2, y: 1, cost: 1 })[0]
  await inspectOffer(api, view, arm, step, () => false)
  assert.equal(checked.length, 5)
  await inspectOffer(api, view, arm, step, () => true)
  assert.deepEqual(checked.slice(-2).map(c => c.kind), ['action', 'route'])
  assert.equal(new Set(checked.map(c => c.requestId)).size, checked.length)
})
