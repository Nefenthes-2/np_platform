import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject, decodeProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

const project = decodeProject(readFileSync(new URL('../examples/arena.json', import.meta.url)))
const build = buildProject(project)
const action = (action, args = {}, actor = 'ira') => ({ kind: 'action', actor, action, args })
const shot = action('Выстрел', { цель: 'lev' })
const strike = action('Клинок', { цель: 'lev' })
const pulse = action('Импульс', { x: 9, y: 6 })
const guard = action('Стойка')
const end = { kind: 'endTurn', actor: 'ira' }
const endLev = { kind: 'endTurn', actor: 'lev' }
const duel = { kind: 'mode', mode: 'Duel' }
const logs = entry => entry.receipts.flatMap(receipt => receipt.log ?? [])
const rolls = entry => entry.receipts.flatMap(receipt => receipt.rolls ?? [])

// Все решения идут через публичные команды, включая расстановку ведущего.
// Свежая партия и загрузка обе требуют явного назначения роли.
function arena(options = { seed: 1 }) {
  const session = createSession(build, options)
  let requestId = 0
  const view = (user = 'one') => session.view(user)
  const fields = id => view().entities[id].fields
  const last = () => view('gm').journal.at(-1)
  function request(command, user, method) {
    const { sessionId, revision } = view(user)
    return session[method](user, { sessionId, revision, requestId: ++requestId, ...command })
  }
  function play(command, user = 'one') {
    const response = request(command, user, 'dispatch')
    assert.ok(response.ok, response.message)
    return response.view
  }
  function check(command, user = 'one') {
    const response = request(command, user, 'check')
    assert.ok(response.ok, response.message)
    return response
  }
  function refuse(command, user = 'one') {
    const before = session.save()
    const result = request(command, user, 'dispatch')
    assert.equal(result.ok, false, JSON.stringify(command))
    assert.deepEqual(session.save(), before)
    return result.code
  }
  const gm = command => play(command, 'gm')
  const set = (actor, field, value) => gm({ kind: 'set', actor, field, value })
  gm({ kind: 'assign', player: 'one', actor: 'ira' })
  return { view, fields, last, play, gm, set, check, refuse, save: () => session.save() }
}

test('Арена · видны все 225 клеток, игрок ведёт Иру и читает расчёт без служебной матрицы', () => {
  const game = arena()
  const { entities, turns, map } = game.view()
  assert.deepEqual(build.scene.practice, ['ira'])
  assert.deepEqual(build.scene.participants, ['ira', 'lev'])
  assert.deepEqual(turns.order, ['ira'])
  assert.equal(turns.team, undefined)
  assert.equal(map.landscape.legend[map.landscape.rows[7][7]].badge, 'Центр')
  assert.deepEqual(build.scene.map.pieces, ['ira', 'lev'])
  assert.equal(map.tiles.length, 15)
  for (const [y, row] of map.tiles.entries()) {
    assert.equal(row.length, 15)
    assert.deepEqual(row, Array.from(map.landscape.rows[y], tile => tile === 'S' ? 2 : 1))
  }
  assert.ok(entities.ira.controlled && !entities.lev.controlled)
  assert.ok(!('плитки' in entities.ring.fields))
  assert.deepEqual(entities.ira.panels.map(tab => tab.id), ['duel', 'roll', 'stats'])
  assert.ok(entities.ira.actions.every(item => item.hint && item.icon))
  assert.equal(new Set(entities.ira.actions.map(item => item.icon)).size, entities.ira.actions.length)
  assert.equal(entities.ira.fieldInfo.здоровье.maxField, 'запасЗдоровья')
  assert.equal(entities.ira.fieldInfo.точность.compact, false)
  const i = entities.ira.fields
  assert.deepEqual([i.сила, i.ловкость, i.разум, i.харизма, i.восприятие, i.вера, i.менталика], [5, 7, 6, 4, 5, 4, 5])
  assert.deepEqual([i.здоровье, i.запасСил, i.силы, i.отдых, i.фокус, i.шаг], [95, 110, 100, 24, 30, 7])
  assert.deepEqual([i.ближний, i.дальний, i.броня, i.воля, i.стойкость, i.уклонение], [24, 21, 15, 19, 25, 6])
  game.set('ira', 'сила', 7)
  const changed = game.fields('ira')
  assert.deepEqual([changed.запасЗдоровья, changed.ближний, changed.шаг, changed.броня], [105, 26, 5, 15])
})

