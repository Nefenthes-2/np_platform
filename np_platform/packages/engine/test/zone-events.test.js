import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../index.js'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'
import { assign, cell, edit, layer, move, place, route } from '../qa/portals.js'

const events = { enter: 'вход', leave: 'выход', stay: 'внутри', turn: 'пуск' }
const signals = (t, id = 'ira') => t.view('gm').entities[id].fields.сигналы
const phases = t => t.save().journal.at(-1).receipts.flatMap(r =>
  r.zoneEvent ? [r.zoneEvent.phase + ':' + r.events[0].value.zone] : [])

function field() {
  const p = expedition()
  const { scene } = p.campaign
  delete scene.map.fog
  const hero = p.rules.types.Техник
  Object.assign(hero.triggers, {
    Пришёл: { event: 'вход', do: ['self.сигналы += zoneValue("сила", 100)'] },
    Ушёл: { event: 'выход', do: ['self.сигналы += 10'] },
    Внутри: { event: 'внутри', do: ['self.сигналы += 1'] },
    Пуск: { event: 'пуск', do: ['self.сигналы += 1000'] },
  })
  scene.zones = [layer('fog', [cell(2, 2), cell(3, 2)], { events })]
  return p
}

test('Прогноз, пакет клеток и повтор запроса не повторяют эффекты. Маршрут и шаги совпадают на двух сетках', () => {
  for (const grid of ['square', 'hex']) {
    const p = field()
    p.rules.grid = grid
    const t = table(p), direct = table(p)
    t.send(assign())
    direct.send(assign())
    const before = t.save()
    assert.equal(t.check(move(2, 2)).ok, true)
    const cells = t.check({ kind: 'cells', actor: 'ira', action: 'Шаг', cells: [cell(2, 2), cell(2, 2)] })
    assert.deepEqual(cells.cells.map(p => p.x), [2])
    const path = route(4, 2)
    assert.deepEqual(t.check(path).path, [cell(2, 2), cell(3, 2), cell(4, 2)])
    assert.deepEqual(t.save(), before)
    const request = t.request(path)
    assert.equal(t.session.dispatch('a', request).ok, true)
    assert.equal(t.session.dispatch('a', request).duplicate, true)
    assert.deepEqual(phases(t), ['enter:fog', 'stay:fog', 'stay:fog', 'leave:fog'])
    assert.equal(signals(t), 112)
    assert.equal(t.save().revision, 2)
    for (const x of [2, 3, 4]) direct.send(move(x, 2), 'a')
    assert.deepEqual(t.save().world, direct.save().world)
    t.reopen()
    assert.equal(signals(t), 112)
    assert.equal(t.session.dispatch('a', request).code, 'SESSION')
  }
})

test('Один дальний шаг через две границы и конечную зону. Действие с целью по клетке и расстановка не являются ходьбой', () => {
  const p = field()
  const { scene, ui } = p.campaign
  const hero = p.rules.types.Техник
  hero.actions.Рывок = { params: { x: 'Number', y: 'Number' },
    cost: { силы: 1 }, do: ['self.x = x', 'self.y = y', 'self.сигналы += 10000'] }
  ui.actions.Рывок = { input: { kind: 'cell', x: 'x', y: 'y' } }
  scene.modes.Travel.movement.push('Рывок')
  scene.zones.push(layer('end', [cell(4, 2), cell(5, 2)], { events, properties: { сила: 200 } }))
  const t = table(p)
  t.send(assign())
  const dash = { ...move(5, 2), action: 'Рывок' }
  assert.deepEqual(t.check(dash).costs, [{ id: 'ira', field: 'силы', amount: 1 }])
  t.send(dash, 'a')
  assert.deepEqual(phases(t), ['enter:fog', 'leave:fog', 'enter:end', 'stay:end'])
  assert.equal(signals(t), 10311)
  assert.deepEqual(t.save().journal.at(-1).motion.path, [cell(5, 2)])
  t.send({ ...move(2, 2), action: 'Сигнал' }, 'a')
  assert.equal(signals(t), 10312)
  t.send(place(2, 2))
  t.send(edit('end', [cell(2, 2)]))
  assert.equal(signals(t), 10312)
  t.reopen()
  assert.equal(signals(t), 10312)
})

test('Порядок слоёв, свойства разных типов, код покрытия и явный переход в бой на одном шаге', () => {
  const p = field()
  const { scene } = p.campaign
  const hero = p.rules.types.Техник
  hero.triggers.Пришёл = {
    event: 'вход',
    when: 'inZone("fog") && terrainAt() == "g" && zoneValue("включено", true)',
    do: ['self.сигналы = self.сигналы * 10 + zoneValue("сила", 0)'],
  }
  hero.triggers.Внутри = {
    event: 'внутри', when: 'zoneValue("код", "") == "вода" && terrainAt(2,2) == "g"',
    do: ['self.сигналы += 100'],
  }
  scene.zones = [
    layer('fog', [cell(2, 2)], { events, properties: { сила: 3, код: 'вода' } }),
    { mode: 'Fight', cells: [cell(2, 2)], participants: ['ira'] },
    layer('fire', [cell(2, 2)], { events: { enter: 'вход' }, properties: { сила: 4 } }),
    layer('off', [cell(2, 2)], { events: { enter: 'вход' }, properties: { включено: false } }),
  ]
  scene.modes.Travel.to = ['Fight']
  const t = table(p)
  t.send(assign())
  const plan = t.check(route(5, 2))
  assert.deepEqual(plan.path, [cell(2, 2)])
  const view = t.send(route(5, 2), 'a')
  assert.equal(view.mode.id, 'Fight')
  assert.equal(view.turns.current, 'ira')
  assert.equal(t.save().journal.at(-1).motion.zone, 1)
  assert.deepEqual(phases(t), ['enter:fog', 'enter:fire', 'enter:off', 'stay:fog', 'turn:fog'])
  assert.equal(signals(t), 1134)
  t.reopen()
  assert.equal(signals(t), 1134)
  assert.equal(t.view('gm').turns.current, 'ira')
})

