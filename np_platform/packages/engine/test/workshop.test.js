import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession, transferState, transferWorkshop } from '../index.js'
import { ship } from '../qa/atlas.js'
import { table } from '../qa/table.js'

function source() {
  return {
    format: 1, id: 'личный-стол', name: 'Пробный стол', version: '1.0.0',
    rules: { types: {} }, campaign: { entities: {}, scene: { id: 'hall', mode: 'free', participants: [] } },
  }
}

function scout() {
  return {
    fields: {
      x: 0, y: 0, ранг: 1, шаги: 0, серия: 0, результат: 0,
      сила: { type: 'Number', calc: 'self.ранг * 2' },
    },
    actions: { Проба: { do: ["self.результат += roll('1d6')", 'self.шаги += 1'] } },
    triggers: { Начало: { event: 'начало', do: ["self.серия += roll('d6')"] } },
    statuses: { Рывок: { duration: 3, modifiers: [{ field: 'ранг', add: 2 }] } },
  }
}

function patrol() {
  const p = source()
  p.rules.types.Разведчик = scout()
  p.campaign.entities = { ira: { type: 'Разведчик', fields: { ранг: 5 } }, lev: { type: 'Разведчик' } }
  Object.assign(p.campaign.scene, { mode: 'Fight', participants: ['ira', 'lev'], turnStart: 'начало',
    modes: { Fight: { flow: 'turns', initiative: { field: 'ранг' } } } })
  return p
}

const cell = (x, y) => ({ x, y })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const attempt = actor => ({ kind: 'action', actor, action: 'Проба' })
const mode = mode => ({ kind: 'mode', mode })
const set = (actor, field, value) => ({ kind: 'set', actor, field, value })
const map = (...pieces) => ({ x: 'x', y: 'y', terrain: [[1, 1, 1, 1], [1, 1, 1, 1]], pieces })

function send(game, body, who = 'gm') {
  const { sessionId, revision } = game.view(who)
  const result = game.dispatch(who, { ...body, sessionId, revision, requestId: revision + 1 })
  assert.equal(result.ok, true, result.message)
  return result.view
}

function reopen(build, state) {
  const disk = decodeSave(encodeSave(build, state), build)
  const game = createSession(build, { state: disk })
  assert.deepEqual(game.save(), { ...state, pending: Object.keys(state.assignments) })
  return game
}

function fail(t, project, message, options, saved = t.save()) {
  const to = buildProject(project)
  const before = structuredClone([t.build, to, saved, t.save()])
  assert.throws(() => transferWorkshop(t.build, to, saved, options), { code: 'INCOMPATIBLE', message })
  assert.deepEqual([t.build, to, saved, t.save()], before)
}

test('Пустой стол не создаёт исполнителя, инициативу, события и броски даже после загрузки', () => {
  const p = source()
  for (const withMap of [false, true]) {
    if (withMap) {
      p.rules.types.Разведчик = scout()
      p.campaign.entities.склад = { type: 'Разведчик' }
      Object.assign(p.campaign.scene, { turnStart: 'начало', map: { ...map(), fog: { radius: 1 } } })
    }
    const t = table(p)
    const first = t.save()
    assert.equal(first.world.seed, 414)
    assert.deepEqual(first.world.entities.склад?.fields.серия, withMap ? 0 : undefined)
    assert.deepEqual(first.journal, [])
    assert.deepEqual(first.roster, [])
    assert.deepEqual(first.turns, { mode: 'free', participants: [], order: [], current: null, round: 0 })
    assert.deepEqual(t.view().turns, first.turns)
    assert.deepEqual(Object.keys(t.view().entities), withMap ? ['склад'] : [])
    assert.equal(t.deny({ kind: 'workshop', replace: [] }).code, 'INVALID')
    t.deny(assign('nobody', 'a'))
    t.send({ kind: 'time', amount: 4 })
    if (withMap) t.send({ kind: 'paint', cells: [cell(1, 0)], cost: 0 })
    const last = t.save()
    t.reopen()
    assert.deepEqual(t.save(), last)
    assert.equal(t.view('gm').time, 4)
    if (withMap) assert.equal(t.view('gm').map.tiles[0][1], 0)
  }
})

