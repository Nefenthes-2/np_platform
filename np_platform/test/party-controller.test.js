import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { gameController } from '../desktop/game.js'

function project() {
  const source = JSON.parse(readFileSync(new URL('../examples/crossing.json', import.meta.url)))
  source.pack_format = 2
  source.packs = [{ format: 2, id: 'arrow', version: '1', entities: { ira: { fields: { урон: 3 } } } }]
  return source
}

test('В момент публикации новой сессии актуальны и проект, и снимок, и библиотека ГМа', t => {
  const seen = []
  const game = gameController({ onChange(status) {
    if (status.view && ['host', 'local'].includes(status.connection)) {
      const basis = buildProject(game.project())
      const state = decodeSave(game.download(), basis)
      seen.push([state.revision, state.sessionChanges?.changes[0]?.kind, basis.id])
    }
  } })
  t.after(() => game.close())
  const source = project()
  const basis = buildProject(source)
  game.play(source)
  const { stamp } = game.generators('catalog')
  game.generators('write', { stamp, templates: [presetGenerator('cave')] })
  const copy = game.download()
  const saved = decodeSave(copy, basis)
  assert.equal(saved.sessionChanges.changes[0].kind, 'library')
  assert.deepEqual(saved.packChoices.manifest, basis.packManifest)
  assert.equal(game.dirty, true)
  const other = { ...source, version: 'another' }
  game.play(other)
  assert.deepEqual(seen.slice(0, 3), [[0, undefined, basis.id], [0, 'library', basis.id],
    [0, undefined, buildProject(other).id]])
  const active = game.download()
  assert.throws(() => game.restore(copy))
  saved.packChoices.manifest[0].checksum = 'bad'
  assert.throws(() => game.recover(source, encodeSave(basis, saved)), /пакетов/)
  assert.deepEqual(game.download(), active)
  game.recover(source, copy)
  assert.equal(game.dirty, false)
  assert.deepEqual(game.generators('catalog').templates, [presetGenerator('cave')])
  game.generators('reset', { stamp: game.generators('catalog').stamp })
  assert.equal(decodeSave(game.download(), basis).sessionChanges, undefined)
  assert.equal(game.dirty, true)
})

test('Сравнение и возврат версии восстанавливают правильный состав пакетов и прежнюю библиотеку', t => {
  const game = gameController()
  t.after(() => game.close())
  const original = project()
  game.play(original)
  game.generators('write', { stamp: game.generators('catalog').stamp, templates: [presetGenerator('forest')] })
  const before = game.download()
  const candidate = structuredClone(original)
  candidate.packs[0].entities.ira.fields.урон = 4
  const plan = game.compareEdition(candidate)
  game.applyEdition(plan.token)
  const next = buildProject(candidate)
  const state = decodeSave(game.download(), next)
  assert.equal(state.sessionChanges.buildId, next.id)
  assert.equal(state.packChoices.buildId, next.id)
  game.generators('reset', { stamp: game.generators('catalog').stamp })
  game.applyEdition(game.comparePrevious().token)
  assert.deepEqual(game.download(), before)
})
