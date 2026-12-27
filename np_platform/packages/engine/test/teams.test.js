import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../../project/index.js'
import { createSession, transferState } from '../index.js'
import { table } from '../qa/table.js'
import { ship } from '../qa/atlas.js'

const group = (label, ...members) => ({ label, members })
const assign = (actor, player = 'a') => ({ kind: 'assign', actor, player })
const end = actor => ({ kind: 'endTurn', actor })
const finish = actor => ({ kind: 'endTeam', actor })
const hide = (actor, hidden = true) => ({ kind: 'hide', actor, hidden })
const remove = actor => ({ kind: 'remove', actor })
const mode = mode => ({ kind: 'mode', mode })
const set = (actor, field, value) => ({ kind: 'set', actor, field, value })

function party(fog = false) {
  const source = JSON.parse(readFileSync(new URL('../../../examples/travel-five.json', import.meta.url)))
  const { scene } = source.campaign
  scene.mode = 'Fight'
  if (!fog) delete scene.map.fog
  scene.modes.Fight.teams = [
    group('  Север  ', 'p2', 'p1', 'p3'),
    group('Юг', 'p5', 'p4'),
  ]
  scene.modes.Fight.to = ['Travel']
  return source
}

function effects() {
  const source = party()
  const { Walker } = source.rules.types
  Walker.triggers = { Up: { event: 'up', do: ["self.signals += roll('d6')"] } }
  Walker.statuses = { Watch: {
    duration: 1, on_tick: ["self.steps += roll('d6')"], on_expire: ['self.energy -= 10'],
  } }
  source.campaign.scene.modes.Fight.turnStart = 'up'
  return source
}

test('Валидация Engine проверяет команды даже при передаче готовой сборки без Project', () => {
  const build = buildProject(party())
  const first = group('А', 'p1', 'p3', 'p2')
  const last = group('Б', 'p4', 'p5')
  const tryTeams = teams => {
    const bad = structuredClone(build)
    bad.scene.modes.Fight.teams = teams
    return createSession(bad)
  }
  for (const teams of [
    null, {}, [], [first], [null, last], [first, { ...last, extra: true }],
    [first, { label: 'Б', members: 'p4' }], [first, group('Б')],
    [first, group('Б', 'p5')], [first, group('Б', 'p4', 'p5', 'p1')],
    [first, group('Б', 'p4', 'p5', 'p4')], [first, group('Б', 'p4', 'p5', 'unknown')],
    ...['', '  ', ' А ', 'Я'.repeat(81), 'имя\0', 15].map(label => [first, { ...last, label }]),
  ]) assert.throws(() => tryTeams(teams), { code: 'MODE' })
  const label = 'Я'.repeat(80)
  assert.equal(tryTeams([{ ...first, label: ' ' + label + ' ' }, last]).view('gm').turns.team.label, label)
  build.scene.modes.Travel.teams = [first, last]
  assert.throws(() => createSession(build), { code: 'MODE' })
})

test('64 команды допустимы. В 65-й очередь не создаётся', () => {
  const build = buildProject(party())
  const { scene } = build
  scene.participants = []
  const teams = scene.modes.Fight.teams = []
  for (let i = 0; i < 65; i++) {
    const id = 'actor' + i
    scene.participants.unshift(id)
    teams.push(group('Группа ' + i, id))
    build.script.entities[id] = structuredClone(build.script.entities.p1)
    if (i === 63) {
      const session = createSession(build)
      assert.deepEqual(session.view('gm').turns.order, [...scene.participants].reverse())
    }
  }
  assert.throws(() => createSession(build), { code: 'MODE' })
})

