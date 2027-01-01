// Dist is also a convenient place for local files. Only retire outputs whose
// contents still match a successful build, never directories found by a glob.
import {
  closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync,
  readSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync,
} from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const keep = 3
export const windows = ['platform', 'maker', 'runner']
const products = [...windows, 'web']
const stat = path => lstatSync(path, { throwIfNoEntry: false })
const hashPattern = /^[a-f0-9]{64}$/

function local(path) {
  if (!stat(path)?.isDirectory() || relative(resolve(path), realpathSync.native(path)) !== '')
    throw Error('Expected a local directory without links: ' + path)
}

function distribution(root, create = true) {
  root = resolve(root)
  local(root)
  if (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name !== 'np-platform')
    throw Error('Choose an NP Platform checkout')
  const dist = join(root, 'dist'), state = join(root, '.artifacts')
  for (const dir of [dist, state]) {
    if (create && !stat(dir)) mkdirSync(dir, { recursive: true })
    if (create || stat(dir)) local(dir)
  }
  return { dist, file: join(state, 'dist-history.json') }
}

function stem(version, product) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version) || !products.includes(product))
    throw Error('Invalid product or version')
  if (product === 'web') return 'NP-Runner-Web-' + version
  return 'NP-' + product[0].toUpperCase() + product.slice(1) + '-' + version + '-win-x64'
}

function revision(name, prefix) {
  if (name === prefix) return 1
  const rest = name.slice(prefix.length)
  return name.startsWith(prefix) && /^-[1-9]\d*$/.test(rest) ? Number(rest.slice(1)) : 0
}

// Reconstruct the entire set from version and component names. No path read
// from the history or a SUMS file is used directly for recursive removal.
function outputs({ version, parts, archived }) {
  const keys = Object.keys(parts)
  if (!keys.length || (archived ? !windows.every(p => keys.includes(p)) : keys.length !== 1))
    throw Error('Incomplete distribution record')
  for (const key of keys) {
    if (typeof parts[key] !== 'string' || !revision(parts[key], stem(version, key))) throw Error('Invalid distribution name')
  }
  const dirs = products.filter(key => keys.includes(key)).map(key => parts[key])
  if (!archived) return dirs
  const suffix = parts.runner.slice(stem(version, 'runner').length)
  return [...dirs, ...dirs.map(dir => dir + '.zip'), 'NP-' + version + '-sources' + suffix + '.zip',
    'SHA256SUMS-' + version + suffix + '.txt']
}

// Hash names, empty directories, file boundaries and bytes. Dates alone cannot
// distinguish shipped samples from files edited in place by the author.
function fingerprint(path, directory) {
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  function visit(file, name) {
    const info = lstatSync(file)
    if (info.isDirectory()) {
      hash.update(JSON.stringify(['dir', name]))
      for (const entry of readdirSync(file).sort()) visit(join(file, entry), name + '/' + entry)
    } else {
      if (!info.isFile() || info.nlink !== 1) throw Error('Unexpected link or device: ' + file)
      if (name) hash.update(JSON.stringify(['file', name, info.size]))
      const fd = openSync(file, 'r')
      try {
        let n
        while ((n = readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, n))
      } finally { closeSync(fd) }
    }
  }
  if (lstatSync(path).isDirectory() !== directory) throw Error('Unexpected file type: ' + path)
  visit(path, '')
  return hash.digest('hex')
}

function snapshot(dir, record) {
  const names = outputs(record)
  const count = Object.keys(record.parts).length
  const hashes = names.map((name, i) => fingerprint(join(dir, name), i < count))
  if (record.archived) {
    const lines = readFileSync(join(dir, names.at(-1)), 'utf8').trimEnd().split(/\r?\n/)
    const zips = names.filter(name => name.endsWith('.zip'))
    if (lines.length !== zips.length || zips.some(zip => !lines.includes(hashes[names.indexOf(zip)] + '  ' + zip)))
      throw Error('Missing or mismatched ZIP checksum in ' + names.at(-1))
  }
  return hashes
}