test('Пустой стол → заготовка → герой из пакета. Сохраняются ID, авторские поля, секрет и назначение', () => {
  const p = source()
  p.pack_format = 2
  const t = table(p)
  t.send({ kind: 'time', amount: 5 })
  p.rules.types.NPBlank = { fields: {} }
  p.campaign.entities.ira = { type: 'NPBlank' }
  p.campaign.scene.participants = ['ira']
  const first = buildProject(p)
  const blank = t.session.workshop(t.build, first)
  assert.equal(blank.changes.added, 1)
  assert.deepEqual(blank.session.view('gm').entities.ira.fields, {})
  send(blank.session, assign('ira', 'a'))
  const prior = blank.session.save()
  const original = blank.session.view('a')
  p.packs = [{ format: 2, id: 'отряд', version: '1.0', rules: { types: { Разведчик: scout() } },
    entities: { образец: { type: 'Разведчик', fields: { ранг: 3 } } } }]
  const template = buildProject(p).script.entities.образец
  p.campaign.entities.ira = { ...template, fields: { ...template.fields, ...cell(1, 0), ранг: 6 } }
  p.campaign.scene.map = { ...map('ira'), fog: { radius: 1 } }
  p.campaign.scene.hidden = ['образец']
  const second = buildProject(p)
  const options = { replace: ['ira'] }
  const inputs = structuredClone([first, second, prior, options])
  assert.throws(() => transferState(first, second, prior), { code: 'INCOMPATIBLE' })
  assert.throws(() => transferWorkshop(first, second, prior), { code: 'INCOMPATIBLE' })
  const { state, changes } = transferWorkshop(first, second, prior, options)
  assert.deepEqual([first, second, prior, options], inputs)
  assert.equal(changes.added, 1)
  assert.equal(changes.replaced, 1)
  assert.ok(changes.values.some(value => value.includes('Разведчик')))
  assert.equal(state.time, 5)
  assert.equal(state.revision, prior.revision)
  assert.deepEqual(state.journal, prior.journal)
  assert.equal(state.world.seed, prior.world.seed)
  assert.equal(state.world.entities.образец.fields.ранг, 3)
  const disk = reopen(second, state)
  assert.deepEqual(disk.view('gm').pending, ['ira'])
  assert.deepEqual(disk.view('a').entities, {})
  const { session } = blank.session.workshop(first, second, options)
  const guest = session.view('a')
  assert.notEqual(guest.sessionId, original.sessionId)
  assert.equal(guest.entities.ira.controlled, true)
  assert.equal(guest.entities.ira.fields.сила, 12)
  assert.deepEqual(guest.entities.ira.position, cell(1, 0))
  assert.equal(guest.map.fog.rows[0], '2220')
  assert.doesNotMatch(JSON.stringify(guest), /образец|rosterJoins|receipts|assignments/)
  assert.equal(session.dispatch('a', { ...attempt('ira'), sessionId: original.sessionId,
    revision: original.revision, requestId: 'stale' }).code, 'SESSION')
  const after = send(session, attempt('ira'), 'a')
  assert.equal(after.entities.ira.fields.шаги, 1)
  assert.deepEqual(blank.session.save(), prior)
  assert.deepEqual(blank.session.view('a'), original)
  state.journal[0].command.amount = 999
  state.assignments.ira = 'intruder'
  assert.deepEqual([first, second, prior, options], inputs)
  assert.deepEqual(session.restore(session.save()).pending, ['ira'])
  assert.deepEqual(session.view('a').entities, {})
})

