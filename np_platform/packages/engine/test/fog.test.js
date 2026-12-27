import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { expedition } from '../qa/expedition.js'

const walk = (x, y, kind = 'action', actor = 'ira') => ({ kind, actor, action: 'Шаг', args: { x, y } })
const route = (x, y) => walk(x, y, 'route')
const signal = (x, y, actor = 'ira') => ({ ...walk(x, y, 'action', actor), action: 'Сигнал' })
const target = цель => ({ kind: 'action', actor: 'ira', action: 'Метка', args: { цель } })
const hints = (action, cells) => ({ kind: 'cells', actor: 'ira', action, ...(cells && { cells }) })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const place = (actor, x, y) => ({ kind: 'place', actor, x, y })
const hide = (actor, hidden) => ({ kind: 'hide', actor, hidden })
const set = (actor, field, value) => ({ kind: 'set', actor, field, value })

function table(source = expedition()) {
  const build = buildProject(source)
  let game = createSession(build, { seed: 175 })
  const view = (user = 'p') => game.view(user)
  const save = () => game.save()
  function reload(state = save()) {
    game = createSession(build, { state: decodeSave(encodeSave(build, state), build) })
  }
  function cmd(body, who = 'p') {
    const { sessionId, revision } = view(who)
    return { sessionId, revision, requestId: revision + 1, ...body }
  }
  const check = (body, who = 'p') => game.check(who, cmd(body, who))
  function send(body, who = 'gm') {
    const result = game.dispatch(who, cmd(body, who))
    assert.equal(result.ok, true, result.message)
    return result.view
  }
  function deny(body, who = 'p', code) {
    const before = save()
    const result = game.dispatch(who, cmd(body, who))
    assert.equal(result.ok, false)
    if (code) assert.equal(result.code, code)
    assert.deepEqual(result.view, view(who))
    assert.deepEqual(save(), before)
    return result
  }
  return { build, view, save, reload, cmd, check, send, deny, get game() { return game } }
}

function blank(view) {
  assert.ok(view.map.fog.rows.every(row => /^0+$/.test(row)))
  assert.ok(view.map.tiles.every(row => row.every(value => value === null)))
  if (view.map.landscape) {
    assert.ok(view.map.landscape.rows.every(row => /^ +$/.test(row)))
    assert.deepEqual(view.map.landscape.legend, {})
  }
  assert.deepEqual(view.roster, [])
  assert.deepEqual(view.turns.participants, [])
  assert.deepEqual(view.turns.order, [])
  assert.equal(view.turns.current, null)
  assert.deepEqual(view.journal, [])
}

test('Слои независимы, у ведущего полная карта, гостю без фигур нечего показывать', () => {
  const source = expedition()
  const t = table(source)
  const gm = t.view('gm')
  assert.deepEqual(gm.map.landscape, source.campaign.scene.map.landscape)
  assert.equal(gm.map.fog, undefined)
  assert.deepEqual(gm.map.tiles, source.campaign.entities.station.fields.настил)
  assert.equal(gm.entities.station.fields.копия, 'Под лестницей запасная линза')
  blank(t.view())
  assert.doesNotMatch(JSON.stringify(t.view()), /"ira"|"lev"|"panel"|настил|подсказка|координата|архив|тайник|смотритель/i)
  t.send(assign('ira', 'p'))
  const player = t.view()
  assert.equal(player.map.fog.rows[2], '2222000000000')
  assert.deepEqual(player.map.tiles[2], [1, 1, 1, 1, ...Array(9).fill(null)])
  assert.equal(player.map.landscape.rows[2], 'gggg         ')
  assert.deepEqual(Object.keys(player.map.landscape.legend), ['g'])
  assert.deepEqual(player.entities.station.fields, {})
  assert.deepEqual(player.entities.station.fieldInfo, {})
  assert.equal(player.entities.ira.fields.обзор, null)
  assert.doesNotMatch(JSON.stringify(player), /"lev"|"panel"|настил|подсказка|координата|запаснаяСсылка|архив|тайник|смотритель/i)
  player.map.tiles[2][1] = 45
  player.map.fog.rows[2] = '2'.repeat(13)
  player.map.landscape.legend.g.label = 'Подмена'
  assert.equal(t.view().map.tiles[2][1], 1)
  assert.equal(t.view().map.fog.rows[2], '2222000000000')
  assert.equal(t.view().map.landscape.legend.g.label, 'Трава')

  const simple = expedition()
  delete simple.campaign.scene.map.landscape
  const plain = table(simple)
  blank(plain.view())
  assert.equal(plain.view().map.landscape, undefined)
  const clear = expedition()
  delete clear.campaign.scene.map.fog
  const all = table(clear)
  assert.deepEqual(all.view().map, all.view('gm').map)
  assert.ok(all.view().entities.panel)
  assert.deepEqual(all.view().entities.station.fields.настил, all.view().map.tiles)
  assert.equal(Object.hasOwn(all.save(), 'explored'), false)
})

