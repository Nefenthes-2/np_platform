import test from 'node:test'
import assert from 'node:assert/strict'
import { gameController } from '../../../desktop/game.js'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession, transferState } from '../index.js'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'
import { ship } from '../qa/atlas.js'

const cell = (x, y) => ({ x, y })
const assign = (actor = 'ira', player = 'a') => ({ kind: 'assign', actor, player })
const copy = (source, x, y) => ({ kind: 'stamp', source, cells: [cell(x, y)] })
const spare = source => ({ kind: 'stamp', source, count: 1 })
const erase = (...actors) => ({ kind: 'batch', op: 'erase', actors })
const set = (actor, field, value) => ({ kind: 'set', actor, field, value })
const board = value => set('station', 'место', value)
const undo = { kind: 'undoBrush' }

function send(session, command) {
  const { sessionId, revision } = session.view('gm')
  const result = session.dispatch('gm', { sessionId, revision, requestId: revision + 1, ...command })
  assert.ok(result.ok, result.message)
  return result.view
}

function move(t, project) {
  const build = buildProject(project)
  const saved = t.save()
  const originals = structuredClone([t.build, build, saved])
  const { state, changes } = transferState(t.build, build, saved)
  assert.deepEqual([t.build, build, saved], originals)
  assert.deepEqual(t.save(), saved)
  assert.equal(state.buildId, build.id)
  assert.equal(state.revision, saved.revision)
  assert.equal(state.world.seed, saved.world.seed)
  const session = createSession(build, { state: decodeSave(encodeSave(build, state), build) })
  assert.deepEqual(session.save(), { ...state, pending: Object.keys(state.assignments) })
  return { build, changes, state, session, view: session.view('gm') }
}

function refuse(t, project, message, saved = t.save()) {
  const build = buildProject(project)
  const before = structuredClone([t.build, build, saved, t.save()])
  assert.throws(() => transferState(t.build, build, saved), { code: 'INCOMPATIBLE', message })
  assert.deepEqual([t.build, build, saved, t.save()], before)
}

test('Переносит изменённую копию удалённого образца, её связи и стоимость. Новая формула не запускает действие заново', () => {
  const p = expedition()
  delete p.campaign.ui.entities.panel
  p.rules.types.Щит.relations = { сосед: 'Щит?' }
  p.campaign.entities.panel.relations.сосед = 'panel'
  const t = table(p)
  t.send(assign())
  t.send({ kind: 'paint', cells: [cell(2, 2)], cost: 5, material: 'w' })
  const [parent] = t.send(spare('panel')).worldTools.created
  t.send(set(parent, 'записка', 'Резервная лампа'))
  const [, lamp] = t.send({ ...copy(parent, 2, 2), hidden: false }).worldTools.created
  t.send(erase(parent))
  t.send(set('station', 'смотритель', lamp))
  t.send({ kind: 'action', actor: 'ira', action: 'Настроить', args: { target: lamp } }, 'a')
  const original = t.save()
  assert.equal(t.view().entities[lamp].fields.свет, false)
  assert.equal(t.view().entities.ira.fields.силы, 2)
  p.campaign.ui.entities.panel = { label: 'Фонарь' }
  p.rules.types.Щит.fields.свет.calc = 'self.готовность >= 1'
  p.campaign.entities.panel.fields.записка = 'Стартовая памятка'
  p.campaign.entities['12'] = structuredClone(p.campaign.entities.key)
  const { session, state, changes, view } = move(t, p)
  assert.equal(changes.added, 1)
  assert.equal(changes.affected, 1)
  assert.ok(changes.values.some(line => line.includes('Фонарь') && line.includes('нет → да')))
  assert.deepEqual(state.world.entityOrder, [...Object.keys(original.world.entities), '12'])
  assert.deepEqual(state.world.entities[lamp], original.world.entities[lamp])
  assert.deepEqual(state.journal.at(-1), original.journal.at(-1))
  assert.equal(view.journal.find(e => e.command.actor === parent).text, 'Фонарь — изменено поле записка')
  assert.deepEqual(view.worldTools.created, [lamp])
  assert.equal(view.entities[parent], undefined)
  assert.equal(view.entities[lamp].fields.сосед, lamp)
  assert.equal(view.entities[lamp].fields.записка, 'Резервная лампа')
  assert.equal(view.entities.station.fields.смотритель, lamp)
  assert.deepEqual(view.entities[lamp].position, cell(2, 2))
  assert.equal(view.map.tiles[2][2], 5)
  assert.equal(view.map.landscape.rows[2][2], 'w')
  assert.equal(session.view('a').entities[lamp], undefined)
  send(session, assign())
  const guest = session.view('a')
  assert.equal(guest.entities[lamp].fields.свет, true)
  assert.equal(guest.entities.ira.fields.силы, 2)
  assert.deepEqual(guest.journal, t.view().journal)
  assert.doesNotMatch(JSON.stringify(guest), /Резервная лампа|worldTools|receipts/)
})