test('Именованная заготовка заменяется целым листом. Прежний герой остаётся вне первой карты', () => {
  const p = source()
  p.rules.types = { NPBlank_Имя: { fields: { ранг: 0, знак: { type: 'String', default: '' }, вахта: false } },
    Разведчик: scout() }
  p.rules.entities = { guide: { type: 'Разведчик' } }
  p.campaign.entities.ira = { type: 'NPBlank_Имя' }
  p.campaign.scene.participants = ['guide', 'ira']
  const t = table(p)
  t.send(assign('guide', 'b'))
  t.send(assign('ira', 'a'))
  t.send(set('ira', 'ранг', 77))
  t.send(set('ira', 'знак', 'Скрытый пароль'))
  t.send(attempt('guide'), 'b')
  const first = t.save()
  p.rules.entities.guide.fields = { ранг: 55 }
  p.campaign.entities.ira = { type: 'Разведчик', fields: { ранг: 4, ...cell(2, 1) } }
  p.campaign.scene.map = { ...map('ira'), fog: { radius: 1 } }
  const to = buildProject(p)
  const { session } = t.session.workshop(t.build, to, { replace: ['ira'] })
  const updated = session.save()
  assert.equal(updated.world.entities.ira.fields.ранг, 4)
  assert.deepEqual(updated.world.entities.guide, first.world.entities.guide)
  assert.deepEqual(updated.journal.at(-1).receipts, first.journal.at(-1).receipts)
  assert.equal(updated.world.seed, first.world.seed)
  assert.deepEqual(session.view('gm').pending, [])
  assert.equal(session.view('b').entities.guide.position, undefined)
  assert.equal(session.view('b').entities.guide.controlled, true)
  assert.equal(session.view('b').entities.ira, undefined)
  assert.deepEqual(session.view('a').entities.ira.position, cell(2, 1))
  assert.doesNotMatch(JSON.stringify(session.view('a')), /Скрытый пароль|NPBlank|witnesses/)
  const disk = reopen(to, updated)
  send(disk, assign('guide', 'b'))
  p.version = '1.0.1'
  const reissue = disk.workshop(to, buildProject(p)).session
  assert.deepEqual(reissue.view('gm').pending, ['ira'])
  assert.equal(reissue.view('b').entities.guide.controlled, true)
  assert.equal(reissue.view('a').entities.ira, undefined)
})

test('Инициатива уже разыграна. Новый участник ждёт следующего боя, формула видит текущий статус и следующий бросок сохраняется', () => {
  const p = patrol()
  const t = table(p)
  t.send(assign('ira', 'a'))
  t.send(assign('lev', 'b'))
  t.send({ kind: 'apply', actor: 'ira', status: 'Рывок' })
  t.send(attempt('ira'), 'a')
  t.send({ kind: 'endTurn', actor: 'ira' }, 'a')
  t.send({ kind: 'pause', paused: true })
  const before = t.save()
  assert.equal(before.turns.current, 'lev')
  assert.equal(before.world.entities.ira.statuses.Рывок.remaining, 2)
  assert.ok(before.journal[3].receipts[0].rolls.length)
  p.rules.types.Разведчик.fields.сила.calc = 'self.ранг * 3'
  p.campaign.entities.ira.fields.ранг = 1
  p.campaign.entities['12'] = { type: 'Разведчик', fields: { ранг: 8 } }
  p.campaign.scene.participants.unshift('12')
  const to = buildProject(p)
  const { session, changes } = t.session.workshop(t.build, to)
  const next = session.save()
  assert.equal(changes.added, 1)
  assert.equal(changes.affected, 2)
  assert.equal(changes.replaced, 0)
  assert.deepEqual(next.roster, ['12', 'ira', 'lev'])
  assert.deepEqual(next.turns, before.turns)
  assert.deepEqual(next.opening, before.opening)
  assert.deepEqual(next.assignments, before.assignments)
  assert.deepEqual(next.world.entityOrder, ['ira', 'lev', '12'])
  assert.equal(next.paused, true)
  assert.equal(next.world.seed, before.world.seed)
  assert.deepEqual(next.world.entities.ira, before.world.entities.ira)
  assert.deepEqual(next.world.entities.lev, before.world.entities.lev)
  assert.deepEqual(next.journal, before.journal)
  assert.equal(session.view('a').entities.ira.fields.сила, 21)
  assert.equal(session.view('gm').entities['12'].fields.серия, 0)
  assert.equal(session.view('gm').entities['12'].controlled, false)
  const again = reopen(to, next)
  assert.deepEqual(again.view('gm').turns, t.view('gm').turns)
  send(session, { kind: 'pause', paused: false })
  t.send({ kind: 'pause', paused: false })
  send(session, attempt('lev'), 'b')
  t.send(attempt('lev'), 'b')
  assert.deepEqual(session.save().journal.at(-1).receipts[0].rolls, t.save().journal.at(-1).receipts[0].rolls)
  assert.equal(session.save().world.seed, t.save().world.seed)
  send(session, mode('Travel'))
  assert.deepEqual(send(session, mode('Fight')).turns.order, ['12', 'ira', 'lev'])
  assert.ok(session.view('gm').entities['12'].fields.серия > 0)
  assert.deepEqual(reopen(to, session.save()).view('gm').turns, session.view('gm').turns)
  // Обычная смена издания после мастерской не забывает время входа в партию.
  p.name = 'Тот же стол'
  const updated = buildProject(p)
  const normal = transferState(to, updated, session.save())
  assert.deepEqual(reopen(updated, normal.state).view('gm').turns, session.view('gm').turns)
  for (const rosterJoins of [null, [], {}, { ira: 20 }, { '12': -1 }, { fake: 1 }, { '12': 1.5 }, undefined]) {
    const bad = { ...next, rosterJoins }
    assert.throws(() => createSession(to, { state: bad }), { code: 'STATE' })
  }
})

