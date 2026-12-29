import { dirname, join } from 'node:path'
import { ensure } from './checks.js'
import { buildProject, checkDraft } from './build.js'
import { asBytes, limits, parseJson } from './json.js'
import { commit, directory, fileOperation, readBytes } from './files.js'
import { projectManifest, projectSource } from './archive.js'
import { externalize, hydrate, references } from './resources.js'

// The only relative paths accepted by references() are assets/<sha256>.<ext>.
// Do not scan the author's directory, including when opening a .bak file.
export async function openFolder(data, file, encoded) {
  const manifest = projectSource(data, file)
  const refs = references(manifest)
  const root = dirname(file)
  const files = new Map()
  if (refs.size && await directory(join(root, 'assets'))) {
    let remaining = limits.allAssetsBytes
    for (const [path, { count }] of refs) {
      const max = Math.min(limits.assetBytes, Math.floor(remaining / count))
      const bytes = await readBytes(join(root, path), true, max)
      if (bytes) {
        remaining -= bytes.length * count
        files.set(path, bytes)
      }
    }
  }
  return checkDraft(hydrate(manifest, refs, files, true, encoded))
}

async function install(root, files) {
  if (!files.size) return
  await directory(join(root, 'assets'), true)
  const missing = []
  // Preflight collisions before writing even the first new file.
  for (const [path, bytes] of files) {
    const file = join(root, path)
    const previous = await readBytes(file, true, limits.assetBytes)
    ensure(!previous || previous.equals(bytes), 'DAMAGED', file, 'на месте ресурса другой файл. Выберите новую папку')
    if (!previous) missing.push([file, bytes])
  }
  for (const [file, bytes] of missing) {
    await commit(file, bytes, () => {
      ensure(false, 'CHANGED', file, 'ресурс изменился во время записи')
    })
  }
}

// An invalid edit can be saved repeatedly without displacing the last working
// manifest. Missing resources are repairable here but never during export.
async function needsRepair({ data, file, encoded }) {
  try {
    buildProject(await openFolder(data, file, encoded))
    return false
  } catch {
    return true
  }
}

export function requireNewLocation(file) {
  ensure(false, 'MIGRATION_REQUIRED', file,
    'Документ прежнего формата. Выберите новую папку проекта или другое имя архива. Исходник останется без изменений.')
}

export async function writeProject(path, source) {
  // Finish serialization before the first await. Subsequent edits in Maker
  // cannot change the manifest or bytes of an in-progress save.
  const { manifest, files, encoded } = externalize(checkDraft(source), true)
  const bytes = asBytes(projectManifest(manifest), 'project.json', { pretty: true })
  return fileOperation(path, async root => {
    const file = join(root, 'project.json')
    await commit(file, bytes, (previous, at) => {
      const data = parseJson(previous, at)
      if (data?.$storage === undefined) {
        checkDraft(data)
        requireNewLocation(at)
      }
      const old = checkDraft(projectSource(data, at))
      if (old.pack_format !== manifest.pack_format) requireNewLocation(at)
      ensure(old.id === manifest.id, 'CONFLICT', at, 'здесь другой проект. Выберите отдельную папку')
      references(old)
      return { data, file: at, encoded }
    }, needsRepair, () => install(root, files))
  })
}