test('У автора своя очерёдность. Приоритет типа, состав ГМа и состав зоны её не переопределяют', () => {
  const source = party()
  source.rules.types.Leader = { extends: 'Walker', turnPriority: -10 }
  source.campaign.entities.p4.type = 'Leader'
  const t = table(source)
  const { turns } = t.view()
  assert.deepEqual(turns.order, ['p2', 'p1', 'p3', 'p5', 'p4'])
  assert.deepEqual(turns.team, {
    label: 'Север', members: ['p2', 'p1', 'p3'], nextActor: 'p1', canEnd: false, nextLabel: 'Юг',
  })
  assert.equal(t.view('gm').turns.team.canEnd, true)
  assert.equal(t.send(end('p2')).turns.current, 'p1')
  const third = t.send({ kind: 'skip' }).turns
  assert.equal(third.team.nextActor, null)
  assert.equal(third.team.nextLabel, 'Юг')
  assert.equal(t.send(end('p3')).turns.current, 'p5')
  assert.equal(t.send(finish('p5')).turns.round, 2)
  assert.equal(t.send(mode('Travel')).turns.team, undefined)
  assert.equal(t.deny(finish('p2')).code, 'TURN')
  const chosen = t.send({ ...mode('turns'), participants: ['p4', 'p3', 'p2'] }).turns
  assert.deepEqual(chosen.participants, ['p4', 'p3', 'p2'])
  assert.deepEqual(chosen.order, ['p2', 'p3', 'p4'])
  assert.deepEqual(chosen.team.members, ['p2', 'p3'])
  t.reopen()
  assert.deepEqual(t.view('gm').turns, chosen)
})

test('Без teams остаётся приоритет типа, прежний вид и прежний снимок. endTeam не заменяет endTurn', () => {
  const source = party()
  delete source.campaign.scene.modes.Fight.teams
  source.rules.types.Leader = { extends: 'Walker', turnPriority: -10 }
  source.campaign.entities.p4.type = 'Leader'
  const t = table(source)
  t.send(assign('p4'))
  assert.deepEqual(t.view().turns.order, ['p4', 'p1', 'p2', 'p3', 'p5'])
  for (const turns of [t.view().turns, t.view('gm').turns, t.save().turns])
    assert.equal(Object.hasOwn(turns, 'team'), false)
  for (const user of ['gm', 'a']) assert.equal(t.deny(finish('p4'), user).code, 'MODE')
  assert.equal(t.send(end('p4'), 'a').turns.current, 'p1')
  t.reopen()
  assert.equal(t.view('gm').turns.current, 'p1')
})

test('Инициатива от лучшего действующего участника. Равенство сохраняет две авторские очередности', () => {
  for (const descending of [true, false]) {
    const source = party()
    const { Fight } = source.campaign.scene.modes
    Fight.teams = [group('А', 'p3', 'p1'), group('Б', 'p5', 'p2'), group('В', 'p4')]
    Fight.initiative = { field: 'signals', descending }
    const strengths = descending ? [4, 8, 1, 8, 8] : [5, 1, 8, 1, 1]
    for (const [i, score] of strengths.entries()) source.campaign.entities['p' + (i + 1)].fields.signals = score
    const t = table(source)
    assert.deepEqual(t.save().opening, strengths)
    assert.deepEqual(t.view().turns.order, ['p5', 'p2', 'p4', 'p1', 'p3'])
    assert.equal(t.view().turns.team.nextLabel, 'В')
    t.send(set('p3', 'signals', descending ? 12 : 0))
    t.send(end('p5'))
    t.reopen()
    assert.equal(t.view().turns.current, 'p2')
    assert.deepEqual(t.view().turns.order, ['p5', 'p2', 'p4', 'p1', 'p3'])
    t.send(mode('free'))
    const entered = t.send({ ...mode('Fight'), participants: ['p4', 'p2', 'p1', 'p5', 'p3'] })
    assert.deepEqual(entered.turns.order, ['p3', 'p1', 'p5', 'p2', 'p4'])
    assert.deepEqual(entered.journal.at(-1).initiative,
      [strengths[3], strengths[1], strengths[0], strengths[4], descending ? 12 : 0])
    t.send(remove('p3'))
    assert.equal(t.view().turns.current, 'p1')
    assert.deepEqual(t.view().turns.order, ['p1', 'p5', 'p2', 'p4'])
    t.reopen()
    assert.deepEqual(t.view().turns.order, ['p1', 'p5', 'p2', 'p4'])
  }
})

