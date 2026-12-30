import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../packages/project/index.js'

const project = decodeProject(readFileSync(new URL('../examples/watch5.json', import.meta.url)))
const build = buildProject(decodeProject(encodeProject(project)))
const act = (actor, action, цель) => ({ kind: 'action', actor, action, args: цель ? { цель } : {} })
const end = actor => ({ kind: 'endTurn', actor })
const dice = entry => entry.receipts.flatMap(receipt => receipt.rolls ?? [])
const lines = entry => entry.receipts.flatMap(receipt => receipt.log ?? [])

function watch(seed, saved) {
  const session = createSession(build, saved ? { state: decodeSave(saved, build) } : { seed })
  let requestId = 0
  const gm = () => session.view('gm')
  const owner = actor => 'guest-' + actor
  const view = actor => session.view(owner(actor))
  const save = () => session.save()
  const archive = () => encodeSave(build, save())
  const fields = id => gm().entities[id].fields
  const current = () => gm().turns.current
  const mode = () => gm().mode.id
  function request(command) {
    const { sessionId, revision } = gm()
    return { sessionId, revision, requestId: ++requestId, ...command }
  }
  function play(command, user = owner(command.actor)) {
    const result = session.dispatch(user, request(command))
    assert.ok(result.ok, [user, command.action ?? command.kind, result.message].join(' • '))
    return gm().journal.at(-1)
  }
  function refuse(command, user = owner(command.actor)) {
    const before = save()
    const result = session.dispatch(user, request(command))
    assert.equal(result.ok, false, JSON.stringify(command))
    assert.deepEqual(save(), before)
    return result.code
  }
  function check(command, user = owner(command.actor)) {
    const before = save()
    const result = session.check(user, request(command))
    assert.deepEqual(save(), before)
    return result
  }
  if (saved) {
    assert.deepEqual(gm().pending, ['ira', 'lev'])
    assert.ok(!view('ira').entities.ira.controlled && !view('lev').entities.lev.controlled)
  }
  for (const actor of ['ira', 'lev']) play({ kind: 'assign', player: owner(actor), actor }, 'gm')
  function open(leader = 'ira', style = 'Дуэль', talent = 'Стойкость') {
    play(act('ira', style))
    play(act('lev', talent))
    play(act('ira', 'Осмотр'))
    return play(act(leader, 'Начать'))
  }
  return { gm, view, fields, current, mode, check, play, refuse, open, save, archive }
}

const sword = act('ira', 'Меч', 'raider')
const flame = act('lev', 'Пламя', 'raider')
const wound = act('lev', 'Касание', 'raider')
const cure = act('lev', 'Лечение', 'ira')
const wind = act('ira', 'ВтороеДыхание')
const enroll = [act('ira', 'Дуэль'), act('lev', 'Стойкость'), act('ira', 'Осмотр'), act('ira', 'Начать')]
const rest = [act('ira', 'Кость'), act('lev', 'Час'), act('lev', 'Ночлег')]
const totals = entry => dice(entry).map(roll => roll.total)

