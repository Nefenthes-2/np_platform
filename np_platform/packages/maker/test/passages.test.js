import test from 'node:test'
import assert from 'node:assert/strict'
import { Draft, copy, newProject } from '../model.js'
import { addBoard, boardSource } from '../atlas.js'
import { grid, stepRecipe, terrainOf } from '../board.js'
import { createPassage, passageName, passageOptions } from '../passages.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { inspect } from '../../../desktop/inspect.js'

const landing = 'Пристань.Зал "Б"'
function story() {
  const s = newProject('Река')
  s.rules.types = {
    Моряк: { fields: { столбец: 1, ряд: 1, запас: { default: 8, min: 0, max: 10 } } },
    Шкипер: { extends: 'Моряк', fields: { мир: '' } },
  }
  s.packs = [{ id: 'fleet', version: '1', entities: {
    лис: { type: 'Моряк' }, сова: { type: 'Шкипер', fields: { столбец: 4 } },
  } }]
  const scene = s.campaign.scene
  scene.participants = ['лис', 'сова']
  scene.map = { x: 'столбец', y: 'ряд', pieces: [...scene.participants], terrain: grid(5, 4) }
  scene.map.terrain[2][1] = 2
  addBoard(s, null, { key: landing, label: 'Дальняя пристань', clone: false, width: 7, height: 3, pieces: 'all' })
  const other = scene.atlas.boards[landing].map
  other.terrain[1][6] = 3
  other.terrain[0][0] = 0
  return s
}

function passage(s, options = {}) {
  createPassage(s, inspect(s), {
    type: 'Моряк', name: 'Переход1', label: 'Пройти', from: null, to: landing,
    origin: { x: 1, y: 1 }, destination: { x: 5, y: 1 }, both: true, ...options,
  })
}

function player(s) {
  const game = createSession(buildProject(s))
  let requestId = 0
  function send(user, command, expected = true) {
    const { sessionId, revision } = game.view(user)
    const result = game.dispatch(user, { sessionId, revision, requestId: ++requestId, actor: 'лис', ...command })
    assert.equal(result.ok, expected, result.message || JSON.stringify(command))
    return game.view('player')
  }
  send('gm', { kind: 'assign', player: 'player' })
  return (action, args = {}, expected) => send('player', { kind: 'action', action, args }, expected)
}

test('two-way passage moves only its actor, quotes arbitrary board IDs and reads the active price at the far border', () => {
  const s = story(), saved = copy(s)
  assert.equal(passageName(s), 'Переход1')
  passage(s)
  assert.equal(passageName(s), 'Переход2')
  assert.deepEqual(s.packs, saved.packs)
  const id = s.campaign.scene.atlas.id
  assert.equal(s.campaign.entities.лис.relations.мир2, id, 'does not shadow a field of an existing subtype')
  assert.equal(s.campaign.entities.сова.relations.мир2, id)
  assert.equal(s.campaign.ui.fields.Моряк.мир2.visibility, 'gm')
  stepRecipe(s, inspect(s), 'Моряк', 'Шаг', 'запас')
  assert.deepEqual(inspect(s).errors, [])
  assert.equal(Object.keys(s.rules.types.Моряк.relations).length, 3, 'two grids and one reused String selector')
  const go = player(s)
  const inside = go('Переход1')
  assert.deepEqual(inside.map.board, { id: landing, label: 'Дальняя пристань' })
  assert.deepEqual(inside.entities.лис.position, { x: 5, y: 1 })
  assert.deepEqual(inside.entities.сова.position, { x: 4, y: 1 })
  assert.equal(inside.entities.лис.fields.мир2, undefined)
  assert.equal(inside.entities[id], undefined)
  assert.equal(go('Переход1').map.board.id, 'start')
  assert.equal(go('Переход1').map.board.id, landing)
  const step = go('Шаг', { x: 6, y: 1 })
  assert.equal(step.entities.лис.fields.запас, 5)
  assert.equal(go('Переход1', {}, false).map.board.id, landing, 'wrong cell cannot change the active board')
  assert.equal(terrainOf(boardSource(s, landing))[1][6], 3)
})

test('one-way passage, selected endpoint validation, collision with a different piece and atomic undo', () => {
  const s = story(), draft = new Draft(s)
  for (const bad of [{ to: null }, { from: landing }, { type: 'Нет' }, { origin: { x: 5, y: 1 } },
    { destination: { x: 0, y: 0 } }, { destination: { x: 4, y: 1 } }]) {
    assert.throws(() => draft.edit('', next => passage(next, bad)))
    assert.equal(draft.dirty, false)
  }
  draft.edit('Только туда', next => passage(next, { both: false }))
  assert.throws(() => draft.edit('', next => passage(next)), /уже используется/)
  const act = player(draft.value)
  assert.equal(act('Переход1').map.board.id, landing)
  assert.equal(act('Переход1', {}, false).map.board.id, landing)
  draft.travel(false)
  assert.deepEqual(draft.value, s)
  s.campaign.scene.atlas.boards[landing].map.pieces = []
  assert.deepEqual(passageOptions(s, null, null), [])
})

test('the generated resource step works with all 32 additional boards and never charges the home grid by mistake', () => {
  const s = story()
  for (let i = 2; i <= 32; i++) {
    addBoard(s, null, { key: 'b' + i, label: 'Мост ' + i, clone: true, pieces: 'party' })
  }
  s.campaign.scene.atlas.boards.b32.map.terrain[2][1] = 7
  passage(s, { to: 'b32', destination: { x: 1, y: 1 } })
  stepRecipe(s, inspect(s), 'Моряк', 'Шаг', 'запас')
  assert.deepEqual(inspect(s).errors, [])
  assert.equal(player(s)('Шаг', { x: 1, y: 2 }).entities.лис.fields.запас, 6)
  const act = player(s)
  act('Переход1')
  assert.equal(act('Шаг', { x: 1, y: 2 }).entities.лис.fields.запас, 1)
})
