import { ensure, record } from './checks.js'
import { asBytes, parseJson } from './json.js'
import { externalize, hydrate, references, sha256 } from './resources.js'
import { readZip, writeZip } from './zip.js'

const storageFormat = 2

// An explicit marker distinguishes a new editable project even when it does
// not yet have any assets. It is not part of the project or its build ID.
export function projectManifest(source) {
  return { ...source, $storage: storageFormat }
}

export function projectSource(manifest, at) {
  ensure(manifest?.$storage === storageFormat, 'VERSION', at + '.$storage', 'нужен формат хранения 2')
  const { $storage, ...source } = manifest
  return source
}

function rootFile(kind) {
  if (kind === 'np-save') return 'save.json'
  return kind === 'np-project' ? 'project.json' : 'pack.json'
}

// The index covers the original bytes of every file except itself. The
// deduplicated binary paths are also checked independently at hydration.
export function encodeArchive(source, kind) {
  const name = rootFile(kind)
  const { manifest, files } = externalize(source)
  const root = kind === 'np-project' ? projectManifest(manifest) : manifest
  return encodeIndexedFiles(kind, asBytes(root, name), files)
}

// Save metadata has a separate, bounded JSON scope for exploration and brush
// events. Share the byte index and ZIP validation without reparsing the save.
export function encodeIndexedFiles(kind, contents, files) {
  const entries = new Map([[rootFile(kind), contents], ...files])
  const index = { format: storageFormat, kind, files: {} }
  for (const [path, bytes] of entries) {
    index.files[path] = { size: bytes.length, sha256: sha256(bytes) }
  }
  entries.set('index.json', asBytes(index, 'index.json'))
  return writeZip(entries)
}

function checkIndex(entries, kind, label) {
  ensure(entries.has('index.json'), 'FORMAT', label, 'нет индекса файлов index.json')
  const index = parseJson(entries.get('index.json'), 'index.json')
  record(index, 'index.json', ['format', 'kind', 'files'])
  ensure(index.kind === kind, 'FORMAT', label, 'нужен архив ' + kind)
  ensure(index.format === storageFormat, 'VERSION', 'index.json.format', 'нужен формат архива 2')
  const files = record(index.files, 'index.json.files')
  entries.delete('index.json')
  for (const [path, bytes] of entries) {
    const at = 'index.json.files.' + path
    ensure(Object.hasOwn(files, path), 'DAMAGED', at, 'файл не указан в индексе')
    const info = record(files[path], at, ['size', 'sha256'])
    ensure(info.size === bytes.length, 'DAMAGED', at + '.size', 'размер файла не совпадает с индексом')
    ensure(info.sha256 === sha256(bytes), 'DAMAGED', at + '.sha256', 'контрольная сумма файла не совпадает')
  }
  for (const path of Object.keys(files)) {
    ensure(entries.has(path), 'DAMAGED', 'index.json.files.' + path, 'файл из индекса отсутствует в архиве')
  }
}

export function decodeIndexedFiles(bytes, kind, label) {
  const files = readZip(bytes, label)
  checkIndex(files, kind, label)
  const name = rootFile(kind)
  ensure(files.has(name), 'FORMAT', label, 'нет манифеста ' + name)
  const contents = files.get(name)
  files.delete(name)
  return { name, contents, files }
}

export function decodeArchive(bytes, kind, label) {
  const { name, contents, files } = decodeIndexedFiles(bytes, kind, label)
  const root = record(parseJson(contents, name), name)
  const manifest = kind === 'np-project' ? projectSource(root, name) : root
  const refs = references(manifest)
  for (const path of files.keys()) {
    ensure(refs.has(path), 'FORMAT', path, 'лишний файл в архиве')
  }
  return hydrate(manifest, refs, files)
}