test('Участники в командном бою. Выбывшие не возвращаются, явная выборка сохраняется, несколько добавлений подряд восстанавливаются', () => {
  const p = patrol()
  const { scene, entities } = p.campaign
  entities.mira = { type: 'Разведчик' }
  scene.participants.push('mira')
  const fight = scene.modes.Fight
  fight.teams = [{ label: 'Дозор', members: ['ira', 'mira'] }, { label: 'Стража', members: ['lev'] }]
  fight.participants = [...scene.participants]
  const t = table(p)
  t.send({ kind: 'remove', actor: 'mira' })
  t.send({ kind: 'endTeam', actor: 'ira' })
  const old = t.view('gm')
  entities.jan = { type: 'Разведчик' }
  scene.participants.push('jan')
  fight.teams[1].members.push('jan')
  fight.participants.push('jan')
  const first = buildProject(p)
  const a = t.session.workshop(t.build, first).session
  assert.deepEqual(a.view('gm').turns, old.turns)
  assert.deepEqual(a.view('gm').roster, ['ira', 'lev', 'jan'])
  entities.art = { type: 'Разведчик' }
  scene.participants.push('art')
  fight.teams[0].members.push('art')
  fight.participants.push('art')
  const second = buildProject(p)
  const b = a.workshop(first, second).session
  const loaded = reopen(second, b.save())
  assert.deepEqual(loaded.view('gm').turns, old.turns)
  assert.equal(send(loaded, { kind: 'endTeam', actor: 'lev' }).turns.current, 'ira')
  send(loaded, { ...mode('Travel'), participants: ['lev'] })
  entities.guide = { type: 'Разведчик' }
  scene.participants.push('guide')
  const third = buildProject(p)
  const c = loaded.workshop(second, third).session
  assert.deepEqual(c.view('gm').turns.participants, ['lev'])
  assert.deepEqual(c.view('gm').roster, ['ira', 'lev', 'jan', 'art', 'guide'])
  assert.deepEqual(send(c, mode('Fight')).turns.order, ['ira', 'art', 'lev', 'jan'])
  assert.deepEqual(send(c, mode('Travel')).turns.participants, ['ira', 'lev', 'jan', 'art', 'guide'])
  reopen(third, c.save())
})