test('Снятая копия и отменённый штамп не оживают. Их ID остаются занятыми для новой редакции', () => {
  const p = expedition()
  const t = table(p)
  const [removed] = t.send(copy('panel', 2, 2)).worldTools.created
  t.send({ kind: 'place', actor: removed, x: 2, y: 1 })
  t.send(erase(removed))
  const [cancelled] = t.send(copy('panel', 2, 1)).worldTools.created
  t.send(undo)
  p.campaign.ui.entities.panel.label = 'Пульт'
  const { view, state, session, build } = move(t, p)
  assert.deepEqual(view.worldTools.created, [])
  assert.deepEqual(state.world, t.save().world)
  assert.equal(view.journal[1].text, 'Пульт — позиция (2, 1)')
  assert.equal(view.worldTools.canUndo, false)
  for (const id of [removed, cancelled]) {
    const conflict = structuredClone(p)
    conflict.campaign.entities[id] = structuredClone(p.campaign.entities.panel)
    refuse(t, conflict, new RegExp(id))
  }
  const [fresh] = send(session, copy('panel', 2, 1)).worldTools.created
  assert.ok(fresh !== removed && fresh !== cancelled)
  const reloaded = createSession(build, { state: decodeSave(encodeSave(build, session.save()), build) })
  assert.deepEqual(reloaded.view('gm').worldTools.created, [fresh])
  assert.deepEqual(reloaded.view('gm').entities[fresh].position, cell(2, 1))
})

test('Конфликт авторского ID, сужение границ, смена связи и новое обязательное поле отклоняются до замены партии', () => {
  const p = expedition()
  p.rules.types.Щит.relations = { сосед: 'Щит?' }
  p.campaign.entities.panel.relations.сосед = 'panel'
  p.campaign.entities.copy_1_1 = structuredClone(p.campaign.entities.panel)
  const t = table(p)
  const [id] = t.send(copy('panel', 2, 2)).worldTools.created
  assert.equal(id, 'copy_1_1_')
  t.send({ kind: 'batch', actors: [id], op: 'set', field: 'готовность', value: 2 })
  for (const [edit, message] of [
    [q => { q.campaign.entities[id] = structuredClone(q.campaign.entities.panel) }, new RegExp(id)],
    [q => { q.campaign.entities[id] = structuredClone(q.campaign.entities.key) }, new RegExp(id)],
    [q => { q.rules.types.Щит.fields.готовность.max = 1 }, /готовность/],
    [q => { q.rules.types.Щит.relations.сосед = 'Объект?' }, /сосед/],
    [q => {
      q.rules.types.Щит.fields.название = { type: 'String' }
      for (const name of ['panel', 'copy_1_1']) q.campaign.entities[name].fields.название = name
    }, /название/],
    [q => { delete q.campaign.entities.copy_1_1 }, /copy_1_1/],
  ]) {
    const other = structuredClone(p)
    edit(other)
    refuse(t, other, message)
  }
  p.rules.types.Щит.fields.название = { type: 'String', default: 'Резерв' }
  p.campaign.entities.panel.fields.название = 'Главный'
  const { view } = move(t, p)
  assert.equal(view.entities[id].fields.название, 'Резерв')
  assert.equal(view.entities.panel.fields.название, 'Главный')
  assert.equal(view.entities[id].fields.готовность, 2)
  assert.deepEqual(view.worldTools.created, [id])
})

test('Строка без штампа не подменяет новый авторский объект с похожим ID', () => {
  const p = expedition()
  const t = table(p)
  p.campaign.entities.copy_1_1 = structuredClone(p.campaign.entities.panel)
  p.campaign.entities.copy_1_1.fields.записка = 'Новая памятка'
  const bad = t.save()
  bad.world.entities.copy_1_1 = structuredClone(bad.world.entities.panel)
  refuse(t, p, /copy_1_1/, bad)
  const { view, changes } = move(t, p)
  assert.equal(changes.added, 1)
  assert.equal(view.entities.copy_1_1.fields.записка, 'Новая памятка')
  assert.deepEqual(view.worldTools.created, [])
})