test('Соляной дозор · тренировка от выбора обоих героев до рассвета через локальный TLS', async t => {
  const game = gameController()
  t.after(() => game.close())
  const { connection, view } = await game.train(project, { seed: 1 })
  assert.equal(connection, 'client')
  assert.equal(view.role, 'player')
  assert.deepEqual(Object.keys(view.entities).filter(id => view.entities[id].assigned), ['ira', 'lev'])
  assert.deepEqual(view.map.tiles.map(row => row.length), [5, 5, 5])
  assert.ok(!view.parameters && !('настил' in view.entities.gate.fields))
  const live = () => game.table.status().view
  async function play(command) {
    const { entities, turns } = live()
    if (turns.current) assert.equal(command.actor, turns.current)
    if (command.action) {
      const offer = entities[command.actor].actions.find(x => x.name === command.action)
      assert.ok(offer?.hint && offer.icon, command.action)
      if (command.args.цель) assert.equal(offer.input.kind, 'entity')
    }
    const result = await game.table.dispatch(command)
    assert.ok(result.ok, result.message)
  }
  for (const command of enroll) await play(command)
  assert.deepEqual(live().turns.order, ['lev', 'ira'])
  const quick = actor => live().entities[actor].actions.filter(a => !a.panelOnly).map(a => a.name)
  assert.deepEqual(quick('ira'), ['Меч', 'ВтороеДыхание', 'Итог'])
  assert.deepEqual(quick('lev'), ['Пламя', 'Касание', 'Лечение', 'Итог'])
  assert.deepEqual(live().entities.lev.panels.map(tab => tab.id), ['watch', 'fight', 'sheet'])
  assert.equal(live().entities.ira.fields.хиты, 5)
  await play(flame)
  assert.equal(live().entities.lev.fields.исход, 'Враг спасся')
  await play(end('lev'))
  await play(sword)
  assert.equal(live().mode.id, 'Camp')
  assert.equal(live().entities.raider.fields.хиты, 0)
  for (const command of rest) await play(command)
  assert.equal(live().mode.id, 'Dawn')
  assert.equal(live().entities.ira.fields.хиты, 12)
  assert.equal(live().entities.ira.fields.итог, 'Дозор окончен. Затвор цел')
  assert.equal(live().entities.lev.actions.length, 0)
})

test('Соляной дозор · два владельца, два комплекта характеристик и сложность осмотра', () => {
  assert.deepEqual(decodeProject(encodeProject(project)), project)
  const w = watch(6)
  assert.equal(w.refuse(enroll[0], 'guest-lev'), 'CONTROL')
  w.refuse(enroll[2])
  w.play(act('ira', 'Оборона'))
  w.refuse(enroll[0])
  w.play(act('lev', 'Реакция'))
  const a = w.fields('ira'), b = w.fields('lev')
  for (const hero of [a, b]) {
    const scores = [hero.сила, hero.ловкость, hero.телосложение, hero.интеллект, hero.мудрость, hero.харизма]
    assert.deepEqual(scores.map(x => x - 1).sort((x, y) => x - y), [8, 10, 12, 13, 14, 15])
    assert.equal(hero.уровень, 1)
    assert.equal(hero.мастерство, 2)
  }
  assert.deepEqual([a.хиты, a.броня, a.атака, a.прибавка, a.внимание], [12, 19, 5, 3, 3])
  assert.deepEqual([b.хиты, b.броня, b.атака, b.порог, b.ячейки], [9, 18, 5, 13, 2])
  const difficulty = { kind: 'set', actor: 'gate', field: 'сложность', value: 10 }
  assert.equal(w.gm().parameters[0].field, 'сложность')
  w.refuse(difficulty, 'guest-ira')
  w.play(difficulty, 'gm')
  assert.deepEqual(totals(w.play(enroll[2])), [11])
  assert.equal(w.fields('gate').сольСпасена, true)
  w.refuse(enroll[2])
  w.play({ ...difficulty, value: 20 }, 'gm')
  assert.equal(w.fields('ira').сложность, 10)
  assert.equal(w.fields('gate').сольСпасена, true)

  const normal = watch(6)
  normal.open()
  const gate = normal.fields('gate')
  assert.deepEqual([gate.проверка, gate.сложность, gate.падение, gate.сольСпасена], [14, 15, 1, false])
  assert.equal(normal.fields('ira').хиты, 11)
  const tie = watch(13)
  tie.open()
  assert.equal(tie.fields('gate').проверка, 15)
  assert.equal(tie.fields('gate').падение, 0)
})

