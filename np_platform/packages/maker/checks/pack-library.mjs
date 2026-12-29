// Optional, in-memory regression trip through all examples from the local desktop build.
import assert from 'node:assert/strict'
import { library } from '../../../desktop/catalog.js'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { inspectPacks } from '../../../desktop/pack-inspector.js'
import { createSession } from '../../engine/index.js'
import { buildProject, decodePack, decodeSave, encodePack, encodeSave } from '../../project/index.js'
import { makePack } from '../../project/src/make-pack.js'
import { ResourceDraft, resourceAPI } from '../asset-registry.js'
import { bindPackManifest, catalogue, entityInfo, visibleAssets } from '../model.js'
import { chooseBoard, putPack } from '../pack-model.js'

for (const { key } of library) {
  const original = await example(key)
  const before = buildProject(original)
  const draft = await ResourceDraft.open(original)
  const registry = draft.registry
  try {
    let archive
    const api = resourceAPI({ inspectPacks, inspect, makePack,
      exportPack(pack) { archive = encodePack(pack) },
      importPack() { return decodePack(archive) },
    }, () => registry)
    const preview = await api.inspectPacks(draft.value, { upgrade: true })
    assert.deepEqual(preview.errors, [], key)
    const { upgraded, available } = preview
    const content = await api.makePack(upgraded, { id: 'check.all', version: '1.0.0', selection: available })
    await api.exportPack(content)
    putPack(upgraded, await api.importPack())
    const scene = upgraded.campaign.scene
    const boards = Object.keys(scene.atlas?.boards ?? {})
    if (boards.length) {
      const first = await api.inspectPacks(upgraded)
      for (const id of boards) chooseBoard(upgraded, id, id, first.maps, 'bind')
    }
    const result = await api.inspectPacks(upgraded, { base: draft.value })
    assert.deepEqual(result.errors, [], key)
    const summary = await api.inspect(upgraded)
    bindPackManifest(upgraded, summary.packManifest)
    const build = buildProject(registry.restore(upgraded))
    assert.equal(result.buildId, build.id)
    assert.deepEqual(summary.entities, inspect(original).entities, key)
    assert.deepEqual([...catalogue(upgraded).keys()].sort(), Object.keys(build.script.entities).sort())
    for (const id of Object.keys(build.script.entities))
      assert.deepEqual(entityInfo(upgraded, id), build.ui.entities?.[id], key + ' · ' + id)
    assert.deepEqual(registry.restoreAssets(visibleAssets(upgraded)), build.assets)
    const state = createSession(build).save()
    const saved = decodeSave(encodeSave(build, state), build)
    const restored = createSession(build, { state: saved })
    assert.deepEqual(restored.save(), state, key + ' · restored state')
    assert.equal(buildProject(draft.document()).id, before.id)
    console.log(key, '·', available.entities.length, 'objects ·', available.maps.length, 'maps ·',
      result.report.entries.length, 'properties ·', archive.length, 'bytes')
  } finally { registry.close() }
}
console.log(library.length, 'Maker library round trips passed')