test('Право на остаток хода зависит от текущего назначения каждого следующего героя', () => {
  const t = table(party())
  t.send(assign('p2', 'b'))
  t.send(assign('p1'))
  assert.equal(t.deny(finish('p2'), 'a').code, 'CONTROL')
  assert.equal(t.deny(finish('p1'), 'a').code, 'TURN')
  assert.equal(t.deny(finish('p2'), 'b').code, 'CONTROL')
  assert.equal(t.view('b').turns.team.canEnd, false)
  assert.equal(t.send(end('p2'), 'b').turns.current, 'p1')
  assert.equal(t.view().turns.team.canEnd, false)
  t.send(assign('p3', 'b'))
  assert.equal(t.deny(finish('p1'), 'a').code, 'CONTROL')
  t.send(assign('p3'))
  assert.equal(t.view().turns.team.canEnd, true)
  t.send(assign('p3', null))
  assert.equal(t.deny(finish('p1'), 'a').code, 'CONTROL')
  t.send(assign('p3'))
  t.send({ kind: 'pause', paused: true })
  assert.equal(t.view().turns.team.canEnd, false)
  assert.equal(t.deny(finish('p1'), 'a').code, 'PAUSED')
  assert.equal(t.view('gm').turns.team.canEnd, true)
  assert.equal(t.deny(finish('p3')).code, 'TURN')
  t.send({ kind: 'pause', paused: false })
  assert.equal(t.send(finish('p1'), 'a').turns.current, 'p5')
  assert.deepEqual(t.save().journal.at(-1).refs, ['p1', 'p3'])
  t.send({ kind: 'pause', paused: true })
  assert.equal(t.send(finish('p5')).turns.current, 'p2')
  t.reopen()
  assert.equal(t.view('gm').turns.round, 2)
})

test('Конверт, старые версии, повторы и повторная выдача всех прав после .npsave', () => {
  const t = table(party())
  for (const id of ['p1', 'p2', 'p3']) t.send(assign(id))
  for (const invalid of [{ kind: 'endTeam' }, { ...finish('p2'), members: [] },
    { ...finish('p2'), team: 'Север' }, { ...finish('p2'), args: {} }])
    assert.equal(t.deny(invalid, 'a').code, 'INVALID')
  const stale = t.request(finish('p2'))
  t.send(assign('p5', 'b'))
  assert.equal(t.deny(stale, 'a').code, 'STALE')
  t.reopen()
  assert.equal(t.deny(stale, 'a').code, 'SESSION')
  assert.equal(t.view().turns.team.canEnd, false)
  for (const id of ['p2', 'p1', 'p3']) {
    assert.equal(t.deny(finish('p2'), 'a').code, 'CONTROL')
    t.send(assign(id))
  }
  assert.equal(t.view().turns.team.canEnd, true)
  const cmd = t.request(finish('p2'))
  const first = t.session.dispatch('a', cmd)
  assert.equal(first.ok, true)
  assert.equal(first.view.revision, cmd.revision + 1)
  assert.equal(first.view.turns.current, 'p5')
  assert.equal(t.deny({ ...cmd, kind: 'endTurn' }, 'a').code, 'CONFLICT')
  t.send(end('p5'))
  const saved = t.save()
  const reply = t.session.dispatch('a', cmd)
  assert.equal(reply.duplicate, true)
  assert.deepEqual(reply.view, t.view())
  assert.deepEqual(t.save(), saved)
  t.reopen()
  assert.equal(t.view().turns.current, 'p4')
})

