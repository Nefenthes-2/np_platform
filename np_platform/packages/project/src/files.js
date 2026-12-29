import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { ensure, ProjectError } from './checks.js'
import { limits } from './json.js'

export async function fileOperation(path, action) {
  ensure(typeof path === 'string' && path.length && !path.includes('\0'), 'PATH', 'path', 'нужен путь')
  try {
    // Call commit synchronously up to its lock. An asynchronous parent check
    // here could allow the second of two simultaneous writes to win.
    return await action(resolve(path))
  } catch (error) {
    if (error instanceof ProjectError) throw error
    const detail = {
      ENOENT: 'файл или папка не найдены',
      ENOTDIR: 'ожидалась папка',
      EACCES: 'нет доступа к файлу',
      EPERM: 'операция запрещена или файл занят',
      ENOSPC: 'не хватает места для записи',
    }[error.code] ?? error.message
    throw new ProjectError(error.code ?? 'IO', error.path ?? path, detail, error)
  }
}

export async function inspect(path, optional = false) {
  try {
    const stat = await lstat(path)
    ensure(!stat.isSymbolicLink(), 'LINK', path, 'вместо ссылки выберите сам файл или папку')
    return stat
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null
    throw error
  }
}

// Check parent components before following any local path. In particular,
// assets/ may be an existing NTFS junction or a symlink outside the project.
export async function directory(path, create = false) {
  const parent = dirname(path)
  if (parent !== path && !await directory(parent, create)) return false
  let stat = await inspect(path, true)
  if (!stat && create) {
    try { await mkdir(path) } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    stat = await inspect(path)
  }
  if (!stat) return false
  ensure(stat.isDirectory(), 'PATH', path, 'ожидалась папка')
  return true
}

export async function readBytes(path, optional = false, max = limits.fileBytes) {
  await directory(dirname(path))
  const stat = await inspect(path, optional)
  if (!stat) return null
  ensure(stat.isFile(), 'PATH', path, 'ожидался обычный файл')
  ensure(stat.nlink <= 1, 'LINK', path, 'жёсткие ссылки на файлы не поддерживаются')
  ensure(stat.size <= max, 'LIMIT', path, 'превышен размер файла')
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = await file.stat()
    ensure(opened.isFile() && opened.size === stat.size && opened.ino === stat.ino && opened.dev === stat.dev,
      'CHANGED', path, 'файл изменился во время открытия')
    const data = Buffer.allocUnsafe(stat.size + 1)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    ensure(offset === stat.size, 'CHANGED', path, 'размер файла изменился во время чтения')
    return data.subarray(0, offset)
  } finally {
    await file.close()
  }
}

async function replace(path, data, previous) {
  // Временный файл находится на том же томе. Старое имя остаётся рабочим
  // до окончания записи, сброса буфера и контрольного чтения.
  const temp = join(dirname(path), '.np-' + randomUUID() + '.tmp')
  const file = await open(temp, 'wx', 0o600)
  let committed = false
  try {
    try {
      await file.writeFile(data)
      await file.sync()
    } finally {
      await file.close()
    }
    ensure((await readBytes(temp)).equals(data), 'IO', path, 'не удалось проверить записанные данные')
    const current = await readBytes(path, true)
    ensure(previous === null ? current === null : current?.equals(previous),
      'CHANGED', path, 'файл изменился во время записи. Откройте его заново')
    await rename(temp, path)
    committed = true
  } finally {
    if (!committed) await unlink(temp).catch(() => {})
  }
}

const writing = new Set()

// Validate both the current file and its backup before publishing any new
// resources. The manifest is always written last. A missing resource may
// need repair even when the manifest itself did not change.
export async function commit(path, data, checkExisting, keepBackup, prepare) {
  const lock = process.platform === 'win32' ? path.toLowerCase() : path
  ensure(!writing.has(lock), 'BUSY', path, 'запись уже выполняется')
  writing.add(lock)
  try {
    await directory(dirname(path), true)
    const previous = await readBytes(path, true)
    if (previous?.equals(data)) {
      if (prepare) await prepare()
      return
    }
    const backup = path + '.bak'
    let older, updateBackup = false
    if (previous !== null) {
      const old = await checkExisting(previous, path)
      older = await readBytes(backup, true)
      if (older !== null) await checkExisting(older, backup)
      updateBackup = older === null || (!older.equals(previous) && !await keepBackup?.(old))
    }
    if (prepare) await prepare()
    if (updateBackup) await replace(backup, previous, older)
    await replace(path, data, previous)
  } finally {
    writing.delete(lock)
  }
}
