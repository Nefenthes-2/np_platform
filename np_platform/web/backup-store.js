// One immutable file per snapshot. Its name is a checksum of the header
// and both original files. Keeping an independent project in each copy
// limits accidental corruption to the affected snapshot.
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, opendir, rename, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { limits } from '../packages/project/index.js'

const reasons = new Set(['turn', 'travel', 'exit', 'disconnect', 'replace', 'manual'])
const idPattern = /^[0-9a-f]{64}$/
const filePattern = /^np-runner-([0-9a-f]{64})\.npbackup$/
const headerLimit = 4096
const maxBytes = 2 * limits.fileBytes + headerLimit
const damaged = () => Error('Автосохранение повреждено или изменилось. Выберите другую копию.')
const missing = () => Error('Автосохранение не найдено. Обновите список копий.')
const queues = new Map()
let order = 0

// Independent tables can save at once, including while the server is closing.
// Serialize publication and rotation for this installation only.
async function serialized(key, operation) {
  const prior = queues.get(key) ?? Promise.resolve()
  const next = prior.then(operation, operation)
  queues.set(key, next)
  try { return await next }
  finally { if (queues.get(key) === next) queues.delete(key) }
}

async function stat(path) {
  try { return await lstat(path, { bigint: true }) }
  catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

// Do not follow a junction, even when a missing subdirectory must be created.
async function directory(path, create) {
  const parent = dirname(path)
  if (parent !== path && !await directory(parent, create)) return false
  let info = await stat(path)
  if (!info && create) {
    try { await mkdir(path, { mode: 0o700 }) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    info = await stat(path)
  }
  if (!info && !create) return false
  if (!info?.isDirectory() || info.isSymbolicLink())
    throw Error('Для автосохранений нужна обычная папка без ссылок.')
  return true
}

async function syncDirectory(folder) {
  // Node on Windows cannot open a directory for fsync. The file itself was
  // flushed with FileHandle.sync() before the same-directory rename.
  if (process.platform === 'win32') return
  const dir = await open(folder, 'r')
  try { await dir.sync() } finally { await dir.close() }
}

function sameNode(a, b) {
  return a && b?.isFile() && b.nlink === 1n && a.dev === b.dev && a.ino === b.ino
}

function sameFile(a, b, renamed = false) {
  return sameNode(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs &&
    (renamed || a.ctimeNs === b.ctimeNs)
}

function validSize(n) {
  return Number.isSafeInteger(n) && n > 0 && n <= limits.fileBytes
}

function validMeta({ name, revision, reason, room }) {
  return typeof name === 'string' && name.trim() && name.length <= 256 && !name.includes('\0') &&
    Number.isSafeInteger(revision) && revision >= 0 && reasons.has(reason) && typeof room === 'boolean'
}

function parseHeader(chunk, id, size) {
  const end = chunk.subarray(0, headerLimit).indexOf(10)
  if (end < 0) throw damaged()
  const h = JSON.parse(chunk.toString('utf8', 0, end))
  if (h?.kind !== 'np-runner-backup' || h.format !== 1 || !validMeta(h) ||
      !Number.isSafeInteger(h.time) || h.time < 0 || !Number.isSafeInteger(h.order) ||
      !validSize(h.projectBytes) || !validSize(h.saveBytes) || end + 1 + h.projectBytes + h.saveBytes !== size)
    throw damaged()
  const { time, name, revision, reason, room } = h
  return { metadata: { id, time, name, revision, reason, room }, order: h.order,
    start: end + 1, split: end + 1 + h.projectBytes }
}

// Reading the catalogue or verifying a new file never allocates a full campaign.
// Only read(id) materializes both buffers, and it always verifies them again.
async function inspect(path, id, info, contents = false) {
  if (!info?.isFile() || info.nlink !== 1n || info.size <= 0n || info.size > maxBytes) throw damaged()
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!sameFile(info, await file.stat({ bigint: true }))) throw damaged()
    const size = Number(info.size)
    const data = Buffer.allocUnsafe(contents ? size : Math.min(size, 256 * 1024))
    const hash = createHash('sha256')
    let header
    for (let pos = 0; pos < size;) {
      const length = Math.min(data.length, size - pos)
      let offset = 0
      while (offset < length) {
        const { bytesRead } = await file.read(data, offset, length - offset, pos + offset)
        if (!bytesRead) throw damaged()
        offset += bytesRead
      }
      header ??= parseHeader(data, id, size)
      hash.update(data.subarray(0, length))
      pos += length
    }
    if (hash.digest('hex') !== id || !sameFile(info, await file.stat({ bigint: true }))) throw damaged()
    const { metadata, order, start, split } = header
    return contents ? { metadata, project: data.subarray(start, split), save: data.subarray(split) }
      : { metadata, order, info }
  } finally { await file.close() }
}

export function backupStore(folder) {
  if (typeof folder !== 'string' || !folder.trim()) throw Error('Не указана папка автосохранений.')
  const root = resolve(folder)
  const key = process.platform === 'win32' ? root.toLowerCase() : root
  const pathFor = id => join(root, 'np-runner-' + id + '.npbackup')

  async function candidates() {
    const ids = []
    for await (const entry of await opendir(root)) {
      const id = filePattern.exec(entry.name)?.[1]
      if (id && entry.isFile()) ids.push(id)
    }
    return ids
  }

  // Size and timestamps alone cannot certify a prior snapshot. On filesystems
  // with coarse ticks, an immediate overwrite can preserve all those attributes.
  // Refresh the checksums before listing or counting a copy towards retention.
  async function catalogue(ids) {
    const current = []
    for (const id of ids) {
      const path = pathFor(id)
      try {
        current.push(await inspect(path, id, await stat(path)))
      } catch {
        // Leave broken, linked and temporarily unavailable files untouched.
      }
    }
    return current.sort((a, b) => b.metadata.time - a.metadata.time || b.order - a.order)
  }

  async function rotate(id, keep) {
    const ids = await candidates()
    if (!ids.includes(id)) throw damaged()
    // No old copy can be retired yet. The new one was verified before publication.
    if (ids.length <= keep) return
    const entries = await catalogue(ids)
    if (!entries.some(item => item.metadata.id === id)) throw damaged()
    // Keep the new snapshot even if the system clock was moved backwards.
    for (const old of entries.filter(item => item.metadata.id !== id).slice(keep - 1)) {
      const path = pathFor(old.metadata.id)
      try {
        if (sameFile(old.info, await stat(path))) await unlink(path)
      } catch {
        // A locked copy can be retired on the next successful save.
      }
    }
  }

  async function write({ project, save, name, revision, reason, room }, keep = 10) {
    if (!Number.isInteger(keep) || keep < 1 || keep > 50)
      throw Error('Можно хранить от 1 до 50 автосохранений.')
    if (!validMeta({ name, revision, reason, room }) ||
        !Buffer.isBuffer(project) || !validSize(project.length) || !Buffer.isBuffer(save) || !validSize(save.length))
      throw Error('Проверьте данные автосохранения и размеры кампании и партии.')
    const time = Date.now()
    const header = Buffer.from(JSON.stringify({
      kind: 'np-runner-backup', format: 1, time, order: ++order, nonce: randomUUID(),
      name, revision, reason, room, projectBytes: project.length, saveBytes: save.length,
    }) + '\n')
    const id = createHash('sha256').update(header).update(project).update(save).digest('hex')
    return serialized(key, async () => {
      await directory(root, true)
      const temp = join(root, '.' + randomUUID() + '.tmp')
      const target = pathFor(id)
      const file = await open(temp, 'wx', 0o600)
      let created, published = false
      try {
        try {
          created = await file.stat({ bigint: true })
          await file.writeFile(header)
          await file.writeFile(project)
          await file.writeFile(save)
          await file.sync()
        } finally { await file.close() }
        const written = await stat(temp)
        if (!sameNode(created, written)) throw damaged()
        const checked = await inspect(temp, id, written)
        if (await stat(target)) throw Error('Имя копии уже занято.')
        await rename(temp, target)
        published = true
        await syncDirectory(root)
        // The rename may update ctime. Reuse the verified bytes only for
        // the same file, otherwise the catalogue must recheck its contents.
        const info = await stat(target)
        if (!sameFile(checked.info, info, true)) await inspect(target, id, info)
        await rotate(id, keep)
        return { ...checked.metadata }
      } finally {
        if (!published && sameNode(created, await stat(temp).catch(() => null)))
          await unlink(temp).catch(() => {})
      }
    })
  }

  async function list() {
    return serialized(key, async () => {
      if (!await directory(root, false)) return []
      return (await catalogue(await candidates())).map(({ metadata }) => metadata)
    })
  }

  async function read(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw Error('Неверный номер автосохранения.')
    return serialized(key, async () => {
      if (!await directory(root, false)) throw missing()
      const path = pathFor(id)
      const info = await stat(path)
      if (!info) throw missing()
      try { return await inspect(path, id, info, true) }
      catch { throw damaged() }
    })
  }

  return { write, list, read }
}
