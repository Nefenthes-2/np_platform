import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { squad } from '../qa/expedition.js'

test('128 × 96, десять разведчиков. Чередование цен не раздувает память до лимита формата', () => {
  const build = buildProject(squad())
  const game = createSession(build)
  const { sessionId } = game.view('gm')
  const scouts = build.scene.participants.filter(id => id.startsWith('scout'))
  for (const [revision, actor] of scouts.entries()) {
    const result = game.dispatch('gm', {
      sessionId, requestId: revision + 1, revision, kind: 'assign', actor, player: actor,
    })
    assert.equal(result.ok, true, result.message)
  }
  const state = game.save()
  assert.equal(Object.keys(state.explored).length, 10)
  const segments = Object.values(state.explored).flat()
  assert.ok(segments.length <= 960)
  assert.ok(segments.every(run => run[2] === null))
  assert.ok(segments.reduce((n, [from, to]) => n + to - from, 0) > 100000)
  const decoded = decodeSave(encodeSave(build, state), build)
  const reopened = createSession(build, { state: decoded })
  assert.deepEqual(reopened.save().explored, state.explored)
  assert.deepEqual(reopened.view('scout0').roster, [])
  const ready = reopened.view('gm')
  const confirmed = reopened.dispatch('gm', {
    sessionId: ready.sessionId, requestId: 1, revision: ready.revision,
    kind: 'assign', actor: 'scout0', player: 'scout0',
  })
  assert.equal(confirmed.ok, true)
  assert.deepEqual(reopened.view('scout0').map, game.view('scout0').map)
})

test('128 × 96, маршрут по общему обзору одиннадцати фигур не проходит через неизвестную клетку', () => {
  const build = buildProject(squad({ radius: 8, path: true }))
  const game = createSession(build)
  const { sessionId } = game.view('gm')
  let revision = 0
  for (const actor of build.scene.participants.filter(id => id !== 'lev')) {
    const answer = game.dispatch('gm', { sessionId, requestId: revision + 1, revision, kind: 'assign', actor, player: 'p' })
    assert.equal(answer.ok, true)
    revision++
  }
  const cmd = {
    sessionId, requestId: 1, revision, kind: 'route', actor: 'ira', action: 'Шаг', args: { x: 127, y: 4 },
  }
  const initial = game.view('p')
  const preview = game.check('p', cmd)
  assert.equal(preview.ok, true)
  assert.equal(preview.path.length, 128)
  assert.ok(preview.path.every(({ x, y }) => initial.map.fog.rows[y][x] === '2'))
  const moved = game.dispatch('p', cmd)
  assert.equal(moved.ok, true)
  assert.equal(moved.view.revision, revision + 1)
  assert.deepEqual(moved.view.entities.ira.position, cmd.args)
  assert.deepEqual(game.save().journal.at(-1).motion.path, preview.path)
  const saved = decodeSave(encodeSave(build, game.save()), build)
  const restored = createSession(build, { state: saved })
  assert.deepEqual(restored.save().world, game.save().world)
  assert.deepEqual(restored.save().explored, game.save().explored)
})