test('Соляной дозор · все шесть порядков, ничьи и ровно одна атака налётчика за круг', () => {
  const orders = new Set()
  for (const seed of [1, 2, 4, 5, 8, 10, 3, 22, 29, 60, 70]) {
    for (const first of seed === 70 ? ['ira', 'lev'] : ['ira']) {
      const w = watch(seed)
      const entry = w.open(first)
      const ids = ['ira', 'lev', 'raider']
      const scores = ids.map(id => w.fields(id).инициатива)
      assert.deepEqual(scores, dice(entry).slice(0, 3).map((roll, i) => roll.total + [2, 1, 1][i]))
      const order = [first, first === 'ira' ? 'lev' : 'ira', 'raider']
      order.sort((x, y) => scores[ids.indexOf(y)] - scores[ids.indexOf(x)])
      const players = order.filter(id => id !== 'raider')
      if (new Set(scores).size === 3) orders.add(order.join())
      if (seed === 70) assert.equal(w.current(), first)
      assert.deepEqual(w.gm().turns.order, players)
      const attacked = () => w.fields('raider').последнийРаунд
      assert.equal(attacked(), Number(order[0] === 'raider'))
      assert.equal(w.fields(players[0]).действие, 1)
      assert.equal(w.fields(players[1]).действие, 0)
      w.play(end(players[0]))
      assert.equal(attacked(), Number(order[2] !== 'raider'))
      assert.equal(w.current(), players[1])
      w.play(end(players[1]))
      assert.equal(attacked(), order[0] === 'raider' ? 2 : 1)
      assert.equal(w.fields('gate').раунд, 2)
      const attacks = w.gm().journal.flatMap(lines).filter(line => line.startsWith('Налётчик →'))
      assert.equal(attacks.length, attacked())
    }
  }
  assert.equal(orders.size, 6)
})

test('Соляной дозор · сохранение до инициативы и в бою, повторные проверки не расходуют бросок', () => {
  const w = watch(1)
  for (const command of enroll.slice(0, 3)) w.play(command)
  const copy = watch(null, w.archive())
  for (const command of [enroll[3], flame, end('lev'), sword, ...rest]) {
    if (command.kind === 'action') {
      const first = w.check(command)
      assert.ok(first.ok, first.message)
      assert.deepEqual(Object.keys(first).sort(), ['costs', 'ok'])
      assert.deepEqual(w.check(command), first)
    }
    const original = w.play(command)
    const repeated = copy.play(command)
    assert.deepEqual(dice(original), dice(repeated))
    assert.deepEqual(lines(original), lines(repeated))
    assert.deepEqual(w.save().world, copy.save().world)
    assert.deepEqual(w.gm().turns, copy.gm().turns)
    if (command === enroll[3]) {
      assert.deepEqual(totals(original), [1, 11, 20, 20, 6])
      assert.equal(w.fields('raider').урон, 7)
      assert.equal(w.refuse(sword), 'TURN')
      w.refuse(act('lev', 'Пламя', 'ira'))
      const fork = watch(null, w.archive())
      assert.deepEqual(fork.gm().turns, w.gm().turns)
      assert.deepEqual(fork.save().world, w.save().world)
      assert.deepEqual(totals(fork.play(wound)), [15, 20])
      assert.equal(fork.mode(), 'Camp')
      assert.equal(w.mode(), 'Fight')
    }
  }
  assert.equal(watch(null, w.archive()).mode(), 'Dawn')
})

test('Соляной дозор · спасбросок ровно по сложности и ниже, крит меча и обычное попадание ровно по КД', () => {
  const equal = watch(37)
  equal.open()
  assert.deepEqual(totals(equal.play(flame)), [12])
  assert.equal(equal.fields('lev').итого, 13)
  assert.equal(equal.fields('raider').хиты, 11)
  assert.equal(equal.fields('lev').ячейки, 2)
  equal.refuse(flame)
  equal.play(end('lev'))
  const hit = equal.play(sword)
  assert.deepEqual(dice(hit).map(x => x.dice), [[20], [6, 4]])
  assert.equal(equal.fields('ira').урон, 15)
  assert.equal(equal.mode(), 'Camp')

  const low = watch(24)
  low.open()
  assert.deepEqual(totals(low.play(sword)), [6])
  assert.equal(low.fields('ira').урон, 0)
  low.play(end('ira'))
  assert.deepEqual(totals(low.play(flame)), [10, 8])
  assert.equal(low.fields('lev').ячейки, 2)
  assert.equal(low.fields('raider').хиты, 3)
  low.play(end('lev'))
  assert.deepEqual(totals(low.play(sword)), [7, 1])
  assert.equal(low.fields('ira').итого, 12)
  assert.equal(low.fields('ira').урон, 6)
  assert.equal(low.mode(), 'Camp')
})

