import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject } from '../../project/index.js'
import {
  Draft, copy, detachPiece, newProject, referencesTo, removeEntity, setMembership, writeAction,
} from '../model.js'
import { grid, mapErrors, place, positions, presenceFields, setPresence } from '../board.js'
import { afterActions, modeErrors, modeUses, removeMode, writeMode } from '../modes.js'
import { addBoard, atlasErrors, boardSource, checkOtherPositions, editBoard } from '../atlas.js'
import { applyObstacles, planObstacles } from '../obstacles.js'

function project() {
  const s = newProject('Сигнал', 'signal')
  s.rules.types = {
    Фигура: { fields: { x: 2, y: 1, вышел: false, может: { type: 'Boolean?' } } },
    Страж: { extends: 'Фигура', fields: { наПосту: { type: 'Boolean', calc: 'self.вышел' } } },
    Моряк: {
      extends: 'Фигура',
      fields: { силы: 3 }, relations: { страж: 'Страж' },
      actions: {
        Окликнуть: { cost: { силы: 1 }, do: ['self.страж.вышел = true'] },
        Фонарь: { params: { x: 'Number', y: 'Number' }, do: ['self.силы = 3'] },
        Шаг: { params: { x: 'Number', y: 'Number' }, do: ['self.x = x', 'self.y = y'] },
      },
    },
  }
  s.campaign.entities = {
    reserve: { type: 'Страж' }, ira: { type: 'Моряк', relations: { страж: 'reserve' } },
  }
  const input = { kind: 'cell', x: 'x', y: 'y' }
  s.campaign.ui.actions = { Шаг: { input }, Фонарь: { input: { ...input, area: { shape: 'diamond', radius: 2 } } } }
  Object.assign(s.campaign.scene, {
    participants: ['ira'], map: { x: 'x', y: 'y', terrain: grid(9, 6), pieces: ['reserve', 'ira'] },
    modes: { Travel: { flow: 'free', movement: ['Шаг'] }, Camp: { flow: 'free' } },
    zones: [{ mode: 'Fight', cells: [{ x: 4, y: 4 }] }],
  })
  return s
}

test('reserve uses evaluated Boolean including inherited fields, retains coordinates but releases occupancy', () => {
  const s = project(), scene = s.campaign.scene
  assert.equal(mapErrors(s).length, 2)
  assert.deepEqual(presenceFields(s, inspect(s), 'Страж').map(([key]) => key), ['вышел', 'наПосту'])
  setPresence(s, null, 'reserve', 'наПосту')
  const inspection = inspect(s)
  assert.deepEqual(inspection.errors, [])
  const { reserve, cells, markers, pieces } = positions(s, inspection)
  assert.ok(reserve.has('reserve'))
  assert.deepEqual(cells.get('2,1'), ['ira'])
  assert.deepEqual(markers.get('2,1'), ['ira', 'reserve'])
  assert.deepEqual(pieces.get('reserve'), { x: 2, y: 1 })
  assert.deepEqual(mapErrors(s, inspection), [])
  assert.deepEqual(buildProject(s).scene.map.presence, { reserve: 'наПосту' })
  place(s, inspection, 'ira', 2, 1)
  place(s, inspection, 'reserve', 2, 1)
  assert.throws(() => place(s, inspection, 'reserve', -1, 0), /пределами/)
  s.campaign.entities.reserve.fields.вышел = true
  const active = inspect(s)
  assert.equal(active.errors.length, 1)
  setPresence(s, null, 'reserve', 'вышел')
  assert.equal(mapErrors(s, active).length, 2)
  assert.throws(() => place(s, active, 'ira', 2, 1), /занята/)
  place(s, active, 'ira', 1, 1)
  assert.deepEqual(inspect(s).errors, [])
  detachPiece(scene.map, 'reserve')
  assert.ok(!Object.hasOwn(scene.map, 'presence'))
})

test('generator protects open reserve positions, tolerates dormant walls and keeps zones intact', () => {
  const s = project()
  const { map, zones } = s.campaign.scene
  setPresence(s, null, 'reserve', 'вышел')
  place(s, null, 'reserve', 6, 3)
  const before = copy(zones)
  const plan = planObstacles(s, null, 249)
  assert.equal(plan.keep[3 * 9 + 6], 3)
  applyObstacles(s, null, plan, plan.order.length)
  assert.equal(map.terrain[3][6], 1)
  assert.equal(map.terrain[4][4], 1)
  assert.deepEqual(zones, before)
  map.terrain[3][6] = 0
  assert.deepEqual(mapErrors(s), [])
  assert.deepEqual(inspect(s).errors, [])
  assert.doesNotThrow(() => planObstacles(s, null, 249))
  s.campaign.entities.reserve.fields.x = 9
  assert.match(mapErrors(s)[0].message, /пределами/)
  assert.throws(() => planObstacles(s, null, 249), /положение/)
})

