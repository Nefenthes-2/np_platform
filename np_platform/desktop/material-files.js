import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rmdir, unlink } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { buildProject, decodePack, decodeProject, decodeSave, limits, ProjectError } from '../packages/project/index.js'
import { decodeArchive } from '../packages/project/src/archive.js'
import { ensure, record, text, version } from '../packages/project/src/checks.js'
import { commit, directory, fileOperation, inspect, readBytes } from '../packages/project/src/files.js'
import { decodeSnapshot } from '../packages/project/src/save-resources.js'
import { sha256 } from '../packages/project/src/resources.js'
import { isZip } from '../packages/project/src/zip.js'
import { prepareParty } from './party-state.js'

const chunkSize = 48 * 1024
const extensions = new Set(['.npprj', '.npsave', '.nppack'])
const campaignFile = 'campaign.npprj'
const saveFile = 'party.npsave'

function fileType(name) {
  const extension = typeof name === 'string' && extname(name).toLowerCase()
  ensure(extensions.has(extension) && name.length <= 255 && name.trim() === name &&
    name.slice(0, -extension.length).replace(/[. ]/g, '') &&
    !/[<>:"/\\|?*\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *\./iu.test(name),
  'PATH', 'name', 'нужно безопасное имя файла .npprj, .npsave или .nppack')
  return extension
}

function local(path) {
  ensure(typeof path === 'string' && isAbsolute(path) && !/^[/\\]{2}/.test(path) &&
    !path.includes('\0') && !path.split(/[/\\]/).includes('..') &&
    (process.platform !== 'win32' || /^[a-z]:[/\\][^:]*$/i.test(path)),
  'PATH', 'path', 'выберите абсолютный путь на этом компьютере')
}

function length(n, at) {
  ensure(Number.isSafeInteger(n) && n > 0 && n <= limits.fileBytes, 'LIMIT', at, 'файл должен быть от 1 байта до 48 МиБ')
}

function snapshot(bytes, at) {
  ensure(bytes instanceof Uint8Array, 'FORMAT', at, 'нужен двоичный файл')
  length(bytes.byteLength, at)
  // The caller may reuse a Buffer immediately after invoking the async API.
  return Buffer.from(bytes)
}

// The suggested name is for the local dialog only. This function never uses
// the remote name as a path or a network message as a representation of bytes.
export async function receiveCopy({ id, exchange }) {
  text(id, 'id')
  const { token, name, size, checksum } = await exchange('begin', { id })
  try {
    text(token, 'token')
    fileType(name)
    length(size, 'size')
    ensure(typeof checksum === 'string' && /^[a-f0-9]{64}$/.test(checksum),
      'DAMAGED', 'checksum', 'нужна контрольная сумма SHA-256')
    const bytes = Buffer.alloc(size)
    for (let offset = 0; offset < size; offset += chunkSize) {
      const expected = Math.min(chunkSize, size - offset)
      const { data, done } = await exchange('chunk', { token, offset }) ?? {}
      ensure(data instanceof Uint8Array && data.byteLength === expected && done === (offset + expected === size),
        'ORDER', 'chunk', 'передача прервана или получена неверная порция')
      bytes.set(data, offset)
    }
    ensure(sha256(bytes) === checksum, 'DAMAGED', 'checksum', 'полученная копия повреждена')
    return { name, bytes }
  } catch (error) {
    // An exhausted or revoked stream may already be gone. Keep the first error.
    if (typeof token === 'string' && token) {
      try { await exchange('cancel', { token }) } catch {}
    }
    throw error
  }
}

function campaign(bytes) {
  // decodeProject already compiles a packaged game. Read the verified ZIP
  // contents here so the checkpoint only needs to build this edition once.
  const source = isZip(bytes) ? decodeArchive(bytes, 'np-project', campaignFile) : decodeProject(bytes, campaignFile)
  return { source, basis: buildProject(source) }
}

// A receiving player need not have the campaign. Check the standalone save
// envelope and both build identities. Full replay is done by the normal loader.
function identity(type, bytes) {
  if (type === '.npprj') {
    const { source, basis } = campaign(bytes)
    return { id: source.id, version: source.version, buildId: basis.id, legacy: !isZip(bytes) }
  }
  if (type === '.nppack') {
    const { id, version } = decodePack(bytes)
    return { id, version }
  }
  const state = record(decodeSnapshot(bytes, saveFile), 'state')
  version(state.version, 'state.version')
  text(state.buildId, 'state.buildId')
  const options = state.packChoices
  if (options !== undefined) {
    record(options, 'packChoices')
    version(options.version, 'packChoices.version')
    text(options.buildId, 'packChoices.buildId')
    ensure(Array.isArray(options.manifest), 'FORMAT', 'packChoices.manifest', 'нет состава пакетов')
  }
  const legacy = !isZip(bytes) && Object.keys(state.generatorLibrary?.assets ?? {}).length > 0
  return { buildId: state.buildId, effective: options?.buildId, manifest: options?.manifest, legacy }
}

export async function writeMaterial(path, bytes) {
  local(path)
  const type = fileType(basename(path))
  const data = snapshot(bytes, 'material')
  const incoming = identity(type, data)
  return fileOperation(path, async file => {
    await commit(file, data, (previous, at) => {
      let old
      try { old = identity(type, previous) } catch (cause) {
        throw new ProjectError('CONFLICT', at, 'не удалось проверить прежний файл. Выберите новое имя', cause)
      }
      ensure(!old.legacy && isDeepStrictEqual(old, incoming), 'CONFLICT', at,
        'другой материал, версия или сборка. Выберите новое имя')
    })
    return { path: file }
  })
}

const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs
const stat = path => lstat(path, { bigint: true })

async function pin(folder) {
  ensure(await directory(folder), 'PATH', folder, 'нужна существующая папка без ссылок')
  const original = await stat(folder)
  return async (path = folder) => {
    ensure(await directory(path) && same(original, await stat(path)),
      'CHANGED', path, 'папка сменилась во время записи')
  }
}

async function flushDirectory(path) {
  // Node on Windows can sync a file, but cannot open a directory for fsync.
  if (process.platform === 'win32') return
  const handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0))
  try { await handle.sync() } finally { await handle.close() }
}