test('Атлас и бой. У каждой доски своя копия и цена. Личная вещь и разведка возвращаются после подтверждения прав', () => {
  const p = ship()
  p.rules.grid = 'both'
  p.campaign.scene.atlas.boards.hold.map.grid = 'hex'
  p.campaign.scene.modes.Travel.after = [{ action: 'Спуск', to: 'Fight' }]
  const t = table(p)
  t.send(assign())
  t.send(assign('lev', 'b'))
  const paint = cost => ({ kind: 'paint', cost, cells: [cell(2, 1)] })
  t.send({ ...paint(5), material: 'w' })
  const [deck] = t.send(copy('panel', 2, 2)).worldTools.created
  t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  t.send(paint(6))
  const [, hold] = t.send(copy('crate', 2, 2)).worldTools.created
  t.send(board('pier'))
  t.send(paint(0))
  const [, , pier] = t.send(copy('panel', 2, 2)).worldTools.created
  t.send(board('hold'))
  const key = t.send(spare('key')).worldTools.created.at(-1)
  t.send({ kind: 'batch', op: 'set', actors: [key], field: 'owner', value: 'lev' })
  const reserve = t.send(spare(deck)).worldTools.created.at(-1)
  t.send({ kind: 'batch', op: 'erase', actors: [deck] })
  t.send(undo)
  const original = t.save()
  const wrong = structuredClone(p)
  delete wrong.campaign.ui.entities.key.ownerField
  refuse(t, wrong, /владельца/)
  p.description = 'Отыщите запасную лампу в трюме.'
  const { session, view, state, changes } = move(t, p)
  assert.deepEqual(changes, { values: [], affected: 0, added: 0 })
  assert.deepEqual(state.boardExplored, original.boardExplored)
  assert.deepEqual(state.journal, original.journal)
  assert.deepEqual(view.turns, t.view('gm').turns)
  assert.equal(view.turns.current, 'lev')
  assert.equal(view.mode.id, 'Fight')
  assert.equal(view.map.grid, 'hex')
  assert.deepEqual(view.worldTools.created, [deck, hold, pier, key, reserve])
  assert.deepEqual(view.pending, ['ira', 'lev'])
  assert.equal(session.view('b').entities[key], undefined)
  send(session, assign())
  send(session, assign('lev', 'b'))
  assert.ok(session.view('b').entities[key])
  assert.equal(session.view('a').entities[key], undefined)
  assert.deepEqual(session.view('a').map, t.view().map)
  for (const [area, id, cost] of [['hold', hold, 6], ['pier', pier, 0], ['deck', deck, 5]]) {
    if (area !== 'hold') send(session, board(area))
    const guest = session.view('a')
    assert.equal(guest.map.board.id, area)
    assert.equal(guest.map.tiles[1][2], cost)
    assert.deepEqual(guest.entities[id].position, cell(2, 2))
    if (area === 'deck') assert.equal(guest.map.landscape.rows[1][2], 'w')
    for (const other of [deck, hold, pier, reserve]) {
      if (id !== other) assert.ok(!JSON.stringify(guest).includes(other))
    }
  }
})

test('У копии остаётся активный статус. Изменение его влияния на координаты неактивной доски запрещено', () => {
  const p = ship()
  p.rules.types.Техник.statuses = { Резерв: { duration: 3, modifiers: [{ field: 'подготовка', add: 2 }],
    grants: { Ускорить: { do: ['self.сигналы += 1'] } } } }
  const t = table(p)
  t.send({ kind: 'apply', actor: 'ira', status: 'Резерв' })
  t.send({ kind: 'tick', actor: 'ira' })
  const [id] = t.send(copy('ira', 3, 1)).worldTools.created
  t.send({ kind: 'clear', actor: 'ira', status: 'Резерв' })
  t.send({ kind: 'pause', paused: true })
  t.send({ kind: 'action', actor: id, action: 'Ускорить' })
  t.send(board('hold'))
  const wrong = structuredClone(p)
  wrong.rules.types.Техник.statuses.Резерв.modifiers = [{ field: 'x', add: 1 }]
  refuse(t, wrong, new RegExp(id))
  p.campaign.ui.entities.ira.label = 'Сова'
  p.rules.types.Техник.statuses.Резерв.modifiers[0].add = 1
  const { view, session } = move(t, p)
  assert.equal(view.paused, true)
  assert.equal(view.entities[id].position, undefined)
  assert.equal(view.entities[id].statuses.Резерв.remaining, 2)
  assert.equal(view.entities[id].fields.подготовка, 3)
  assert.equal(view.entities[id].fields.сигналы, 1)
  const action = view.journal.find(entry => entry.command.actor === id)
  assert.equal(action.text, 'Сова — Ускорить')
  assert.equal(action.public.text, action.text)
  assert.deepEqual(send(session, board('deck')).entities[id].position, cell(3, 1))
  assert.equal(send(session, { kind: 'clear', actor: id, status: 'Резерв' }).entities[id].fields.подготовка, 2)
})