test('Один endTeam даёт те же тики, старты, статусы и броски, что три endTurn', () => {
  const t = table(effects()), sequential = table(effects())
  for (const game of [t, sequential]) {
    for (const actor of game.view('gm').turns.order) game.send({ kind: 'apply', actor, status: 'Watch' })
  }
  const before = t.save()
  const view = t.send(finish('p2'))
  const entry = view.journal.at(-1)
  assert.equal(view.revision, before.revision + 1)
  assert.equal(view.journal.length, before.journal.length + 1)
  assert.equal(entry.kind, 'endTeam')
  assert.deepEqual(entry.refs, ['p2', 'p1', 'p3'])
  assert.deepEqual(entry.receipts.map(r => r.rolls.length), [1, 1, 1, 1, 1, 1])
  for (const id of ['p2', 'p1', 'p3']) sequential.send(end(id))
  const reference = sequential.save()
  assert.deepEqual(entry.receipts, reference.journal.slice(-3).flatMap(e => e.receipts))
  assert.deepEqual(t.save().world, reference.world)
  assert.deepEqual(t.save().turns, reference.turns)
  assert.deepEqual(view.entities.p1.statuses, {})
  assert.equal(view.entities.p5.statuses.Watch.remaining, 1)
  const guest = t.view()
  assert.deepEqual(guest.journal.map(row => row.kind), ['endTeam'])
  assert.equal(guest.journal[0].actor, 'p2')
  assert.doesNotMatch(JSON.stringify(guest.journal), /refs|receipts|rolls|p1|p3|p5|p4|Watch/)
  t.reopen()
  for (const id of ['p5', 'p4']) sequential.send(end(id))
  assert.equal(t.send(finish('p5')).turns.round, 2)
  assert.deepEqual(t.save().world, sequential.save().world)
  assert.deepEqual(t.save().turns, sequential.save().turns)
})

test('Поздний отказ и промежуточное столкновение откатывают всё окончание команды', () => {
  for (const blocked of [6, 10]) {
    const source = effects()
    // Лев на y=4, Ира на y=2, Нина на y=6, Майя на y=10.
    // При старте Нины или Майи она попадает на занятую клетку Льва.
    const { Walker } = source.rules.types
    Walker.triggers.Up.do.push('self.y = self.y == ' + blocked + ' ? 4 : self.y')
    // Следующий старт мог бы убрать перекрытие с Ниной.
    if (blocked === 6) {
      Walker.relations = { scout: 'Walker?' }
      source.campaign.entities.p5.relations = { scout: 'p3' }
      Walker.triggers.Up.do.push({ if: 'self.scout != null', then: ['self.scout.y = 6'] })
    }
    const t = table(source)
    t.send({ kind: 'apply', actor: 'p2', status: 'Watch' })
    for (const actor of ['p2', 'p1', 'p3']) t.send(assign(actor))
    assert.equal(t.deny(finish('p2')).code, 'MAP')
    assert.equal(t.deny(finish('p2'), 'a').code, 'RULE')
    const after = t.send(end('p2'), 'a')
    assert.equal(after.turns.current, 'p1')
    assert.equal(after.entities.p2.fields.energy, 990)
    assert.deepEqual(after.entities.p2.statuses, {})
    t.reopen()
  }
})

test('Скрытые участники не дают перепрыгнуть к видимому соседу или раскрыть чужую команду', () => {
  const t = table(party())
  for (const id of ['p1', 'p2', 'p3']) t.send(assign(id))
  t.send(hide('p1'))
  t.send(hide('p5'))
  assert.deepEqual(t.view().turns.team, {
    label: 'Север', members: ['p2', 'p3'], nextActor: null, canEnd: false,
  })
  assert.equal(t.deny(finish('p2'), 'a').code, 'CONTROL')
  assert.equal(t.view('gm').turns.team.nextActor, 'p1')
  assert.equal(t.view('gm').turns.team.nextLabel, 'Юг')
  t.send(finish('p2'))
  assert.equal(t.view().turns.current, null)
  assert.equal(Object.hasOwn(t.view().turns, 'team'), false)
  assert.doesNotMatch(JSON.stringify(t.view()), /"p1"|"p5"|Юг|endTeam|refs/)
  assert.equal(t.save().journal.at(-1).public, undefined)
  t.send(hide('p1', false))
  t.send(hide('p5', false))
  t.reopen()
  assert.deepEqual(t.view().journal, [])
  t.send(finish('p5'))
  assert.equal(t.view().journal.length, 1)
  t.send(hide('p4'))
  assert.deepEqual(t.view().journal, [])
  t.reopen()
  assert.deepEqual(t.view().journal, [])
})