test('presence follows copied pieces only and remains board local for shared coordinates and removal', () => {
  const s = project(), scene = s.campaign.scene
  setPresence(s, null, 'reserve', 'вышел')
  for (const pieces of ['none', 'party', 'all'])
    addBoard(s, inspect(s), { key: pieces, label: pieces, pieces, clone: true, zones: true })
  const { none, party, all } = scene.atlas.boards
  assert.ok(!Object.hasOwn(none.map, 'presence') && !Object.hasOwn(party.map, 'presence'))
  assert.deepEqual(all.map.presence, { reserve: 'вышел' })
  assert.notEqual(all.map.presence, scene.map.presence)
  assert.deepEqual(atlasErrors(s, inspect(s)), [])
  assert.doesNotThrow(() => checkOtherPositions(s, null, null, 'reserve', 2, 1))
  assert.doesNotThrow(() => checkOtherPositions(s, null, null, 'ira', 2, 1))
  assert.throws(() => checkOtherPositions(s, null, null, 'reserve', -1, 1), /клетки нет/)
  editBoard(s, 'all', next => setPresence(next, null, 'reserve', null))
  assert.equal(scene.map.presence.reserve, 'вышел')
  assert.equal(atlasErrors(s)[0].boardKey, 'all')
  assert.throws(() => checkOtherPositions(s, null, null, 'ira', 2, 1), /занята/)
  assert.throws(() => setMembership(scene, 'reserve', true), /условие появления/)
  assert.ok(referencesTo(s, 'reserve').some(label => label.includes('Условие появления')))
  editBoard(s, 'all', next => setPresence(next, null, 'reserve', 'вышел'))
  removeEntity(s, 'reserve', 'campaign')
  assert.ok(!Object.hasOwn(scene.map, 'presence') && !Object.hasOwn(all.map, 'presence'))
  assert.deepEqual(boardSource(s, 'all').campaign.scene.map.pieces, ['ira'])
})

test('presence errors are explicit, local and atomic for participant, missing piece, wrong and nullable types', () => {
  const draft = new Draft(project())
  for (const [id, field, reason] of [['ira', 'вышел', /Участникам/], ['absent', 'вышел', /фигуры/],
    ['reserve', 'может', /логическое/], ['reserve', 'x', /логическое/], ['reserve', 'нет', /логическое/]])
    assert.throws(() => draft.edit('Привязка', s => setPresence(s, null, id, field)), reason)
  assert.equal(draft.past.length, 0)
  draft.edit('Привязка', s => setPresence(s, null, 'reserve', 'вышел'))
  const s = copy(draft.value)
  s.campaign.scene.map.presence = { absent: 'нет', reserve: 'может', ira: 'вышел' }
  assert.deepEqual(mapErrors(s).slice(0, 3).map(e => e.id), ['absent', 'reserve', 'ira'])
  draft.travel()
  assert.equal(draft.dirty, false)
  assert.ok(!Object.hasOwn(draft.value.campaign.scene.map, 'presence'))
})

test('after keeps ordered alternatives and aliases without granting manual permissions, including spells', () => {
  const s = project(), scene = s.campaign.scene
  setPresence(s, null, 'reserve', 'вышел')
  const after = [
    { action: 'Окликнуть', to: 'Camp', when: { id: 'reserve', field: 'наПосту', equals: false } },
    { action: 'Окликнуть', to: 'turns' }, { action: 'Фонарь', to: 'Fight' },
  ]
  const def = { flow: 'free', movement: ['Шаг'], actions: ['Шаг', 'Окликнуть', 'Фонарь'], after }
  writeMode(s, inspect(s), 'Travel', 'Travel', def)
  assert.deepEqual(afterActions(['Шаг', 'Окликнуть', 'Фонарь', 'Сон'], def), ['Окликнуть', 'Фонарь'])
  assert.deepEqual(modeErrors(s, inspect(s)), [])
  assert.deepEqual(buildProject(s).scene.modes.Travel.after, after)
  assert.ok(!Object.hasOwn(scene.modes.Travel, 'to'))
  assert.deepEqual(modeUses(scene, 'Fight').automatic, ['Travel'])
  assert.ok(referencesTo(s, 'reserve').some(label => label.includes('После действия')))
  writeAction(s, 'Моряк', 'actions', 'Окликнуть', 'Позвать', s.rules.types.Моряк.actions.Окликнуть, {})
  assert.deepEqual(scene.modes.Travel.after.map(r => r.action), ['Позвать', 'Позвать', 'Фонарь'])
  writeMode(s, inspect(s), 'Camp', 'Лагерь.1', { flow: 'free' })
  assert.equal(scene.modes.Travel.after[0].to, 'Лагерь.1')
  removeMode(scene, 'Лагерь.1')
  assert.deepEqual(scene.modes.Travel.after.map(r => r.to), ['turns', 'Fight'])
  assert.deepEqual(inspect(s).errors, [])
})

test('after rejects invalid references, movement, loops and a 65th transition before commit', () => {
  const s = project()
  setPresence(s, null, 'reserve', 'вышел')
  const draft = new Draft(s)
  const ok = { action: 'Окликнуть', to: 'Fight' }
  const next = after => draft.edit('После действия', working => writeMode(working, null, 'Travel', 'Travel',
    { flow: 'free', actions: ['Окликнуть', 'Шаг'], movement: ['Шаг'], after }))
  for (const [after, reason] of [
    [null, /список/], [[null], /выберите действие/], [[{ ...ok, action: 'Шаг' }], /перемещение/],
    [[{ ...ok, action: 'Фонарь' }], /включите/], [[{ ...ok, action: 'Нет' }], /выберите действие/],
    [[{ ...ok, to: 'free' }], /тот же/], [[{ ...ok, to: 'Нет' }], /режим/],
    [[{ ...ok, when: { id: 'reserve', field: 'x' } }], /логическое/],
    [[{ ...ok, when: { id: 'reserve', field: 'вышел', equals: 0 } }], /«Да»/],
    [Array.from({ length: 65 }, () => ok), /64/],
  ]) assert.throws(() => next(after), reason)
  assert.equal(draft.past.length, 0)
  assert.ok(next(Array.from({ length: 64 }, () => ok)))
  assert.deepEqual(inspect(draft.value).errors, [])
  assert.equal(modeErrors(draft.value).length, 0)
  draft.travel()
  assert.equal(draft.dirty, false)
})
