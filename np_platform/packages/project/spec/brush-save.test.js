import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../../engine/index.js'
import { buildProject, decodeSave, encodeSave, limits } from '../index.js'

// Ведущий меняет уровень воды полосами по восемь рядов на карте 128×96.
// Для длинного журнала берём две реальные записи Engine и повторяем их
// с номерами запросов и координатами остальных полос. Так тест не строит
// заново представление ведущего со всей историей после каждого штриха.
function tide() {
  const width = 128, height = 96
  const source = {
    format: 1, id: 'tide', name: 'Приливы', version: '1.0.0',
    rules: { types: { Лодка: { fields: { x: 1, y: 1 } } } },
    campaign: {
      entities: { лодка: { type: 'Лодка' } },
      scene: {
        id: 'река', mode: 'Travel', participants: ['лодка'],
        map: {
          x: 'x', y: 'y', pieces: ['лодка'],
          terrain: Array.from({ length: height }, () => Array(width).fill(1)),
        },
      },
    },
  }
  const build = buildProject(source)
  const session = createSession(build, { seed: 1 })
  const bands = Array.from({ length: height / 8 }, (_, band) =>
    Array.from({ length: width * 8 }, (_, i) => ({ x: i % width, y: 8 * band + Math.floor(i / width) })))
  for (const cost of [4, 2]) {
    const { sessionId, revision } = session.view('gm')
    const result = session.dispatch('gm', {
      kind: 'paint', cost, cells: bands[0], sessionId, revision, requestId: revision + 1,
    })
    assert.ok(result.ok, result.message)
  }
  const state = session.save()
  const records = state.journal
  state.revision = 14 * bands.length
  state.journal = Array.from({ length: state.revision }, (_, i) => {
    const entry = records[Math.floor(i / bands.length) % 2]
    const command = { ...entry.command, revision: i, requestId: i + 1, cells: bands[i % bands.length] }
    return { ...entry, command, revision: i + 1 }
  })
  return { build, state }
}

test('Семь приливов и отливов · журнал из 168 крупных штрихов сохраняется на исходной сборке', () => {
  const { build, state } = tide()
  assert.ok(state.journal.length * 1024 * 3 > limits.nodes)
  const bytes = encodeSave(build, state)
  const restored = createSession(build, { state: decodeSave(bytes, build) })
  const { map, revision } = restored.view('gm')
  assert.equal(revision, 168)
  assert.ok(map.tiles.every(row => row.every(cost => cost === 2)))
  assert.equal(build.scene.map.terrain[95][127], 1)
})

test('Запас координат доступен только клеткам кистей в журнале стола или его вылазки', () => {
  const { build, state } = tide()
  const parent = createSession(build).save()
  const side = { ...parent, excursion: { version: 1, state } }
  assert.equal(decodeSave(encodeSave(build, side), build).excursion.state.revision, 168)

  // Две истории такого размера не помещаются в общий запас на один файл.
  assert.throws(() => encodeSave(build, { ...state, excursion: side.excursion }), { code: 'LIMIT' })
  const outside = { ...parent, note: { journal: state.journal } }
  assert.throws(() => encodeSave(build, outside), { code: 'LIMIT' })
  const other = { ...state, journal: state.journal.map(row => ({
    ...row, kind: 'action', command: { ...row.command, kind: 'action' },
  })) }
  const input = Buffer.from(JSON.stringify({ kind: 'np-save', format: 1, value: other }))
  assert.throws(() => decodeSave(input, build), { code: 'LIMIT' })
  const broken = { ...state, journal: state.journal.map(row => ({
    ...row, command: { ...row.command, cells: row.command.cells.map(({ x, y }) => ({ x: String(x), y })) },
  })) }
  assert.throws(() => encodeSave(build, broken), { code: 'LIMIT' })
})