test('Атлас и туман. Штрихи, копии, переходы и разведка живы. Перекрыть клетку копии на другой доске нельзя', () => {
  const p = ship()
  const t = table(p)
  const { scene, entities } = p.campaign
  t.send(assign('ira', 'a'))
  t.send({ kind: 'paint', cells: [cell(2, 1)], cost: 0, material: 'w' })
  const [stamp] = t.send({ kind: 'stamp', source: 'panel', cells: [cell(2, 2)] }).worldTools.created
  t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  t.send({ kind: 'paint', cells: [cell(3, 1)], cost: 6 })
  t.send({ kind: 'mark', ...cell(1, 2), text: 'Тайник' })
  const before = t.save()
  const copy = (x, y) => ({ ...structuredClone(entities.panel), fields: { ...entities.panel.fields, x, y } })
  entities.extra = copy(2, 2)
  scene.map.pieces.push('extra')
  fail(t, p, /занята/)
  entities.extra = copy(2, 1)
  fail(t, p, /позиция/)
  entities.extra = copy(3, 1)
  entities.chest = copy(2, 2)
  scene.atlas.boards.hold.map.pieces.push('chest')
  const next = buildProject(p)
  const { session } = t.session.workshop(t.build, next)
  const gm = session.view('gm')
  assert.deepEqual(gm.worldTools.created, [stamp])
  assert.equal(gm.map.board.id, 'hold')
  assert.equal(gm.map.tiles[1][3], 6)
  assert.equal(gm.map.marks[0].text, 'Тайник')
  assert.deepEqual(session.save().journal, before.journal)
  assert.deepEqual(session.save().boardExplored, before.boardExplored)
  assert.equal(session.view('a').entities.extra, undefined)
  assert.deepEqual(session.view('a').entities.chest.position, cell(2, 2))
  assert.doesNotMatch(JSON.stringify(session.view('a')), /Тайник|extra|worldTools|receipts/)
  const after = send(session, set('station', 'место', 'deck'))
  assert.equal(after.map.tiles[1][2], 0)
  assert.equal(after.map.landscape.rows[1][2], 'w')
  assert.deepEqual(after.entities[stamp].position, cell(2, 2))
  assert.deepEqual(after.entities.extra.position, cell(3, 1))
  assert.equal(session.view('a').entities.chest, undefined)
  send(session, { kind: 'batch', op: 'erase', actors: [stamp] })
  reopen(next, session.save())
  entities[stamp] = copy(2, 2)
  assert.throws(() => session.workshop(next, buildProject(p)), { code: 'INCOMPATIBLE', message: /копии/ })
})

test('Изменение формулы обзора открывает только увиденные клетки и записывает их в память выбранной фигуры', () => {
  const p = source()
  p.rules.types.Разведчик = scout()
  p.rules.types.Разведчик.fields.обзор = { type: 'Number', calc: 'self.ранг' }
  p.campaign.entities = { ira: { type: 'Разведчик' }, lev: { type: 'Разведчик', fields: cell(3, 0) } }
  p.campaign.scene.participants = ['ira', 'lev']
  p.campaign.scene.map = { ...map('ira', 'lev'), fog: { radius: 1, field: 'обзор' } }
  const t = table(p)
  t.send(assign('ira', 'a'))
  assert.equal(t.view().map.fog.rows[0], '2200')
  p.rules.types.Разведчик.fields.обзор.calc = 'self.ранг * 3'
  const next = buildProject(p)
  const { session } = t.session.workshop(t.build, next)
  assert.equal(session.view('a').map.fog.rows[0], '2222')
  assert.equal(session.view('b').map.fog.rows[0], '0000')
  assert.equal(session.view('a').entities.lev.controlled, false)
  assert.equal(t.view().map.fog.rows[0], '2200')
  p.rules.types.Разведчик.fields.обзор.calc = 'self.ранг'
  const narrow = session.workshop(next, t.build).session
  assert.equal(narrow.view('a').map.fog.rows[0], '2211')
  assert.equal(narrow.view('a').entities.lev, undefined)
  const loaded = reopen(t.build, narrow.save())
  assert.equal(loaded.view('a').map.fog.rows[0], '0000')
  send(loaded, assign('ira', 'a'))
  assert.equal(loaded.view('a').map.fog.rows[0], '2211')
})