test('Отдельные копии оформления и плоского настила не обходят маску даже при изменении цен', () => {
  const source = expedition()
  const { map } = source.campaign.scene
  const { настил } = source.campaign.entities.station.fields
  const fields = source.rules.types.Станция.fields
  fields.местность = { type: 'List<String>', default: map.landscape.rows }
  fields.архивЦен = { type: 'List<Number>', default: настил.flat() }
  fields.сообщения = { type: 'List<String>', default: ['Проверьте связь'] }
  fields.награды = { type: 'List<Number>', default: [7, 9] }
  const t = table(source)
  const filtered = () => {
    const area = t.view().entities.station
    assert.deepEqual(area.fields, { сообщения: ['Проверьте связь'], награды: [7, 9] })
    assert.equal(area.fieldInfo.местность, undefined)
    assert.equal(area.fieldInfo.архивЦен, undefined)
  }
  filtered()
  t.send(assign('ira', 'p'))
  filtered()
  const newGrid = structuredClone(настил)
  newGrid[3][11] = 9
  t.send(set('station', 'настил', newGrid))
  filtered()
  assert.deepEqual(t.view('gm').entities.station.fields.местность, map.landscape.rows)
  assert.deepEqual(t.view('gm').entities.station.fields.архивЦен, настил.flat())
  delete map.fog
  assert.deepEqual(table(source).view().entities.station.fields.местность, map.landscape.rows)
})

test('Одна видимость на подтверждённые фигуры, сохранение памяти каждой при отзыве и передаче', () => {
  const t = table()
  t.send(assign('ira', 'p'))
  t.send(assign('lev', 'p'))
  assert.equal(t.view().map.fog.rows[2], '2222000002222')
  assert.ok(t.view().entities.panel)
  assert.equal(t.view().entities.station.fields.координата, 11)
  assert.equal(t.view().entities.station.fields.копия, undefined)
  assert.equal(t.view().map.landscape.legend.X.label, 'Скрытый тайник')
  t.send(place('lev', 8, 2))
  assert.equal(t.view().map.fog.rows[2], '2222002222211')
  assert.equal(t.view().entities.panel, undefined)
  assert.equal(t.view().map.landscape.rows[3][11], 'X')
  t.send(assign('lev', null))
  assert.equal(t.view().map.fog.rows[2], '2222000000000')
  assert.equal(t.view().map.landscape.legend.X, undefined)
  t.send(place('lev', 9, 2))
  t.send(assign('lev', 'q'))
  assert.equal(t.view('q').map.fog.rows[2], '0000001222221')
  t.send(hide('lev', true))
  blank(t.view('q'))
  t.send(place('lev', 3, 5))
  t.send(place('lev', 9, 2))
  t.send(hide('lev', false))
  assert.equal(t.view('q').map.fog.rows[5][3], '0')
  const known = t.view('q').map
  t.reload()
  blank(t.view())
  blank(t.view('q'))
  assert.deepEqual(t.view('gm').pending.sort(), ['ira', 'lev'])
  t.send(assign('lev', 'new'))
  assert.deepEqual(t.view('new').map, known)
  blank(t.view('q'))
  blank(t.view())
})

