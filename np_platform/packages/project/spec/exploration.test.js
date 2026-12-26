import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import { buildProject, decodeSave, encodeSave, fromScript, limits, readSave, writeSave } from '../index.js'
import { folder } from './sample.js'

const width = 128
const height = 96

function patrol(size, boards = []) {
  const tiles = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => 1 + (x + y) % 3))
  const ids = Array.from({ length: size }, (_, i) => 'дозор.' + i)
  const entities = { берег: { type: 'Карта', fields: { земля: tiles } } }
  ids.forEach((id, i) => {
    entities[id] = { type: 'Разведчик', fields: { x: 59 + i % 10, y: 46 + Math.floor(i / 10) } }
  })
  const source = fromScript({
    name: 'Большая вода',
    types: {
      Карта: { fields: { земля: { type: 'List<List<Number>>' } } },
      Разведчик: { fields: { x: 0, y: 0 } },
    },
    entities,
  })
  source.campaign.scene.participants = ids
  source.campaign.scene.map = {
    x: 'x', y: 'y', terrain: { id: 'берег', field: 'земля' }, pieces: ids, fog: { radius: 64 },
  }
  if (boards.length) {
    const { scene } = source.campaign
    source.rules.types.Карта.fields.место = scene.id
    scene.atlas = {
      id: 'берег', field: 'место', home: scene.id,
      boards: Object.fromEntries(boards.map(id => [id, { label: id, map: structuredClone(scene.map) }])),
    }
  }
  const build = buildProject(source)
  const session = createSession(build)
  for (const actor of ids) issue(session, { kind: 'assign', actor, player: 'anna' })
  return { build, session, ids, tiles }
}

function issue(session, data) {
  const { sessionId, revision } = session.view('gm')
  const result = session.dispatch('gm', { sessionId, revision, requestId: revision + 1, ...data })
  assert.ok(result.ok, result.message)
}

test('После наводнения 10 разведчиков помнят прежнюю цену до нового осмотра местности', async t => {
  const { build, session, ids, tiles } = patrol(10)
  const file = join(await folder(t), 'Дозор.npsave')
  const first = session.save()
  const records = state => Object.values(state.explored).reduce((n, runs) => n + runs.length, 0)
  assert.ok(records(first) <= height * ids.length)
  await writeSave(file, build, first)

  // Игрок ещё не подтвердил управление. Ведущий меняет стоимость всей карты.
  const loading = createSession(build, { state: await readSave(file, build) })
  issue(loading, { kind: 'set', actor: 'берег', field: 'земля', value: tiles.map(row => row.map(n => n + 4)) })
  const highWater = loading.save()
  assert.ok(records(highWater) * 5 > limits.nodes)
  await writeSave(file, build, highWater)
  assert.deepEqual(await readSave(file + '.bak', build), first)
  const restored = createSession(build, { state: await readSave(file, build) })
  const actor = ids[0]
  issue(restored, { kind: 'place', actor, x: 1, y: 1 })
  issue(restored, { kind: 'assign', actor, player: 'anna' })
  const { map } = restored.view('anna')
  assert.equal(map.tiles[1][1], tiles[1][1] + 4)
  assert.equal(map.fog.rows[80][100], '1')
  assert.equal(map.tiles[80][100], tiles[80][100])
  assert.equal(restored.view('gm').map.tiles[80][100], tiles[80][100] + 4)
  issue(restored, { kind: 'place', actor, x: 100, y: 80 })
  assert.equal(restored.view('anna').map.tiles[80][100], tiles[80][100] + 4)
})

test('После паводка разведка двух берегов помещается в общий запас, а третий исчерпывает его', () => {
  const { build, session, tiles } = patrol(10, ['остров.1', 'остров.2'])
  const counts = state => Object.values(state.boardExplored).flatMap(board => Object.values(board))
    .reduce((n, runs) => n + runs.length, 0)
  // В каждом ответвлении той же партии вода поднимается, пока игрок переподключается.
  function floodedAfter(place) {
    issue(session, { kind: 'set', actor: 'берег', field: 'место', value: place })
    const copy = createSession(build, { state: session.save() })
    issue(copy, { kind: 'set', actor: 'берег', field: 'земля', value: tiles.map(row => row.map(n => n + 4)) })
    return copy.save()
  }
  const two = floodedAfter('остров.1')
  assert.ok(counts(two) * 5 > limits.nodes && counts(two) <= limits.exploredRuns)
  const loaded = createSession(build, { state: decodeSave(encodeSave(build, two), build) })
  assert.equal(loaded.view('gm').map.board.id, 'остров.1')
  assert.equal(counts(loaded.save()), counts(two))

  const three = floodedAfter('остров.2')
  assert.ok(counts(three) > limits.exploredRuns)
  assert.throws(() => encodeSave(build, three), { code: 'LIMIT', path: /^state\.boardExplored\./ })
})

test('У отрезков разведки есть общая граница. Допуск действует только в снимке на своём месте', () => {
  // Верхний предел можно получить при разных ценах в каждой соседней клетке.
  const area = width * height
  const { build, session, ids } = patrol(Math.ceil(limits.exploredRuns / area))
  const state = session.save()
  let left = limits.exploredRuns
  for (const id of ids) {
    const n = Math.min(left, area)
    state.explored[id] = Array.from({ length: n }, (_, i) => [i, i + 1, 4 + i % 3, state.revision])
    left -= n
  }
  assert.equal(left, 0)
  const bytes = encodeSave(build, state)
  const saved = decodeSave(bytes, build)
  assert.equal(createSession(build, { state: saved }).view('gm').revision, state.revision)

  const last = state.explored[ids.at(-1)]
  const from = last.length
  last.push([from, from + 1, null, state.revision])
  assert.throws(() => encodeSave(build, state), { code: 'LIMIT' })
  // Внешний файл тоже отклоняется до проверки контрольной суммы.
  const bigger = Buffer.from(JSON.stringify({ kind: 'np-save', format: 1, value: state }))
  assert.throws(() => decodeSave(bigger, build), { code: 'LIMIT' })

  const other = { version: 1, buildId: build.id, journal: [{ explored: state.explored }] }
  assert.throws(() => encodeSave(build, other), { code: 'LIMIT' })
  assert.throws(() => decodeSave(bytes, { id: 'иная-сборка' }), { code: 'BUILD_MISMATCH' })
})

test('При повреждении отрезка ошибка указывает фигуру и номер записи', () => {
  const { build, session, ids } = patrol(1)
  const state = session.save()
  const path = 'state.explored.' + ids[0] + '[0]'
  for (const [run, key] of [
    [[1, 2, null], ''], [[-1, 5, 1, 1], '[0]'], [[5, 5, 1, 1], '[1]'],
    [[3, 5, '2', 1], '[2]'], [[3, 5, -2, 1], '[2]'], [[3, 5, null, 0], '[3]'],
  ]) {
    state.explored[ids[0]][0] = run
    assert.throws(() => encodeSave(build, state), { code: 'FORMAT', path: path + key })
    const incoming = Buffer.from(JSON.stringify({ kind: 'np-save', format: 1, value: state }))
    assert.throws(() => decodeSave(incoming, build), {
      code: 'FORMAT', path: path.replace('state.', 'game.npsave.value.') + key,
    })
  }
})
