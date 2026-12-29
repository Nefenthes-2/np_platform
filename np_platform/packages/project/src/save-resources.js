import { ensure, ProjectError, record } from './checks.js'
import { asBytes, checkJson, envelope, parseJson, payload } from './json.js'
import { decodeIndexedFiles, encodeIndexedFiles } from './archive.js'
import { externalize, hydrate, references } from './resources.js'
import { isZip } from './zip.js'

function hasImages(state) {
  const assets = state?.generatorLibrary?.assets
  return assets !== undefined && Object.keys(record(assets, 'generatorLibrary.assets')).length > 0
}

function libraryResources(action) {
  try {
    return action()
  } catch (error) {
    if (!(error instanceof ProjectError)) throw error
    throw new ProjectError(error.code, 'generatorLibrary.' + error.path, error.detail, error)
  }
}

function saveBytes(state, label) {
  return asBytes(envelope('np-save', state), label, { scope: 'save' })
}

// Keep the original JSON byte stream for every save without local art. The
// underlying campaign and its images remain in the matching .npprj file.
export function encodeSnapshot(state, label) {
  if (!hasImages(state)) return saveBytes(state, label)
  const { manifest, files } = libraryResources(() => externalize(state.generatorLibrary))
  const contents = saveBytes({ ...state, generatorLibrary: manifest }, label)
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
  const generatorLibrary = libraryResources(() => {
    const refs = references(state.generatorLibrary)
    for (const path of files.keys()) ensure(refs.has(path), 'FORMAT', path, 'лишний файл в сохранении')
    return hydrate(state.generatorLibrary, refs, files)
  })
  // Recheck the expanded in-memory budget, keeping the same special handling
  // of the main journal, excursion, fog of war and validated brush commands.
  return checkJson({ ...state, generatorLibrary }, 'state', 'snapshot')
}
