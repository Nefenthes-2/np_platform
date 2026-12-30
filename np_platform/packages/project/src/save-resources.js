import { ensure, ProjectError, record } from './checks.js'
import { asBytes, checkJson, envelope, parseJson, payload } from './json.js'
import { decodeIndexedFiles, encodeIndexedFiles } from './archive.js'
import { externalize, hydrate, references } from './resources.js'
import { isZip } from './zip.js'

function hasImages(state) {
  const available = (layer, name) => layer?.assets !== undefined &&
    Object.keys(record(layer.assets, name + '.assets')).length > 0
  return available(state?.generatorLibrary, 'generatorLibrary') || available(state?.imports, 'imports') ||
    Array.isArray(state?.imports?.packs) && state.imports.packs.some((pack, i) => available(pack, 'imports.packs[' + i + ']'))
}

// Use a single logical collection for both sets of local resources, so
// every path is counted even when an image is shared with a generator.
// Only the two designated layers are inspected, never arbitrary game data.
function resources(state, action) {
  const keys = ['generatorLibrary', 'imports'].filter(key => state[key] !== undefined)
  try {
    const { packs } = action({ packs: keys.map(key => state[key]) })
    const next = { ...state }
    for (const [i, key] of keys.entries()) next[key] = packs[i]
    return next
  } catch (error) {
    if (!(error instanceof ProjectError)) throw error
    const path = error.path.replace(/^packs\[(\d+)\]/, (_, i) => keys[i])
    throw new ProjectError(error.code, path, error.detail, error)
  }
}

function saveBytes(state, label) {
  return asBytes(envelope('np-save', state), label, { scope: 'save' })
}

// Keep the original JSON byte stream for every save without local art. The
// underlying campaign and its images remain in the matching .npprj file.
export function encodeSnapshot(state, label) {
  if (!hasImages(state)) return saveBytes(state, label)
  let files
  const manifest = resources(state, input => {
    const archive = externalize(input)
    files = archive.files
    return archive.manifest
  })
  const contents = saveBytes(manifest, label)
  return encodeIndexedFiles('np-save', contents, files)
}

function readState(bytes, label) {
  return payload(parseJson(bytes, label, 'save'), 'np-save', label)
}

export function decodeSnapshot(bytes, label) {
  ensure(bytes instanceof Uint8Array, 'FORMAT', label, 'ожидались байты сохранения')
  if (!isZip(bytes)) return readState(bytes, label)
  const { name, contents, files } = decodeIndexedFiles(bytes, 'np-save', label)
  const state = readState(contents, name)
  ensure(hasImages(state), 'FORMAT', 'generatorLibrary.assets', 'в архиве нет описания изображений партии')
  const hydrated = resources(state, manifest => {
    const refs = references(manifest)
    for (const path of files.keys()) ensure(refs.has(path), 'FORMAT', path, 'лишний файл в сохранении')
    return hydrate(manifest, refs, files)
  })
  // Recheck the expanded in-memory budget, keeping the same special handling
  // of the main journal, excursion, fog of war and validated brush commands.
  return checkJson(hydrated, 'state', 'snapshot')
}