test('Событие хода действует после turnStart с начала игры и на каждом участнике endTeam. Загрузка не дублирует', () => {
  const p = field()
  const { scene, entities } = p.campaign
  entities.rey = structuredClone(entities.ira)
  entities.rey.fields.x = 9
  scene.participants.push('rey')
  scene.map.pieces.push('rey')
  scene.mode = 'Fight'
  scene.modes.Fight = { flow: 'turns', turnStart: 'turn_start', teams: [
    { label: 'Пара', members: ['ira', 'lev'] }, { label: 'Юг', members: ['rey'] },
  ] }
  scene.zones = [layer('air', [1, 11, 9].map(x => cell(x, 2)), { events, properties: { урон: 2 } })]
  p.rules.types.Техник.triggers.Пуск = {
    event: 'пуск', do: ['self.сигналы += zoneValue("урон",0)', 'self.силы -= 1'],
  }
  const t = table(p)
  const score = () => scene.participants.map(id => signals(t, id))
  assert.deepEqual(score(), [2, 0, 0])
  assert.equal(t.view('gm').entities.ira.fields.силы, 3)
  t.reopen()
  assert.deepEqual(score(), [2, 0, 0])
  t.send(assign())
  t.send(assign('lev'))
  t.send({ kind: 'endTeam', actor: 'ira' }, 'a')
  assert.deepEqual(phases(t), ['turn:air', 'turn:air'])
  assert.deepEqual(score(), [2, 2, 2])
  assert.equal(t.view('gm').turns.current, 'rey')
  t.reopen()
  assert.deepEqual(score(), [2, 2, 2])
  t.send({ kind: 'skip' })
  assert.deepEqual(score(), [4, 2, 2])
  t.send({ kind: 'endTurn', actor: 'ira' })
  assert.deepEqual(score(), [4, 4, 2])
  t.reopen()
  assert.deepEqual(score(), [4, 4, 2])
  const bad = t.save()
  bad.journal.at(-1).receipts.at(-1).events[0].value.properties.урон = 7
  assert.throws(() => createSession(t.build, { state: bad }), { code: 'STATE' })
})

test('Карта доступна в stepStart, stepEnd и таймере. Отсутствие карты даёт пустое покрытие и false', () => {
  const p = field()
  const { scene } = p.campaign
  const hero = p.rules.types.Техник
  scene.zones[0].logic = {}
  scene.modes.Travel.stepStart = 'подготовить'
  scene.modes.Travel.stepEnd = 'завершить'
  scene.timers = [{ id: 'ira', event: 'время', every: 1 }]
  hero.triggers.Перед = { event: 'подготовить', when: 'terrainAt() == "g"', do: ['self.силы = 4', 'self.сигналы += 10'] }
  hero.triggers.После = { event: 'завершить', when: 'inZone("fog")', do: ['self.сигналы += 100'] }
  hero.triggers.Время = { event: 'время', when: 'inZone("fog") && terrainAt(2,2) == "g"', do: ['self.сигналы += 1'] }
  const t = table(p)
  t.send(move(2, 2))
  t.send({ kind: 'time', amount: 2 })
  assert.equal(signals(t), 112)
  t.reopen()
  assert.equal(signals(t), 112)

  scene.map = null
  delete scene.zones
  delete scene.modes
  for (const action of Object.values(p.campaign.ui.actions))
    if (action.input?.kind === 'cell') delete action.input
  hero.actions.Отклик = { when: '!inZone("fog") && terrainAt() == ""', do: ['self.сигналы += 1'] }
  const noMap = table(p)
  const cmd = { kind: 'action', actor: 'ira', action: 'Отклик', args: {} }
  assert.ok(noMap.check(cmd, 'gm').ok)
  noMap.send(cmd)
  assert.equal(signals(noMap), 1)
})

test('Ошибка обработчика после броска целиком отменяет одиночный и составной шаг. Проверка клеток согласована', () => {
  const p = field()
  p.rules.types.Техник.triggers.Пришёл.do = ['self.сигналы += roll("1d6")', 'self.сигналы += zoneValue("ошибка", 1)']
  p.campaign.scene.zones[0].logic.properties = { ошибка: 'не число' }
  const t = table(p)
  t.send(assign())
  const frozen = t.save()
  for (const cmd of [move(2, 2), route(4, 2)]) {
    assert.equal(t.check(cmd).ok, false)
    const denial = t.deny(cmd, 'a')
    assert.equal(denial.code, 'RULE')
    assert.doesNotMatch(denial.message, /ошибка|вход|не число/)
  }
  assert.deepEqual(t.check({ kind: 'cells', actor: 'ira', action: 'Шаг', cells: [cell(2, 2)] }).cells, [])
  assert.deepEqual(t.save(), frozen)
  t.send(move(1, 1), 'a')
  assert.equal(t.save().world.seed, frozen.world.seed)
})
