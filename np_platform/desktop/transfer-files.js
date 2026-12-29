// Only the application data root is trusted. Never open an earlier attempt,
// reuse a directory, or derive a filename from a campaign or a player.
import fs from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

export const transferId = id => typeof id === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)

const stat = path => fs.lstatSync(path, { bigint: true, throwIfNoEntry: false })
const real = path => fs.realpathSync.native(path)
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs
const single = (a, b) => same(a, b) && a.isFile() && a.nlink === 1n
const unchanged = (a, b) => single(a, b) && a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs

function ensure(value) {
  if (!value) throw Error('Не удалось проверить контрольную копию.')
}

function syncDirectory(path) {
  // Node on Windows can flush the files, but cannot open a directory for fsync.
  if (process.platform === 'win32') return
  const fd = fs.openSync(path, 'r')
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

function directory(path, expected) {
  const info = stat(path)
  ensure(info?.isDirectory() && !info.isSymbolicLink() && !relative(expected, real(path)))
  return info
}

export function transferRoot(root) {
  if (typeof root !== 'string' || !isAbsolute(root) || root.includes('\0')) return
  const path = resolve(root)
  try {
    const base = real(path)
    const info = directory(path, base)
    return () => {
      ensure(same(directory(path, base), info))
      return base
    }
  } catch { return undefined }
}

export function transferFiles(root, id, incoming) {
  ensure(transferId(id))
  const parent = join(root(), 'transfers')
  try { fs.mkdirSync(parent, { mode: 0o700 }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  const parentInfo = directory(parent, parent)
  syncDirectory(root())
  const dir = join(parent, (incoming ? 'in-' : 'out-') + id)
  fs.mkdirSync(dir, { mode: 0o700 })
  const dirInfo = directory(dir, dir)
  const files = new Map()
  let marker = 'prepared.json'

  function pinned() {
    root()
    ensure(same(directory(parent, parent), parentInfo) && same(directory(dir, dir), dirInfo))
  }

  function intact() {
    pinned()
    for (const [name, file] of files) ensure(unchanged(stat(join(dir, name)), file.info))
  }

  async function write(name, bytes) {
    pinned()
    const path = join(dir, name)
    const handle = await fs.promises.open(path, 'wx', 0o600)
    try {
      const original = await handle.stat({ bigint: true })
      const entry = { original, bytes }
      files.set(name, entry)
      pinned()
      ensure(single(stat(path), original) && original.size === 0n)
      await handle.writeFile(bytes)
      await handle.sync()
    } finally { await handle.close() }
    // On Windows the final modification time is set when the writer closes.
    pinned()
    const entry = files.get(name), current = stat(path)
    ensure(single(current, entry.original) && current.size === BigInt(bytes.length))
    entry.info = current
  }

  // A second pass before publication also catches edits made while the other
  // machine was downloading the pair or testing a private restore.
  async function verify() {
    intact()
    const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants
    const scratch = Buffer.allocUnsafe(256 * 1024)
    for (const [name, { info, bytes }] of files) {
      pinned()
      const handle = await fs.promises.open(join(dir, name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
      try {
        ensure(unchanged(await handle.stat({ bigint: true }), info))
        for (let offset = 0; offset < bytes.length;) {
          const length = Math.min(scratch.length, bytes.length - offset)
          const { bytesRead } = await handle.read(scratch, 0, length, offset)
          ensure(bytesRead && scratch.subarray(0, bytesRead).equals(bytes.subarray(offset, offset + bytesRead)))
          offset += bytesRead
        }
        ensure(unchanged(await handle.stat({ bigint: true }), info))
      } finally { await handle.close() }
    }
    intact()
  }

  async function prepare({ project, save }, manifest) {
    await write('project.npprj', project)
    await write('game.npsave', save)
    await write(marker, Buffer.from(JSON.stringify(manifest) + '\n'))
    await verify()
    syncDirectory(dir)
    syncDirectory(parent)
  }

  // One synchronous boundary between the last authorization check and
  // publication. If the directory flush fails AFTER rename, never roll back.
  function advance() {
    const next = incoming ? (marker === 'prepared.json' ? 'uncertain.json' : 'received.json') : 'committed.json'
    intact()
    const path = join(dir, next), entry = files.get(marker)
    ensure(!stat(path))
    fs.renameSync(join(dir, marker), path)
    files.delete(marker)
    marker = next
    files.set(marker, entry)
    syncDirectory(dir)
    const current = stat(path)
    ensure(single(current, entry.info) && current.size === entry.info.size && current.mtimeNs === entry.info.mtimeNs)
    entry.info = current
    intact()
  }

  function discard() {
    // On the receiver an authenticated refusal can resolve uncertainty.
    if (marker !== 'prepared.json' && !(incoming && marker === 'uncertain.json')) return false
    // Never use recursive removal. A foreign file, a changed identity or a
    // link is left untouched, even when it prevents removing the directory.
    for (const [name, file] of files) {
      try {
        pinned()
        const path = join(dir, name), info = stat(path)
        if (single(info, file.original)) fs.unlinkSync(path)
      } catch { /* Report incomplete cleanup below. */ }
    }
    try {
      pinned()
      fs.rmdirSync(dir)
      return true
    } catch { return false }
  }

  return { prepare, verify, advance, discard, get published() { return marker !== 'prepared.json' } }
}
