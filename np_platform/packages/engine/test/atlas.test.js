import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { table } from '../qa/table.js'
import { ship } from '../qa/atlas.js'
import { guests } from '../qa/guests.js'

const set = (actor, field, value) => ({ kind: 'set', actor, field, value })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const choose = id => set('station', 'место', id)
const act = (action, args = {}, actor = 'ira') => ({ kind: 'action', actor, action, args })
const target = цель => act('Метка', { цель })
const go = (x, y) => ({ ...act('Шаг', { x, y }), kind: 'route' })

test('Переход всей группы меняет доступные цели, настил и оформление. Инвентарь и время общие', () => {
  const t = table()
  t.send(assign('ira', 'a'))
  t.send(assign('lev', 'b'))
  const home = t.view()
  assert.deepEqual(home.map.board, { id: 'deck', label: t.build.name })
  assert.equal(home.map.tiles[2].length, 13)
  assert.ok(home.entities.panel.position)
  assert.equal(home.entities.key.fields.owner, 'ira')
  assert.equal(t.view('b').entities.key, undefined)
  assert.equal(t.view('gm').entities.crate.position, undefined)
  assert.doesNotMatch(JSON.stringify(home), /"hold"|"pier"|Нижний трюм|Причал|crate|tunnel|настил|ещёСетка|ящик|Закрытый отсек/)
  assert.deepEqual(t.check(target('crate')), t.check(target('unknown')))
  t.deny(target('crate'), 'a')
  t.send(target('panel'), 'a')
  assert.equal(t.view().journal.length, 1)
  t.send({ kind: 'time', amount: 5 })
  const cmd = t.request(act('Спуск'))
  const down = t.session.dispatch('a', cmd)
  assert.equal(down.ok, true)
  const hold = down.view
  assert.deepEqual(hold.map.board, { id: 'hold', label: 'Нижний трюм' })
  assert.deepEqual(hold.map.board, t.view('b').map.board)
  assert.deepEqual(hold.map.board, t.view('gm').map.board)
  assert.equal(hold.map.landscape.rows[2], 'DDDD   ')
  assert.deepEqual(hold.map.tiles[2], [2, 2, 2, 2, null, null, null])
  assert.equal(hold.map.tiles.length, 5)
  assert.equal(hold.time, 5)
  assert.equal(hold.entities.station.fields.время, 2)
  assert.equal(hold.entities.ira.fields.сигналы, 1)
  assert.equal(hold.entities.key.fields.owner, 'ira')
  assert.equal(t.view('b').entities.key, undefined)
  assert.equal(hold.entities.panel, undefined)
  assert.equal(hold.entities.station.fields.координата, undefined)
  assert.equal(t.view('gm').entities.panel.position, undefined)
  assert.deepEqual(hold.entities.crate.position, { x: 2, y: 3 })
  assert.deepEqual(t.view('b').entities.lev.position, { x: 5, y: 2 })
  assert.deepEqual(hold.journal, [])
  assert.doesNotMatch(JSON.stringify(hold), /"panel"|Щит маяка|под лестницей|настил|ещёСетка|"пол"|witnesses|boardExplored|receipts/i)
  assert.equal(t.check(target('panel')).ok, false)
  assert.equal(t.check(target('crate')).ok, true)
  t.send(target('crate'), 'a')
  assert.deepEqual(t.view().journal.map(row => row.action), ['Метка'])
  const back = t.send(act('Подъём'), 'a')
  assert.equal(back.map.board.id, 'deck')
  assert.deepEqual(back.entities.ira.position, { x: 9, y: 2 })
  assert.equal(back.entities.ira.fields.сигналы, 2)
  assert.equal(back.entities.crate, undefined)
  assert.equal(back.entities.panel, undefined)
  assert.equal(back.map.fog.rows[2], '1111000222220')
  const duplicate = t.session.dispatch('a', cmd)
  assert.equal(duplicate.duplicate, true)
  assert.deepEqual(duplicate.view, back)
  assert.equal(t.check(target('crate')).ok, false)
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'deck')
  assert.equal(t.view().entities.ira, undefined)
  t.send(assign('ira', 'a'))
  assert.deepEqual(t.view().map, back.map)
  assert.equal(t.view().entities.key.fields.owner, 'ira')
})

