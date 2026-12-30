// Saves belong to an exact build, including object order and portrait bytes.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { encodeLegacyProject, encodeProject } from '../../packages/project/index.js'
import { signalEdition } from '../../desktop/signal-demo.js'

// SHA-256 of the entire shipped .npprj, including the envelope. Build IDs
// used by .npsave are pinned independently in the compatibility tests.
const archives42b = {
  crossing: '7040a56765d88459dc32ca340b4976034f6b45ba245987798012ad1535f39aa0',
  expedition: '319e6e02a8bc362a9fd4ed494e143e053953e028a85cf249054a09519223e75d',
  'expedition-signal': 'd1bf2505d8beb28a3a3258febe211ad9a1a764fc4f14797ba67861bf2a163b6c',
}

const archives060 = {
  arena: '0628de39ab2dea6995f286051388214ab4fef4cfab5f52402ba75897a70b4517',
  barfight: '5f0db6995f4d0f3c987818e1860c89e5807d33f1c43218f184936d578dafa266',
  crossing: '8675bf66084ed45fc6f931fdbba08466e31633be721d4da734184874a74b2a83',
  expedition: '4f9dbffc3824b8324ce845eae5b5946cfa4e537815523f1b684ea1c1796a4994',
  'expedition-signal': 'a55a5411720c18f30adaf526d7ba24df6abdc357c098b15dc509ea477ea3f17f',
  lighthouse: '1c4d82b485936c45c69583d2afb0080d8bab00092d4e49e06d8f35626ba0eeb8',
  outpost: 'da36127b0f6f070977eaa11ef41567e2d5f57b9a797be7a9bd8ec080ab18b730',
  parcel: 'a8e9b7c2ff819456aba0945d050a454faffa5407541cc108185b95a4b8e2a1b9',
  relay: '80bafdea2a4ba8090834ebb49b022622da6450bd2b2c085f46b6f2c351bae6b7',
  'travel-five': '4b67ba43aae95e4e0ec6ae8aa91bd592a384553095dd65c94bb380dcfbf313b5',
}

const archives090 = {
  expedition: '0d64dccf92d9250cf8b9887e7a4c63daf83bee030af5e710d806361572dfa968',
  'expedition-signal': 'b6afed907e6c5d5e96335618ffac536482bd3d285e0cec714514e3aa6c07e7d6',
  crossing: '2043f42cf85c3c3619bbca3163296d03a404dcbd600500e7e6ecff2ac2231e7d',
  arena: '47f080b3be220ffffee504ba8a8ef57d3ab358c046000438ba1cb2317e26f47c',
  outpost: '2cdbd55d9af7d81b5df2f17544164e597db5536c3ed2345cb80fb878648c916f',
}

// Each release file is the original .npprj value with only assets[id].data
// omitted. Preserve the old names, metadata and order even if the new
// library rearranges assets or adds map backgrounds.
function tabletopCampaign(key, source, { allowPlain = false, release = '0.6.0' } = {}) {
  assert.equal(source.id, key, 'Wrong library campaign for ' + key)
  const file = new URL('./legacy/' + release + '/' + key + '.json', import.meta.url)
  const prior = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(prior.id, key)
  const assets = source.assets ?? {}
  // An example loaded without portraits can still contain unrelated artwork.
  if (allowPlain && !Object.keys(prior.assets).some(id => Object.hasOwn(assets, id))) {
    prior.assets = {}
    for (const entry of Object.values(prior.campaign.ui.entities)) delete entry.portrait
    return prior
  }
  for (const [id, asset] of Object.entries(prior.assets)) {
    const data = assets[id]?.data
    assert.ok(data, 'Missing portrait ' + id + ' for ' + key)
    asset.data = data
  }
  return prior
}

export function previousCampaign(document) {
  const key = document.id
  assert.ok(key === 'crossing' || key === 'expedition', 'Unknown built-in travel example')
  const type = key === 'crossing' ? 'Путник' : 'Следопыт'
  const prior = tabletopCampaign(key, document, { allowPlain: true })
  prior.version = prior.rules.version = '1.0.0'
  prior.rules.types[type].actions.Идти.when = 'шаг(self, x, y)'
  return prior
}

async function exportEditions(dir, prior, checksums, encode = encodeLegacyProject) {
  const editions = [[prior.id, prior]]
  if (prior.id === 'expedition') editions.push(['expedition-signal', signalEdition(prior)])
  const files = editions.map(([name, project]) => {
    const bytes = encode(project)
    const hash = createHash('sha256').update(bytes).digest('hex')
    assert.equal(hash, checksums[name], 'Unexpected legacy archive for ' + name)
    return [name, bytes]
  })
  await mkdir(dir, { recursive: true })
  for (const [name, bytes] of files) {
    await writeFile(join(dir, name + '.npprj'), bytes, { flag: 'wx' })
  }
}

export async function exportPrevious(directory, source) {
  await exportEditions(join(directory, 'legacy'), previousCampaign(source), archives42b)
}

// Called once per library entry. Both editions of the expedition share one source.
export async function exportTabletop(out, key, source) {
  if (!Object.hasOwn(archives060, key) || key === 'expedition-signal') return
  await exportEditions(join(out, 'legacy', '0.6.0'), tabletopCampaign(key, source), archives060)
}

// 0.9.0 shipped ZIP projects. Keep the older JSON-only export independent.
export async function exportLegacy090(out, key, source) {
  if (!Object.hasOwn(archives090, key) || key === 'expedition-signal') return
  const prior = tabletopCampaign(key, source, { release: '0.9.0' })
  await exportEditions(join(out, 'legacy', '0.9.0'), prior, archives090, encodeProject)
}