test('За туманом следующая цель неизвестна. Новая видимость не открывает старую запись команды', () => {
  const source = party(true)
  source.campaign.scene.modes.Fight.teams = [group('Зима', 'p1', 'p5', 'p3'), group('Лето', 'p4', 'p2')]
  const t = table(source)
  t.send(assign('p1'))
  t.send(assign('p3', 'b'))
  assert.deepEqual(t.view().turns.team, {
    label: 'Зима', members: ['p1', 'p3'], nextActor: null, canEnd: false, nextLabel: 'Лето',
  })
  assert.equal(t.view('b').turns.team.nextActor, 'p5')
  assert.equal(t.view('observer').turns.team, undefined)
  t.send(finish('p1'))
  assert.deepEqual(t.save().journal.at(-1).witnesses, ['b'])
  assert.deepEqual(t.view().journal, [])
  assert.equal(t.view('b').journal[0].kind, 'endTeam')
  assert.doesNotMatch(JSON.stringify(t.view('b').journal), /p5|p3|refs|receipts|witnesses/)
  t.send({ kind: 'place', actor: 'p5', x: 3, y: 3 })
  assert.ok(t.view().entities.p5)
  assert.deepEqual(t.view().journal, [])
  t.reopen()
  t.send(assign('p1'))
  t.send(assign('p3', 'b'))
  assert.deepEqual(t.view().journal, [])
  assert.equal(t.view('b').journal[0].kind, 'endTeam')
})

test('ГМ может добавить запасного при входе, но нельзя вызвать чужого или уже удалённого', () => {
  const source = party()
  const { scene } = source.campaign
  scene.mode = 'Travel'
  scene.modes.Fight.participants = ['p1', 'p4']
  scene.modes.Fight.teams = [group('Звено', 'p2', 'p1'), group('Дозор', 'p4')]
  const t = table(source)
  t.send(assign('p2'))
  for (const participants of [['p5'], ['p1', 'p3'], ['p2', 'p2'], ['elsewhere']])
    assert.equal(t.deny({ ...mode('Fight'), participants }).code, 'MODE')
  t.send(mode('turns'))
  assert.deepEqual(t.view().turns.order, ['p1', 'p4'])
  assert.deepEqual(t.view().turns.team.members, ['p1'])
  assert.equal(t.view().entities.p2.assigned, true)
  assert.equal(t.view().entities.p2.controlled, false)
  t.send(mode('free'))
  t.send({ ...mode('Fight'), participants: ['p4', 'p1', 'p2'] })
  assert.deepEqual(t.view().turns.order, ['p2', 'p1', 'p4'])
  assert.equal(t.view().entities.p2.controlled, true)
  assert.equal(t.send(remove('p2')).turns.current, 'p1')
  assert.equal(t.view().entities.p2.assigned, false)
  assert.equal(t.send(remove('p4')).turns.team.nextLabel, undefined)
  assert.equal(t.send(finish('p1')).turns.round, 2)
  assert.equal(t.send(remove('p1')).turns.round, 0)
  assert.equal(t.view().turns.team, undefined)
  t.send(mode('Travel'))
  assert.equal(t.deny({ ...mode('Fight'), participants: ['p2'] }).code, 'MODE')
  assert.deepEqual(t.send(mode('Fight')).turns.order, [])
  t.reopen()
  assert.equal(t.view().turns.current, null)
  assert.equal(t.view().turns.team, undefined)
})

test('У единственной действующей команды пропускается только остаток раунда', () => {
  const source = effects()
  source.campaign.scene.modes.Fight.participants = ['p3', 'p1', 'p2']
  const t = table(source)
  for (const id of ['p1', 'p3']) t.send(assign(id))
  t.send(end('p2'))
  assert.deepEqual(t.view().turns.team, {
    label: 'Север', members: ['p2', 'p1', 'p3'], nextActor: 'p3', canEnd: true,
  })
  const { turns } = t.send(finish('p1'), 'a')
  assert.equal(turns.round, 2)
  assert.equal(turns.current, 'p2')
  assert.equal(turns.team.canEnd, false)
  assert.equal(t.save().journal.at(-1).receipts.length, 4)
  assert.equal(t.send(finish('p2')).turns.round, 3)
  assert.equal(t.save().journal.at(-1).receipts.length, 6)
  t.reopen()
  assert.equal(t.view().turns.round, 3)
})

