import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSession } from '../index.js'
import { buildProject } from '../../project/index.js'
import { table } from '../qa/table.js'
import { ship } from '../qa/atlas.js'
import { plaza, cells, walk, route, assign, paidEnergy } from '../qa/frontier.js'

function hike() {
  const source = plaza()
  const { scene, entities } = source.campaign
  // В этой пробе запас ограничен одной единицей и возвращается
  // исключительно после оплаты, без пополнения в начале шага.
  scene.modes.Travel.stepStart = null
  scene.modes.Travel.stepEnd = 'отдых'
  entities.p1.fields.energy = 1
  const walker = source.rules.types.Walker
  walker.triggers.Отдых = { event: 'отдых', do: ['self.signals += 1', 'self.energy = 1'] }
  return source
}

function eventNames(t) {
  return t.save().journal.at(-1).receipts.map(receipt => receipt.events[0]?.name)
}

test('Восстановление после оплаты. Три шага за одну команду и по одному дают одинаковый мир и броски', () => {
  for (const grid of ['square', 'hex']) {
    const source = hike()
    source.rules.grid = grid
    const type = source.rules.types.Walker
    type.fields.rolls = 0
    type.triggers.Отдых.do.push("self.rolls += roll('1d6')")
    const t = table(source), manual = table(source)
    t.send(assign())
    manual.send(assign())
    const before = t.save()
    const command = route(5, 2)
    const preview = t.check(command)
    assert.deepEqual(preview.costs, [{ id: 'p1', field: 'energy', amount: 3 }])
    assert.equal(t.check(cells()).cells.length, grid === 'hex' ? 6 : 8)
    assert.equal(t.check(walk(3, 2)).ok, true)
    assert.deepEqual(t.check(command), preview)
    assert.deepEqual(t.save(), before)
    for (const { x, y } of preview.path) manual.send(walk(x, y), 'a')
    const view = t.send(command, 'a')
    assert.equal(view.entities.p1.fields.energy, 1)
    assert.equal(view.entities.p1.fields.signals, 3)
    assert.equal(view.entities.p1.fields.steps, 3)
    assert.deepEqual(eventNames(t), ['change', 'отдых', 'change', 'отдых', 'change', 'отдых'])
    const saved = t.save()
    assert.equal(saved.journal.at(-1).receipts.flatMap(r => r.rolls).length, 3)
    assert.deepEqual(saved.world, manual.save().world)
    t.reopen()
    assert.deepEqual(t.save().world, saved.world)
    assert.deepEqual(t.save().journal, saved.journal)
  }
})

test('Условие входа в зону и инициатива видят результат stepEnd до первого боевого хода', () => {
  const source = hike()
  const { scene } = source.campaign
  const type = source.rules.types.Walker
  type.fields.started = 0
  type.fields.ready = { type: 'Boolean', calc: 'self.signals == 2 && self.energy == 1' }
  type.triggers.Старт = { event: 'выход', do: ['self.started += 1'] }
  type.triggers.Ход = { event: 'бой', do: ['self.energy += 2'] }
  scene.modes.Travel.stepStart = 'выход'
  Object.assign(scene.modes.Fight, {
    enterWhen: { id: 'p1', field: 'ready' }, turnStart: 'бой', initiative: { field: 'signals' },
  })
  scene.zones = [{ mode: 'Fight', participants: ['p2', 'p1'], cells: [{ x: 4, y: 2 }] }]
  for (const single of [false, true]) {
    const t = table(source)
    t.send(assign())
    if (single) t.send(walk(3, 2), 'a')
    const cmd = single ? walk(4, 2) : route(6, 2)
    const before = t.save()
    const preview = t.check(cmd)
    assert.equal(preview.ok, true)
    if (!single) assert.deepEqual(preview.path, [{ x: 3, y: 2 }, { x: 4, y: 2 }])
    assert.deepEqual(t.save(), before)
    const view = t.send(cmd, 'a')
    assert.equal(view.revision, before.revision + 1)
    assert.equal(view.mode.id, 'Fight')
    assert.deepEqual(view.turns.order, ['p1', 'p2'])
    const { energy, started, steps, signals } = view.entities.p1.fields
    assert.deepEqual({ energy, started, steps, signals }, { energy: 3, started: 2, steps: 2, signals: 2 })
    assert.deepEqual(eventNames(t), [...Array(single ? 1 : 2).fill(['выход', 'change', 'отдых']).flat(), 'бой'])
    assert.equal(t.save().journal.at(-1).motion.zone, 0)
    assert.equal(t.send(walk(5, 2), 'a').entities.p1.fields.energy, 2)
    assert.deepEqual(eventNames(t), ['change'])
    t.reopen()
    assert.equal(t.view('gm').entities.p1.fields.signals, 2)
  }
})

