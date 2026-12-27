import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject } from '../../project/index.js'
import { copy, Draft, hasSpecificMembership, newProject, referencesTo, removeEntity, setMembership } from '../model.js'
import {
  checkZone, includeParticipant, membershipConflicts, modeErrors, modeUses, removeMode, writeMode, zoneInitiativeIssue,
} from '../modes.js'
import { checkTeams, initialTeams, teamOrder, teamRoster } from '../teams.js'

const team = (label, ...members) => ({ label, members })

function project() {
  const s = newProject('Караул')
  s.rules.types.Страж = { fields: { скорость: 1, карта: 'start' } }
  const scene = s.campaign.scene
  scene.participants = ['a', 'b', 'c', 'd', 'e']
  for (const [id, скорость] of Object.entries({ a: 2, b: 8, c: 8, d: 8, e: 5, f: 1 })) {
    s.campaign.entities[id] = { type: 'Страж', fields: { скорость } }
  }
  scene.mode = 'turns'
  scene.modes = { Fight: { flow: 'turns', teams: [team('Лес', 'a', 'd', 'b'), team('Порт', 'e', 'c')] } }
  return s
}

test('Прогноз команды учитывает лучшую инициативу среди активных и два устойчивых порядка', () => {
  const source = project()
  const { teams } = source.campaign.scene.modes.Fight
  const active = new Set(['c', 'e', 'a', 'b', 'd'])
  const preview = initiative => teamOrder(source, null, teams, active, initiative)
    .map(t => [t.label, ...t.members.map(actor => actor.id)])
  const field = 'скорость'
  assert.deepEqual(preview(), [['Лес', 'a', 'd', 'b'], ['Порт', 'e', 'c']])
  assert.deepEqual(preview({ field }), [['Лес', 'd', 'b', 'a'], ['Порт', 'c', 'e']])
  assert.deepEqual(preview({ field, descending: false }), [['Лес', 'a', 'd', 'b'], ['Порт', 'e', 'c']])
  active.delete('a')
  assert.deepEqual(preview({ field, descending: false }), [['Порт', 'e', 'c'], ['Лес', 'd', 'b']])
  active.delete('d')
  active.delete('b')
  assert.deepEqual(preview({ field }), [['Порт', 'c', 'e']])
  active.clear()
  assert.deepEqual(preview(), [])
  assert.deepEqual(source, project())
})

test('Черновик и Project одинаково отвергают неверную таблицу. Ошибка ведёт в форму конкретного режима', () => {
  for (const teams of [
    null, {}, [], [team('1', 'a')], [null, team('2', 'b')], [team('1', 'a'), {}],
    ...['', '  ', ' Лес ', 'х'.repeat(81), 0, 'a\0b'].map(label => [team('Лес', 'a', 'd', 'b'), team(label, 'c', 'e')]),
    [team('1', 'a', 'b', 'c'), team('2', 'd', 'e', 'c')],
    [team('1', 'a', 'b', 'c', 'a'), team('2', 'd', 'e')],
    [team('1', 'a', 'b', 'c'), team('2', 'd', 'e', 'f')],
    [team('1', 'a', 'b', 'c'), team('2', 'd')],
    [team('1', 'a', 'b', 'c', 'd', 'e'), team('2')],
    [team('1', 'a', 'b', 'c'), { ...team('2', 'd', 'e'), extra: false }],
    Array.from({ length: 65 }, (_, i) => team(String(i), 'a')),
  ]) {
    const source = project(), draft = new Draft(source)
    const mode = { flow: 'turns', teams }
    assert.throws(() => draft.edit('Правка', s => writeMode(s, null, 'Fight', 'Fight', mode)))
    assert.equal(draft.past.length, 0)
    assert.equal(draft.dirty, false)
    source.campaign.scene.modes.Fight = mode
    assert.deepEqual(modeErrors(source).map(error => error.modeId), ['Fight'])
    assert.throws(() => buildProject(source))
  }
  const s = project(), mode = s.campaign.scene.modes.Fight
  assert.throws(() => writeMode(s, null, null, 'Test', { ...mode, flow: 'free' }), /свободного/)
  assert.doesNotThrow(() => checkTeams(s.campaign.scene, mode))
  assert.doesNotThrow(() => buildProject(s))
})