test('Зона с псевдонимом на основной карте пропускает удалённого и добавляет запасного', () => {
  const source = party()
  const { scene } = source.campaign
  scene.mode = 'Travel'
  scene.modes.Fight.participants = ['p3', 'p1']
  scene.modes.Fight.initiative = { field: 'signals' }
  scene.zones = [{ mode: 'turns', cells: [{ x: 3, y: 2 }], participants: ['p4', 'p1', 'p2', 'p5'] }]
  const t = table(source)
  t.send(assign('p1'))
  t.send(remove('p5'))
  t.send(set('p4', 'signals', 4))
  const move = { kind: 'route', action: 'Walk', actor: 'p1', args: { x: 5, y: 2 } }
  assert.deepEqual(t.check(move).path, [{ x: 3, y: 2 }])
  const entered = t.send(move, 'a')
  assert.equal(entered.mode.id, 'Fight')
  assert.deepEqual(entered.turns.order, ['p4', 'p2', 'p1'])
  assert.deepEqual(t.save().journal.at(-1).initiative, [4, 0, 0])
  assert.deepEqual(entered.turns.team.members, ['p4'])
  assert.equal(t.send(finish('p4')).turns.current, 'p2')
  t.reopen()
  assert.equal(t.view().turns.team.label, 'Север')
  const bad = structuredClone(t.build)
  bad.scene.modes.Fight.teams[1].members = ['p5']
  assert.throws(() => createSession(bad), { code: 'ZONE' })
})

test('Дополнительные доски проверяют покрытие каждой зоны и инициативу ручного резерва', () => {
  const source = ship()
  const { scene } = source.campaign
  const { Fight } = scene.modes
  scene.participants.push('station')
  Fight.teams = [group('Один', 'ira'), group('Два', 'lev')]
  Fight.participants = ['ira']
  const hold = scene.atlas.boards.hold
  hold.zones[0].participants = ['ira', 'lev']
  const t = table(source)
  const bad = structuredClone(t.build)
  bad.scene.atlas.boards.hold.zones[0].participants.push('station')
  assert.throws(() => createSession(bad), { code: 'ZONE' })
  bad.scene.modes.Fight.teams[0].members.push('station')
  assert.throws(() => createSession(bad), { code: 'MODE' })
  const patched = structuredClone(source)
  patched.campaign.scene.modes.Fight.teams[0].members.push('station')
  const reserve = table(patched)
  assert.equal(reserve.deny({ ...mode('Fight'), participants: ['station'] }).code, 'MODE')
  t.send(assign('ira'))
  t.send(assign('lev'))
  t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  const next = t.send({ kind: 'action', actor: 'lev', action: 'Шаг', args: { x: 4, y: 2 } }, 'a')
  assert.equal(next.map.board.id, 'hold')
  assert.deepEqual(next.turns.order, ['lev', 'ira'])
  assert.equal(next.turns.team.label, 'Два')
  assert.equal(t.send(finish('lev'), 'a').turns.current, 'ira')
  t.reopen()
  assert.equal(t.view('gm').turns.team.label, 'Один')
})

test('Переход по действию и ручной переход игрока выбирают команды нового режима', () => {
  const source = party()
  const { scene } = source.campaign
  scene.mode = 'Travel'
  scene.modes.Travel.after = [{ action: 'Signal', to: 'Fight' }]
  scene.modes.Fight.to = ['Guard']
  scene.modes.Guard = {
    flow: 'turns', teams: [group('Стража', 'p3', 'p4'), group('Смена', 'p2', 'p1', 'p5')],
    participants: ['p4', 'p2', 'p3'], to: ['Travel'],
  }
  const t = table(source)
  for (const actor of ['p1', 'p2', 'p3', 'p4']) t.send(assign(actor))
  const response = t.send({ kind: 'action', actor: 'p1', action: 'Signal' }, 'a')
  assert.equal(response.turns.team.label, 'Север')
  assert.equal(t.save().journal.at(-1).after, 0)
  const guard = t.send({ ...mode('Guard'), actor: 'p2' }, 'a')
  assert.deepEqual(guard.turns.order, ['p3', 'p4', 'p2'])
  assert.deepEqual(guard.turns.team, {
    label: 'Стража', members: ['p3', 'p4'], nextActor: 'p4', nextLabel: 'Смена', canEnd: true,
  })
  assert.equal(t.send(finish('p3'), 'a').turns.team.label, 'Смена')
  assert.equal(t.send({ ...mode('Travel'), actor: 'p2' }, 'a').turns.team, undefined)
  t.reopen()
  assert.equal(t.view('gm').turns.mode, 'free')
})