test('Соляной дозор · ячейка уходит и на промах, крит заклинания удваивает только кости', () => {
  const w = watch(23)
  w.open()
  w.play(end('ira'))
  assert.deepEqual(w.check(wound).costs, [
    { id: 'lev', field: 'действие', amount: 1 },
    { id: 'lev', field: 'ячейки', amount: 1 },
  ])
  assert.deepEqual(totals(w.play(wound)), [5])
  assert.equal(w.fields('lev').ячейки, 1)
  assert.equal(w.fields('raider').хиты, 11)
  w.refuse(wound)
  w.play(end('lev'))
  w.play(end('ira'))
  const [attack, damage] = dice(w.play(wound))
  assert.equal(attack.total, 20)
  assert.equal(damage.sides, 10)
  assert.deepEqual(damage.dice, [9, 1, 8, 3, 1, 10])
  assert.equal(w.fields('lev').урон, 32)
  assert.equal(w.fields('lev').ячейки, 0)
  w.refuse(cure)
  assert.equal(w.mode(), 'Camp')
})

test('Соляной дозор · два промаха, второе дыхание, сохранение короткого отдыха и ночлег', () => {
  const w = watch(6)
  w.open('ira', 'Оборона', 'Реакция')
  assert.deepEqual(totals(w.play(wind)), [1])
  const healed = w.fields('ira')
  assert.deepEqual([healed.лечение, healed.хиты, healed.бонус, healed.действие], [2, 12, 0, 1])
  assert.deepEqual(totals(w.play(sword)), [1])
  assert.equal(w.fields('ira').урон, 0)
  w.play(end('ira'))
  assert.equal(w.fields('ira').хиты, 5)
  assert.deepEqual(totals(w.play(wound)), [5])
  w.play(end('lev'))
  w.refuse(wind)
  assert.deepEqual(totals(w.play(sword)), [19, 4])
  assert.equal(w.fields('ira').урон, 7)
  w.play(end('ira'))
  assert.deepEqual(totals(w.play(wound)), [2])
  assert.equal(w.fields('lev').ячейки, 0)
  w.play(end('lev'))
  w.play(sword)
  assert.equal(w.mode(), 'Camp')
  assert.equal(w.fields('ira').дыхание, 0)
  w.refuse(rest[2])
  w.play(rest[0])
  w.refuse(rest[0])
  assert.equal(w.fields('ira').кость, 1)
  const again = watch(null, w.archive())
  const [die] = dice(w.play(rest[1]))
  assert.deepEqual(dice(again.play(rest[1])), [die])
  assert.equal(die.sides, 10)
  assert.equal(w.fields('ira').хиты, Math.min(12, 5 + die.total + 2))
  assert.equal(w.fields('ira').дыхание, 1)
  assert.equal(w.fields('ira').кость, 0)
  assert.equal(w.fields('lev').ячейки, 0)
  w.play(rest[2])
  assert.equal(w.fields('ira').хиты, 12)
  assert.equal(w.fields('ira').кость, 1)
  assert.equal(w.fields('lev').ячейки, 2)
  w.refuse(rest[2])
})