test('Состав режима, стартовая карта, зоны дополнительных карт и запас различаются при редактировании', () => {
  const source = project(), { scene } = source.campaign
  scene.map = { x: 'x', y: 'y', terrain: [[1]], pieces: [] }
  const zone = (mode, ...participants) => ({ mode, participants, cells: [{ x: 0, y: 0 }] })
  scene.zones = [zone('turns', 'b', 'a')]
  scene.atlas = { id: 'a', field: 'карта', home: 'start', boards: {
    hall: { label: 'Зал', map: copy(scene.map), zones: [zone('Fight', 'c', 'b')] },
  } }
  const zones = modeUses(scene, 'Fight').zones
  const { active, required } = teamRoster(scene, ['a'], zones)
  assert.deepEqual([...active], ['a'])
  assert.deepEqual([...required], ['a', 'b', 'c'])
  const def = { flow: 'turns', participants: ['a'], teams: initialTeams(required) }
  writeMode(source, null, 'Fight', 'Fight', def)
  assert.deepEqual(scene.modes.Fight.teams, [team('Команда 1', 'a', 'b'), team('Команда 2', 'c')])
  assert.equal(modeErrors(source).length, 0)
  assert.doesNotThrow(() => buildProject(source))
  assert.throws(() => checkZone(scene, 'turns', ['d']), /назначьте/)
  assert.throws(() => writeMode(source, null, 'Fight', 'Fight', {
    ...def, teams: [team('Зал', 'a'), team('Порт', 'b')],
  }), /«c».*зоны/)
  def.teams[0].members.push('d')
  assert.doesNotThrow(() => checkZone(scene, 'turns', ['d']))
  assert.equal(def.participants.includes('d'), false)
  assert.equal(listMembers(def).includes('e'), false)
  assert.deepEqual(modeErrors(source), [])
})

const listMembers = mode => mode.teams.flatMap(t => t.members)

test('Переназначение зоны при удалении режима не обходит составы команд', () => {
  const s = project(), { scene } = s.campaign
  scene.modes.Alternate = { flow: 'turns' }
  scene.mode = 'Alternate'
  scene.modes.Fight.participants = ['a', 'b']
  scene.modes.Fight.teams = [team('Лес', 'a'), team('Порт', 'b')]
  scene.zones = [{ mode: 'Alternate', participants: ['c'] }]
  const before = copy(s)
  assert.throws(() => removeMode(scene, 'Alternate', 'Fight'), /«c»/)
  assert.deepEqual(s, before)
  scene.modes.Fight.teams[1].members.push('c')
  removeMode(scene, 'Alternate', 'Fight')
  assert.equal(scene.zones[0].mode, 'Fight')
})

test('Новый участник получает явно выбранную команду в каждом режиме с полным составом', () => {
  const source = project(), { scene } = source.campaign
  scene.modes.toString = copy(scene.modes.Fight)
  scene.modes.Отдельный = { ...copy(scene.modes.Fight), participants: ['a', 'b'] }
  const before = copy(source)
  const choices = new Map([['Fight', 0]])
  assert.throws(() => setMembership(scene, 'f', true, choices), /toString/)
  assert.deepEqual(source, before)
  choices.set('toString', 1)
  setMembership(scene, 'f', true, choices)
  setMembership(scene, 'f', true)
  assert.deepEqual(scene.modes.Fight.teams[0].members, ['a', 'd', 'b', 'f'])
  assert.deepEqual(scene.modes.toString.teams[1].members, ['e', 'c', 'f'])
  assert.deepEqual(scene.modes.Отдельный, before.campaign.scene.modes.Отдельный)
  assert.ok(hasSpecificMembership(scene, 'f'))
  assert.ok(referencesTo(source, 'f').includes('Команда «Лес» · Fight'))
  assert.deepEqual(modeErrors(source), [])
  assert.doesNotThrow(() => buildProject(source))
  setMembership(scene, 'f', false)
  assert.deepEqual(source, before)
})