test('Сверка журнала отказывает при подмене прав, оставшегося состава, стартов и публичных полей', () => {
  const t = table(effects())
  for (const id of ['p1', 'p2', 'p3']) t.send(assign(id))
  const cmd = t.request(finish('p2'))
  t.send(cmd, 'a')
  const good = t.save()
  const check = (edit, code = 'STATE') => {
    const bad = structuredClone(good)
    edit(bad.journal.at(-1), bad)
    assert.throws(() => t.session.restore(bad), { code })
    assert.deepEqual(t.save(), good)
  }
  check(entry => { entry.user = 'other' }, 'CONTROL')
  check((entry, state) => {
    state.journal[0].command.player = state.assignments.p1 = 'b'
    state.journal[0].text = 'Ира — управляет b'
  }, 'CONTROL')
  check(entry => { entry.refs.pop() })
  check(entry => { entry.refs.push('p5') })
  check(entry => { entry.refs.reverse() })
  check(entry => { entry.public.refs = ['p1'] })
  check(entry => { entry.public.kind = 'endTurn' })
  check(entry => { entry.receipts.pop() })
  check(entry => { entry.receipts[3].events[0].id = 'p4' })
  check(entry => { entry.receipts[1].events[0].name = 'other' })
  check((entry, state) => { state.turns.round++ })
  check((entry, state) => { state.turns.current = 'p1' })
  check((entry, state) => { state.turns.team = { label: 'Другая' } })
  assert.equal(t.session.dispatch('a', cmd).duplicate, true)
  t.reopen()
  assert.deepEqual(t.save().journal, good.journal)
})

test('Перенос .npprj и .npsave в другую редакцию сохраняет очереди и переименовывает журнал', () => {
  const source = effects()
  const t = table(decodeProject(encodeProject(source)))
  for (const actor of ['p2', 'p1', 'p3']) t.send(assign(actor))
  t.send(end('p2'), 'a')
  t.reopen()
  t.send(assign('p1'))
  t.send(assign('p3'))
  t.send(finish('p1'), 'a')
  const saved = decodeSave(encodeSave(t.build, t.save()), t.build)
  const edition = structuredClone(source)
  edition.campaign.ui.entities.p1.label = 'Проводник'
  edition.rules.types.Walker.fields.extra = 7
  const to = buildProject(decodeProject(encodeProject(edition)))
  const { state } = transferState(t.build, to, saved)
  const next = createSession(to, { state: decodeSave(encodeSave(to, state), to) })
  assert.deepEqual(next.view('gm').turns, t.view('gm').turns)
  assert.deepEqual(next.save().journal.at(-1).receipts, saved.journal.at(-1).receipts)
  assert.equal(next.save().world.seed, saved.world.seed)
  assert.equal(next.view('a').journal.at(-1).text, 'Проводник завершает ход команды')
  assert.equal(next.view('a').entities.p1.fields.extra, 7)
  const { sessionId, revision } = next.view('gm')
  assert.equal(next.dispatch('gm', { ...finish('p5'), sessionId, revision, requestId: 7 }).ok, true)
  assert.equal(next.view('gm').turns.current, 'p2')
  assert.equal(next.view('a').turns.team.canEnd, false)
  assert.deepEqual(next.restore(next.save()).turns, next.view('gm').turns)
  for (const change of [
    fight => { fight.teams.reverse() },
    fight => { fight.teams[0].members.reverse() },
    fight => { fight.teams[1].label = 'Другая' },
    fight => { delete fight.teams },
  ]) {
    const changed = structuredClone(source)
    change(changed.campaign.scene.modes.Fight)
    assert.throws(() => transferState(t.build, buildProject(changed), saved), { code: 'INCOMPATIBLE' })
  }
  assert.deepEqual(t.save(), saved)
})

