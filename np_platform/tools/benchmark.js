// An optional local comparison, not a pass/fail latency contract.
// All additional actors live off the board, so rule count and board size stay fixed.
import { performance } from 'node:perf_hooks'
import { example } from '../desktop/examples.js'
import { buildProject } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { compileProject } from '../script.js'

function measure(fn, n) {
  const values = []
  for (let i = 0; i < n + 5; i++) {
    const start = performance.now()
    fn(i)
    if (i >= 5) values.push(performance.now() - start)
  }
  values.sort((a, b) => a - b)
  return [0.5, 0.95].map(p => Math.round(values[Math.floor(n * p)] * 100) / 100).join(' / ')
}

const source = await example('lighthouse')
const results = []
for (const technicians of [2, 100, 500]) {
  const { entities } = source.campaign
  for (let i = Object.keys(entities).length - 3; i < technicians; i++)
    entities['extra-' + i] = structuredClone(entities.ira)
  const build = buildProject(source)
  const initial = compileProject(build.script)
  const game = createSession(build)
  const { sessionId } = game.view('gm')
  const runs = technicians === 2 ? 40 : 20
  results.push({
    technicians,
    recompile: measure(() => compileProject(build.script, { state: initial.save() }), runs),
    fork: measure(() => initial.fork(), runs),
    view: measure(() => game.view('gm'), runs),
    dispatch: measure(i => {
      const result = game.dispatch('gm', {
        sessionId, requestId: i, revision: i, kind: 'set', actor: 'ira', field: 'подготовка', value: i % 7,
      })
      if (!result.ok) throw Error(result.message)
    }, runs),
  })
}
console.log('Milliseconds per operation · median / p95')
console.table(results)