test('Соляной дозор · поднять напарника касанием, встать в свой ход и победить', () => {
  const w = watch(10)
  w.open()
  assert.deepEqual(totals(w.play(wound)), [9, 5])
  w.play(end('lev'))
  const resumed = watch(null, w.archive())
  const counter = w.play(end('ira'))
  assert.deepEqual(totals(counter), [20, 7])
  assert.deepEqual(dice(resumed.play(end('ira'))), dice(counter))
  assert.deepEqual(resumed.save().world, w.save().world)
  assert.deepEqual(resumed.gm().turns, w.gm().turns)
  assert.equal(w.fields('ira').хиты, 0)
  assert.ok(w.fields('ira').лежит && !w.fields('ira').погиб)
  assert.deepEqual(totals(w.play(cure)), [4])
  assert.equal(w.fields('ira').хиты, 10)
  assert.equal(w.fields('lev').ячейки, 0)
  assert.ok(w.fields('ira').лежит)
  const start = w.play(end('lev'))
  assert.equal(w.fields('ira').лежит, false)
  assert.ok(lines(start).some(line => line.includes('встаёт')))
  w.play(sword)
  assert.equal(w.mode(), 'Camp')
  w.refuse(cure)
  for (const command of rest) w.play(command)
  assert.equal(w.mode(), 'Dawn')
})

test('Соляной дозор · герой без сознания пропускает ход, после победы можно подождать', () => {
  const w = watch(70)
  w.open()
  for (const command of [sword, end('ira'), flame, end('lev')]) w.play(command)
  assert.equal(w.current(), 'ira')
  assert.equal(w.fields('ira').хиты, 0)
  assert.equal(w.fields('ira').действие, 0)
  w.refuse(wind)
  w.refuse(sword)
  assert.deepEqual(dice(w.play(end('ira'))), [])
  w.play(flame)
  assert.equal(w.mode(), 'Camp')
  w.refuse(rest[1])
  const [wait] = dice(w.play(act('lev', 'Переждать')))
  assert.equal(wait.sides, 4)
  assert.equal(w.fields('ira').ждали, wait.total)
  assert.equal(w.fields('ira').хиты, 1)
  for (const command of rest) w.play(command)
  assert.equal(w.fields('ira').хиты, 12)
})

test('Соляной дозор · поражение, если оба выбыли, без новых атак и наград', () => {
  const w = watch(70)
  w.open()
  w.refuse(act('ira', 'Итог'))
  w.play(end('ira'))
  const stun = w.play(end('lev'))
  assert.match(lines(stun).join(' '), /спасброски от смерти не нужны/)
  assert.equal(w.fields('ira').хиты, 0)
  w.play(end('ira'))
  w.play(end('lev'))
  assert.equal(w.fields('raider').цельУдара, 'Мирон')
  assert.equal(w.fields('ira').погиб, false)
  assert.equal(w.fields('lev').погиб, false)
  assert.equal(w.fields('gate').поражение, true)
  assert.equal(w.fields('gate').победа, false)
  assert.match(w.view('ira').entities.ira.fields.итог, /забрал соль/)
  w.refuse(sword)
  w.refuse(rest[2])
  const stopped = w.fields('raider')
  for (let i = 0; i < 2; i++) assert.deepEqual(dice(w.play(end(w.current()))), [])
  assert.deepEqual(w.fields('raider'), stopped)
  assert.deepEqual(dice(w.play(act(w.current(), 'Итог'))), [])
  assert.equal(w.mode(), 'Lost')
  assert.equal(w.current(), null)
  w.refuse(end('ira'))
  assert.equal(watch(null, w.archive()).mode(), 'Lost')
})

test('Соляной дозор · при остатке урона в полный максимум герой погибает сразу', () => {
  // Отдельная проверка предела. Оба героя пропускают ходы, броски идут как в обычной партии.
  const w = watch(35)
  w.open('ira', 'Дуэль', 'Реакция')
  for (let i = 0; i < 27; i++) w.play(end(w.current()))
  const before = w.fields('lev')
  assert.deepEqual([before.хиты, before.предел], [1, 9])
  const last = w.play(end(w.current()))
  assert.deepEqual(totals(last), [20, 9])
  assert.equal(w.fields('raider').урон, 10)
  assert.ok(w.fields('lev').погиб)
  assert.match(lines(last).join(' '), /мгновенная смерть/)
  w.play(act(w.current(), 'Итог'))
  assert.equal(w.mode(), 'Lost')
})

