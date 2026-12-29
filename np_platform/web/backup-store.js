// v1 embeds both files. v2 identifies the exact project bytes by digest
// in the snapshot header. Both formats keep the save and metadata together.
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, opendir, readdir, rename, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { limits } from '../packages/project/index.js'

const reasons = new Set(['turn', 'travel', 'exit', 'disconnect', 'replace', 'manual'])
const idPattern = /^[0-9a-f]{64}$/
const filePattern = /^np-runner-([0-9a-f]{64})\.npbackup$/
const objectPattern = /^np-runner-([0-9a-f]{64})-([0-9a-f]{32})\.npobject$/
const validId = value => typeof value === 'string' && idPattern.test(value)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
// The suffix is a publication nonce, not part of the address. It lets us
// restore a lost object without replacing a damaged file or a link.
const objectPrefix = nonce => Buffer.from('np-runner-project/1 ' + nonce + '\n')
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
  return info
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

function sameFile(a, b) {
  return sameNode(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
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
  if (h?.kind !== 'np-runner-backup' || ![1, 2].includes(h.format) || !validMeta(h) ||
      !Number.isSafeInteger(h.time) || h.time < 0 || !Number.isSafeInteger(h.order) ||
      !validSize(h.projectBytes) || !validSize(h.saveBytes) ||
      (h.format === 2 && (!validId(h.projectSha256) || !validId(h.saveSha256))))
    throw damaged()
  const start = end + 1, split = start + (h.format === 1 ? h.projectBytes : 0)
  if (split + h.saveBytes !== size) throw damaged()
  const { time, name, revision, reason, room } = h
  const item = { metadata: { id, time, name, revision, reason, room }, order: h.order, start, split }
  if (h.format === 2) Object.assign(item, { projectSha256: h.projectSha256, projectBytes: h.projectBytes,
    saveSha256: h.saveSha256 })
  return item
}

// Reading the catalogue or verifying a new file never allocates a full campaign.
// Only read(id) materializes both buffers, and it always verifies them again.
async function inspect(path, id, { prefix, contents = false } = {}) {
  const info = await stat(path)
  if (!info) throw missing()
  if (!info.isFile() || info.nlink !== 1n || info.size <= 0n || info.size > maxBytes ||
      (prefix && !validSize(Number(info.size) - prefix.length))) throw damaged()
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!sameFile(info, await file.stat({ bigint: true }))) throw damaged()
    const size = Number(info.size)
    const data = Buffer.allocUnsafe(contents ? size : Math.min(size, 256 * 1024))
    const hash = createHash('sha256')
    let header, saveHash
    for (let pos = 0; pos < size;) {
      const length = Math.min(data.length, size - pos)
      let offset = 0
      while (offset < length) {
        const { bytesRead } = await file.read(data, offset, length - offset, pos + offset)
        if (!bytesRead) throw damaged()
        offset += bytesRead
      }
      const chunk = data.subarray(0, length)
      if (pos === 0) {
        if (prefix) {
          if (!chunk.subarray(0, prefix.length).equals(prefix)) throw damaged()
        } else {
          header = parseHeader(chunk, id, size)
          if (header.saveSha256) saveHash = createHash('sha256')
        }
      }
      hash.update(pos === 0 && prefix ? chunk.subarray(prefix.length) : chunk)
      saveHash?.update(pos === 0 ? chunk.subarray(header.split) : chunk)
      pos += length
    }
    if (hash.digest('hex') !== id || (saveHash && saveHash.digest('hex') !== header.saveSha256) ||
        !sameFile(info, await file.stat({ bigint: true })) || !sameFile(info, await stat(path))) throw damaged()
    if (prefix) return { info, path, bytes: size - prefix.length, project: contents ? data.subarray(prefix.length) : undefined }
    if (contents) {
      header.save = data.subarray(header.split)
      if (!header.projectSha256) header.project = data.subarray(header.start, header.split)
    }
    return { ...header, info, path }
  } finally { await file.close() }
}

// Check the enclosing directory at publication and before retirement, including
// parents in case an installation folder was replaced by a junction.
async function assertDirectory(root, expected) {
  const current = await directory(root, false)
  if (!current || current.dev !== expected.dev || current.ino !== expected.ino) throw damaged()
}