test('У нового скрытого образца своё место в списке. Живые решения ведущего, копия и отмена штриха не теряются', () => {
  const p = source()
  p.rules.types.Разведчик = scout()
  const actor = () => ({ type: 'Разведчик' })
  p.campaign.entities = { cold: actor(), secret: actor(), visible: actor(), backup: actor() }
  p.campaign.scene.hidden = ['cold', 'secret']
  const t = table(p)
  t.send({ kind: 'hide', actor: 'cold', hidden: false })
  t.send({ kind: 'hide', actor: 'visible', hidden: true })
  t.send({ kind: 'hide', actor: 'cold', hidden: true })
  const [stamp] = t.send({ kind: 'stamp', source: 'cold', count: 1 }).worldTools.created
  t.send({ kind: 'batch', op: 'show', actors: ['secret'] })
  t.send({ kind: 'undoBrush' })
  p.campaign.entities.more = actor()
  p.campaign.scene.hidden.splice(1, 0, 'more')
  const to = buildProject(p)
  const { session } = t.session.workshop(t.build, to)
  assert.deepEqual(session.save().hidden, ['more', 'secret', 'visible', 'cold', stamp])
  assert.deepEqual(Object.keys(session.view('b').entities), ['backup'])
  assert.deepEqual(session.view('gm').worldTools.created, [stamp])
  assert.equal(session.view('gm').worldTools.canUndo, false)
  reopen(to, session.save())
})

test('Доверенный перенос не открывает произвольное удаление полей, смену типа, прав или порядка', () => {
  const p = patrol()
  p.campaign.ui = { fields: { Разведчик: { ранг: { visibility: 'owner' } } } }
  const t = table(p)
  t.send(assign('ira', 'a'))
  t.send(set('ira', 'ранг', 13))
  t.send({ kind: 'pause', paused: true })
  const q = structuredClone(p)
  q.description = 'новое правило'
  for (const options of [null, [], { replace: 'ira' }, { replace: ['ira', 'ira'] }, { pending: [] }])
    fail(t, q, /replace/, options)
  fail(t, q, /заготовкой/, { replace: ['ira'] })
  fail(t, q, /Заготовка/, { replace: ['lost'] })
  fail(t, p, /другая сборка/)
  for (const [edit, why] of [
    [r => { r.id = 'другая' }, /Другой проект/],
    [r => { r.campaign.scene.participants.reverse() }, /состав/],
    [r => { r.campaign.scene.hidden = ['lev'] }, /скрытых/],
    [r => { r.campaign.scene.map = map() }, /свободном режиме/],
    [r => { r.rules.types.Разведчик.fields.ранг = { type: 'Number', default: 1, max: 10 } }, /ранг/],
    [r => { delete r.campaign.ui.fields.Разведчик.ранг }, /Расширен доступ/],
    [r => { delete r.rules.types.Разведчик.fields.шаги
      delete r.rules.types.Разведчик.actions.Проба }, /шаги/],
  ]) {
    const other = structuredClone(p)
    edit(other)
    fail(t, other, why)
  }
  const bad = t.save()
  bad.assignments.ira = 'подмена'
  assert.throws(() => transferWorkshop(t.build, buildProject(q), bad), { code: 'INCOMPATIBLE' })
  assert.equal(t.view('gm').assignments.ira, 'a')
})

test('Имя NPBlank не отменяет проверку способностей, статуса, связей, вычислений или истории штампов', () => {
  for (const extra of [
    { actions: { Ход: { do: ['self.счёт += 1'] } } },
    { statuses: { Усталость: { duration: 2 } } },
    { relations: { другой: 'NPBlank_5?' } },
    { fields: { итог: { type: 'Number', calc: '1' } } },
    { fields: { список: { type: 'List<Number>' } } },
    {},
  ]) {
    const p = source()
    p.rules.types.NPBlank_5 = { fields: { счёт: 1 }, ...extra }
    p.campaign.entities.item = { type: 'NPBlank_5' }
    const t = table(p)
    if (!Object.keys(extra).length) {
      t.send({ kind: 'stamp', source: 'item', count: 1 })
      t.send({ kind: 'undoBrush' })
    }
    p.rules.types.Разведчик = scout()
    p.campaign.entities.item = { type: 'Разведчик' }
    fail(t, p, /заготовкой|образцом/, { replace: ['item'] })
  }
})