test('Гость не угадывает чужие фигуры, закрытые гранты, стоимость и цели заклинания', () => {
  const { send, check, deny, save, view } = table()
  send(assign('ira', 'p'))
  const before = save()
  const unseen = signal(11, 3)
  assert.equal(check(unseen).code, 'RULE')
  assert.deepEqual(check(target('panel')), check(target('missing')))
  assert.deepEqual(deny(target('panel')), deny(target('missing')))
  assert.deepEqual(check({ ...unseen, actor: 'lev' }), check({ ...unseen, actor: 'missing' }))
  assert.equal(check({ ...unseen, actor: 'lev' }).code, 'CONTROL')
  const batch = hints('Сигнал', [{ x: 1, y: 1 }, { x: 11, y: 3 }, { x: 11, y: 2 }, { x: 50, y: 30 }])
  assert.deepEqual(check(batch).cells, [{ x: 1, y: 1, costs: [] }])
  assert.equal(check(batch, 'gm').cells.length, 3)
  assert.equal(check(unseen, 'gm').ok, true)
  assert.equal(check(target('panel'), 'gm').ok, true)
  assert.deepEqual(save(), before)
  deny(unseen, 'p', 'RULE')
  send(place('panel', 2, 2))
  assert.equal(check(target('panel')).ok, true)
  const marked = send(target('panel'), 'p')
  assert.equal(marked.journal.at(-1).action, 'Метка')
  assert.ok(marked.entities.panel)
  assert.equal(check(signal(2, 2)).ok, true)
  send(place('panel', 11, 3))
  assert.equal(view().journal.length, 0)
  assert.equal(check(target('panel')).ok, false)
  assert.doesNotMatch(JSON.stringify(view()), /"panel"|тайник|под лестницей|записка|motion|receipts|witnesses/i)
})

test('Поиск и подсказки не разведывают неизвестную середину пути. В память входят промежуточные шаги', () => {
  const source = expedition()
  source.campaign.scene.map.fog.radius = 1
  const t = table(source)
  t.send(assign('ira', 'p'))
  t.send(place('ira', 6, 2))
  const disconnected = t.view()
  assert.equal(disconnected.map.fog.rows[2], '1110022200000')
  for (const goal of [route(1, 2), route(4, 2), route(11, 2)]) {
    const hint = t.check(goal)
    assert.equal(hint.code, 'ROUTE')
    assert.deepEqual(Object.keys(hint).sort(), ['code', 'message', 'ok'])
    t.deny(goal, 'p', 'ROUTE')
  }
  t.send(place('ira', 3, 2))
  t.send(place('ira', 1, 2))
  assert.equal(t.view().map.fog.rows[1][4], '0')
  assert.equal(t.view().map.fog.rows[2][6], '1')
  t.deny(signal(6, 2), 'p', 'RULE')
  assert.deepEqual(t.check(hints('Сигнал', [{ x: 6, y: 2 }])).cells, [])
  const before = t.save()
  const cmd = t.cmd(route(6, 2))
  const hint = t.game.check('p', cmd)
  assert.deepEqual(hint.path.map(point => point.x), [2, 3, 4, 5, 6])
  assert.deepEqual(t.save(), before)
  assert.equal(t.view().map.fog.rows[1][4], '0')
  const actual = t.game.dispatch('p', cmd)
  assert.equal(actual.ok, true)
  assert.equal(actual.view.map.fog.rows[1][4], '1')
  assert.equal(actual.view.map.fog.rows[1][6], '2')
  assert.equal(actual.view.map.fog.rows[1][7], '0')
  assert.equal(actual.view.revision, before.revision + 1)
  assert.equal(t.game.dispatch('p', cmd).duplicate, true)
  assert.equal(t.view().journal.length, 1)
  t.reload()
  blank(t.view())
  t.send(assign('ira', 'p'))
  assert.deepEqual(t.view().map, actual.view.map)
})

