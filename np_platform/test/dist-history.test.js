import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync,
  symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { build, nextParts, registerArchive, review, windows } from '../tools/dist-history.mjs'

const version = '0.9.7'
const all = [...windows, 'web']
const digest = data => createHash('sha256').update(data).digest('hex')

function checkout(t) {
  t.mock.method(console, 'log', () => {})
  const root = mkdtempSync(join(tmpdir(), 'NP-build-'))
  t.after(() => {
    assert.equal(dirname(root), resolve(tmpdir()))
    assert.match(basename(root), /^NP-build-[A-Za-z0-9]{6}$/)
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'np-platform' }))
  const dist = join(root, 'dist')
  const history = join(root, '.artifacts', 'dist-history.json')
  return { root, dist, history, items: () => readdirSync(dist).sort() }
}

function assemble(key, dir) {
  mkdirSync(join(dir, 'examples'))
  writeFileSync(join(dir, 'examples', 'unchanged.npprj'), 'demo')
  writeFileSync(join(dir, 'entry.js'), key)
}

// Tiny stand-ins for the verified output of archive.ps1. The retention code
// consumes the actual SUMS format and never needs to extract a ZIP.
function archives(dir, parts) {
  const [, v, suffix = ''] = parts.runner.match(/^NP-Runner-(.*)-win-x64(-\d+)?$/)
  const names = [...Object.values(parts).map(name => name + '.zip'), 'NP-' + v + '-sources' + suffix + '.zip']
  const rows = names.reverse().map(name => {
    writeFileSync(join(dir, name), name)
    return digest(name) + '  ' + name
  })
  writeFileSync(join(dir, 'SHA256SUMS-' + v + suffix + '.txt'), rows.join('\r\n') + '\r\n')
}
const release = (root, v = version) => build(root, v, all, assemble, archives)
const pack = (root, keys) => build(root, version, keys, assemble)

test('The three most recently finished sets survive across versions and double-digit suffixes', async t => {
  const { root, dist, items } = checkout(t)
  const first = await release(root, '0.9.62')
  const future = new Date(Date.now() + 86400000)
  utimesSync(join(dist, first.maker), future, future)
  utimesSync(join(dist, 'SHA256SUMS-0.9.62.txt'), future, future)
  const sets = []
  for (let i = 1; i <= 11; i++) {
    const current = await release(root)
    const suffix = i === 1 ? '' : '-' + i
    assert.equal(current.maker, 'NP-Maker-0.9.7-win-x64' + suffix)
    const folders = Object.values(current)
    sets.push([...folders, ...folders.map(name => name + '.zip'), 'NP-' + version + '-sources' + suffix + '.zip',
      'SHA256SUMS-' + version + suffix + '.txt'])
    if (i >= 3) assert.deepEqual(items(), sets.slice(-3).flat().sort())
  }
  assert.equal(nextParts(dist, version, all).web, 'NP-Runner-Web-0.9.7-12')
})

test('Pack, archive, missing ZIP and checksum failures leave the three good sets and history untouched', async t => {
  const { root, history, items } = checkout(t)
  for (let i = 0; i < 3; i++) await release(root)
  const before = items(), receipt = readFileSync(history)
  const fail = () => { throw Error('export failed') }
  await assert.rejects(build(root, version, all, fail, archives), /export failed/)
  await assert.rejects(build(root, version, all, assemble, fail), /export failed/)
  for (const change of [unlinkSync, path => writeFileSync(path, 'corrupt')]) {
    await assert.rejects(build(root, version, all, assemble, (dir, parts) => {
      archives(dir, parts)
      change(join(dir, parts.web + '.zip'))
    }), /ENOENT|checksum/)
  }
  assert.deepEqual(items(), before)
  assert.deepEqual(readFileSync(history), receipt)
})

