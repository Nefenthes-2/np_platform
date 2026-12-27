import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { cellCenter, gridSize, hexDistance, neighbors } from '../../engine/grid.js'
import { Draft } from '../model.js'
import { addBoard, boardSource, editBoard } from '../atlas.js'
import { configureMap, grid, mapErrors, place, stepRecipe, terrainOf } from '../board.js'
import { checkPolicy, gridChanges, resolvedMap, writePolicy, writeShape } from '../grid-settings.js'
import { cameraFrame, panCamera, pointAt, revealCamera, zoomCamera } from '../camera.js'
import { flood, line } from '../landscape.js'
import { writeMode } from '../modes.js'

const hex = { grid: 'hex' }

function sendTo(game) {
  let seq = 0
  return command => {
    const { sessionId, revision } = game.view('gm')
    return game.dispatch('gm', { ...command, sessionId, revision, requestId: ++seq })
  }
}

function cloneBoard(source, key = 'camp') {
  addBoard(source, inspect(source), { key, label: 'Лагерь', clone: true, pieces: 'party', zones: true })
  return source.campaign.scene.atlas.boards[key].map
}

test('Legacy maps keep their exact keys, order, build and script when their settings are confirmed', async () => {
  const s = await example('lighthouse')
  const map = s.campaign.scene.map
  const before = JSON.stringify(s), build = buildProject(s)
  assert.equal(resolvedMap(s), map)
  writePolicy(s, 'square')
  writeShape(s, map, 'square')
  const tiles = terrainOf(s, inspect(s))
  configureMap(s, inspect(s), { width: tiles[0].length, height: tiles.length, x: map.x, y: map.y, ref: map.terrain })
  assert.equal(JSON.stringify(s), before)
  assert.equal(buildProject(s).id, build.id)
  assert.equal(Object.hasOwn(build.script, 'grid'), false)
  assert.throws(() => writeShape(s, map, 'hex'), /правилами/)
  assert.throws(() => checkPolicy({ grid: null }), /правилах/)
  assert.throws(() => checkPolicy({ grid: 'octagon' }), /правилах/)
  assert.equal(JSON.stringify(s), before)
})

test('Conversion across an atlas is atomic, preserves implicit hexes, and needs consent for conflicts', async () => {
  const s = await example('crossing')
  cloneBoard(s)
  const draft = new Draft(s)
  const scene = () => draft.value.campaign.scene
  draft.edit('Hex', data => writePolicy(data, 'hex'))
  assert.equal(scene().map.grid, undefined)
  assert.equal(scene().atlas.boards.camp.map.grid, undefined)
  assert.equal(resolvedMap(draft.value).grid, 'hex')
  assert.equal(resolvedMap(boardSource(draft.value, 'camp')).grid, 'hex')
  assert.equal(gridChanges(draft.value, 'both').filter(c => c.keepHex).length, 2)
  draft.edit('Both', data => writePolicy(data, 'both'))
  assert.equal(scene().map.grid, 'hex')
  assert.equal(scene().atlas.boards.camp.map.grid, 'hex')
  draft.edit('Square camp', data => editBoard(data, 'camp', board => writeShape(board, board.campaign.scene.map, 'square')))
  assert.equal(scene().atlas.boards.camp.map.grid, undefined)
  const mixed = JSON.stringify(draft.value)
  assert.throws(() => writePolicy(draft.value, 'square'), /Подтвердите/)
  assert.equal(JSON.stringify(draft.value), mixed)
  draft.edit('Convert', data => writePolicy(data, 'square', true))
  assert.equal(scene().map.grid, undefined)
  assert.deepEqual(scene(), s.campaign.scene)
  draft.travel()
  assert.equal(JSON.stringify(draft.value), mixed)
  const build = buildProject(draft.value)
  assert.equal(build.grid, 'both')
  assert.equal(Object.hasOwn(build.script, 'grid'), false)
  assert.equal(createSession(build).view('gm').map.grid, 'hex')
  const loaded = decodeProject(encodeProject(draft.value), 'mixed.npprj')
  assert.equal(buildProject(loaded).id, build.id)
  assert.deepEqual(loaded, draft.value)
  for (let i = 0; i < 3; i++) draft.travel()
  assert.equal(draft.dirty, false)
  assert.equal(JSON.stringify(draft.value), JSON.stringify(s))
})

