import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { buildProject } from '../../project/index.js'
import { createSession } from '../index.js'

const source = new URL('../../../examples/lighthouse.json', import.meta.url)
const build = buildProject(JSON.parse(readFileSync(source, 'utf8')))
const tune = { kind: 'action', actor: 'lev', action: 'Настроить', args: { target: 'panel' } }
const commands = [
  { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 1, y: 1 } },
  { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 2, y: 1 } },
  { kind: 'action', actor: 'ira', action: 'Передать', args: { target: 'lev' } },
  { kind: 'endTurn', actor: 'ira' },
  tune,
  tune,
]

function play(samples) {
  const session = createSession(build, { seed: 175 })
  const { sessionId } = session.view('gm')
  for (const [revision, body] of commands.entries()) {
    const cmd = { sessionId, requestId: revision + 1, revision, ...body }
    const start = performance.now()
    const result = session.dispatch('gm', cmd)
    const duration = performance.now() - start
    assert.ok(result.ok, result.message)
    assert.equal(result.view.revision, revision + 1)
    samples?.push(duration)
  }
  assert.equal(session.view('gm').entities.panel.fields.свет, true)
}

for (let i = 0; i < 10; i++) play()
const samples = []
for (let i = 0; i < 50; i++) play(samples)
samples.sort((a, b) => a - b)
const median = (samples[samples.length / 2 - 1] + samples[samples.length / 2]) / 2
const p95 = samples[Math.ceil(samples.length * 0.95) - 1]
console.log({ node: process.version, build: build.id, calls: samples.length, medianMs: median, p95Ms: p95 })
