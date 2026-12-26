// Run from np_platform with node tools/bench-cells.js. Every sample uses a
// new session. Include the first request separately from its cached repeat.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { example } from '../desktop/examples.js'
import { expedition } from '../packages/engine/qa/expedition.js'
import { buildProject } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

function run(project, selection, count) {
  const built = buildProject(project)
  const metrics = [], cached = []
  let targets
  for (let i = 0; i < count; i++) {
    const s = createSession(built, { seed: 414 })
    const { sessionId, revision } = s.view('gm')
    const cmd = { sessionId, requestId: 1, revision, kind: 'cells', actor: 'ira', ...selection }
    const before = s.save()
    const start = performance.now()
    const a = s.check('gm', cmd)
    const end = performance.now()
    const b = s.check('gm', cmd)
    cached.push(performance.now() - end)
    metrics.push(end - start)
    assert.equal(a.ok, true, a.message)
    assert.deepEqual(b, a)
    assert.deepEqual(s.save(), before)
    if (targets) assert.deepEqual(a.cells, targets)
    targets = a.cells
  }
  const median = samples => +samples.sort((a,b) => a-b)[Math.floor(samples.length / 2)].toFixed(2)
  return { action: selection.action, accepted: targets.length, firstMs: median(metrics), repeatMs: median(cached) }
}

const large = expedition(128, 96)
large.campaign.scene.map.presence = { panel: 'свет' }
large.rules.types.Техник.actions.Сигнал.do = [
  "self.сигналы += roll('1d6')", 'self.станция.смотритель.готовность = x % 2 == 0 ? 2 : 0',
]
const cells = Array.from({ length: 128 }, (_, x) => ({ x, y: 1 }))
const samples = 7
const many = run(large, { action: 'Сигнал', cells }, samples)
assert.equal(many.accepted, 128)
const neighbours = run(await example('expedition'), { action: 'Идти' }, samples)
assert.ok(neighbours.accepted > 0)
console.log({ node: process.version, samples, many, neighbours })
