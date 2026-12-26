import { join } from 'node:path'
import { buildProject, checkDraft, fromScript } from './src/build.js'
import { checkJson, asBytes, parseJson, digest, limits } from './src/json.js'
import { ensure, record, text, version } from './src/checks.js'
import { commit, fileOperation, inspect, readBytes } from './src/files.js'

export { buildProject, fromScript }
export { ProjectError } from './src/checks.js'
export { limits } from './src/json.js'

// Keep the editor's pasted source as text until duplicate keys have been checked.
export function readJSON(input) {
  ensure(typeof input === 'string', 'JSON', '$', 'ожидался исходный текст JSON')
  ensure(Buffer.byteLength(input) <= limits.fileBytes, 'LIMIT', '$', 'превышен размер файла')
  return parseJson(Buffer.from(input, 'utf8'), '$')
}

// The browser supplies bytes. The label selects a format and is never opened as a path.
export function decodeProject(bytes, label = 'project.json') {
  const data = parseJson(bytes, label)
  if (data?.kind !== undefined || /\.npprj(\.bak)?$/i.test(label)) return unpack(data, label)
  if (/\.npscript$/i.test(label) || (data?.types && data?.format === undefined)) return fromScript(data)
  return checkDraft(data)
}

export async function readProject(path) {
  return fileOperation(path, async input => {
    const folder = (await inspect(input)).isDirectory()
    const file = folder ? join(input, 'project.json') : input
    const bytes = await readBytes(file)
    return folder ? checkDraft(parseJson(bytes, file)) : decodeProject(bytes, file)
  })
}

function needsRepair(draft) {
  // Если автор сохранил ошибку дважды, оставляем последнюю рабочую копию.
  try {
    buildProject(draft)
    return false
  } catch {
    return true
  }
}

export async function writeProject(path, source) {
  const snapshot = structuredClone(checkDraft(source))
  return fileOperation(path, async directory => {
    const file = join(directory, 'project.json')
    await commit(file, asBytes(snapshot, file, true), (bytes, at) => {
      const old = checkDraft(parseJson(bytes, at))
      ensure(old.id === snapshot.id, 'CONFLICT', at, 'здесь другой проект. Выберите отдельную папку')
      return old
    }, needsRepair)
  })
}

function envelope(kind, value) {
  return { kind, format: 1, checksum: digest(value), value }
}

function payload(data, kind, file) {
  record(data, file)
  ensure(data.kind === kind, 'FORMAT', file, 'нужен файл ' + kind)
  version(data.format, file + '.format')
  record(data, file, ['kind', 'format', 'checksum', 'value'])
  ensure(data.value !== undefined && data.checksum === digest(data.value),
    'DAMAGED', file, 'данные изменены или повреждены. Проверьте копию .bak')
  return data.value
}

function unpack(data, file) {
  const source = payload(data, 'np-project', file)
  buildProject(source)
  return source
}

export async function exportProject(path, source) {
  const build = buildProject(source)
  return fileOperation(path, async file => {
    const data = asBytes(envelope('np-project', source), file)
    await commit(file, data, (bytes, at) => {
      const old = unpack(parseJson(bytes, at), at)
      ensure(old.id === build.projectId && old.version === build.version, 'CONFLICT', at,
        'другой проект или версия. Выберите новое имя экспорта')
    })
  })
}

export async function importProject(path) {
  return fileOperation(path, async file => unpack(parseJson(await readBytes(file), file), file))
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
  return checkState(buildId, payload(parseJson(bytes, file), 'np-save', file))
}

export function decodeSave(bytes, build) {
  return saved(bytes, 'game.npsave', build?.id)
}

export function encodeSave(build, state, label = 'game.npsave') {
  checkState(build?.id, checkJson(state, 'state'))
  return asBytes(envelope('np-save', state), label)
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