test('Ошибка второго события возвращает позицию, запас, бросок и разведку. Пачка исключает ошибочную цель', () => {
  const source = hike()
  source.rules.types.Walker.triggers.Отдых.do.push("self.signals += roll('1d6')", {
    if: 'self.x == 4', then: ['self.x = 100'],
  })
  const t = table(source)
  t.send(assign())
  const before = t.save()
  const path = route(5, 2)
  assert.equal(t.check(path).code, 'RULE')
  assert.equal(t.deny(path, 'a').code, 'RULE')
  assert.deepEqual(t.save(), before)
  t.send(walk(3, 2), 'a')
  const after = t.save()
  const step = walk(4, 2)
  assert.equal(t.check(step).code, 'RULE')
  const ask = { ...cells(), cells: [step.args, walk(2, 2).args] }
  assert.deepEqual(t.check(ask).cells.map(({ x, y }) => [x, y]), [[2, 2]])
  assert.equal(t.deny(step, 'a').code, 'RULE')
  assert.equal(t.deny(step, 'gm').code, 'MAP')
  assert.deepEqual(t.save(), after)
})

test('Нельзя сменить доску событием шага. Прогноз, выбор клетки и подтверждение согласованы', () => {
  const source = ship()
  source.rules.grid = 'both'
  source.campaign.scene.atlas.boards.hold.map.grid = 'hex'
  source.campaign.scene.modes.Travel.stepEnd = 'уход'
  source.rules.types.Техник.triggers.Уход = { event: 'уход', do: ["self.станция.место = 'hold'"] }
  const t = table(source)
  t.send(assign('ira'))
  const cmd = { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 1, y: 1 } }
  const before = t.save()
  for (const kind of ['action', 'route']) {
    assert.equal(t.check({ ...cmd, kind }).code, 'RULE')
    assert.equal(t.deny({ ...cmd, kind }, 'gm').code, 'ATLAS')
  }
  assert.deepEqual(t.check({ kind: 'cells', actor: 'ira', action: 'Шаг' }).cells, [])
  assert.deepEqual(t.save(), before)
})

test('Событие не авансирует цену, не срабатывает на расстановку, сигнал, клеточное заклинание и null', () => {
  const source = hike()
  const { scene, ui } = source.campaign
  const t = table(source)
  t.send({ kind: 'set', actor: 'p1', field: 'energy', value: 0 })
  assert.equal(t.check(walk(3, 2), 'gm').code, 'COST')
  assert.equal(t.deny(walk(3, 2)).code, 'COST')
  const moved = t.send({ kind: 'place', actor: 'p1', x: 3, y: 2 })
  assert.equal(moved.entities.p1.fields.signals, 0)
  assert.equal(t.send({ kind: 'action', actor: 'p1', action: 'Signal' }).entities.p1.fields.energy, 0)
  source.rules.types.Walker.actions.Signal.params = { x: 'Number', y: 'Number' }
  ui.actions.Signal.input = { kind: 'cell', x: 'x', y: 'y' }
  const spell = table(source)
  const signal = spell.send({ ...walk(2, 4), action: 'Signal' })
  assert.equal(signal.entities.p1.fields.signals, 1)
  assert.deepEqual(eventNames(spell), ['change'])
  scene.modes.Travel.stepEnd = null
  assert.equal(table(source).send(walk(3, 2)).entities.p1.fields.energy, 0)
  const build = structuredClone(buildProject(source))
  for (const event of [false, '1шаг', 'a b', 'constructor', '']) {
    build.scene.modes.Travel.stepEnd = event
    assert.throws(() => createSession(build), { code: 'MODE' })
  }
  delete build.scene.modes.Travel.stepEnd
  for (const event of ['шаг', null]) {
    build.scene.modes.Fight.stepEnd = event
    assert.throws(() => createSession(build), { code: 'MODE' })
  }
})

