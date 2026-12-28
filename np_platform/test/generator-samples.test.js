import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { exportGeneratorSamples } from '../tools/generator-samples.mjs'
import { decodeGenerator } from '../desktop/generator-file.js'
import { gameController } from '../desktop/game.js'
import { decodeProject } from '../packages/project/index.js'
import { generateLocation } from '../packages/engine/wilderness.js'

test('Две вылазки · самостоятельные .npgen совпадают с шаблонами издания в обоих режимах сетки', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'NP-samples-'))
  const game = gameController()
  t.after(() => game.close())
  t.after(() => rm(dir, { recursive: true, force: true }))
  await exportGeneratorSamples(dir)
  const read = name => readFile(join(dir, 'templates', name))
  const source = decodeProject(await read('two-detours.npprj'))
  game.play(source, { seed: 414 })
  const before = game.download()
  const { templates, actors } = game.generators('catalog')
  assert.equal(actors.length, 5)
  assert.equal(templates.length, 2)
  const send = (kind, body) => {
    const { sessionId, revision } = game.table.status().view
    const reply = game.table.dispatch({ sessionId, revision, requestId: sessionId, kind, ...body })
    assert.ok(reply.ok, reply.message)
  }
  for (const [i, file] of ['archive.npgen', 'market.npgen'].entries()) {
    const doc = decodeGenerator(await read(file))
    assert.deepEqual(doc.template, templates[i])
    assert.equal(Object.keys(doc.assets).length, i === 0 ? 0 : 2)
    for (const [id, asset] of Object.entries(doc.assets)) assert.deepEqual(source.assets[id], asset)
    for (const grid of ['square', 'hex']) {
      const template = { ...doc.template, grid }
      for (let n = 0; n < 6; n++) for (const count of [1, 5, 8]) {
        const area = generateLocation({ template, grid, count, seed: 'Ключ ' + n })
        assert.equal(area.spawns.length, template.entityCount)
        assert.equal(area.sites.length, template.siteCount)
        assert.equal(area.background, i ? 'court' : undefined)
      }
      send('excursion', { options: { template, grid, seed: 'Ключ 5', actors: actors.map(a => a.id) } })
      const { view, excursion } = game.table.status()
      assert.equal(excursion.spawns.length, template.entityCount)
      assert.equal(view.map.grid ?? 'square', grid)
      const active = game.download()
      game.restore(active)
      assert.deepEqual(game.download(), active)
      send('returnTrip')
      assert.deepEqual(game.download(), before)
    }
  }
})