test('Арена · d20 плюс скорость, равенство за Ирой, опережение даёт Льву один ответ до первого хода', () => {
  const tie = arena({ seed: 5 })
  assert.equal(tie.fields('ira').инициатива, tie.fields('lev').инициатива)
  assert.equal(tie.fields('ring').первым, 'Ира')
  assert.equal(tie.fields('lev').выбор, 0)
  const first = arena({ seed: 8 })
  for (const actor of ['ira', 'lev']) {
    const f = first.fields(actor)
    assert.ok(f.жребий >= 1 && f.жребий <= 20)
    assert.equal(f.жребий + f.скорость, f.инициатива)
  }
  assert.equal(first.fields('ring').первым, 'Лев')
  assert.equal(first.fields('lev').стрелы, 3)
  assert.equal(first.fields('ira').здоровье, 77)
  assert.equal(first.fields('ring').раунд, 1)
  assert.equal(first.view().turns.current, 'ira')
})

test('Арена · выстрел, броня, промах и раздельные журналы ведущего и игрока', () => {
  const game = arena()
  const before = game.save()
  const costs = [{ id: 'ira', field: 'силы', amount: 28 }, { id: 'ira', field: 'стрелы', amount: 1 }]
  assert.deepEqual(game.check(shot).costs, costs)
  assert.deepEqual(game.save(), before)
  game.refuse(action('Выстрел', { цель: 'ira' }))
  game.refuse(strike)
  const hit = game.play(shot)
  const i = hit.entities.ira.fields
  assert.deepEqual([i.дистанция, i.шанс, i.бросок, i.кость, i.мощность, i.защитаЦели], [6, 74, 53, 6, 27, 20])
  assert.equal(i.урон, Math.floor(27 * 0.8))
  assert.equal(hit.entities.lev.fields.здоровье, 98 - i.урон)
  assert.deepEqual(rolls(game.last()).map(r => [r.sides, r.total]), [[100, 53], [6, 6]])
  assert.match(logs(game.last()).join(' '), /d100 53.*порог 74.*база 21.*d6 6.*броня, % 20.*урон 21/)
  assert.ok(!('receipts' in hit.journal.at(-1)))
  assert.ok(hit.journal.at(-1).changes.some(c => c.id === 'lev' && c.field === 'здоровье' && c.after === 77))
  const miss = game.play(shot).entities
  const m = miss.ira.fields
  assert.deepEqual([m.бросок, m.исход, m.кость, m.урон, m.силы, m.стрелы], [97, 'Промах', 0, 0, 44, 2])
  assert.equal(miss.lev.fields.здоровье, 77)
  assert.deepEqual(rolls(game.last()).map(r => r.sides), [100])
  assert.match(logs(game.last()).join(' '), /Промах/)
})

test('Арена · маршрут, занятая клетка, смена оружия вплотную и двойная цена на песке', () => {
  const game = arena()
  const route = { kind: 'route', action: 'Шаг', actor: 'ira', args: { x: 9, y: 7 } }
  assert.equal(game.check(route).costs[0].amount, 35)
  assert.equal(game.play(route).entities.ira.fields.силы, 65)
  game.refuse(action('Шаг', { x: 10, y: 7 }))
  game.refuse(shot)
  const melee = game.play(strike).entities.ira.fields
  assert.deepEqual([melee.ближний, melee.шанс, melee.урон, melee.силы], [24, 86, 24, 41])
  game.gm({ kind: 'place', actor: 'ira', x: 1, y: 7 })
  game.refuse(shot)
  assert.equal(game.play(action('Шаг', { x: 0, y: 7 })).entities.ira.fields.силы, 27)
  game.refuse(action('Шаг', { x: -1, y: 7 }))
})

test('Арена · нельзя атаковать без сил или стрел, стойка закрывает действия до ответа и снимается', () => {
  const game = arena()
  game.set('ira', 'силы', 27)
  game.refuse(shot)
  game.set('ira', 'стрелы', 0)
  game.set('ira', 'силы', 50)
  game.refuse(shot)
  const held = game.play(guard).entities.ira.fields
  assert.deepEqual([held.силы, held.стрелы, held.броня], [65, 2, 40])
  for (const blocked of [shot, guard, pulse, action('Шаг', { x: 5, y: 7 })]) game.refuse(blocked)
  const next = game.play(end).entities
  assert.equal(next.lev.fields.защитаЦели, 40)
  assert.deepEqual([next.ira.fields.силы, next.ira.fields.броня, next.ira.fields.закрыт], [89, 15, false])
  assert.ok(!next.ira.statuses.Заслон)
  game.play(shot)
})