test('Заслон. Инициатива, участие и команды меняются одним шагом только после явного выбора для каждого режима', async () => {
  const source = await example('outpost'), { modes } = source.campaign.scene
  modes.Fight.teams = [team('Лес', 'ira'), team('Порт', 'lev')]
  modes.Fight.initiative = { field: 'скорость', descending: false }
  modes.Watch = { flow: 'turns', initiative: { field: 'скорость' } }
  modes.Scouts = { ...copy(modes.Watch), participants: ['ira'] }
  const inspection = inspect(source)
  assert.deepEqual(inspection.errors, [])
  const conflicts = membershipConflicts(source, inspection, 'Пост', 'post')
  assert.deepEqual(conflicts.map(c => c.key), ['Fight', 'Watch'])
  assert.deepEqual(conflicts[0].fields, ['раунд'])
  assert.deepEqual(membershipConflicts(source, inspection, 'Противник', 'scout'), [])
  const choices = new Map([['Fight', 1]]), order = new Map([['Fight', 'раунд']])
  const draft = new Draft(source)
  const add = () => draft.edit('Пост', s => includeParticipant(s, inspection, 'post', choices, order))
  assert.throws(add, /Watch.*скорость/)
  order.set('Watch', 'скорость')
  assert.throws(add, /Watch.*скорость/)
  assert.deepEqual(draft.value, source)
  assert.equal(draft.past.length, 0)
  assert.equal(draft.dirty, false)
  order.set('Watch', null)
  const untouched = copy(source)
  assert.throws(() => includeParticipant(untouched, inspection, 'post', new Map(), order), /Выберите команду/)
  assert.deepEqual(untouched, source)
  add()
  const updated = draft.value.campaign.scene.modes
  assert.deepEqual(updated.Fight.initiative, { field: 'раунд', descending: false })
  assert.deepEqual(updated.Fight.teams[1].members, ['lev', 'post'])
  assert.equal(Object.hasOwn(updated.Watch, 'initiative'), false)
  assert.deepEqual(updated.Scouts, modes.Scouts)
  assert.deepEqual(inspect(draft.value).errors, [])
  assert.equal(draft.past.length, 1)
  draft.travel()
  assert.deepEqual(draft.value, source)
  assert.equal(draft.dirty, false)
  draft.travel(true)
  assert.deepEqual(draft.value.campaign.scene.modes, updated)
})

test('Поле инициативы не нужно в запасе, но требуется в явном составе и зонах любой карты', () => {
  const source = project(), { scene, entities } = source.campaign
  source.rules.types.Маяк = { fields: { скорость: { type: 'Number?', default: null } } }
  entities.f = { type: 'Маяк' }
  const mode = scene.modes.Fight
  mode.participants = ['a', 'b']
  mode.initiative = { field: 'скорость' }
  scene.map = { x: 'x', y: 'y', terrain: [[1]], pieces: [] }
  scene.atlas = { id: 'a', field: 'карта', home: 'start', boards: {
    hall: { label: 'Зал', map: copy(scene.map) },
  } }
  const inspection = inspect(source)
  assert.deepEqual(inspection.errors, [])
  assert.deepEqual(membershipConflicts(source, inspection, 'Маяк', 'f'), [])
  includeParticipant(source, inspection, 'f')
  mode.teams[0].members.push('f')
  assert.deepEqual(modeErrors(source, inspection), [])
  assert.doesNotThrow(() => buildProject(source))
  assert.equal(zoneInitiativeIssue(source, inspection, 'Fight', ['a']), '')
  assert.match(zoneInitiativeIssue(source, inspection, 'turns', ['f']), /«f».*скорость/)
  assert.throws(() => writeMode(source, inspection, 'Fight', 'Fight', {
    ...mode, participants: ['a', 'f'],
  }), /«f».*скорость/)
  for (const board of [scene, scene.atlas.boards.hall]) {
    board.zones = [{ mode: 'turns', cells: [{ x: 0, y: 0 }], participants: ['f'] }]
    assert.match(modeErrors(source, inspection)[0].message, /«f».*скорость/)
    assert.throws(() => buildProject(source))
    delete board.zones
  }
  assert.deepEqual(modeErrors(source, inspection), [])
})

test('Удаление последнего участника команды не портит ни сущность, ни тренировку. Отмена возвращает составы', () => {
  const s = project(), { scene } = s.campaign
  scene.practice = ['e', 'c']
  const draft = new Draft(s)
  draft.edit('Удаление', source => removeEntity(source, 'e', 'campaign'))
  assert.deepEqual(draft.value.campaign.scene.modes.Fight.teams[1].members, ['c'])
  assert.deepEqual(draft.value.campaign.scene.practice, ['c'])
  const last = copy(draft.value)
  assert.throws(() => removeEntity(last, 'c', 'campaign'), /опустеет команда/)
  assert.deepEqual(last, draft.value)
  draft.travel()
  assert.deepEqual(draft.value, s)
  assert.equal(draft.dirty, false)
})