test('Соляной дозор · преимущество до подъёма, лечение себя и разные кости хитов', () => {
  // Налётчик стоит в очереди между Мироном и Радой. Она уже в сознании, но ещё не встала.
  const prone = watch(8)
  prone.open('ira', 'Дуэль', 'Реакция')
  for (let i = 0; i < 20; i++) prone.play(end(prone.current()))
  prone.play(cure)
  assert.equal(prone.fields('ira').лежит, true)
  assert.deepEqual(totals(prone.play(end('lev'))), [1, 12])
  assert.equal(prone.fields('raider').итого, 15)
  assert.equal(prone.fields('ira').лежит, false)

  const w = watch(4)
  w.open('ira', 'Дуэль', 'Реакция')
  for (let i = 0; i < 13; i++) w.play(end(w.current()))
  assert.equal(w.fields('lev').хиты, 2)
  const copy = watch(null, w.archive())
  copy.play(act('lev', 'Лечение', 'lev'))
  assert.equal(copy.fields('lev').хиты, 9)
  w.play(wound)
  w.play(act('lev', 'Переждать'))
  w.play(act('ira', 'Кость'))
  const rolls = dice(w.play(act('lev', 'Кость')))
  assert.deepEqual(rolls.map(x => x.sides), [10, 8])
  assert.equal(w.fields('ira').отдых, rolls[0].total + 2)
  assert.equal(w.fields('lev').отдых, rolls[1].total + 1)
  assert.equal(w.fields('lev').ячейки, 1)
  w.play(rest[2])
  assert.equal(w.fields('lev').кость, 1)
  assert.equal(w.fields('lev').ячейки, 2)
})

test('Соляной дозор · два гостя TLS играют разными героями, лечение до привала', async t => {
  const gm = gameController(), ira = gameController(), lev = gameController()
  const guests = { ira, lev }
  t.after(async () => {
    await Promise.all([ira.close(), lev.close()])
    await gm.close()
  })
  gm.play(project, { seed: 1 })
  const password = randomUUID()
  const { endpoint } = await gm.table.host({ host: '127.0.0.1', port: 0, name: 'Ведущий', password })
  const view = game => game.table.status().view
  const send = async (game, command) => {
    const result = await game.table.dispatch(command)
    assert.ok(result.ok, result.message)
    const limit = Date.now() + 10000
    while (Object.values(guests).some(g => view(g).revision !== view(gm).revision)) {
      if (Date.now() >= limit) assert.fail('Изменение не дошло до обоих игроков')
      await pause(10)
    }
  }
  await ira.table.join({ ...endpoint, name: 'Рада', password })
  await lev.table.join({ ...endpoint, name: 'Мирон', password })
  for (const [actor, guest] of Object.entries(guests)) {
    await send(gm, { kind: 'assign', actor, player: guest.table.status().me })
    assert.deepEqual(Object.keys(view(guest).entities).filter(id => view(guest).entities[id].assigned), [actor])
  }
  for (const command of [...enroll, flame, end('lev'), sword, cure]) await send(guests[command.actor], command)
  for (const guest of [ira, lev]) {
    const state = view(guest)
    assert.equal(state.mode.id, 'Camp')
    assert.equal(state.entities.ira.fields.хиты, 12)
    assert.equal(state.entities.lev.fields.ячейки, 1)
    assert.equal(state.entities.lev.fields.лечение, 10)
    assert.equal(state.entities.lev.fields.действие, 0)
  }
  await send(ira, act('ira', 'Час'))
  await send(lev, act('lev', 'Час'))
  assert.equal(view(ira).entities.lev.fields.ячейки, 1)
  await send(lev, rest[2])
  assert.equal(view(ira).mode.id, 'Dawn')
  assert.equal(view(lev).entities.lev.fields.ячейки, 2)
})
