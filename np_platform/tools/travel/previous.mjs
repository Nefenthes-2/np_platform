// A save belongs to an exact build, including the portrait bytes. Keep the
// three previous library exports usable without guessing or migrating a save.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildProject, encodeProject } from '../../packages/project/index.js'
import { signalEdition } from '../../desktop/signal-demo.js'

const ids = {
  crossing: '291b890db1889260df96e74901fc50e6591178d510fbd307a64fdc2be2023e45',
  expedition: '3bf8dcb5d431c7477ef0bbe6800ee347252dfe7e6a7e63c8315449cde4b2d8d8',
  'expedition-signal': '5797cd41009371d8fcd40daff0dd950ce073b3568fb5a8a07b1549b60539c8ad',
}

export function previousCampaign(document) {
  const prior = structuredClone(document)
  const type = { crossing: 'Путник', expedition: 'Следопыт' }[document.id]
  assert.ok(type, 'Unknown built-in travel example')
  prior.version = prior.rules.version = '1.0.0'
  prior.rules.types[type].actions.Идти.when = 'шаг(self, x, y)'
  return prior
}

export async function exportPrevious(directory, source) {
  const dir = join(directory, 'legacy')
  await mkdir(dir, { recursive: true })
  const prior = previousCampaign(source)
  async function save(name, project) {
    assert.equal(buildProject(project).id, ids[name], 'The earlier library campaign must match .42b exactly')
    await writeFile(join(dir, name + '.npprj'), encodeProject(project), { flag: 'wx' })
  }
  await save(source.id, prior)
  if (source.id === 'expedition') await save('expedition-signal', signalEdition(prior))
}