test('Partial packages rotate independently, the legacy archiver groups mixed suffixes and optional Web', async t => {
  const { root, dist, items } = checkout(t)
  for (let i = 0; i < 4; i++) await pack(root, ['web'])
  assert.deepEqual(items(), [2, 3, 4].map(n => 'NP-Runner-Web-0.9.7-' + n))
  const parts = { ...await pack(root, windows), web: items().find(n => n.endsWith('7-4')) }
  archives(dist, parts)
  await registerArchive(root, version, parts)
  for (let i = 0; i < 5; i++) await pack(root, ['maker'])
  assert.ok(items().includes(parts.maker))
  assert.ok(items().includes(parts.web))
  assert.ok(items().includes(parts.maker + '.zip'))
  const desktop = await pack(root, windows)
  assert.equal(desktop.runner, 'NP-Runner-0.9.7-win-x64-7')
  archives(dist, desktop)
  await registerArchive(root, version, desktop)
  await release(root)
  await release(root)
  assert.ok(!items().includes(parts.web))
  assert.ok(!items().includes(parts.maker))
  assert.ok(items().includes(desktop.platform))
  assert.ok(items().includes('NP-0.9.7-sources-7.zip'))
})

test('A changed, incomplete or extended set is preserved intact, preview is read-only and cleanup can retry', async t => {
  const { root, dist, history, items } = checkout(t)
  const a = await release(root), b = await release(root), c = await release(root)
  const save = join(dist, a.maker, 'session.npsave')
  const sample = join(dist, b.platform, 'examples', 'unchanged.npprj')
  const missing = join(dist, c.web + '.zip')
  writeFileSync(save, 'own save')
  writeFileSync(sample, 'edit') // same size
  renameSync(missing, join(root, 'saved.zip'))
  mkdirSync(join(dist, 'NP-Platform-0.1.0-win-x64'))
  writeFileSync(join(dist, 'project.npprj'), 'author')
  writeFileSync(join(dist, 'SHA256SUMS-unrelated.txt'), 'notes')
  for (let i = 0; i < 3; i++) await release(root)
  assert.equal(readFileSync(save, 'utf8'), 'own save')
  assert.equal(readFileSync(sample, 'utf8'), 'edit')
  assert.ok(items().includes('NP-0.9.7-sources-3.zip'))
  assert.ok(items().includes(b.runner + '.zip'))
  unlinkSync(save)
  writeFileSync(sample, 'demo')
  renameSync(join(root, 'saved.zip'), missing)
  const before = items(), receipt = readFileSync(history)
  await review(root)
  assert.equal(console.log.mock.calls.filter(call => call.arguments[0].startsWith('Would remove')).length, 3)
  assert.deepEqual(items(), before)
  assert.deepEqual(readFileSync(history), receipt)
  await review(root, true)
  assert.equal(items().length, 33)
  assert.ok(items().includes('NP-Platform-0.1.0-win-x64'))
  assert.equal(readFileSync(join(dist, 'project.npprj'), 'utf8'), 'author')
  assert.equal(readFileSync(join(dist, 'SHA256SUMS-unrelated.txt'), 'utf8'), 'notes')
})

test('A legacy -3 starts at -4. An unregistered folder or ZIP is never adopted by its name', async t => {
  const { root, dist, items } = checkout(t)
  await review(root)
  assert.equal(existsSync(dist), false)
  mkdirSync(dist)
  const old = 'NP-Maker-0.9.7-win-x64-3'
  mkdirSync(join(dist, old))
  assert.equal((await release(root)).runner, 'NP-Runner-0.9.7-win-x64-4')
  writeFileSync(join(dist, 'NP-0.9.7-sources-9.zip'), 'unmanaged')
  assert.equal((await release(root)).maker, 'NP-Maker-0.9.7-win-x64-10')
  await release(root)
  await release(root)
  assert.ok(items().includes(old))
  assert.ok(items().includes('NP-0.9.7-sources-9.zip'))
})