test('Сорванный маршрут с броском не обновляет память и не открывает промежуточные клетки', () => {
  const source = expedition()
  source.campaign.scene.map.fog.radius = 1
  source.campaign.scene.modes = { Travel: { flow: 'free', stepStart: null, movement: ['Шаг'] } }
  source.rules.types.Техник.actions.Шаг.do.push("self.сигналы += roll('1d6')")
  const t = table(source)
  t.send(assign('ira', 'p'))
  t.send(place('ira', 3, 2))
  t.send(place('ira', 5, 2))
  t.send(place('ira', 1, 2))
  t.send(set('ira', 'силы', 2))
  const saved = t.save()
  const view = t.view()
  assert.equal(view.map.fog.rows[1][2], '0')
  assert.equal(t.check(route(5, 2)).ok, false)
  t.deny(route(5, 2))
  assert.deepEqual(t.save(), saved)
  assert.deepEqual(t.view(), view)
})

test('Свидетели видят только доступные записи. Поздняя встреча не раскрывает чужую историю', () => {
  const t = table()
  t.send(assign('ira', 'p'))
  t.send(assign('lev', 'q'))
  t.send(signal(10, 2, 'lev'), 'q')
  assert.deepEqual(t.view().journal, [])
  assert.equal(t.view('q').journal.length, 1)
  t.send(place('lev', 2, 2))
  assert.deepEqual(t.view().journal, [])
  t.send(signal(2, 2, 'lev'), 'q')
  assert.equal(t.view().journal.length, 1)
  const visible = t.view().journal[0]
  assert.deepEqual(visible.changes, [{ id: 'lev', field: 'сигналы', before: 1, after: 2 }])
  assert.equal(visible.revision, t.save().revision)
  assert.ok(!Object.hasOwn(visible, 'witnesses'))
  t.send(place('lev', 11, 2))
  assert.deepEqual(t.view().journal, [])
  t.send(place('lev', 2, 2))
  t.reload()
  blank(t.view())
  t.send(assign('ira', 'p'))
  assert.deepEqual(t.view().journal, [visible])
  t.send(assign('ira', 'new'))
  assert.deepEqual(t.view('new').journal, [])
  blank(t.view())
})

test('Снимок отделяет прежний настил от будущих изменений даже после двух загрузок', () => {
  const source = expedition()
  const t = table(source)
  t.send(assign('ira', 'p'))
  t.send(place('ira', 8, 2))
  const saved = t.save()
  assert.equal(t.view().map.fog.rows[2][1], '1')
  assert.ok(saved.explored.ira.every(run => run[2] === null))
  t.reload(saved)
  const grid = structuredClone(source.campaign.entities.station.fields.настил)
  grid[2][1] = 7
  t.send(set('station', 'настил', grid))
  t.send(assign('ira', 'p'))
  assert.equal(t.view('gm').map.tiles[2][1], 7)
  assert.equal(t.view().map.tiles[2][1], 1)
  const detached = t.save()
  assert.ok(detached.explored.ira.some(run => run[2] === 1))
  t.reload(detached)
  t.send(assign('ira', 'q'))
  assert.equal(t.view('q').map.tiles[2][1], 1)
  t.send(place('ira', 2, 2))
  assert.equal(t.view('q').map.tiles[2][1], 7)
  assert.equal(t.view('q').map.fog.rows[2][1], '2')
})

test('Одиночная проверка и путь по памяти не показывают новую цену, пачка не выдаёт занятость', () => {
  const doc = expedition()
  // В прежнем неявном Travel после шага виден остаток сил за вычетом новой цены.
  delete doc.campaign.scene.modes
  const t = table(doc)
  t.send(assign('ira', 'p'))
  t.send(set('ira', 'обзор', 0))
  const terrain = structuredClone(doc.campaign.entities.station.fields.настил)
  terrain[2][2] = 3
  t.send(set('station', 'настил', terrain))
  assert.equal(t.view().map.tiles[2][2], 1)
  const batch = hints('Шаг', [{ x: 2, y: 2 }])
  assert.deepEqual(t.check(batch).cells, [])
  assert.deepEqual(t.check(walk(2, 2)), { ok: true, costs: [] })
  assert.deepEqual(t.check(route(3, 2)).costs, [])
  assert.equal(t.check(walk(2, 2), 'gm').costs[0].amount, 3)
  t.send(place('panel', 2, 2))
  assert.deepEqual(t.check(batch).cells, [])
  assert.deepEqual(t.check(route(3, 2)), t.check(route(8, 2)))
  t.send(place('panel', 11, 3))
  const moved = t.send(walk(2, 2), 'p')
  assert.equal(moved.map.tiles[2][2], 3)
  assert.equal(moved.entities.ira.fields.силы, 1)
})