test('Арена · центр импульса на цели или рядом, два такта жара, выход из статуса и повторный пуск', () => {
  const game = arena()
  const cells = [{ x: 10, y: 7 }, { x: 9, y: 6 }, { x: 8, y: 7 }, { x: 11, y: 7 }, { x: 10, y: 9 }]
  const before = game.save()
  const preview = game.check({ kind: 'cells', actor: 'ira', action: 'Импульс', cells })
  assert.deepEqual(preview.cells.map(({ x, y }) => ({ x, y })), cells.slice(0, 2))
  assert.deepEqual(game.save(), before)
  for (const cell of cells.slice(2)) game.refuse(action('Импульс', cell))
  game.refuse({ ...pulse, kind: 'route' })
  const hit = game.play(pulse).entities
  const i = hit.ira.fields
  assert.deepEqual([i.x, i.y, i.силы, i.фокус, i.кость, i.урон], [4, 7, 70, 22, 2, 4])
  assert.deepEqual(rolls(game.last()).map(r => r.sides), [3])
  assert.equal(hit.ira.statuses.Отзвук.remaining, 2)
  assert.ok(hit.lev.statuses.Жар)
  assert.deepEqual([hit.lev.fields.здоровье, hit.lev.fields.запасСил, hit.lev.fields.горение], [94, 100, 2])
  game.refuse(pulse)
  const next = game.play(end).entities
  assert.equal(next.ira.statuses.Отзвук.remaining, 1)
  assert.deepEqual([next.ira.fields.откат, next.ira.fields.ожог, next.lev.fields.здоровье], [1, 4, 90])
  game.refuse(pulse)
  const ready = game.play(end).entities
  assert.ok(!ready.ira.statuses.Отзвук && !ready.lev.statuses.Жар)
  assert.deepEqual([ready.ira.fields.откат, ready.lev.fields.здоровье, ready.lev.fields.запасСил], [0, 86, 112])
  assert.match(logs(game.last()).join(' '), /Жар рассеялся/)
  game.play(action('Импульс', { x: 10, y: 7 }))
})

test('Арена · сохранение посреди жара продолжает ту же серию бросков и не повторяет старт', () => {
  const original = arena({ seed: 8 })
  original.play(pulse)
  original.play(end)
  const snapshot = original.save()
  const resumed = arena({ state: decodeSave(encodeSave(build, snapshot), build) })
  assert.deepEqual(resumed.save().world, snapshot.world)
  assert.equal(resumed.fields('ira').откат, 1)
  for (const command of [shot, guard, end]) {
    original.play(command)
    resumed.play(command)
    assert.deepEqual(resumed.save().world, original.save().world)
    assert.deepEqual(rolls(resumed.last()), rolls(original.last()))
    assert.deepEqual(logs(resumed.last()), logs(original.last()))
  }
})

test('Арена · в дуэли Льва ведёт второй игрок или ведущий, без автоматического ответа', () => {
  const game = arena()
  const control = player => game.gm({ kind: 'assign', actor: 'lev', player })
  const counter = action('Выстрел', { цель: 'ira' }, 'lev')
  control('two')
  game.refuse(counter, 'two')
  game.refuse({ ...duel, actor: 'ira' })
  const manual = game.gm(duel)
  assert.deepEqual(manual.turns.order, ['ira', 'lev'])
  assert.equal(manual.turns.team.label, 'Искра')
  assert.equal(game.view('two').turns.team.canEnd, false)
  assert.equal(game.fields('ring').автобой, false)
  assert.equal(game.refuse(counter, 'two'), 'TURN')
  game.play(pulse)
  assert.equal(game.play({ kind: 'endTeam', actor: 'ira' }).turns.current, 'lev')
  assert.equal(game.view('two').turns.team.label, 'Страж')
  assert.equal(game.view('two').turns.team.canEnd, true)
  assert.deepEqual(rolls(game.last()), [])
  assert.equal(game.fields('lev').выбор, 0)
  assert.equal(game.refuse(shot), 'TURN')
  game.play(action('Стойка', {}, 'lev'), 'two')
  game.play({ kind: 'endTeam', actor: 'lev' }, 'two')
  assert.equal(game.fields('ira').откат, 1)
  assert.equal(game.fields('ring').раунд, 2)
  assert.equal(game.play(shot).entities.ira.fields.защитаЦели, 45)
  control(null)
  game.play(end)
  assert.equal(game.fields('ira').откат, 0)
  game.refuse(counter, 'two')
  game.gm(counter)
  game.gm(endLev)
  assert.equal(game.fields('lev').выбор, 0)
  const before = game.save().world.seed
  assert.equal(game.gm({ kind: 'mode', mode: 'Fight' }).turns.team, undefined)
  assert.equal(game.save().world.seed, before)
  assert.equal(game.fields('ring').раунд, 3)
  game.play(end)
  assert.ok(game.fields('lev').выбор > 0)
})