test('Grid disagreement and missing background are diagnosed without suppressing a valid NP Script schema', async () => {
  const s = await example('lighthouse')
  const map = s.campaign.scene.map
  s.rules.grid = 'hex'
  map.grid = 'square'
  const result = inspect(s)
  assert.ok(result.errors.length)
  assert.ok(result.schema.types.Техник)
  assert.ok(mapErrors(s, result).some(e => e.path.endsWith('.map.grid')))
  writeShape(s, map, 'hex')
  assert.equal(Object.hasOwn(map, 'grid'), false)
  assert.deepEqual(inspect(s).errors, [])
  map.background = 'missing'
  assert.ok(mapErrors(s, inspect(s)).some(e => e.path.endsWith('.map.background')))
  assert.throws(() => writeShape(s, map, 'both'), /форму/)
  delete map.background
  map.grid = 'hex'
  writeShape(s, map, 'hex')
  assert.equal(map.grid, 'hex')
})

test('Odd rows, tapered tips and navigation use physical extents on small and large boards', () => {
  for (const [width, height] of [[1, 1], [1, 9], [10, 1], [11, 6], [128, 96]]) {
    const frame = cameraFrame(642, 362, width, height, {}, hex)
    const { left, top, step } = frame
    const extent = gridSize(hex, width, height, step)
    assert.ok(left >= 24.9 && top >= 24.9)
    assert.ok(left + extent.width <= 617.1 && top + extent.height <= 337.1)
    assert.equal(pointAt(frame, left + step * 0.02, top + step * 0.02), null)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const expected = { x, y }, center = cellCenter(hex, expected, step)
      assert.deepEqual(pointAt(frame, left + center.x, top + center.y), expected)
    }
    const last = { x: width - 1, y: height - 1 }
    const p = cellCenter(hex, last, step)
    const zoomed = cameraFrame(642, 362, width, height, zoomCamera(frame, 2.5, left + p.x, top + p.y), hex)
    assert.deepEqual(pointAt(zoomed, left + p.x, top + p.y), last)
    const moved = cameraFrame(642, 362, width, height, panCamera(zoomed, 99999, 99999), hex)
    const reveal = cameraFrame(642, 362, width, height, revealCamera(moved, last.x, last.y, true), hex)
    assert.deepEqual(pointAt(reveal, 321, 181), last)
  }
})

test('Hex brush covers a physical disk, fill respects shared sides and fast strokes stay reversible', () => {
  for (const y of [8, 9]) for (const size of [1, 3, 5, 9, 15]) {
    const center = { x: 8, y }, points = new Map(), r = (size - 1) / 2
    line(points, center, center, 18, 18, size, hex)
    assert.equal(points.size, 1 + 3 * r * (r + 1))
    for (const p of points.values()) assert.ok(hexDistance(center, p) <= r)
  }
  const tiles = [[2, 1, 1], [1, 2, 1], [1, 1, 2]]
  assert.deepEqual([...flood(hex, tiles, { x: 1, y: 1 }, 'waves').keys()], [4, 8])
  assert.deepEqual([...flood({}, tiles, { x: 1, y: 1 }, 'waves').keys()], [4])
  assert.equal(flood(hex, grid(128, 96), { x: 0, y: 0 }, 'waves').size, 128 * 96)
  const cells = Array.from({ length: 15 * 15 }, (_, i) => ({ x: i % 15, y: Math.floor(i / 15) }))
  for (const a of cells) for (const b of cells) {
    const forward = new Map(), back = new Map()
    line(forward, a, b, 15, 15, 1, hex)
    line(back, b, a, 15, 15, 1, hex)
    assert.equal(forward.size, 1 + hexDistance(a, b))
    const reverse = [...back.keys()].reverse()
    let last = null, i = 0
    for (const [key, p] of forward) {
      assert.equal(key, reverse[i++])
      assert.ok(p.x >= 0 && p.x < 15 && p.y >= 0 && p.y < 15)
      if (last) assert.equal(hexDistance(last, p), 1)
      last = p
    }
  }
})