test('Ставшая доступной формула не показывает старую координату через журнал', () => {
  const source = expedition()
  source.rules.types.Техник.fields.данные = {
    type: 'Number', calc: 'self.сигналы > 0 ? self.станция.смотритель.x : 0',
  }
  source.campaign.ui.fields.Техник.станция.visibility = 'public'
  const t = table(source)
  t.send(assign('ira', 'p'))
  t.send(signal(1, 2), 'p')
  assert.equal(t.view().entities.ira.fields.данные, undefined)
  assert.equal(t.view('gm').entities.ira.fields.данные, 11)
  const safe = [{ id: 'ira', field: 'сигналы', before: 0, after: 1 }]
  assert.deepEqual(t.view().journal[0].changes, safe)
  t.send(place('panel', 2, 2))
  assert.equal(t.view().entities.ira.fields.данные, 2)
  assert.deepEqual(t.view().journal[0].changes, safe)
  t.reload()
  t.send(assign('ira', 'p'))
  assert.deepEqual(t.view().journal[0].changes, safe)
  assert.doesNotMatch(JSON.stringify(t.view().journal), /disclosed|witnesses/)
})

test('Отказ в загрузке испорченной памяти или доступа к журналу не меняет сессию', () => {
  const t = table()
  t.send(assign('ira', 'p'))
  t.send(walk(2, 2), 'p')
  const before = t.view()
  for (const damage of [
    s => { delete s.explored }, s => { s.explored.lev = s.explored.ira },
    s => { s.explored.ira[0][0] = -1 }, s => { s.explored.ira[0][1] = 99999 },
    s => { s.explored.ira[0][2] = -1 }, s => { s.explored.ira[0][2] = '???' },
    s => { s.explored.ira[0][3] = 3 }, s => { s.explored.ira[0][3] = 0 },
    s => { s.explored.ira.push(s.explored.ira[0]) },
    s => { s.journal[1].witnesses.push('кассир') }, s => { delete s.journal[1].witnesses },
  ]) {
    const bad = t.save()
    damage(bad)
    assert.throws(() => t.game.restore(bad))
    assert.deepEqual(t.view(), before)
  }
})

test('Числовой радиус ограничен, null и отсутствие поля используют запасной радиус. Без памяти разведка исчезает', () => {
  const source = expedition(72)
  source.campaign.scene.map.fog.memory = false
  const t = table(source)
  t.send(assign('ira', 'p'))
  assert.equal(t.view().map.fog.rows[2][3], '2')
  t.send(set('ira', 'обзор', -3))
  assert.equal(t.view().map.fog.rows.join('').split('2').length - 1, 1)
  t.send(set('ira', 'обзор', 1.5))
  assert.equal(t.view().map.fog.rows[1][2], '2')
  assert.equal(t.view().map.fog.rows[2][3], '0')
  t.send(set('ira', 'обзор', 200))
  assert.equal(t.view().map.fog.rows[2][65], '2')
  assert.equal(t.view().map.fog.rows[2][66], '0')
  t.send(set('ira', 'обзор', null))
  t.send(place('ira', 12, 2))
  assert.equal(t.view().map.fog.rows[2][1], '0')
  assert.ok(!t.view().map.fog.rows.join('').includes('1'))
  assert.equal(t.save().explored, undefined)
  t.reload()
  blank(t.view())
  t.send(assign('ira', 'p'))
  assert.equal(t.view().map.fog.rows[2][1], '0')
  const fallback = expedition()
  fallback.campaign.scene.map.fog.field = 'дальность'
  const f = table(fallback)
  f.send(assign('ira', 'p'))
  assert.equal(f.view().map.fog.rows[2], '2222000000000')
})

