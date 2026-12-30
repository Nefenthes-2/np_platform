import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { blankProject, buildProject, decodePack, decodeProject, decodeSave,
  encodePack, encodeProject, encodeSave } from '../../project/index.js'
import { createSession, transferState, transferWorkshop } from '../index.js'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'
import { ship } from '../qa/atlas.js'

const replace = { replaceMap: true }
const image = { name: 'board.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
const cell = (x, y) => ({ x, y })
const assign = (actor = 'ira', player = 'a') => ({ kind: 'assign', actor, player })
const place = (x, y, actor = 'ira') => ({ kind: 'place', actor, x, y })
const paint = (x, y, values) => ({ kind: 'paint', cells: [cell(x, y)], ...values })
const tiles = (width, height) => Array.from({ length: height }, () => Array(width).fill(1))

function field() {
  const p = expedition()
  p.rules.grid = 'both'
  p.campaign.scene.map.terrain = structuredClone(p.campaign.entities.station.fields.настил)
  return p
}

function send(game, body, who = 'gm') {
  const { sessionId, revision } = game.view(who)
  const reply = game.dispatch(who, { ...body, requestId: revision + 1, revision, sessionId })
  assert.ok(reply.ok, reply.message)
  return reply.view
}

function reopen(build, state) {
  const disk = decodeSave(encodeSave(build, state), build)
  const session = createSession(build, { state: disk })
  assert.deepEqual(session.save(), { ...state, pending: Object.keys(state.assignments) })
  return session
}

function refuse(t, next, reason, options = replace) {
  const before = [t.save(), t.view('gm'), t.view()]
  const builds = structuredClone([t.build, next])
  assert.throws(() => t.session.workshop(t.build, next, options), { code: 'INCOMPATIBLE', message: reason })
  assert.throws(() => transferWorkshop(t.build, next, before[0], options), { code: 'INCOMPATIBLE', message: reason })
  assert.deepEqual([t.save(), t.view('gm'), t.view()], before)
  assert.deepEqual([t.build, next], builds)
}

test('Первая карта из .npprj. Пустая фигура с собственными именами координат, перенос и защита живой позиции', () => {
  const source = blankProject()
  source.rules.grid = 'both'
  const t = table(source)
  t.send({ kind: 'time', amount: 3 })
  const file = encodeProject(blankProject(undefined, { width: 10, height: 8, grid: 'hex' }))
  const imported = decodeProject(file, 'площадь.npprj')
  const { map } = imported.campaign.scene
  source.campaign.scene.map = { ...map, x: 'колонка', y: 'ряд', pieces: ['empty_0'] }
  source.rules.types.NPBlank.fields = { колонка: 0, ряд: 0 }
  source.campaign.entities.empty_0 = { type: 'NPBlank', fields: { колонка: 5, ряд: 3 } }
  const build = buildProject(source)
  const { session } = t.session.workshop(t.build, build)
  const gm = session.view('gm')
  assert.equal(gm.time, 3)
  assert.equal(gm.map.grid, 'hex')
  assert.deepEqual(gm.entities.empty_0.position, cell(5, 3))
  assert.deepEqual(gm.entities.empty_0.editable, [])
  assert.deepEqual(gm.turns.order, [])
  assert.equal(t.view('gm').map, null)
  send(session, place(6, 4, 'empty_0'))
  send(session, paint(2, 1, { material: 'x' }))
  const restored = reopen(build, session.save())
  source.campaign.scene.map.pieces.push('empty_1')
  source.rules.types.NPBlank_2 = { fields: { колонка: 0, ряд: 0 } }
  const next = { type: 'NPBlank_2', fields: { колонка: 6, ряд: 4 } }
  source.campaign.entities.empty_1 = next
  const live = restored.save()
  for (const [колонка, ряд] of [[6, 4], [2, 1]]) {
    next.fields = { колонка, ряд }
    assert.throws(() => restored.workshop(build, buildProject(source)), { code: 'INCOMPATIBLE' })
    assert.deepEqual(restored.save(), live)
  }
  next.fields = { колонка: 0, ряд: 0 }
  const to = buildProject(source)
  const added = restored.workshop(build, to).session
  assert.deepEqual(added.view('a').entities.empty_1.position, cell(0, 0))
  assert.deepEqual(added.view('a').entities.empty_0.position, cell(6, 4))
  assert.equal(added.view('gm').map.tiles[1][2], 0)
  reopen(to, added.save())
})

test('«Знак стража» и «Смена караула». Первая доска во время боя по явному выбору ГМа сохраняет очередь и управление', () => {
  for (const id of ['guard', 'guard-shift']) {
    const bytes = readFileSync(new URL('../../../examples/' + id + '.json', import.meta.url))
    const p = decodeProject(bytes, id + '.json')
    const t = table(p)
    const first = t.view('gm').turns.current
    t.send(assign(first, 'a'))
    t.send({ kind: 'endTurn', actor: first }, 'a')
    const second = t.view('gm').turns.current
    t.send(assign(second, 'b'))
    const saved = t.save()
    assert.equal(t.view('gm').map, null)
    p.campaign.scene.map = { x: 'x', y: 'y', terrain: tiles(8, 6), pieces: ['guardpost'] }
    p.rules.types.NPBlank = { fields: { x: 0, y: 0 } }
    p.campaign.entities.guardpost = { type: 'NPBlank', fields: cell(2, 2) }
    const to = buildProject(p)
    refuse(t, to, /свободном режиме/, {})
    const live = t.session.workshop(t.build, to, replace).session
    const gm = live.view('gm')
    assert.deepEqual(gm.entities.guardpost.position, cell(2, 2))
    assert.equal(gm.entities[first].position, undefined)
    assert.equal(gm.entities[second].position, undefined)
    assert.equal(live.view('b').entities[second].controlled, true)
    assert.deepEqual(live.save().world.entities[first], saved.world.entities[first])
    assert.deepEqual(live.save().world.entities[second], saved.world.entities[second])
    assert.deepEqual(live.save().turns, saved.turns)
    assert.deepEqual(live.save().journal, saved.journal)
    assert.equal(send(live, { kind: 'endTurn', actor: second }, 'b').turns.current, first)
    reopen(to, live.save())
  }
})

test('Пустое поле 24×16 → карта 10×10 из .nppack. Менять сетку разрешают только оба вида в правилах', () => {
  const p = blankProject(undefined, { map: true })
  p.rules.grid = 'both'
  const t = table(p)
  assert.equal(t.view().map.tiles[0].length, 24)
  assert.equal(t.view().map.tiles.length, 16)
  const patch = { format: 2, id: 'переход', version: '1.0', maps: { вход: {
    map: { x: 'x', y: 'y', terrain: tiles(10, 10), pieces: [], grid: 'hex', background: 'план' },
  } }, assets: { план: image } }
  patch.maps.вход.map.terrain[0][7] = 0
  const pack = decodePack(encodePack(patch))
  p.campaign.scene.map = pack.maps.вход.map
  p.assets = pack.assets
  const next = buildProject(p)
  refuse(t, next, /scene.map/, {})
  refuse(t, next, /replaceMap/, { replaceMap: 'yes' })
  assert.throws(() => transferState(t.build, next, t.save()), { code: 'INCOMPATIBLE' })
  const { session } = t.session.workshop(t.build, next, replace)
  const gm = session.view('gm')
  assert.equal(gm.map.grid, 'hex')
  assert.equal(gm.map.tiles.length, 10)
  assert.equal(gm.map.tiles[0].length, 10)
  assert.equal(gm.map.tiles[0][7], 0)
  assert.equal(session.view('a').map.background, 'план')
  assert.deepEqual(gm.journal, [])
  assert.notEqual(gm.sessionId, t.view('gm').sessionId)
  assert.equal(session.dispatch('gm', t.request(paint(2, 2, { cost: 0 }), 'gm')).code, 'SESSION')
  reopen(next, session.save())
  const single = blankProject(undefined, { map: true })
  const one = table(single)
  single.campaign.scene.map = structuredClone(pack.maps.вход.map)
  single.assets = pack.assets
  single.rules.grid = 'both'
  refuse(one, buildProject(single), /оба вида/)
})

test('Прежние метки, ручной туман, даже отменённые штрихи и занятая карта защищены от смены размера', () => {
  for (const mode of ['метка', 'кисть', 'отмена', 'туман']) {
    const p = blankProject(undefined, { map: true })
    const t = table(p)
    if (mode === 'метка') t.send({ kind: 'mark', x: 2, y: 1, text: 'Ход' })
    else t.send(paint(2, 2, mode === 'туман' ? { visibility: 'hide' } : { material: 'x' }))
    if (mode === 'отмена') t.send({ kind: 'undoBrush' })
    p.campaign.scene.map.terrain = tiles(10, 10)
    refuse(t, buildProject(p), /пустой/)
  }
  const p = field()
  const t = table(p)
  p.campaign.scene.map.grid = 'hex'
  refuse(t, buildProject(p), /пустой/)
})

test('Подложка на динамической карте меняется и снимается без потери штрихов. Неверный ресурс и подмена настила отклоняются', () => {
  const p = expedition()
  const t = table(p)
  t.send(assign())
  t.send(paint(2, 2, { cost: 7, material: 'w', visibility: 'hide' }))
  const prior = t.save()
  const next = structuredClone(p)
  next.campaign.scene.map.background = 'план'
  next.assets.план = image
  const build = buildProject(next)
  const missing = { ...build, assets: {} }
  refuse(t, missing, /фон/, {})
  refuse(t, build, /статическую/)
  assert.throws(() => transferState(t.build, build, prior), { code: 'INCOMPATIBLE' })
  const { session } = t.session.workshop(t.build, build)
  assert.deepEqual(session.save().world, prior.world)
  assert.deepEqual(session.save().journal, prior.journal)
  assert.deepEqual(session.save().explored, prior.explored)
  assert.equal(session.view('gm').map.background, 'план')
  assert.equal(session.view('a').map.background, undefined)
  assert.equal(session.view('a').map.tiles[2][2], null)
  assert.equal(session.view('a').entities.ira.controlled, true)
  assert.equal(session.view('gm').worldTools.visibility[2][2], '1')
  const updated = structuredClone(next)
  updated.assets.чертёж = { ...image, name: 'other.gif' }
  updated.campaign.scene.map.background = 'чертёж'
  const edition = buildProject(updated)
  const switched = session.workshop(build, edition).session
  assert.equal(switched.view('gm').map.background, 'чертёж')
  const removed = switched.workshop(edition, t.build).session
  assert.equal(removed.view('gm').map.background, undefined)
  assert.deepEqual(removed.save(), prior)
  reopen(t.build, removed.save())
})

test('Два гостя и повторная замена. Память цены и покрытия остаётся у фигуры до нового наблюдения', () => {
  const p = field()
  const t = table(p)
  t.send(assign())
  t.send(assign('lev', 'b'))
  t.send(place(7, 2))
  t.send(place(2, 1, 'lev'))
  const was = t.save()
  const { map } = p.campaign.scene
  const i = 2 * map.terrain[0].length + 2
  assert.ok(was.explored.ira.some(([first, end, cost]) => i >= first && i < end && cost === null))
  function edit(cost, code) {
    map.terrain[2][2] = cost
    map.landscape.rows[2] = 'gg' + code + 'g'.repeat(10)
    return buildProject(p)
  }
  function check(game, who, mask, cost, code) {
    const { map } = game.view(who)
    assert.equal(map.fog.rows[2][2], mask)
    assert.equal(map.tiles[2][2], cost)
    assert.equal(map.landscape.rows[2][2], code)
  }
  const first = edit(7, 'w')
  const a = t.session.workshop(t.build, first, replace).session
  check(a, 'a', '1', 1, 'g')
  check(a, 'b', '2', 7, 'w')
  assert.equal(a.view('a').map.landscape.legend.w, undefined)
  assert.deepEqual(t.save(), was)
  const saved = a.save()
  assert.equal(saved.rememberedMaterials.deck.ira[i], 'g')
  assert.equal(saved.rememberedMaterials.deck.lev, undefined)
  assert.ok(saved.explored.ira.some(([first, end, cost]) => i >= first && i < end && cost === 1))
  const offline = transferWorkshop(t.build, first, was, replace)
  const disk = reopen(first, offline.state)
  assert.equal(disk.view('a').map.fog.rows[2][2], '0')
  send(disk, assign())
  check(disk, 'a', '1', 1, 'g')
  send(disk, assign('lev', 'b'))
  check(disk, 'b', '2', 7, 'w')
  const second = edit(9, 't')
  const b = a.workshop(first, second, replace).session
  check(b, 'a', '1', 1, 'g')
  check(b, 'b', '2', 9, 't')
  check(a, 'b', '2', 7, 'w')
  assert.deepEqual(a.save(), saved)
  const restored = reopen(second, b.save())
  send(restored, assign('ira', 'other'))
  check(restored, 'other', '1', 1, 'g')
  send(restored, paint(2, 2, { material: 'X', cost: 5 }))
  check(restored, 'other', '1', 1, 'g')
  send(restored, place(1, 2))
  check(restored, 'other', '2', 5, 'X')
  assert.equal(restored.save().rememberedMaterials, undefined)
  send(restored, place(7, 2))
  check(restored, 'other', '1', 5, 'X')
  reopen(second, restored.save())
})

test('Цена из кисти, закрытая клетка, копия, личная вещь и очередь боя не сбрасываются. Линия взгляда пересчитывается', () => {
  const p = field()
  p.campaign.ui.entities.key.ownerField = 'owner'
  p.rules.types.Техник.statuses = { Дозор: { duration: 4, modifiers: [{ field: 'сигналы', add: 2 }] } }
  const t = table(p)
  t.send(assign())
  t.send(assign('lev', 'b'))
  t.send({ kind: 'apply', actor: 'ira', status: 'Дозор' })
  t.send({ kind: 'mode', mode: 'Fight' })
  t.send({ kind: 'endTurn', actor: t.view('gm').turns.current })
  t.send({ kind: 'mark', x: 1, y: 3, text: 'Старт', shared: true })
  t.send(paint(2, 3, { cost: 4, material: 'w' }))
  t.send(paint(1, 1, { visibility: 'hide' }))
  const [copy] = t.send({ kind: 'stamp', source: 'panel', cells: [cell(9, 2)] }).worldTools.created
  assert.equal(t.view().map.fog.rows[2][3], '2')
  const saved = t.save()
  const { map } = p.campaign.scene
  map.terrain[2][2] = 0
  map.terrain[3][2] = 8
  map.landscape.rows[2] = 'ggt' + 'g'.repeat(10)
  map.landscape.rows[3] = 'ggX' + map.landscape.rows[3].slice(3)
  const to = buildProject(p)
  const { session } = t.session.workshop(t.build, to, replace)
  const view = session.view('gm')
  const after = session.save()
  for (const key of ['world', 'journal', 'revision', 'assignments', 'turns', 'time', 'marks', 'pending'])
    assert.deepEqual(after[key], saved[key])
  assert.equal(view.worldTools.visibility[1][1], '1')
  assert.equal(view.map.tiles[3][2], 4)
  assert.equal(view.map.landscape.rows[3][2], 'w')
  assert.deepEqual(view.worldTools.created, [copy])
  assert.deepEqual(view.entities[copy].position, cell(9, 2))
  assert.equal(view.map.tiles[2][2], 0)
  assert.equal(session.view('a').map.fog.rows[2][3], '1')
  assert.equal(session.view('a').map.tiles[1][1], null)
  assert.equal(session.view('a').map.marks[0].text, 'Старт')
  assert.ok(session.view('a').entities.key)
  assert.equal(session.view('b').entities.key, undefined)
  assert.equal(session.view('a').entities[copy], undefined)
  assert.ok(session.view('b').entities[copy])
  const restored = reopen(to, after)
  assert.deepEqual(restored.view('gm').turns, view.turns)
  assert.deepEqual(restored.view('gm').worldTools.created, [copy])
  assert.deepEqual(restored.view('gm').pending, ['ira', 'lev'])
  send(restored, assign())
  assert.equal(restored.view('a').map.fog.rows[2][3], '1')
  assert.deepEqual(t.save(), saved)
})

test('Смена местного поля атласа. Нельзя заменить соседнюю карту. Память трюма и штрих палубы переживают возврат', () => {
  const p = ship()
  const { scene, entities } = p.campaign
  const hold = scene.atlas.boards.hold.map
  hold.terrain = structuredClone(entities.tunnel.fields.пол)
  hold.landscape.legend.R = { label: 'Коврик', kind: 'floor' }
  const t = table(p)
  t.send(assign())
  t.send(paint(6, 1, { visibility: 'hide' }))
  t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  t.send(place(5, 3))
  const wrong = structuredClone(p)
  wrong.campaign.scene.map.background = 'план'
  wrong.assets.план = image
  refuse(t, buildProject(wrong), /scene.map/, {})
  hold.terrain[1][1] = 8
  hold.landscape.rows[1] = 'DRDDDDD'
  hold.background = 'план'
  p.assets.план = image
  const to = buildProject(p)
  const live = t.session.workshop(t.build, to, replace).session
  assert.equal(live.view('gm').map.background, 'план')
  assert.equal(live.view('gm').map.tiles[1][1], 8)
  assert.equal(live.view('a').map.background, undefined)
  assert.equal(live.view('a').map.tiles[1][1], 2)
  assert.equal(live.view('a').map.landscape.rows[1][1], 'D')
  assert.equal(live.view('a').map.landscape.legend.R, undefined)
  const saved = live.save()
  assert.deepEqual(Object.keys(saved.rememberedMaterials), ['hold'])
  const board = value => ({ kind: 'set', actor: 'station', field: 'место', value })
  const up = send(live, board('deck'))
  assert.equal(up.worldTools.visibility[1][6], '1')
  assert.equal(up.map.background, undefined)
  const home = reopen(to, live.save())
  send(home, assign())
  send(home, board('hold'))
  assert.equal(home.view('a').map.tiles[1][1], 2)
  assert.equal(home.view('a').map.landscape.rows[1][1], 'D')
  send(home, place(1, 2))
  assert.equal(home.view('a').map.tiles[1][1], 8)
  assert.equal(home.view('a').map.landscape.rows[1][1], 'R')
  assert.equal(home.save().rememberedMaterials, undefined)
})

test('Нельзя потерять фигуру, штрих, код разведки, туман или зону перехода. Отклонение сохраняет право отмены', () => {
  const p = field()
  const { scene } = p.campaign
  scene.zones = [{ mode: 'Fight', cells: [cell(5, 5)] }]
  const t = table(p)
  t.send(assign())
  t.send(place(7, 2))
  t.send({ kind: 'stamp', source: 'panel', cells: [cell(6, 1)] })
  t.send(paint(3, 5, { cost: 2, material: 'w' }))
  function incompatible(edit, message) {
    const next = structuredClone(p)
    edit(next.campaign.scene.map)
    refuse(t, buildProject(next), message)
  }
  incompatible(m => { m.terrain[2][7] = 0 }, /позиция/)
  incompatible(m => { m.terrain[1][6] = 0 }, /позиция/)
  incompatible(m => { m.landscape.legend.w.label = 'Болото' }, /материал «w»/)
  incompatible(m => { m.landscape.legend.g.opaque = true }, /материал «g»/)
  incompatible(m => { delete m.fog }, /scene.map/)
  incompatible(m => { m.pieces.pop() }, /список фигур/)
  incompatible(m => { m.terrain = { id: 'station', field: 'настил' } }, /статическую/)
  const bad = buildProject(p)
  bad.id += '-zone'
  bad.scene.map.terrain[5][5] = 0
  refuse(t, bad, /зоны/)
  assert.equal(t.view('gm').worldTools.canUndo, true)
  t.send({ kind: 'undoBrush' })
  assert.equal(t.view('gm').map.tiles[5][3], 1)
})

test('Для запомненной травы нужна легенда на поле. Одного совпадения с палитрой ГМа недостаточно', () => {
  const p = field()
  const { map } = p.campaign.scene
  const { materials } = table(blankProject(undefined, { width: 10, height: 8 })).view('gm').worldTools
  map.landscape = { legend: { g: materials.g }, rows: map.terrain.map(row => 'g'.repeat(row.length)) }
  const t = table(p)
  t.send(assign())
  t.send(place(7, 2))
  delete map.landscape
  const build = buildProject(p)
  refuse(t, build, /материал «g»/)

  // При восстановлении настоящего штриха на новой карте слой уже есть.
  t.send(paint(3, 5, { material: 'g', cost: 2 }))
  const game = t.session.workshop(t.build, build, replace).session
  const disk = reopen(build, game.save())
  send(disk, assign())
  assert.equal(disk.view('a').map.landscape.rows[2][1], 'g')
  assert.equal(disk.view('gm').map.tiles[5][3], 2)
})

test('После импорта скрыта исходная копия чертежа даже без памяти. Битые коды разведки не загружаются', () => {
  for (const memory of [true, false]) {
    const p = field()
    const { map } = p.campaign.scene
    map.fog.memory = memory
    p.rules.types.Станция.fields.чертёж = { type: 'List<String>', default: map.landscape.rows.slice() }
    const t = table(p)
    t.send(assign())
    t.send(place(7, 2))
    assert.equal(t.view().entities.station.fields.чертёж, undefined)
    map.landscape.rows[2] = 'ggw' + 'g'.repeat(10)
    map.landscape.rows[3] = 'g'.repeat(13)
    const build = buildProject(p)
    const game = t.session.workshop(t.build, build, replace).session
    const saved = game.save()
    assert.equal(game.view('a').entities.station.fields.чертёж, undefined)
    assert.equal(game.view('gm').entities.station.fields.чертёж[3][11], 'X')
    const disk = reopen(build, saved)
    send(disk, assign())
    assert.equal(disk.view('a').entities.station.fields.чертёж, undefined)
    if (!memory) {
      assert.equal(saved.rememberedMaterials, undefined)
      continue
    }
    const codes = saved.rememberedMaterials.deck.ira
    for (const bad of [null, {}, { deck: { ira: 7 } }, { deck: { ira: 'g' } }, { other: { ira: codes } },
      { deck: { lev: codes } }, { deck: { ira: codes.replace('g', '!') } }, { deck: { ira: codes.replace('g', '.') } },
      { deck: { ira: 'g' + codes.slice(1) } }]) {
      assert.throws(() => createSession(build, { state: { ...saved, rememberedMaterials: bad } }), { code: 'STATE' })
    }
  }
})