test('На неактивной палубе новая формула не может вернуть исчезнувшую копию на занятую клетку', () => {
  const p = ship()
  p.campaign.entities.panel.fields.готовность = 2
  p.campaign.scene.map.presence = { panel: 'свет' }
  const t = table(p)
  const [id] = t.send(copy('panel', 2, 2)).worldTools.created
  t.send({ kind: 'batch', actors: [id], op: 'set', field: 'готовность', value: 1 })
  t.send({ kind: 'place', actor: 'ira', x: 2, y: 2 })
  t.send(board('hold'))
  p.rules.types.Щит.fields.свет.calc = 'self.готовность >= 1'
  refuse(t, p, new RegExp(id))
  p.rules.types.Щит.fields.свет.calc = 'self.готовность >= 2'
  const { session } = move(t, p)
  const deck = send(session, board('deck'))
  assert.equal(deck.entities[id].position, undefined)
  assert.deepEqual(deck.entities.ira.position, cell(2, 2))
})

test('Остаются порядок группы и занятые места вокруг неё. Подмена снимка или истории штампа не создаёт копий', () => {
  const p = ship()
  const t = table(p)
  t.send({ kind: 'route', actor: 'ira', action: 'Шаг', args: cell(3, 2) })
  const [id] = t.send(copy('panel', 3, 1)).worldTools.created
  p.version = '2.0.0'
  for (const tamper of [
    s => { s.stacks[0].ids.reverse() },
    s => { s.world.entities[id].fields.y = 2 },
    s => { s.journal.at(-1).created[0] = 'extra' },
    s => { s.journal.at(-1).command.source = 'ira' },
    s => { s.world.entities.extra = structuredClone(s.world.entities[id]) },
  ]) {
    const bad = t.save()
    tamper(bad)
    refuse(t, p, /кистей/, bad)
  }
  const { session, view } = move(t, p)
  assert.deepEqual(view.map.stacks, [{ x: 3, y: 2, ids: ['lev', 'ira'] }])
  const fight = { kind: 'mode', mode: 'Fight' }
  const after = send(session, fight)
  const expected = t.send(fight)
  for (const actor of [id, 'lev', 'ira'])
    assert.deepEqual(after.entities[actor].position, expected.entities[actor].position)
})

test('Ведущий сравнивает редакции без изменения стола. Подтверждение, загрузка, возврат к обеим версиям', ctx => {
  const game = gameController()
  ctx.after(() => game.close())
  game.play(expedition(), { seed: 414 })
  const send = command => {
    const result = game.table.dispatch(command)
    assert.ok(result.ok, result.message)
    return result.view
  }
  send({ kind: 'paint', cost: 0, material: 't', cells: [cell(3, 2)] })
  const [id] = send(copy('panel', 2, 2)).worldTools.created
  send({ kind: 'batch', op: 'hide', actors: [id] })
  const before = game.download()
  const conflict = game.project()
  conflict.campaign.entities[id] = structuredClone(conflict.campaign.entities.panel)
  assert.throws(() => game.compareEdition(conflict), { code: 'INCOMPATIBLE' })
  assert.deepEqual(game.download(), before)
  const next = game.project()
  next.campaign.ui.entities.panel.label = 'Пульт'
  const plan = game.compareEdition(next)
  assert.deepEqual(game.download(), before)
  const view = game.applyEdition(plan.token).view
  assert.equal(view.entities[id].hidden, true)
  assert.equal(view.entities[id].label, 'Пульт')
  assert.equal(view.map.tiles[2][3], 0)
  assert.equal(view.worldTools.canUndo, false)
  assert.equal(game.project().campaign.entities[id], undefined)
  send(erase(id))
  const after = game.download()
  game.applyEdition(game.comparePrevious().token)
  assert.deepEqual(game.download(), before)
  game.applyEdition(game.comparePrevious().token)
  assert.deepEqual(game.download(), after)
  assert.deepEqual(game.restore(after).view.worldTools.created, [])
})