test('Переход с нулевым запасом на «Мосту в тумане» восстанавливает силы по явному правилу демо', () => {
  const source = JSON.parse(readFileSync(new URL('../../../examples/crossing.json', import.meta.url)))
  const t = table(source)
  t.send(assign('ira'))
  t.send({ kind: 'set', actor: 'ira', field: 'силы', value: 0 })
  const step = { kind: 'action', actor: 'ira', action: 'Идти', args: { x: 2, y: 2 } }
  assert.deepEqual(t.check(step), { ok: true, costs: [] })
  const { силы, запас } = t.send(step, 'a').entities.ira.fields
  assert.equal(силы, запас)
  assert.ok(силы > 0)
  assert.equal(eventNames(t).at(-1), source.campaign.scene.modes.Travel.stepEnd)
})

test('При старой ревизии сравниваются и последствия stepEnd, хотя цена и цель не менялись', () => {
  const source = hike()
  const type = source.rules.types.Walker
  type.relations = { guide: 'Walker' }
  for (const row of Object.values(source.campaign.entities)) row.relations = { guide: 'p1' }
  type.triggers.Отдых.do.push('self.signals += self.guide.x')
  const t = table(source)
  t.send(assign())
  t.send(assign('p2', 'b'))
  const cmd = t.request(walk(3, 4, 'p2'), 'b')
  assert.ok(t.session.check('b', cmd).ok)
  t.send(walk(3, 2), 'a')
  const saved = t.save()
  assert.equal(t.session.check('b', cmd).code, 'STALE')
  assert.equal(t.session.dispatch('b', cmd).code, 'STALE')
  assert.deepEqual(t.save(), saved)
  assert.equal(t.send(walk(3, 4, 'p2'), 'b').entities.p2.fields.signals, 4)
})

test('«Пять путников». От нулевой энергии через зону до следующего боевого хода Иры', () => {
  const source = JSON.parse(readFileSync(new URL('../../../examples/travel-five.json', import.meta.url)))
  const t = table(source)
  t.send(assign())
  t.send(assign('p2', 'b'))
  const energy = (actor = 'p1') => t.view('gm').entities[actor].fields.energy
  const charge = amount => [{ id: 'p1', field: 'energy', amount }]
  t.send({ kind: 'set', actor: 'p1', field: 'energy', value: 0 })
  const before = t.save()
  const step = walk(3, 2)
  assert.deepEqual(t.check(step).costs, charge(1))
  assert.deepEqual(t.save(), before)
  t.send(step, 'a')
  assert.equal(energy(), 1000)
  const changes = t.save().journal.at(-1).receipts.flatMap(r => r.changes).filter(c => c.field === 'energy')
  assert.deepEqual(changes.map(c => [c.before, c.after]), [[0, 1000], [1000, 999], [999, 1000]])
  for (const x of [9, 15, 21, 27, 32]) {
    const cmd = route(x, 2)
    const preview = t.check(cmd)
    assert.deepEqual(preview.costs, charge(x === 32 ? 5 : 6))
    const { energy, steps } = t.send(cmd, 'a').entities.p1.fields
    assert.deepEqual({ energy, steps }, { energy: 1000, steps: x - 2 })
  }
  const enter = route(34, 2)
  const plan = t.check(enter)
  assert.deepEqual(plan.path, [{ x: 33, y: 2 }])
  assert.deepEqual(plan.costs, charge(1))
  const battle = t.send(enter, 'a')
  assert.equal(battle.mode.id, 'Fight')
  assert.equal(battle.turns.current, 'p1')
  assert.equal(energy(), 1000)
  assert.deepEqual(eventNames(t), ['recharge', 'change', 'recharge', 'recharge'])
  const combat = walk(34, 2)
  assert.deepEqual(t.check(combat).costs, charge(1))
  t.send(combat, 'a')
  assert.deepEqual(eventNames(t), ['change'])
  assert.equal(energy(), 999)
  t.send({ kind: 'set', actor: 'p2', field: 'energy', value: 8 })
  t.send({ kind: 'endTurn', actor: 'p1' }, 'a')
  assert.equal(energy('p2'), 1000)
  assert.equal(energy(), 999)
  for (const actor of ['p2', 'p3', 'p4', 'p5']) t.send({ kind: 'endTurn', actor })
  const gm = t.view('gm')
  assert.equal(gm.turns.round, 2)
  assert.equal(gm.turns.current, 'p1')
  assert.equal(energy(), 1000)
  assert.equal(gm.entities.p1.fields.steps, 32)
  assert.deepEqual(paidEnergy(t.save(), 'p1'), Array(32).fill(1))
  t.reopen()
  assert.equal(energy(), 1000)
  assert.deepEqual(t.view('gm').turns, gm.turns)
})