test('Открытая статическая доска не выдаёт матрицы, фигуры и записи с других карт', () => {
  const t = table()
  t.send(assign('ira', 'a'))
  t.send(target('panel'), 'a')
  t.send(choose('pier'))
  const pier = t.view()
  assert.equal(pier.map.board.label, 'Причал')
  assert.equal(pier.map.fog, undefined)
  assert.equal(pier.map.landscape, undefined)
  assert.deepEqual(pier.map.tiles, Array.from({ length: 5 }, () => Array(9).fill(3)))
  assert.deepEqual(pier.journal, [])
  assert.doesNotMatch(JSON.stringify(pier), /"hold"|Нижний трюм|crate|tunnel|настил|ещёСетка|ящик|архив|"panel"|координата/)
  assert.deepEqual(t.check(target('panel')), t.check(target('missing')))
  assert.equal(t.check(act('Сигнал', { x: 8, y: 4 })).ok, true)
  assert.equal(t.check(act('Сигнал', { x: 9, y: 4 })).ok, false)
  t.send(go(2, 3), 'a')
  t.deny(choose('deck'))
  t.deny(choose('hold'))
  t.deny({ kind: 'place', actor: 'crate', x: 2, y: 1 })
  t.send({ kind: 'place', actor: 'ira', x: 2, y: 2 })
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'pier')
  t.send(assign('ira', 'a'))
  t.send(choose('hold'))
  assert.equal(t.view().map.fog.rows[2], '2222200')
  t.send(choose('deck'))
  assert.equal(t.view().map.fog.rows[2], '2222200000000')
  assert.deepEqual(t.view().journal.map(e => e.action), ['Метка'])
  assert.deepEqual(Object.keys(t.save().boardExplored).sort(), ['deck', 'hold'])
  assert.equal(t.save().explored, undefined)
})

test('Сохранение на другой карте не обновляет цену из будущего. Разведка передаётся по отдельным фигурам', () => {
  const t = table()
  t.send(assign('ira', 'a'))
  t.send(assign('lev', 'b'))
  t.send(act('Спуск'), 'a')
  const seen = t.view().map
  t.reopen()
  assert.equal(t.view().map.board.id, 'hold')
  assert.equal(t.view().map.tiles[2][1], null)
  t.send(assign('ira', 'a'))
  assert.deepEqual(t.view().map, seen)
  const tiles = structuredClone(t.build.script.entities.station.fields.настил)
  tiles[2][1] = 9
  t.send(set('station', 'настил', tiles))
  assert.ok(t.save().boardExplored.deck.ira.some(run => run[2] === 1))
  assert.ok(t.save().boardExplored.hold.ira.every(run => run[2] === null))
  t.reopen()
  t.send(assign('ira', 'new'))
  assert.deepEqual(t.view('new').map, seen)
  assert.ok(t.view().map.fog.rows.every(row => /^0+$/.test(row)))
  const back = t.send(act('Подъём'), 'new')
  assert.equal(back.map.fog.rows[2][1], '1')
  assert.equal(back.map.tiles[2][1], 1)
  assert.equal(t.view('gm').map.tiles[2][1], 9)
  assert.equal(back.map.fog.rows[2][5], '0')
  t.reopen()
  t.send(assign('ira', 'new'))
  assert.equal(t.view('new').map.tiles[2][1], 1)
  t.send({ kind: 'place', actor: 'ira', x: 2, y: 2 })
  assert.equal(t.view('new').map.tiles[2][1], 9)
  t.deny(choose('hold')) // Лев всё ещё за границей трюма
})

