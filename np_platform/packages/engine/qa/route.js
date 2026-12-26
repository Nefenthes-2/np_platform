import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { buildProject } from '../../project/index.js'
import { createSession } from '../index.js'

// Исходный проект остаётся неизменным. Для замера увеличиваем настил в памяти.
const source = JSON.parse(readFileSync(new URL('../../../examples/lighthouse.json', import.meta.url), 'utf8'))
const width = 134, height = 96
source.campaign.scene.mode = 'Travel'
source.campaign.entities.station.fields.настил = Array.from({ length: height }, () => Array(width).fill(1))
const build = buildProject(source)

function sample() {
  const game = createSession(build, { seed: 175 })
  const { sessionId, revision } = game.view('gm')
  const cmd = {
    sessionId, requestId: 1, revision, kind: 'route', actor: 'ira', action: 'Шаг', args: { x: 127, y: 2 },
  }
  const start = performance.now()
  const check = game.check('gm', cmd)
  const middle = performance.now()
  const result = game.dispatch('gm', cmd)
  const end = performance.now()
  assert.equal(check.ok, true, check.message)
  assert.equal(check.path.length, 128)
  assert.equal(result.ok, true, result.message)
  assert.equal(result.view.revision, 1)
  assert.deepEqual(result.view.entities.ira.position, cmd.args)
  assert.deepEqual(result.view.journal[0].motion.path, check.path)
  return { check: middle - start, dispatch: end - middle }
}

for (let i = 0; i < 3; i++) sample()
const samples = Array.from({ length: 11 }, sample)
function median(key) {
  const times = samples.map(item => item[key]).sort((a, b) => a - b)
  return times[Math.floor(times.length / 2)]
}
console.log({
  node: process.version, width, height, steps: 128, pairs: samples.length,
  medianCheckMs: median('check'), medianDispatchMs: median('dispatch'),
})