test('Разведка промежуточного хода остаётся в памяти отряда на общей ревизии', () => {
  const source = party(true)
  source.campaign.scene.modes.Fight.turnStart = 'up'
  const { Walker } = source.rules.types
  Walker.relations = { scout: 'Walker?' }
  source.campaign.entities.p3.relations = { scout: 'p1' }
  Walker.triggers = { Up: { event: 'up', do: [
    { if: 'self.y == 2', then: ['self.x = 20'] },
    { if: 'self.scout != null', then: ['self.scout.x = 2'] },
  ] } }
  const t = table(source), sequential = table(source)
  for (const game of [t, sequential]) {
    for (const id of ['p1', 'p2', 'p3']) game.send(assign(id))
    assert.equal(game.view().map.fog.rows[2][20], '0')
  }
  for (const id of ['p2', 'p1', 'p3']) sequential.send(end(id), 'a')
  const result = t.send(finish('p2'), 'a')
  assert.equal(result.map.fog.rows[2][20], '1')
  assert.deepEqual(result.map, sequential.view().map)
  assert.deepEqual(t.save().world, sequential.save().world)
  assert.equal(t.save().explored.p1.every(run => run[3] <= result.revision), true)
  t.reopen()
  t.send(assign('p1'))
  assert.equal(t.view().map.fog.rows[2][20], '1')
  assert.equal(t.view('b').map.fog.rows[2][20], '0')
})

test('Личная вещь на промежуточном старте закрывает сводку постороннему. Ссылку нельзя удалить из сейва', () => {
  const source = effects()
  const { types } = source.rules
  types.Token = { relations: { owner: 'Walker?' }, fields: { uses: 0 } }
  types.Walker.relations = { badge: 'Token?' }
  types.Walker.triggers.Up.do.push({ if: 'self.badge != null', then: ['self.badge.uses += 1'] })
  source.campaign.entities.secret = { type: 'Token', relations: { owner: 'p1' } }
  source.campaign.entities.p1.relations = { badge: 'secret' }
  source.campaign.ui.entities.secret = { ownerField: 'owner' }
  const t = table(source)
  for (const actor of ['p1', 'p2', 'p3']) t.send(assign(actor))
  t.send(assign('p4', 'b'))
  const view = t.send(finish('p2'), 'a')
  assert.equal(view.entities.secret.fields.uses, 1)
  assert.equal(view.journal.at(-1).kind, 'endTeam')
  assert.doesNotMatch(JSON.stringify(t.view('b')), /secret|endTeam|receipts|refs/)
  const bad = t.save()
  const entry = bad.journal.at(-1)
  assert.deepEqual(entry.refs, ['p2', 'p1', 'p3', 'secret'])
  assert.deepEqual(entry.witnesses, ['a'])
  entry.refs.pop()
  assert.throws(() => t.session.restore(bad), { code: 'STATE' })
  t.reopen()
  t.send(assign('p1'))
  assert.equal(t.view().entities.secret.fields.uses, 1)
  assert.equal(t.view().journal.at(-1).kind, 'endTeam')
  assert.deepEqual(t.view('b').journal, [])
})

test('Превышение лимита при последнем старте отменяет ранние броски и оставляет requestId свободным', () => {
  const source = effects()
  source.rules.types.Walker.triggers.Up.do.push({
    if: 'self.y == 10', then: Array(12).fill('self.energy -= 1'),
  })
  const build = buildProject(source)
  const options = { seed: 414, maxSteps: 8 }
  const session = createSession(build, options)
  const reference = createSession(build, options)
  const first = session.view('gm')
  const request = { sessionId: first.sessionId, requestId: 7, revision: first.revision, ...finish('p2') }
  const before = session.save()
  assert.equal(session.dispatch('gm', request).code, 'LIMIT')
  assert.deepEqual(session.save(), before)
  for (const game of [session, reference]) {
    const { sessionId } = game.view('gm')
    assert.ok(game.dispatch('gm', { ...request, sessionId, ...end('p2') }).ok)
  }
  assert.deepEqual(session.save().world, reference.save().world)
  assert.deepEqual(session.save().journal[0].receipts, reference.save().journal[0].receipts)
})