test('Зоны с индексом 0 принадлежат разным доскам. Состав и инициатива выживают после перехода и загрузки', () => {
  const t = table()
  t.send(assign('ira', 'a'))
  t.send(assign('lev', 'a'))
  t.send(act('Спуск'), 'a')
  const preview = t.check(go(4, 2))
  assert.deepEqual(preview.path, [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }])
  const fight = t.send(go(4, 2), 'a')
  assert.equal(fight.mode.id, 'Fight')
  assert.deepEqual(fight.turns.order, ['lev', 'ira'])
  assert.equal(fight.turns.current, 'lev')
  const history = t.save().journal.at(-1)
  assert.equal(history.board, 'hold')
  assert.equal(history.motion.zone, 0)
  assert.deepEqual(history.initiative, [2, 5])
  assert.doesNotMatch(JSON.stringify(fight.journal), /initiative|motion|witnesses|board|receipts/)
  t.send(set('ira', 'подготовка', 8))
  t.send({ kind: 'time', amount: 4 })
  t.reopen()
  assert.deepEqual(t.view('gm').turns, fight.turns)
  t.send(assign('ira', 'a'))
  t.send(assign('lev', 'a'))
  t.send({ kind: 'endTurn', actor: 'lev' }, 'a')
  const back = t.send(act('Подъём'), 'a')
  assert.equal(back.mode.id, 'Fight')
  assert.equal(back.turns.current, 'ira')
  assert.equal(back.time, 4)
  assert.equal(back.entities.station.fields.время, 2)
  t.send({ kind: 'mode', mode: 'Travel' })
  t.send({ kind: 'place', actor: 'ira', x: 3, y: 1 })
  const second = t.send(go(4, 1), 'a')
  assert.deepEqual(second.turns.participants, ['ira'])
  assert.equal(t.save().journal.at(-1).motion.zone, 0)
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'deck')
  assert.deepEqual(t.view('gm').turns, second.turns)
  assert.equal(t.view('gm').entities.station.fields.время, 2)
})

test('Откат при неизвестном переходе, наложении фигур и неудачном ручном выборе', () => {
  const t = table()
  t.send(assign('ira', 'a'))
  const initial = t.save()
  const collision = t.deny(act('Авария'), 'a')
  assert.equal(collision.code, 'RULE')
  assert.deepEqual(t.deny(act('Сбой'), 'a'), collision)
  assert.equal(t.deny(act('Сбой')).code, 'ATLAS')
  assert.equal(t.deny(choose('unknown')).code, 'ATLAS')
  t.deny(choose('hold'), 'a')
  assert.deepEqual(t.save(), initial)
  t.send({ kind: 'place', actor: 'ira', x: 8, y: 2 })
  t.deny(choose('hold'))
  t.send(choose('pier'))
  assert.equal(t.view('a').map.board.id, 'pier')
  t.send(choose('deck'))
  assert.equal(t.view('a').map.board.id, 'deck')
  t.send(act('Спуск'), 'a')
  assert.equal(t.view('a').map.board.id, 'hold')
})

test('Смена доски внутри шага, подготовки или начала боя отменяет маршрут и его разведку', () => {
  for (const stage of ['step', 'prepare', 'turn']) {
    const source = ship()
    const { scene, entities } = source.campaign
    entities.lev.fields.x = 5
    const hero = source.rules.types.Техник
    const change = "self.станция.место = 'hold'"
    if (stage === 'step') hero.actions.Шаг.do.push("self.станция.место = x == 3 ? 'hold' : 'deck'")
    if (stage === 'prepare') {
      hero.triggers.Отплыть = { event: 'уход', do: [change] }
      scene.modes.Travel.stepStart = 'уход'
    }
    if (stage === 'turn') {
      scene.zones[0].cells = [{ x: 3, y: 2 }]
      hero.triggers.Начало.do.push(change)
    }
    const t = table(source)
    t.send(assign('ira', 'a'))
    t.send(set('ira', 'силы', 4))
    const saved = t.save()
    assert.equal(t.check(go(3, 2)).code, 'RULE', stage)
    const gm = t.check(go(3, 2), 'gm')
    assert.equal(gm.code, 'ATLAS', stage)
    assert.match(gm.message, /отдельное действие/)
    assert.equal(t.deny(go(3, 2), 'a').code, 'RULE')
    assert.equal(t.deny(go(3, 2)).code, 'ATLAS')
    assert.deepEqual(t.save(), saved)
    if (stage === 'prepare') {
      assert.equal(t.check({ kind: 'cells', actor: 'ira', action: 'Шаг' }).code, 'RULE')
    } else {
      t.send({ kind: 'place', actor: 'ira', x: 2, y: 2 })
      assert.equal(t.deny(act('Шаг', { x: 3, y: 2 })).code, 'ATLAS')
    }
    t.send(act('Спуск'), 'a')
    assert.equal(t.view().map.board.id, 'hold')
  }
})

