// Main process only. The launcher can supply a section and an opaque ID,
// never a project path, save location, example key or timestamp to reopen.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, open, readdir, rename, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { directory, readBytes } from '../packages/project/src/files.js'
import { digest, parseJson } from '../packages/project/src/json.js'

const perSection = 20
const maxBytes = 1024 * 1024
const windows = process.platform === 'win32'
const fold = path => windows ? path.toLowerCase() : path
const token = () => randomBytes(16).toString('hex')
const validTime = n => Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000
const validKey = key => typeof key === 'string' && /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,127}$/u.test(key)
const validStamp = s => s === undefined || (typeof s === 'string' && /^-?\d{1,24}:\d{1,20}$/.test(s))
const controls = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u
const generic = /^(?:новая кампания|новые правила|новый проект|без (?:названия|имени)|проект|кампания|игра|партия|untitled|project|campaign)$/iu

class RecentError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function requireInput(ok) {
  if (!ok) throw new RecentError('INVALID', 'Проверьте данные для списка недавних.')
}

function local(path) {
  // Check before normalization. Win32 also accepts drive-relative and rooted
  // names, device namespaces, alternate data streams and trailing-dot aliases.
  const parts = typeof path === 'string' && path.length <= 4096 && isAbsolute(path) &&
    !/^[/\\]{2}/.test(path) && !controls.test(path) &&
    (windows ? /^[a-z]:[/\\]/i.test(path) : !path.includes('\\')) &&
    path.slice(windows ? 3 : 1).split(/[/\\]/)
  if (!parts || parts.length > 128 || parts.some(part =>
    /[. ]$|[<>:"|?*]/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/iu.test(part)))
    throw new RecentError('PATH', 'Выберите абсолютный путь на этом компьютере без ссылок и переходов.')
  return resolve(path)
}

// A mapped share can also look like X:\. For secondary drives, consult the
// local Windows volume list before *any* stat. No path or other profile data
// reaches the command. Do not retain permissions across drive remounts.
function volumeCheck() {
  let drives
  return async path => {
    if (!windows) return true
    const system = local(process.env.SystemRoot)
    const drive = fold(path.slice(0, 3))
    if (drive === fold(system.slice(0, 3))) return true
    drives ??= new Promise(done => {
      execFile(join(system, 'System32', 'mountvol.exe'), [], { windowsHide: true, timeout: 3000 },
        (error, output) => done(error ? [] : output.split(/\r?\n/).map(line => fold(line.trim()))))
    })
    return (await drives).includes(drive)
  }
}

function validateSection(section) {
  requireInput(section === 'play' || section === 'edit')
}

function validateId(id) {
  requireInput(typeof id === 'string' && /^[0-9a-f]{64}$/.test(id))
}

function input(value) {
  requireInput(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)))
  const data = {}
  for (const field of ['section', 'name', 'key', 'path', 'save', 'mode', 'updatedAt']) {
    const desc = Object.getOwnPropertyDescriptor(value, field)
    if (!desc) continue
    requireInput(Object.hasOwn(desc, 'value'))
    if (desc.value !== undefined) data[field] = desc.value
  }
  validateSection(data.section)
  requireInput(typeof data.name === 'string' && data.name.length <= 256)
  // A project title can itself be a local path. Do not copy it into a label.
  data.name = controls.test(data.name) || /[/\\]/.test(data.name) ? '' : data.name.trim()
  if (data.mode !== undefined) {
    requireInput(typeof data.mode === 'string' && data.mode.length <= 64 &&
      !controls.test(data.mode) && !/[/\\]/.test(data.mode))
    data.mode = data.mode.trim()
    if (!data.mode) delete data.mode
  }
  requireInput(data.updatedAt === undefined || validTime(data.updatedAt))
  requireInput((data.key === undefined) !== (data.path === undefined))
  if (data.key !== undefined) requireInput(validKey(data.key))
  if (data.path !== undefined) data.path = local(data.path)
  if (data.save !== undefined) {
    data.save = local(data.save)
    requireInput(data.section === 'play' && extname(data.save).toLowerCase() === '.npsave')
  }
  return data
}

const projectFile = row => row.folder ? join(row.path, 'project.json') : row.path
const identity = row => JSON.stringify([row.section, row.key, row.path && fold(projectFile(row)), row.save && fold(row.save)])
// Bind an ID to the actual destination. Reusing an old ID after forget or
// editing a path in the profile cannot redirect an earlier launcher click.
const idFor = row => digest([row.nonce, identity(row)])
const projectType = file => ['.json', '.npprj', '.npscript'].includes(extname(file).toLowerCase())

function target(row, index) {
  if (row.path) requireInput((row.folder || projectType(row.path)) && fold(projectFile(row)) !== fold(index))
  else requireInput(!row.folder)
}

function stored(item, index) {
  const row = input(item)
  if (item.folder === true) row.folder = true
  target(row, index)
  requireInput(typeof item.nonce === 'string' && /^[0-9a-f]{32}$/.test(item.nonce) &&
    validTime(item.recentAt) && validTime(row.updatedAt) &&
    validStamp(item.projectStamp) && validStamp(item.saveStamp))
  row.nonce = item.nonce
  row.recentAt = item.recentAt
  if (item.projectStamp !== undefined) row.projectStamp = item.projectStamp
  if (item.saveStamp !== undefined) row.saveStamp = item.saveStamp
  return row
}

// Rebuild an allowlisted record, never spread arbitrary index members into
// a response. An invalid row does not destroy its neighbours.
function decode(bytes, index) {
  if (!bytes) return []
  let data
  try { data = parseJson(bytes, 'recent') } catch { return [] }
  if (Number.isInteger(data?.format) && data.format > 1)
    throw new RecentError('VERSION', 'Список недавних создан в более новой версии NP.')
  if (data?.format !== 1 || !Array.isArray(data.entries)) return []
  const rows = []
  for (const item of data.entries.slice(0, perSection * 4)) {
    try {
      const row = stored(item, index)
      if (item.checksum === digest(row)) rows.push(row)
    } catch (error) {
      if (!(error instanceof RecentError)) throw error
    }
  }
  return bounded(rows.sort((a, b) => b.recentAt - a.recentAt))
}

function bounded(rows) {
  const count = { play: 0, edit: 0 }, seen = new Set()
  return rows.filter(row => {
    const key = identity(row)
    if (seen.has(key) || count[row.section] >= perSection) return false
    seen.add(key)
    count[row.section]++
    return true
  })
}

function encode(rows, index) {
  const entries = bounded(rows).map(row => {
    const data = stored(row, index)
    return { ...data, checksum: digest(data) }
  })
  const bytes = Buffer.from(JSON.stringify({ format: 1, entries }) + '\n')
  requireInput(bytes.length <= maxBytes)
  return bytes
}

async function stat(file) {
  try { return await lstat(file, { bigint: true }) }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

function regular(info) {
  return info?.isFile() && info.nlink === 1n
}

async function inspectTarget(path, access, strict, allowFolder = false) {
  try {
    if (!await access(path)) throw new RecentError('PATH', 'Выберите файл на локальном диске.')
    if (!await directory(dirname(path))) return null
    const info = await stat(path)
    if (!info || regular(info) || (allowFolder && info.isDirectory())) return info
  } catch (error) {
    if (!strict) return null
    if (error instanceof RecentError) throw error
  }
  if (strict) throw new RecentError('PATH', 'Выберите обычный локальный файл или папку без ссылок.')
  return null
}

// File metadata only. Retain the last observation while a drive or file is
// missing so reconnecting it does not manufacture a new modification time.
async function refresh(row, { examples, access }, explicit, strict = false) {
  let missing = !!row.key && !examples.has(row.key)
  const changes = []
  for (const [field, path] of [['projectStamp', projectFile(row)], ['saveStamp', row.save]]) {
    if (!path) continue
    const info = await inspectTarget(path, access, strict)
    if (!info) { missing = true; continue }
    const stamp = info.mtimeNs + ':' + info.size
    if (row[field] !== stamp) {
      row[field] = stamp
      const time = Number(info.mtimeMs)
      if (validTime(time)) changes.push(time)
    }
  }
  row.updatedAt = explicit ?? (changes.length ? Math.max(...changes) : row.updatedAt ?? row.recentAt)
  return missing
}

function display(row, missing, rows = []) {
  const { section, key, mode, recentAt, updatedAt } = row
  const file = projectFile(row)
  const folder = file && basename(file).toLowerCase() === 'project.json'
  const title = file && (folder ? basename(dirname(file)) : basename(file, extname(file)))
  const name = ((!row.name || generic.test(row.name)) && title) || row.name || key || 'Проект'
  let hint = 'Библиотека'
  if (row.save) hint = fileHint(row.save)
  else if (folder) hint = title || 'project.json'
  else if (file) {
    const sameName = rows.some(other => other.section === section && other.nonce !== row.nonce &&
      other.path && !other.save && fold(basename(projectFile(other))) === fold(basename(file)))
    hint = sameName ? fileHint(file) : basename(file)
  }
  return { id: idFor(row), section, name, ...(key && { key }), ...(mode && { mode }),
    recentAt, updatedAt, missing, hasSave: !!row.save, hint }
}

function fileHint(file) {
  return [basename(dirname(file)), basename(file)].filter(Boolean).join(' · ')
}

const queues = new Map()
const same = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs

async function guard(folder, expected) {
  if (!await directory(folder) || !same(expected, await stat(folder)))
    throw new RecentError('CHANGED', 'Папка недавних сменилась. Обновите список.')
}

// Separate main processes can share a profile. Declare the writer first,
// withdraw on contention, and ignore abandoned markers of dead processes.
// A signal of zero only checks for existence. Never remove a peer's marker.
async function exclusive(folder, original, action) {
  const name = '.writer-' + process.pid + '-' + token()
  const marker = join(folder, name)
  for (let attempt = 0; attempt < 200; attempt++) {
    await guard(folder, original)
    await mkdir(marker, { mode: 0o700 })
    const own = await stat(marker)
    try {
      const busy = (await readdir(folder)).some(other => {
        if (other === name) return false
        const pid = Number(/^\.writer-([1-9]\d{0,9})-[0-9a-f]{32}$/.exec(other)?.[1])
        if (!pid || pid > 0x7fffffff) return false
        try { process.kill(pid, 0); return true }
        catch (error) { return error.code !== 'ESRCH' }
      })
      if (!busy && own?.isDirectory() && same(own, await stat(marker))) return await action()
    } finally {
      await guard(folder, original)
      if (same(own, await stat(marker))) await rmdir(marker)
    }
    await pause(8 + Math.random() * 24)
  }
  throw new RecentError('BUSY', 'Список недавних занят. Повторите попытку.')
}

// A single, flushed index. No .bak with paths the user has just forgotten.
async function publish(folder, original, index, before, bytes) {
  await guard(folder, original)
  const temp = join(folder, '.' + token() + '.tmp')
  const handle = await open(temp, 'wx', 0o600)
  let created, done = false
  try {
    try {
      created = await handle.stat({ bigint: true })
      await handle.writeFile(bytes)
      await handle.sync()
    } finally { await handle.close() }
    await guard(folder, original)
    const written = await stat(temp), current = await stat(index)
    if (!same(created, written) || !regular(written) || written.size !== BigInt(bytes.length) ||
        (before ? !same(before, current) || !regular(current) || before.size !== current.size ||
          before.mtimeNs !== current.mtimeNs || before.ctimeNs !== current.ctimeNs : current))
      throw new RecentError('CHANGED', 'Список недавних изменился. Обновите его.')
    await rename(temp, index)
    done = true
  } finally {
    if (!done && created) {
      await guard(folder, original)
      const current = await stat(temp)
      if (same(created, current) && regular(current)) await unlink(temp)
    }
  }
}

export function recentStore(root, { examples = [] } = {}) {
  const folder = join(local(root), 'recent'), index = join(folder, 'index.json')
  const queueKey = fold(folder)
  requireInput(Array.isArray(examples) && examples.every(validKey))
  const allowed = new Set(examples)

  async function transaction(create, action) {
    const access = volumeCheck()
    if (!await access(folder)) throw new RecentError('PATH', 'Для недавних нужен локальный профиль.')
    if (!await directory(dirname(folder), create)) return action([])
    if (create) {
      try { await mkdir(folder, { mode: 0o700 }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
    }
    const original = await stat(folder)
    if (!original) return action([])
    if (!original.isDirectory()) throw new RecentError('PATH', 'Для недавних нужна папка без ссылок.')
    return exclusive(folder, original, async () => {
      await guard(folder, original)
      const before = await stat(index)
      if (before && !regular(before)) throw new RecentError('PATH', 'Для недавних нужен файл без ссылок.')
      const bytes = before && before.size <= maxBytes ? await readBytes(index, false, maxBytes) : null
      const rows = decode(bytes, index)
      const result = await action(rows, { examples: allowed, access })
      const next = encode(rows, index)
      if ((before || rows.length) && !next.equals(bytes ?? Buffer.alloc(0)))
        await publish(folder, original, index, before, next)
      return result
    })
  }

  async function run(create, action) {
    const previous = queues.get(queueKey) ?? Promise.resolve()
    const execute = () => transaction(create, action)
    const next = previous.then(execute, execute)
    queues.set(queueKey, next)
    try { return await next }
    catch (error) {
      if (error instanceof RecentError) throw error
      // Filesystem errors include absolute paths, also in diagnostic.path.
      throw new RecentError('STORAGE', 'Не удалось прочитать или записать список недавних. Проверьте папку профиля.')
    } finally {
      if (queues.get(queueKey) === next) queues.delete(queueKey)
    }
  }

  async function remember(value, { replaces } = {}) {
    const row = input(value)
    if (row.key) requireInput(allowed.has(row.key))
    return run(true, async (rows, files) => {
      if (row.path) {
        const info = await inspectTarget(row.path, files.access, true, true)
        if (info?.isDirectory() || (!info && !extname(row.path))) row.folder = true
      }
      target(row, index)
      const old = rows.find(item => identity(item) === identity(row))
      row.nonce = old?.nonce ?? token()
      row.recentAt = Date.now()
      const explicit = row.updatedAt
      row.updatedAt = old?.updatedAt
      row.projectStamp = old?.projectStamp
      row.saveStamp = old?.saveStamp
      const missing = await refresh(row, files, explicit, true)
      // Only a game whose two files were checked together may supersede
      // an older link to this save under a different campaign path.
      if (replaces && row.save && !missing) {
        for (let i = rows.length - 1; i >= 0; --i) {
          const other = rows[i]
          if (other.path && other.save && fold(other.save) === fold(row.save) &&
              fold(other.path) === fold(replaces)) rows.splice(i, 1)
        }
      }
      rows.unshift(row)
      return display(row, missing, rows)
    })
  }

  async function list(section) {
    validateSection(section)
    return run(false, (rows, files) => Promise.all(rows.filter(row => row.section === section)
      .map(async row => display(row, await refresh(row, files), rows))))
  }

  async function resolveEntry(section, id) {
    validateSection(section)
    validateId(id)
    return run(false, async (rows, files) => {
      const row = rows.find(item => item.section === section && idFor(item) === id)
      if (!row) throw new RecentError('NOT_FOUND', 'Запись не найдена. Обновите список недавних.')
      if (await refresh(row, files))
        throw new RecentError('MISSING', 'Проект или сохранение недоступны. Верните файл на место и обновите список.')
      const { name, key, path, save, mode } = row
      return { section, name: name || display(row, false).name, ...(key ? { key } : { path }),
        ...(save && { save }), ...(mode && { mode }) }
    })
  }

  async function forget(section, id) {
    validateSection(section)
    validateId(id)
    return run(false, rows => {
      const at = rows.findIndex(row => row.section === section && idFor(row) === id)
      if (at < 0) return false
      rows.splice(at, 1)
      return true
    })
  }

  async function clear(section) {
    validateSection(section)
    return run(false, rows => {
      const kept = rows.filter(row => row.section !== section)
      const removed = rows.length - kept.length
      rows.splice(0, rows.length, ...kept)
      return removed
    })
  }

  return { remember, list, forget, clear, resolve: resolveEntry }
}