test('Step recipe follows the active map without changing existing actions or terrain costs', async () => {
  const s = await example('lighthouse')
  const before = structuredClone(s.rules.types.Техник.actions)
  writePolicy(s, 'both')
  const second = cloneBoard(s)
  writeShape(s, second, 'hex')
  second.terrain[0][1] = 2
  stepRecipe(s, inspect(s), 'Техник', 'Проверка', 'силы')
  for (const [name, action] of Object.entries(before)) assert.deepEqual(s.rules.types.Техник.actions[name], action)
  assert.deepEqual(inspect(s).errors, [])
  const { id, field } = s.campaign.scene.atlas
  const game = createSession(buildProject(s))
  const send = sendTo(game)
  const action = { kind: 'action', actor: 'ira', action: 'Проверка', args: { x: 1, y: 0 } }
  assert.equal(send(action).ok, false)
  assert.equal(send({ kind: 'set', actor: id, field, value: 'camp' }).view.map.grid, 'hex')
  const stamina = game.view('gm').entities.ira.fields.силы
  const result = send(action)
  assert.equal(result.ok, true, result.message)
  assert.deepEqual(result.view.entities.ira.position, action.args)
  assert.equal(result.view.entities.ira.fields.силы, stamina - 2)
  assert.equal(send({ kind: 'action', actor: 'ira', action: 'Проверка', args: { x: 2, y: 1 } }).ok, false)
})

test('A new hex step recognises six neighbours on even and odd rows with no resource binding', async () => {
  const s = await example('lighthouse')
  writePolicy(s, 'hex')
  const scene = s.campaign.scene
  scene.map.terrain = grid(7, 7)
  scene.map.pieces = ['ira']
  stepRecipe(s, inspect(s), 'Техник', 'ШагНаГексе', '')
  for (const y of [2, 3]) {
    const start = { x: 3, y }
    place(s, inspect(s), 'ira', start.x, start.y)
    const game = createSession(buildProject(s))
    const send = sendTo(game)
    assert.deepEqual(game.view('gm').entities.ira.position, start)
    for (const args of neighbors({}, start)) {
      const expected = hexDistance(start, args) === 1
      const result = send({ kind: 'action', actor: 'ira', action: 'ШагНаГексе', args })
      assert.equal(result.ok, expected, JSON.stringify({ start, args, result: result.message }))
      if (expected) assert.ok(send({ kind: 'action', actor: 'ira', action: 'ШагНаГексе', args: start }).ok)
    }
  }
})

test('stepEnd sees each new coordinate before entering a zone, null disables the event, turns reject it', async () => {
  const s = await example('crossing')
  writePolicy(s, 'hex')
  const type = s.rules.types.Путник
  type.fields.счётчик = { type: 'Number', default: 0 }
  type.triggers.Отметка = { event: 'финиш', do: ['self.счётчик = self.счётчик + self.x'] }
  const { modes } = s.campaign.scene
  const route = { kind: 'route', actor: 'ira', action: 'Идти', args: { x: 4, y: 2 } }
  for (const stepEnd of ['финиш', null]) {
    writeMode(s, inspect(s), 'Travel', 'Travel', { ...modes.Travel, stepStart: null, stepEnd })
    assert.equal(modes.Travel.stepEnd, stepEnd)
    const result = sendTo(createSession(buildProject(s)))(route)
    assert.equal(result.ok, true, result.message)
    assert.equal(result.view.mode.id, 'Fight')
    assert.equal(result.view.entities.ira.fields.счётчик, stepEnd ? 2 + 3 + 4 : 0)
  }
  assert.throws(() => writeMode(s, inspect(s), 'Fight', 'Fight', { ...modes.Fight, stepEnd: 'финиш' }), /свободном/)
  assert.throws(() => writeMode(s, inspect(s), 'Travel', 'Travel', { ...modes.Travel, stepEnd: 'не подходит' }))
})