test('Первую динамическую карту, новую сетку, наложение и занятые после правок клетки движок отклоняет', () => {
  const p = source()
  p.rules.grid = 'both'
  p.rules.types.Разведчик = scout()
  p.campaign.entities.ira = { type: 'Разведчик' }
  p.campaign.scene.participants.push('ira')
  const empty = table(p)
  const dynamic = structuredClone(p)
  dynamic.rules.types.Пол = { fields: { цены: { type: 'List<List<Number>>', default: [[1, 1]] } } }
  dynamic.campaign.entities.board = { type: 'Пол' }
  dynamic.campaign.scene.map = { ...map(), terrain: { id: 'board', field: 'цены' } }
  fail(empty, dynamic, /статический/)
  p.campaign.scene.map = map('ira')
  fail(empty, p, /первой карты/)
  const t = table(p)
  t.send({ kind: 'place', actor: 'ira', ...cell(2, 0) })
  t.send({ kind: 'paint', cost: 0, cells: [cell(1, 0)] })
  p.campaign.scene.map.grid = 'hex'
  fail(t, p, /scene.map|сетка/)
  delete p.campaign.scene.map.grid
  p.campaign.scene.map.pieces.push('new')
  for (const x of [1, 2]) {
    p.campaign.entities.new = { type: 'Разведчик', fields: cell(x, 0) }
    fail(t, p, /позиция|совмещение/)
  }
  p.campaign.entities.new.fields.x = 3
  const to = buildProject(p)
  const { session } = t.session.workshop(t.build, to)
  assert.deepEqual(session.view('gm').entities.new.position, cell(3, 0))
  assert.deepEqual(session.view('gm').entities.ira.position, cell(2, 0))
  assert.equal(session.view('gm').map.tiles[0][1], 0)
  reopen(to, session.save())
})

test('До смены типа у заготовки есть своя позиция и закрытое значение. Замена переносит лист на другую клетку без чужих данных', () => {
  const p = source()
  p.rules.types.NPBlank_2 = { fields: { x: 0, y: 0, ранг: 100 } }
  p.rules.types.Учитель = { fields: {}, actions: {
    Учить: { params: { цель: 'NPBlank_2' }, do: ['цель.ранг += 1'] },
  } }
  p.campaign.entities = { ira: { type: 'NPBlank_2' }, tutor: { type: 'Учитель' } }
  p.campaign.scene.participants = ['ira', 'tutor']
  p.campaign.scene.map = map('ira')
  p.campaign.ui = { fields: { NPBlank_2: { ранг: { visibility: 'gm' } } },
    actions: { Учить: { input: { kind: 'entity', param: 'цель' } } } }
  const t = table(p)
  t.send(assign('tutor', 'b'))
  t.send(assign('ira', 'a'))
  t.send({ kind: 'action', actor: 'tutor', action: 'Учить', args: { цель: 'ira' } }, 'b')
  t.send({ kind: 'place', actor: 'ira', ...cell(1, 0) })
  assert.equal(t.view('b').journal.length, 1)
  assert.equal(t.view('b').entities.ira.fields.ранг, undefined)
  const before = t.save()
  p.rules.types.Разведчик = scout()
  p.campaign.entities.ira = { type: 'Разведчик', fields: { ...cell(2, 1), ранг: 3 } }
  const build = buildProject(p)
  const { session } = t.session.workshop(t.build, build, { replace: ['ira'] })
  assert.equal(session.view('a').entities.ira.controlled, true)
  assert.equal(session.view('b').entities.ira.fields.ранг, 3)
  assert.deepEqual(session.view('a').entities.ira.position, cell(2, 1))
  assert.deepEqual(session.save().journal[2].receipts, before.journal[2].receipts)
  assert.deepEqual(session.view('b').journal, [])
  assert.deepEqual(t.save(), before)
  reopen(build, session.save())
})