export function archiveRecord(dist, version, parts) {
  const record = { version, parts, archived: true }
  return { ...record, hashes: snapshot(dist, record) }
}

function history({ file, dist }) {
  if (!stat(file)) return []
  if (!stat(file).isFile()) throw Error('Expected a local build history file')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (data.format !== 1 || !Array.isArray(data.builds)) throw Error('Unknown build history format')
  const seen = new Set()
  return data.builds.filter(build => {
    const names = outputs(build)
    if (typeof build.archived !== 'boolean' || !Array.isArray(build.hashes) || names.length !== build.hashes.length ||
        build.hashes.some(hash => !hashPattern.test(hash)) || names.some(name => seen.has(name)))
      throw Error('Invalid build history')
    for (const name of names) seen.add(name)
    return names.some(name => stat(join(dist, name)))
  })
}

function save({ file }, builds) {
  const temp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, JSON.stringify({ format: 1, builds }, null, 2) + '\n', { flag: 'wx', flush: true })
  renameSync(temp, file)
}

// A standalone pack can still be waiting for archive.ps1. It must not push
// out an entire verified release, even if it is newer than all three.
function expired(dist, builds) {
  const retained = new Set()
  const counts = new Map()
  const complete = builds.filter(b => b.archived && outputs(b).every((name, i) => {
    const entry = stat(join(dist, name))
    return i < Object.keys(b.parts).length ? entry?.isDirectory() : entry?.isFile()
  }))
  for (const build of complete.slice(-keep)) {
    retained.add(build)
    for (const key of Object.keys(build.parts)) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const pending = new Set()
  for (const build of builds.slice().reverse()) {
    if (build.archived) {
      for (const key of Object.keys(build.parts)) pending.add(key)
      continue
    }
    const key = Object.keys(build.parts)[0]
    const count = counts.get(key) ?? 0
    if (count < keep || !pending.has(key)) retained.add(build)
    pending.add(key)
    counts.set(key, count + 1)
  }
  return new Set(builds.filter(build => !retained.has(build)))
}

// Packaging may run in parallel. Serialize only publication and pruning.
async function update(store, change) {
  const lock = store.file + '.lock'
  for (let i = 0; ; i++) {
    try { mkdirSync(lock); break } catch (error) {
      if (error.code !== 'EEXIST' || i >= 600) throw error
      await delay(200)
    }
  }
  try {
    local(store.dist)
    local(dirname(store.file))
    return change(history(store))
  } finally { rmdirSync(lock) }
}

function moveAll(names, from, to) {
  if (names.some(name => stat(join(to, name)))) throw Error('Distribution already exists in ' + to)
  const moved = []
  try {
    for (const name of names) {
      renameSync(join(from, name), join(to, name))
      moved.push(name)
    }
  } catch (error) {
    for (const name of moved.reverse()) renameSync(join(to, name), join(from, name))
    throw error
  }
}

function clearStage(dist, path) {
  local(dist)
  local(path)
  if (dirname(path) !== dist || !/^\.np-[a-zA-Z0-9]{6}$/.test(basename(path))) throw Error('Invalid staging path')
  rmSync(path, { recursive: true, maxRetries: 3 })
}

function prune(store, builds, apply) {
  const { dist } = store
  const stale = expired(dist, builds)
  const removed = new Set()
  const tracked = new Set()
  for (const build of builds) {
    const names = outputs(build)
    for (const name of names) tracked.add(name)
    const label = build.archived ? names.at(-1) : names[0]
    if (!stale.has(build)) {
      if (!apply) console.log('Keep · ' + label)
      continue
    }
    try {
      const unchanged = dir => snapshot(dir, build).every((hash, i) => hash === build.hashes[i])
      if (!unchanged(dist)) throw Error('Files have changed')
      if (!apply) {
        console.log('Would remove · ' + names.join(', '))
        continue
      }
      // Never start deleting individual files until the whole set can move.
      const stage = mkdtempSync(join(dist, '.np-'))
      try {
        moveAll(names, dist, stage)
        // The first pass can take a while for large sets. Catch files added
        // or changed during that pass before deleting anything.
        try {
          if (!unchanged(stage)) throw Error('Files changed during cleanup')
        } catch (error) {
          moveAll(names, stage, dist)
          throw error
        }
      } catch (error) {
        if (!readdirSync(stage).length) rmdirSync(stage)
        throw error
      }
      clearStage(dist, stage)
      removed.add(build)
      console.log('Removed · ' + label)
    } catch (error) {
      console.warn('Skipped · ' + label + ' · ' + error.message)
    }
  }
  if (removed.size) save(store, builds.filter(build => !removed.has(build)))
  if (!apply && stat(dist)) {
    for (const name of readdirSync(dist)) if (!tracked.has(name)) console.log('Unmanaged · ' + name)
  }
}

export function review(root, apply = false) {
  const store = distribution(root, apply)
  console.log(store.dist)
  if (!apply) {
    const builds = history(store)
    console.log('Registered releases · ' + builds.filter(item => item.archived).length + ' · limit ' + keep)
    return prune(store, builds, false)
  }
  return update(store, builds => prune(store, builds, true))
}

function commit(store, builds, records, stage) {
  const next = [...builds, ...records]
  const names = records.flatMap(outputs)
  if (builds.flatMap(outputs).some(name => names.includes(name))) throw Error('Output already registered')
  if (stage) moveAll(names, stage, store.dist)
  try { save(store, next) } catch (error) {
    if (stage) moveAll(names, store.dist, stage)
    throw error
  }
  prune(store, next, true)
}

// Called only after the standalone PowerShell archiver has checked every
// ZIP entry. Merge its exact inputs, even when Web has a different suffix.
export async function registerArchive(root, version, parts) {
  const store = distribution(root)
  const record = archiveRecord(store.dist, version, parts)
  const names = outputs(record)
  await update(store, builds => {
    const others = builds.filter(build => {
      const match = outputs(build).find(name => names.includes(name))
      if (!match) return true
      if (build.archived || build.hashes[0] !== record.hashes[names.indexOf(match)])
        throw Error('Already archived or changed since packaging: ' + match)
      return false
    })
    if (builds.length - others.length !== Object.keys(parts).length) {
      console.warn('Unregistered input. Leaving these archives outside automatic cleanup.')
      return
    }
    commit(store, others, [record])
  })
}

export function nextParts(dist, version, keys) {
  const stems = keys.map(key => stem(version, key))
  if (keys.includes('runner')) stems.push('NP-' + version + '-sources', 'SHA256SUMS-' + version)
  let number = 1
  for (const file of readdirSync(dist)) {
    const name = file.replace(/\.(zip|txt)$/, '')
    for (const prefix of stems) number = Math.max(number, revision(name, prefix) + 1)
  }
  if (!Number.isSafeInteger(number)) throw Error('Invalid revision')
  return Object.fromEntries(keys.map(key => [key, stem(version, key) + (number > 1 ? '-' + number : '')]))
}

// The working directory is private to this run. A failed component or archive
// never becomes a completed build or triggers retirement of an existing one.
export async function build(root, version, keys, assemble, archive) {
  const store = distribution(root)
  history(store) // Fail before packaging if the previous history cannot be read.
  const parts = nextParts(store.dist, version, keys)
  const stage = mkdtempSync(join(store.dist, '.np-'))
  try {
    for (const [key, name] of Object.entries(parts)) {
      const dir = join(stage, name)
      mkdirSync(dir)
      await assemble(key, dir)
    }
    if (archive) {
      console.log('Checking packages and writing ZIP files…')
      await archive(stage, parts)
    }
    const records = archive ? [archiveRecord(stage, version, parts)] : keys.map(key => {
      const record = { version, parts: { [key]: parts[key] }, archived: false }
      return { ...record, hashes: snapshot(stage, record) }
    })
    await update(store, builds => commit(store, builds, records, stage))
    for (const name of Object.values(parts)) console.log('Ready · ' + join(store.dist, name))
    if (archive) console.log('SHA-256 · ' + join(store.dist, outputs(records[0]).at(-1)))
    return parts
  } finally { clearStage(store.dist, stage) }
}