test('Время может перевести всю группу вместе с остальными эффектами, ошибочный рейс откатывает часы', () => {
  const source = ship()
  const { scene } = source.campaign
  const { triggers } = source.rules.types.Станция
  scene.timers.push({ id: 'station', event: 'рейс', every: 4 })
  triggers.Рейс = { event: 'рейс', do: ["self.место = self.место == 'deck' ? 'pier' : 'absent'"] }
  const t = table(source)
  t.send(assign('ira', 'a'))
  t.deny({ kind: 'time', amount: 8 })
  assert.equal(t.view().time, 0)
  const port = t.send({ kind: 'time', amount: 4 })
  assert.equal(port.map.board.id, 'pier')
  assert.equal(port.entities.station.fields.время, 2)
  assert.equal(t.view().map.fog, undefined)
  assert.deepEqual(t.view().journal, [])
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'pier')
  assert.equal(t.view().entities.station.fields.время, 2)
  t.deny({ kind: 'time', amount: 4 })
  assert.equal(t.view().time, 4)
})

test('Некорректная доска, история перехода или память другой ревизии не подменяют активную сессию', () => {
  const t = table()
  t.send(assign('ira', 'a'))
  t.send(act('Спуск'), 'a')
  t.send(go(2, 2), 'a')
  const before = t.view()
  for (const breakIt of [
    s => { s.board = 'deck' },
    s => { s.initialBoard = 'hold' },
    s => { delete s.journal[1].board },
    s => { s.journal[2].board = 'deck' },
    s => { s.journal[1].receipts[0].changes.find(c => c.field === 'место').after = 'deck' },
    s => { s.world.entities.station.fields.место = 'deck' },
    s => { s.explored = s.boardExplored.deck },
    s => { delete s.boardExplored.hold },
    s => { s.boardExplored.pier = {} },
    s => { s.boardExplored.hold.ira[0][3] = 1 },
    s => { s.boardExplored.deck.ira[0][3] = 2 },
    s => { s.boardExplored.deck.crate = s.boardExplored.deck.ira },
  ]) {
    const broken = t.save()
    breakIt(broken)
    assert.throws(() => t.session.restore(broken))
    assert.deepEqual(t.view(), before)
  }
  const intact = t.save()
  const gm = t.session.restore(intact)
  assert.equal(gm.map.board.id, 'hold')
  assert.deepEqual(gm.pending, ['ira'])
  t.send(assign('ira', 'a'))
  assert.deepEqual(t.view().map, before.map)
})

test('Два гостя TLS синхронно меняют доску. Старый запрос, портрет и прежняя история закрыты', async t => {
  const source = ship()
  const { ui } = source.campaign
  for (const [id, key] of [['panel', 'up'], ['crate', 'down']]) {
    ui.entities[id].portrait = key
    source.assets[key] = {
      name: key + '.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
    }
  }
  const build = buildProject(source)
  const { gm, a, b, one, two, send } = await guests(t, build)
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  await send(a, target('panel'))
  assert.deepEqual(Object.keys(a.status().portraits), ['up'])
  assert.deepEqual(Object.keys(b.status().portraits), ['up'])
  const old = { ...target('panel'), requestId: 'old', revision: a.status().view.revision }
  await send(a, act('Спуск'))
  for (const guest of [a, b]) {
    const { view } = guest.status()
    assert.deepEqual(view.map.board, { id: 'hold', label: 'Нижний трюм' })
    assert.deepEqual(view.journal, [])
    assert.doesNotMatch(JSON.stringify(view), /"panel"|Щит маяка|Причал|настил|ещёСетка|"пол"|receipts|boardExplored/)
  }
  assert.deepEqual(Object.keys(a.status().portraits), ['down'])
  assert.deepEqual(b.status().portraits, {})
  assert.equal((await a.dispatch(old)).code, 'STALE')
  assert.equal((await a.check(target('panel'))).code, 'RULE')
  assert.equal((await a.dispatch(target('panel'))).code, 'RULE')
  assert.equal((await b.check(act('Метка', { цель: 'crate' }, 'lev'))).code, 'RULE')
  await send(a, target('crate'))
  assert.equal(a.status().view.journal.length, 1)
  assert.deepEqual(b.status().view.journal, [])
  const snapshot = decodeSave(encodeSave(build, gm.save()), build)
  const restored = await guests(t, build, { state: snapshot })
  assert.equal(restored.one.view.map.board.id, 'hold')
  assert.deepEqual(restored.one.view.roster, [])
  assert.deepEqual(restored.a.status().portraits, {})
  await restored.send(restored.gm, assign('ira', restored.one.me))
  assert.deepEqual(restored.a.status().view.map, a.status().view.map)
  assert.deepEqual(Object.keys(restored.a.status().portraits), ['down'])
  await restored.send(restored.a, act('Подъём'))
  assert.equal(restored.b.status().view.map.board.id, 'deck')
  assert.equal(restored.a.status().view.map.fog.rows[2], '1111000222220')
  assert.deepEqual(restored.a.status().portraits, {})
  assert.equal(restored.a.status().view.entities.crate, undefined)
  assert.equal(restored.a.status().view.entities.key.fields.owner, 'ira')
})