function checkFile(original, current, path) {
  ensure(current.isFile() && current.nlink === 1n && same(original, current),
    'CHANGED', path, 'файл заменён во время записи')
}

// Never recursively remove a directory. Only unlink the exact files we
// created while their parent and their filesystem identities still match.
async function discard(staging, guard, written) {
  for (const [name, entry] of written) {
    await guard()
    const file = join(staging, name)
    checkFile(entry.info, await stat(file), file)
    await unlink(file)
  }
  await guard()
  await rmdir(staging)
}

async function publish(root, contents) {
  const checkRoot = await pin(root)
  const parent = join(root, 'checkpoints')
  try { await mkdir(parent, { mode: 0o700 }) } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const checkParent = await pin(parent)
  await checkRoot()
  const staging = join(root, '.checkpoint-' + randomUUID() + '.tmp')
  await mkdir(staging, { mode: 0o700 })
  const checkStage = await pin(staging)
  const guard = async () => {
    await checkRoot()
    await checkParent()
    await checkStage()
  }
  const written = new Map()
  let published = false
  try {
    for (const [name, data] of contents) {
      await guard()
      const path = join(staging, name)
      const handle = await open(path, 'wx', 0o600)
      try {
        const info = await handle.stat({ bigint: true })
        written.set(name, { info, checksum: sha256(data) })
        await guard()
        checkFile(info, await stat(path), path)
        await handle.writeFile(data)
        await handle.sync()
      } finally { await handle.close() }
    }

    // Verify both files after both writers have closed. The final directory
    // remains invisible to readers until the pair passes this second pass.
    await guard()
    for (const [name, entry] of written) {
      const path = join(staging, name)
      const info = await stat(path)
      checkFile(entry.info, info, path)
      const data = contents.get(name)
      ensure(info.size === BigInt(data.length) && sha256(await readBytes(path, false, data.length)) === entry.checksum,
        'DAMAGED', path, 'контрольная сумма записанного файла не совпала')
      entry.info = info
    }
    await flushDirectory(staging)
    await guard()
    ensure((await readdir(staging)).length === written.size, 'CHANGED', staging, 'изменился состав копии')
    for (const [name, { info }] of written) {
      const path = join(staging, name), current = await stat(path)
      checkFile(info, current, path)
      ensure(info.size === current.size && info.mtimeNs === current.mtimeNs && info.ctimeNs === current.ctimeNs,
        'CHANGED', path, 'файл изменён после проверки')
    }
    const folder = join(parent, new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID())
    ensure(!await inspect(folder, true), 'CONFLICT', folder, 'папка уже занята')
    await rename(staging, folder)
    published = true
    await checkRoot()
    await checkParent()
    await checkStage(folder)
    await flushDirectory(parent)
    await flushDirectory(root)
    return { folder, project: join(folder, campaignFile), save: join(folder, saveFile) }
  } finally {
    if (!published) await discard(staging, guard, written).catch(() => {})
  }
}

export async function writeCheckpoint(root, { project, save }) {
  local(root)
  const projectBytes = snapshot(project, 'project'), saveBytes = snapshot(save, 'save')
  const { source, basis } = campaign(projectBytes)
  // Detached validation only. Never open a room, switch a running table, or
  // re-encode the caller's project, journal, generator library or pack choices.
  prepareParty({ source, basis, state: decodeSave(saveBytes, basis) })
  const files = new Map([[campaignFile, projectBytes], [saveFile, saveBytes]])
  return fileOperation(root, path => publish(path, files))
}