test('Арена · перерыв и смена режима не дают бесплатного ответа, восстановления или такта жара', () => {
  const game = arena()
  game.play(pulse)
  const before = game.save().world
  const pause = { kind: 'mode', mode: 'Travel' }
  const auto = { kind: 'mode', mode: 'Fight' }
  for (const command of [pause, auto, pause, duel, pause, duel, auto]) game.gm(command)
  assert.deepEqual(game.save().world, before)
  assert.equal(game.fields('ring').раунд, 1)
  game.play(end)
  assert.equal(game.fields('ring').раунд, 2)
  assert.equal(game.fields('ira').откат, 1)
  assert.ok(game.fields('lev').выбор > 0)
  const resumed = arena({ state: decodeSave(encodeSave(build, game.save()), build) })
  assert.deepEqual(resumed.save().world, game.save().world)
  assert.deepEqual(resumed.view().turns, game.view().turns)
})

test('Арена · при попытке отступить за край поля Лев защищается, затем возвращается к атаке', () => {
  for (const [x, y] of [[0, 0], [0, 14], [14, 0], [14, 14]]) {
    const game = arena()
    game.gm({ kind: 'place', actor: 'lev', x, y })
    game.set('lev', 'здоровье', 10)
    const hold = game.play(end).entities.lev.fields
    assert.deepEqual([hold.x, hold.y, hold.решение], [x, y, 'Защита'])
    assert.equal(game.play(end).entities.lev.fields.решение, 'Атака')
  }
})

test('Арена · полная партия без вмешательства ведущего, три решения ИИ, нокаут и один финал', () => {
  const game = arena()
  const decisions = new Set()
  for (let round = 1; round <= 12; round++) {
    const i = game.fields('ira')
    const shots = Math.min(i.стрелы, Math.floor(i.силы / i.ценаСтрелы))
    for (let n = 0; n < shots && game.fields('lev').здоровье; n++) game.play(shot)
    if (!game.fields('lev').здоровье) break
    game.play(guard)
    const lev = game.play(end).entities.lev.fields
    decisions.add(lev.решение)
  }
  assert.deepEqual(decisions, new Set(['Атака', 'Защита', 'Отход']))
  assert.equal(game.fields('lev').здоровье, 0)
  assert.equal(game.fields('ira').итог, 'Победа Иры')
  assert.equal(game.fields('ring').раунд, 4)
  for (const command of [shot, guard, pulse]) game.refuse(command)
  const world = game.save().world
  game.play(end)
  assert.deepEqual(game.save().world, world)
  assert.equal(game.view('gm').journal.flatMap(logs).filter(line => line.includes('Бой окончен')).length, 1)
})

test('Арена · жар завершает бой до ответа, избыточный урон отсекается, статусы сняты', () => {
  const game = arena()
  game.set('lev', 'здоровье', 7)
  game.play(pulse)
  game.play(guard)
  const { ira, lev } = game.play(end).entities
  assert.equal(ira.fields.ожог, 3)
  assert.equal(ira.fields.откат, 0)
  assert.deepEqual([lev.fields.здоровье, lev.fields.выбор, lev.fields.запасСил], [0, 0, 112])
  assert.equal(ira.fields.итог, 'Победа Иры')
  assert.deepEqual(ira.statuses, {})
  assert.deepEqual(lev.statuses, {})
  assert.deepEqual(rolls(game.last()), [])
})

test('Арена · бездействие ведёт к поражению, после 12 раундов возможны ничья и победа по доле здоровья', () => {
  const solo = arena()
  for (let n = 0; n < 12 && solo.fields('ira').здоровье; n++) solo.play(end)
  assert.equal(solo.fields('ira').итог, 'Победа Льва')

  for (const tie of [true, false]) {
    const game = arena()
    game.gm(duel)
    if (!tie) {
      game.set('ira', 'здоровье', 80)
      game.set('lev', 'здоровье', 81)
    }
    for (let round = 1; round <= 12; round++) {
      assert.equal(game.fields('ring').раунд, round)
      assert.equal(game.fields('ring').итог, 'Идёт бой')
      game.play(end)
      game.gm(endLev)
    }
    assert.equal(game.fields('ring').итог, tie ? 'Ничья' : 'Ира победила по очкам')
    game.refuse(guard)
  }
})