test('У нового героя живое ограничение, границы проверяются до замены. Ошибка не меняет сессию, отмену и права', () => {
  const p = source()
  p.rules.types.Отряд = { fields: { лимит: 10 } }
  p.rules.types.Боец = {
    fields: { здоровье: { type: 'Number', max: 'self.отряд.лимит' } }, relations: { отряд: 'Отряд' },
  }
  p.campaign.entities.squad = { type: 'Отряд' }
  p.campaign.scene.participants = ['squad']
  const t = table(p)
  t.send(assign('squad', 'a'))
  t.send({ kind: 'batch', op: 'set', actors: ['squad'], field: 'лимит', value: 4 })
  const before = t.view('gm')
  const original = t.save()
  p.campaign.entities.ira = { type: 'Боец', fields: { здоровье: 9 }, relations: { отряд: 'squad' } }
  p.campaign.scene.participants.push('ira')
  const rejected = buildProject(p)
  assert.throws(() => t.session.workshop(t.build, rejected), { code: 'INCOMPATIBLE', message: /ira.здоровье/ })
  assert.deepEqual(t.view('gm'), before)
  assert.deepEqual(t.save(), original)
  p.campaign.entities.ira.fields.здоровье = 4
  const to = buildProject(p)
  const { session } = t.session.workshop(t.build, to)
  assert.equal(session.view('a').entities.squad.controlled, true)
  assert.equal(session.view('a').entities.ira.fields.здоровье, 4)
  assert.equal(session.view('a').entities.ira.fields.отряд, 'squad')
  assert.equal(session.view('gm').worldTools.canUndo, false)
  assert.equal(t.send({ kind: 'undoBrush' }).entities.squad.fields.лимит, 10)
  assert.equal(session.view('gm').entities.squad.fields.лимит, 4)
  reopen(to, session.save())
})

test('Несовместимый лист не меняет порядок прошедших ходов, смысл старого штриха и историю скрытия', () => {
  for (const [kind, message] of [
    ['order', /порядок ходов/], ['field', /пакетной правки/], ['hide', /Видимость заготовки/],
  ]) {
    const p = source()
    p.rules.types = {
      NPBlank_1: { fields: { стаж: 2 } }, Следопыт: { fields: { ранг: 1 }, turnPriority: 10 },
      Связной: { fields: {}, turnPriority: 5 },
    }
    p.campaign.entities = { ira: { type: 'NPBlank_1' }, lev: { type: 'Связной' } }
    p.campaign.scene.participants = ['ira', 'lev']
    if (kind === 'order') p.campaign.scene.mode = 'turns'
    const t = table(p)
    if (kind === 'field') t.send({ kind: 'batch', op: 'set', actors: ['ira'], field: 'стаж', value: 4 })
    if (kind === 'hide') {
      t.send({ kind: 'hide', actor: 'ira', hidden: true })
      p.campaign.scene.hidden = ['ira']
    }
    p.campaign.entities.ira = { type: 'Следопыт' }
    fail(t, p, message, { replace: ['ira'] })
    if (kind === 'order') p.rules.types.Следопыт.turnPriority = 0
    if (kind === 'field') p.rules.types.Следопыт.fields.стаж = 0
    if (kind === 'hide') p.campaign.scene.hidden = []
    const to = buildProject(p)
    assert.throws(() => t.session.workshop(t.build, to, Object.create({ replace: ['ira'] })),
      { code: 'INCOMPATIBLE', message: /replace/ })
    const { session } = t.session.workshop(t.build, to, { replace: ['ira'] })
    assert.deepEqual(session.view('gm').turns, t.view('gm').turns)
    assert.equal(session.view('gm').entities.ira.hidden, kind === 'hide')
    assert.deepEqual(session.save().journal, t.save().journal)
    reopen(to, session.save())
  }
})