for (const [demo, title, x, max, price] of [['lighthouse', 'Маяк', 0, 4, 2], ['relay', 'Два дозора', 1, 3, 1]]) {
  test('«' + title + '». Ручной переход в Travel пополняет силы после каждого шага, возврат в бой сохраняет расход', () => {
    const source = JSON.parse(readFileSync(new URL('../../../examples/' + demo + '.json', import.meta.url)))
    const t = table(source)
    const move = (x, kind = 'action') => ({ kind, actor: 'ira', action: 'Шаг', args: { x, y: 1 } })
    const charge = amount => [{ id: 'ira', field: 'силы', amount }]
    const changes = () => t.save().journal.at(-1).receipts.flatMap(r => r.changes)
      .filter(c => c.id === 'ira' && c.field === 'силы').map(c => [c.before, c.after])

    t.send(assign('ira'))
    assert.equal(t.view().turns.current, 'ira')
    const travel = t.send({ kind: 'mode', mode: 'Travel' })
    assert.equal(travel.turns.current, null)
    t.send({ kind: 'set', actor: 'ira', field: 'силы', value: 0 })
    const before = t.save()
    const step = move(x + 1)
    assert.deepEqual(t.check(step).costs, charge(price))
    assert.deepEqual(t.check({ kind: 'cells', actor: 'ira', action: 'Шаг', cells: [step.args] }).cells,
      [{ ...step.args, costs: charge(price) }])
    assert.deepEqual(t.save(), before)
    assert.equal(t.send(step, 'a').entities.ira.fields.силы, max)
    assert.deepEqual(changes(), [[0, max], [max, max - price], [max - price, max]])

    t.send(move(x), 'a')
    const path = move(x + 2, 'route')
    const plan = t.check(path)
    assert.deepEqual(plan.path, [step.args, path.args])
    assert.deepEqual(plan.costs, charge(price + 1))
    assert.equal(t.send(path, 'a').entities.ira.fields.силы, max)
    assert.deepEqual(changes(), [[max, max - price], [max - price, max], [max, max - 1], [max - 1, max]])

    t.reopen()
    t.send(assign('ira'))
    assert.equal(t.view().mode.id, 'Travel')
    const battle = t.send({ kind: 'mode', mode: 'Fight' })
    assert.equal(battle.turns.current, 'ira')
    if (demo === 'relay') assert.equal(battle.turns.team.label, 'Запад')
    assert.deepEqual(t.check(step).costs, charge(price))
    assert.equal(t.send(step, 'a').entities.ira.fields.силы, max - price)
    assert.deepEqual(changes(), [[max, max - price]])
    assert.equal(t.send({ kind: 'endTurn', actor: 'ira' }, 'a').turns.current, 'lev')
  })
}