test('Проходимый лес закрывает обзор, прозрачная вода останавливает шаг', () => {
  const source = expedition()
  const { map } = source.campaign.scene
  map.fog.radius = 6
  map.landscape.rows[2] = 'ggwgtgggggggg'
  source.campaign.entities.station.fields.настил[2][2] = 0
  const t = table(source)
  t.send(assign('ira', 'p'))
  assert.equal(t.view().map.fog.rows[2], '2222200000000')
  assert.equal(t.view().map.tiles[2][2], 0)
  assert.equal(t.view().map.tiles[2][4], 1)
  t.deny(walk(2, 2))
  assert.equal(t.check(signal(3, 2)).ok, true)
  assert.equal(t.check(signal(5, 2)).ok, false)
  t.send(place('ira', 3, 2))
  const step = t.send(walk(4, 2), 'p')
  assert.equal(step.map.fog.rows[2][5], '2')
})

test('Ведущий располагает занятого ходом, неактивного и скрытого вне очереди, даже на паузе', () => {
  const source = expedition()
  source.campaign.entities.station.fields.настил[5][3] = 0
  const t = table(source)
  t.send(assign('ira', 'p'))
  t.send(assign('lev', 'q'))
  const fight = t.send({ kind: 'mode', mode: 'Fight', participants: ['ira'] })
  t.send({ kind: 'pause', paused: true })
  t.send(hide('panel', true))
  t.send(place('lev', 2, 1))
  t.send(place('panel', 2, 3))
  t.send(place('ira', 2, 2))
  t.deny(place('lev', 2, 2), 'gm', 'CELL')
  t.deny(place('panel', 3, 5), 'gm', 'CELL')
  t.deny(place('ira', -1, 2), 'gm', 'CELL')
  t.deny(place('ira', 3, 2), 'p', 'FORBIDDEN')
  assert.deepEqual(t.view('gm').turns, fight.turns)
  assert.equal(t.view().entities.panel, undefined)
  assert.equal(t.view().entities.lev.position.x, 2)
  assert.deepEqual(t.view('gm').entities.panel.position, { x: 2, y: 3 })
  t.reload()
  assert.deepEqual(t.view('gm').turns, fight.turns)
  assert.equal(t.view('gm').paused, true)
  blank(t.view())
})

test('Скрытая фигура на соседней диагонали не меняет форму другого маршрута через память', () => {
  const source = expedition()
  const { scene, entities } = source.campaign
  scene.map.fog.radius = 4
  scene.map.landscape.legend.g.opaque = false
  source.rules.functions.рядом.when = 'abs(кто.x - x) <= 1 && abs(кто.y - y) <= 1'
  for (const [x, y] of [[0, 1], [0, 3], [2, 3]]) entities.station.fields.настил[y][x] = 0
  const t = table(source)
  t.send(assign('ira', 'p'))
  t.send(set('ira', 'обзор', 0))
  const before = t.view().map
  const path = t.check(route(3, 3)).path
  assert.ok(path?.length)
  assert.ok(!path.some(cell => cell.x === 2 && cell.y === 1))
  t.send(place('panel', 2, 1))
  assert.deepEqual(t.view().map, before)
  assert.deepEqual(t.check(route(3, 3)).path, path)
  assert.deepEqual(t.send(route(3, 3), 'p').entities.ira.position, { x: 3, y: 3 })

  // Закрытый ортогональный проход не отменяет возможный шаг по диагонали.
  for (const [x, y] of [[0, 2], [1, 1], [1, 3], [2, 2]]) entities.station.fields.настил[y][x] = 0
  const isolated = table(source)
  isolated.send(assign('ira', 'p'))
  isolated.send(set('ira', 'обзор', 0))
  assert.deepEqual(isolated.check(route(2, 1)).path, [{ x: 2, y: 1 }])
  isolated.send(route(2, 1), 'p')
})