test('Первое событие хода выбирает карту один раз. В трюме без памяти не остаётся разведки', () => {
  const source = ship()
  const { scene } = source.campaign
  scene.mode = 'Fight'
  scene.atlas.boards.hold.map.fog.memory = false
  delete scene.map.fog
  const hero = source.rules.types.Техник
  hero.triggers.Начало.do.push("self.станция.место = 'hold'", 'self.станция.время += 1')
  const t = table(source)
  assert.equal(t.save().initialBoard, 'hold')
  assert.equal(t.view('gm').turns.current, 'lev')
  assert.equal(t.view().entities.station.fields.время, 1)
  t.send(assign('ira', 'a'))
  assert.equal(t.view().map.board.id, 'hold')
  assert.equal(t.view().map.fog.rows[2], '2222000')
  t.send({ kind: 'place', actor: 'ira', x: 5, y: 2 })
  assert.equal(t.view().map.fog.rows[2], '0002222')
  t.send(choose('deck'))
  assert.ok(t.view().entities.panel)
  assert.equal(t.view().entities.crate, undefined)
  assert.equal(t.view().entities.station.fields.настил, undefined)
  assert.deepEqual(t.save().boardExplored, {})
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'deck')
  assert.equal(t.view().entities.station.fields.время, 1)
  t.send(assign('ira', 'a'))
  t.send(choose('hold'))
  assert.equal(t.view().map.fog.rows[2], '0002222')
  assert.equal(t.view().entities.panel, undefined)
  assert.deepEqual(t.save().boardExplored, {})
})

test('Правка настила в отсутствие группы сохраняет форму. На входе проверяются новые преграды', () => {
  const source = ship()
  const { пол } = source.campaign.entities.tunnel.fields
  const t = table(source)
  t.send(assign('ira', 'a'))
  t.deny(set('tunnel', 'пол', [[1, 1]]))
  const blocked = structuredClone(пол)
  blocked[2][1] = 0
  t.send(set('tunnel', 'пол', blocked))
  t.reopen()
  t.send(assign('ira', 'a'))
  assert.equal(t.deny(act('Спуск'), 'a').code, 'RULE')
  assert.equal(t.deny(choose('hold')).code, 'MAP')
  assert.equal(t.view().map.board.id, 'deck')
  t.send(set('tunnel', 'пол', пол))
  assert.equal(t.send(act('Спуск'), 'a').map.board.id, 'hold')
})

test('У отдельной группы на другой доске отсутствуют права на действие и чужую вещь до перехода', () => {
  const source = ship()
  const { scene } = source.campaign
  scene.map.pieces = scene.map.pieces.filter(id => id !== 'lev')
  source.campaign.entities.key.relations.owner = 'lev'
  const t = table(source)
  t.send(assign('ira', 'a'))
  t.send(assign('lev', 'b'))
  assert.equal(t.view('b').entities.lev, undefined)
  assert.equal(t.view('b').entities.key, undefined)
  assert.equal(t.view('gm').entities.lev.position, undefined)
  assert.deepEqual(t.view('b').roster, [])
  const use = act('Сигнал', { x: 1, y: 2 }, 'lev')
  assert.equal(t.check(use, 'b').code, 'CONTROL')
  assert.equal(t.deny(use, 'b').code, 'CONTROL')
  t.send(act('Спуск'), 'a')
  assert.equal(t.view('b').entities.lev.assigned, true)
  assert.equal(t.view('b').entities.key.fields.owner, 'lev')
  t.send(act('Сигнал', { x: 5, y: 2 }, 'lev'), 'b')
  t.send(act('Подъём'), 'a')
  assert.equal(t.view('b').entities.lev, undefined)
  assert.equal(t.view('b').entities.key, undefined)
  assert.deepEqual(t.view('b').journal, [])
  t.reopen()
  t.send(assign('lev', 'b'))
  assert.deepEqual(t.view('b').roster, [])
})
