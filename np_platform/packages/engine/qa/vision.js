import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { squad } from './expedition.js'

function assign(build, separate) {
  const game = createSession(build, { seed: 175 })
  const { sessionId } = game.view('gm')
  let revision = 0
  for (const actor of build.scene.participants) {
    if (actor === 'lev' || (separate && actor === 'ira')) continue
    const result = game.dispatch('gm', {
      kind: 'assign', actor, player: separate ? actor : 'guest',
      sessionId, requestId: revision + 1, revision,
    })
    assert.equal(result.ok, true, result.message)
    revision++
  }
  return { game, sessionId, revision }
}

function sample(build) {
  const { game, sessionId, revision } = assign(build, false)
  const cmd = {
    sessionId, revision, requestId: 1, actor: 'ira', action: 'Шаг', kind: 'route', args: { x: 127, y: 4 },
  }
  const start = performance.now()
  const view = game.view('guest')
  const seen = performance.now()
  const preview = game.check('guest', cmd)
  const checked = performance.now()
  const moved = game.dispatch('guest', cmd)
  const finished = performance.now()
  assert.equal(preview.ok, true, preview.message)
  assert.equal(preview.path.length, 128)
  assert.equal(moved.ok, true, moved.message)
  assert.deepEqual(moved.view.entities.ira.position, cmd.args)
  assert.ok(preview.path.every(({ x, y }) => view.map.fog.rows[y][x] !== '0'))
  return { view: seen - start, check: checked - seen, dispatch: finished - checked }
}

for (const radius of [8, 64]) {
  const build = buildProject(squad({ radius, path: true }))
  for (let i = 0; i < 2; i++) sample(build)
  const samples = Array.from({ length: 9 }, () => sample(build))
  const median = key => Number(samples.map(item => item[key]).sort((a, b) => a - b)[4].toFixed(2))
  console.log({ node: process.version, width: 128, height: 96, radius, sources: 11, steps: 128,
    pairs: samples.length, medianViewMs: median('view'), medianCheckMs: median('check'),
    medianDispatchMs: median('dispatch') })
}

const build = buildProject(squad())
const { game } = assign(build, true)
const state = game.save()
const encoded = encodeSave(build, state)
const restored = createSession(build, { state: decodeSave(encoded, build) })
assert.deepEqual(restored.save().explored, state.explored)
const records = Object.values(state.explored)
console.log({ sources: records.length, runs: records.reduce((n, r) => n + r.length, 0),
  exploredBytes: Buffer.byteLength(JSON.stringify(state.explored)), saveBytes: encoded.length })
