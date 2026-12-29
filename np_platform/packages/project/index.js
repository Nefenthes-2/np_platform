import { join } from 'node:path'
import { validatePack } from './src/packs.js'
import { buildProject, checkDraft, fromScript } from './src/build.js'
import { checkJson, asBytes, parseJson, envelope, payload, limits } from './src/json.js'
import { ensure, record, text, version } from './src/checks.js'
import { commit, fileOperation, inspect, readBytes } from './src/files.js'
import { decodeArchive, encodeArchive, projectSource } from './src/archive.js'
import { hydrate, references } from './src/resources.js'
import { isZip } from './src/zip.js'
import { openFolder, requireNewLocation } from './src/workspace.js'
import { decodeSnapshot, encodeSnapshot } from './src/save-resources.js'

export { writeProject } from './src/workspace.js'
export { blankProject } from './src/blank-project.js'
export { blankTypeName } from './blank-type.js'

export { buildProject, fromScript, validatePack }
export { buildForParty } from './src/build.js'
export { upgradePacks } from './src/packs.js'
export { encodeEntity, decodeEntity, importEntity, readEntity, exportEntity } from './src/entity.js'
export { ProjectError } from './src/checks.js'
export { limits } from './src/json.js'

// Keep the editor's pasted source as text until duplicate keys have been checked.
export function readJSON(input) {
  ensure(typeof input === 'string', 'JSON', '$', 'ожидался исходный текст JSON')
  ensure(Buffer.byteLength(input) <= limits.fileBytes, 'LIMIT', '$', 'превышен размер файла')
  return parseJson(Buffer.from(input, 'utf8'), '$')
}

function checkedProject(source) {
  buildProject(source)
  return source
}

function openDocument(bytes, label, archiveOnly = false) {
  ensure(bytes instanceof Uint8Array, 'FORMAT', label, 'ожидались байты проекта')
  if (isZip(bytes)) {
    return { source: checkedProject(decodeArchive(bytes, 'np-project', label)), legacy: false }
  }
  const data = parseJson(bytes, label)
  if (archiveOnly || data?.kind !== undefined || /\.npprj(\.bak)?$/i.test(label)) {
    return { source: checkedProject(payload(data, 'np-project', label)), legacy: true }
  }
  if (/\.npscript$/i.test(label) || (data?.types && data?.format === undefined)) {
    return { source: fromScript(data), legacy: false }
  }
  if (data?.$storage !== undefined) return { manifest: data, legacy: false }
  return { source: checkDraft(data), legacy: true }
}

// A browser can open the manifest alone for repair. Its label is never used
// as a path. Only readProject() is allowed to read companion asset files.
export function decodeProject(bytes, label = 'project.json') {
  const { source, manifest } = openDocument(bytes, label)
  if (!manifest) return source
  const draft = projectSource(manifest, label)
  return checkDraft(hydrate(draft, references(draft), new Map(), true))
}

export async function readProject(path, info = {}) {
  return fileOperation(path, async input => {
    const file = (await inspect(input)).isDirectory() ? join(input, 'project.json') : input
    const doc = openDocument(await readBytes(file), file)
    const source = doc.manifest ? await openFolder(doc.manifest, file) : doc.source
    // Also called through Promise.all(paths.map(readProject)).
    if (info && typeof info === 'object') info.legacy = doc.legacy
    return source
  })
}

// Historical fixtures only. Normal exports always use the portable ZIP.
export function encodeLegacyProject(source) {
  buildProject(source)
  return asBytes(envelope('np-project', source), 'project.npprj')
}

export function encodeProject(source) {
  return encodeArchive(checkedProject(source), 'np-project')
}

function sameEdition(old, id, release, at) {
  ensure(old.id === id && old.version === release, 'CONFLICT', at,
    'другой документ или версия. Выберите новое имя экспорта')
}

export async function exportProject(path, source) {
  const data = encodeProject(source)
  const { id, version, pack_format } = source
  return fileOperation(path, file => commit(file, data, (bytes, at) => {
    const old = openDocument(bytes, at, true)
    if (old.legacy || old.source.pack_format !== pack_format) requireNewLocation(at)
    sameEdition(old.source, id, version, at)
  }))
}

export async function importProject(path) {
  return fileOperation(path, async file => openDocument(await readBytes(file), file, true).source)
}

// Session edits share the portable resource format. The session controller
// validates its own command types and permissions separately from mod packs.
export function encodeSessionPack(pack) {
  return encodeArchive(record(checkJson(pack, 'pack'), 'pack'), 'np-pack')
}

export function decodeSessionPack(bytes) {
  return decodeArchive(bytes, 'np-pack', 'session.nppack')
}

export function encodePack(pack) {
  return encodeArchive(validatePack(pack), 'np-pack')
}

export function decodePack(bytes) {
  return validatePack(decodeArchive(bytes, 'np-pack', 'pack.nppack'))
}

export async function exportPack(path, pack) {
  const data = encodePack(pack)
  const { id, version } = pack
  return fileOperation(path, file => commit(file, data, (bytes, at) => {
    sameEdition(decodePack(bytes), id, version, at)
  }))
}

export async function importPack(path) {
  return fileOperation(path, async file => decodePack(await readBytes(file)))
}

function checkState(buildId, state) {
  text(buildId, 'build.id')
  record(state, 'state')
  version(state.version, 'state.version')
  text(state.buildId, 'state.buildId')
  ensure(state.buildId === buildId, 'BUILD_MISMATCH', 'state.buildId',
    'сохранение относится к другой сборке игры. Нужна сборка ' + state.buildId)
  return state
}

function saved(bytes, file, buildId) {
  return checkState(buildId, decodeSnapshot(bytes, file))
}

export function decodeSave(bytes, build) {
  return saved(bytes, 'game.npsave', build?.id)
}

export function encodeSave(build, state, label = 'game.npsave') {
  checkState(build?.id, checkJson(state, 'state', 'snapshot'))
  return encodeSnapshot(state, label)
}

export async function writeSave(path, build, state) {
  const id = build?.id
  const data = encodeSave(build, state, path)
  return fileOperation(path, async file => {
    await commit(file, data, (bytes, at) => saved(bytes, at, id))
  })
}

export async function readSave(path, build) {
  const id = build?.id
  return fileOperation(path, async file => saved(await readBytes(file), file, id))
}