// Two launchers with different ports can still share an installation. Each
// writer declares itself before checking for peers, withdrawing on contention.
// Only the creator removes a marker. Ignore leftovers of dead processes.
async function busy(root, own) {
  for (const name of await readdir(root)) {
    if (name === own) continue
    const pid = Number(/^\.np-runner-([1-9]\d{0,9})-[0-9a-f]{32}\.writing$/.exec(name)?.[1])
    if (!pid || pid > 0x7fffffff) continue
    let marker
    try { marker = await stat(join(root, name)) }
    catch (error) {
      // On Windows a peer's delete-pending marker can still be listed but
      // cannot be opened for lstat. Retry with a fresh directory listing.
      if (['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) return true
      throw error
    }
    if (!marker?.isFile() || marker.nlink !== 1n || marker.size !== 0n) continue
    if (pid === process.pid) return true
    try { process.kill(pid, 0); return true } // Existence check, sends no signal.
    catch (error) { if (error.code !== 'ESRCH') return true }
  }
  return false
}

async function exclusive(root, folder, write) {
  const name = '.np-runner-' + process.pid + '-' + randomUUID().replaceAll('-', '') + '.writing'
  const path = join(root, name)
  for (let attempt = 0; attempt < 400; attempt++) {
    await assertDirectory(root, folder)
    const marker = await open(path, 'wx', 0o600)
    let created
    try {
      try { created = await marker.stat({ bigint: true }) } finally { await marker.close() }
      if (!await busy(root, name) && sameFile(created, await stat(path))) return await write()
    } finally {
      if (sameFile(created, await stat(path).catch(() => null))) await unlink(path).catch(() => {})
    }
    await pause(15 + Math.random() * 45)
  }
  throw Error('Папка автосохранений занята другой записью. Повторите попытку.')
}

async function publish(root, folder, target, parts, id, { prefix, beforeCommit } = {}) {
  const temp = join(root, '.' + randomUUID() + '.tmp')
  await assertDirectory(root, folder)
  const file = await open(temp, 'wx', 0o600)
  let created, published = false
  try {
    try {
      created = await file.stat({ bigint: true })
      for (const part of parts) await file.writeFile(part)
      await file.sync()
    } finally { await file.close() }
    const written = await inspect(temp, id, { prefix })
    if (!sameNode(created, written.info)) throw damaged()
    await beforeCommit?.()
    await assertDirectory(root, folder)
    if (!sameFile(written.info, await stat(temp))) throw damaged()
    if (await stat(target)) throw Error('Имя копии уже занято.')
    await rename(temp, target)
    published = true
    await syncDirectory(root)
  } finally {
    if (!published && sameNode(created, await stat(temp).catch(() => null)))
      await unlink(temp).catch(() => {})
  }
}

async function inventory(root) {
  const ids = [], objects = new Map()
  for await (const entry of await opendir(root)) {
    const id = filePattern.exec(entry.name)?.[1]
    // Even an unreadable snapshot may still need a project. Let inspect()
    // reject links and non-files, so collection can fail closed.
    if (id) ids.push(id)
    const object = objectPattern.exec(entry.name)
    if (!object || !entry.isFile()) continue
    const [, hash, nonce] = object
    if (!objects.has(hash)) objects.set(hash, [])
    objects.get(hash).push({ path: join(root, entry.name), prefix: objectPrefix(nonce) })
  }
  return { ids, objects }
}

async function findProject(objects, hash, contents = false) {
  for (const { path, prefix } of objects.get(hash) ?? []) {
    try { return await inspect(path, hash, { prefix, contents }) }
    catch {
      // A damaged or linked object cannot authorize a read or a deletion.
    }
  }
  return null
}

async function unchanged(file) {
  return sameFile(file.info, await stat(file.path))
}

export function backupStore(folder) {
  if (typeof folder !== 'string' || !folder.trim()) throw Error('Не указана папка автосохранений.')
  const root = resolve(folder)
  const key = process.platform === 'win32' ? root.toLowerCase() : root
  const pathFor = id => join(root, 'np-runner-' + id + '.npbackup')

  // Cache only verification results within a single scan. A same-size edit
  // (even with identical timestamps) must be caught on the next operation.
  async function catalogue({ ids, objects }) {
    const entries = [], verified = new Map(), protectedObjects = new Set()
    let complete = true
    for (const id of ids) {
      try {
        const item = await inspect(pathFor(id), id)
        const hash = item.projectSha256
        if (hash) {
          if (!verified.has(hash)) verified.set(hash, await findProject(objects, hash))
          item.object = verified.get(hash)
          if (item.object?.bytes !== item.projectBytes) {
            protectedObjects.add(hash)
            continue
          }
        }
        entries.push(item)
      } catch {
        complete = false
      }
    }
    entries.sort((a, b) => b.metadata.time - a.metadata.time || b.order - a.order)
    return { entries, complete, protectedObjects }
  }

  async function rotate(folder, id, keep) {
    await assertDirectory(root, folder)
    const files = await inventory(root)
    if (!files.ids.includes(id)) throw damaged()
    // Nothing to retire or sweep. Only the newly published pair needs a scan.
    if (files.ids.length <= keep && files.objects.size === 1) files.ids = [id]
    const { entries, complete, protectedObjects } = await catalogue(files)
    const current = entries.find(item => item.metadata.id === id)
    if (!current?.object || !await unchanged(current) || !await unchanged(current.object)) throw damaged()
    // The new copy stays even if the system clock was moved backwards.
    const retired = new Set()
    for (const old of entries.filter(item => item !== current).slice(keep - 1)) {
      try {
        await assertDirectory(root, folder)
        if (!await unchanged(current) || !await unchanged(current.object)) break
        if (!await unchanged(old) || (old.object && !await unchanged(old.object))) continue
        await unlink(old.path)
        retired.add(old)
      } catch {
        // A locked copy can be retired on the next successful save.
      }
    }
    if (!complete || files.objects.size === 1) return current.metadata
    // Never collect objects referenced by an unverified snapshot. Persist
    // snapshot removals before unlinking the last copy of any project.
    for (const item of entries)
      if (!retired.has(item)) protectedObjects.add(item.projectSha256)
    if (retired.size) {
      try { await syncDirectory(root) }
      catch { return current.metadata }
    }
    for (const [hash, objects] of files.objects) {
      if (protectedObjects.has(hash)) continue
      for (const { path, prefix } of objects) {
        try {
          const object = await inspect(path, hash, { prefix })
          await assertDirectory(root, folder)
          if (await unchanged(object)) await unlink(path)
        } catch {
          // A filename alone is never sufficient evidence of ownership.
        }
      }
    }
    return current.metadata
  }

  async function write({ project, save, name, revision, reason, room }, keep = 10) {
    if (!Number.isInteger(keep) || keep < 1 || keep > 50)
      throw Error('Можно хранить от 1 до 50 автосохранений.')
    if (!validMeta({ name, revision, reason, room }) ||
        !Buffer.isBuffer(project) || !validSize(project.length) || !Buffer.isBuffer(save) || !validSize(save.length))
      throw Error('Проверьте данные автосохранения и размеры кампании и партии.')
    const projectSha256 = sha256(project)
    const header = Buffer.from(JSON.stringify({
      kind: 'np-runner-backup', format: 2, time: Date.now(), order: ++order, nonce: randomUUID(),
      name, revision, reason, room, projectBytes: project.length, saveBytes: save.length,
      projectSha256, saveSha256: sha256(save),
    }) + '\n')
    const id = createHash('sha256').update(header).update(save).digest('hex')
    return serialized(key, async () => {
      const folder = await directory(root, true)
      // Stage the save first. Only a verified, flushed project may be named
      // by a published snapshot. A crash in between can leave a safe orphan.
      async function ensureProject() {
        const { objects } = await inventory(root)
        if (await findProject(objects, projectSha256)) return
        const nonce = randomUUID().replaceAll('-', '')
        const prefix = objectPrefix(nonce)
        const target = join(root, 'np-runner-' + projectSha256 + '-' + nonce + '.npobject')
        await publish(root, folder, target, [prefix, project], projectSha256, { prefix })
      }
      return exclusive(root, folder, async () => {
        await publish(root, folder, pathFor(id), [header, save], id, { beforeCommit: ensureProject })
        return rotate(folder, id, keep)
      })
    })
  }

  async function list() {
    return serialized(key, async () => {
      const folder = await directory(root, false)
      if (!folder) return []
      const { entries } = await catalogue(await inventory(root))
      await assertDirectory(root, folder)
      return entries.map(item => item.metadata)
    })
  }

  async function read(id) {
    if (!validId(id)) throw Error('Неверный номер автосохранения.')
    return serialized(key, async () => {
      const folder = await directory(root, false)
      if (!folder) throw missing()
      const path = pathFor(id)
      if (!await stat(path)) throw missing()
      try {
        const item = await inspect(path, id, { contents: true })
        const { metadata, save, projectSha256 } = item
        if (projectSha256) {
          const { objects } = await inventory(root)
          const object = await findProject(objects, projectSha256, true)
          if (object?.bytes !== item.projectBytes || !await unchanged(item)) throw damaged()
          item.project = object.project
        }
        await assertDirectory(root, folder)
        return { metadata, project: item.project, save }
      } catch { throw damaged() }
    })
  }

  return { write, list, read }
}