test('Retirement never follows links to other folders', async t => {
  const { root, dist } = checkout(t)
  const a = await release(root)
  const outside = join(root, 'author')
  mkdirSync(outside)
  writeFileSync(join(outside, 'table.npsave'), 'mine')
  const link = join(dist, a.runner, 'link')
  try { symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir') }
  catch (error) {
    if (error.code === 'EPERM' || error.code === 'ENOSYS') return t.skip('This filesystem does not support links')
    throw error
  }
  for (let i = 0; i < 3; i++) await release(root)
  assert.ok(existsSync(join(dist, a.runner)))
  assert.equal(readFileSync(join(outside, 'table.npsave'), 'utf8'), 'mine')
})

test('History cannot redirect retirement outside dist', async t => {
  const { root, dist, history } = checkout(t)
  const a = await release(root)
  const outside = join(root, 'author')
  mkdirSync(outside)
  writeFileSync(join(outside, 'table.npsave'), 'mine')
  const corrupted = JSON.parse(readFileSync(history))
  corrupted.builds[0].parts.maker = a.maker + '-1/../../author'
  writeFileSync(history, JSON.stringify(corrupted))
  await assert.rejects(review(root, true), /Invalid distribution name/)
  assert.equal(readFileSync(join(outside, 'table.npsave'), 'utf8'), 'mine')
  assert.ok(existsSync(join(dist, a.maker)))
})

test('Racing submissions cannot overwrite a completed set or register the same generation twice', async t => {
  const { root, dist, items, history } = checkout(t)
  const results = await Promise.allSettled([release(root), release(root)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(items().length, 10)
  const { builds } = JSON.parse(readFileSync(history))
  assert.equal(builds.length, 1)
  assert.equal(readFileSync(join(dist, builds[0].parts.maker, 'entry.js'), 'utf8'), 'maker')
})
test('The pending pack cannot evict a complete set. Archiving catches up without keeping stray copies', async t => {
  const { root, dist, items } = checkout(t)
  for (let i = 1; i <= 3; i++) await release(root)
  await pack(root, all)
  const pending = await pack(root, all)
  assert.equal(items().length, 34)
  assert.ok(items().includes('NP-Runner-Web-0.9.7'))
  assert.ok(!items().includes('NP-Runner-Web-0.9.7-4'))
  archives(dist, pending)
  await registerArchive(root, version, pending)
  assert.equal(items().length, 30)
  assert.ok(!items().includes('NP-Runner-Web-0.9.7'))
  await pack(root, ['web'])
  await release(root)
  assert.equal(items().length, 30)
  assert.ok(!items().includes('NP-Runner-Web-0.9.7-6'))
})

test('Missing newer parts cannot evict a working release', async t => {
  const { root, dist, items } = checkout(t)
  const first = await release(root)
  await release(root)
  const third = await release(root)
  unlinkSync(join(dist, third.web + '.zip'))
  await release(root)
  assert.ok(items().includes(first.runner))
  assert.ok(items().includes(first.maker + '.zip'))
  await release(root)
  assert.ok(!items().includes(first.runner))
})

test('Standalone archiving does not adopt arbitrary folders, or extra files in registered components', async t => {
  const { root, dist, history } = checkout(t)
  await pack(root, ['web'])
  const foreign = nextParts(dist, version, windows)
  for (const dir of Object.values(foreign)) mkdirSync(join(dist, dir))
  archives(dist, foreign)
  const before = readFileSync(history)
  await registerArchive(root, version, foreign)
  assert.deepEqual(readFileSync(history), before)
  const packed = await pack(root, windows)
  writeFileSync(join(dist, packed.runner, 'private.npsave'), 'mine')
  archives(dist, packed)
  await assert.rejects(registerArchive(root, version, packed), /changed since packaging/)
  assert.equal(readFileSync(join(dist, packed.runner, 'private.npsave'), 'utf8'), 'mine')
})
