import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, cp, mkdir, readdir, readFile, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { example } from '../desktop/examples.js'
import { createSession } from '../packages/engine/index.js'
import {
  buildProject, encodeLegacyProject, exportProject, importProject, readProject, writeProject,
} from '../packages/project/index.js'
import { folder } from '../packages/project/spec/sample.js'
import { sha256 } from '../packages/project/src/resources.js'
import { readZip } from '../packages/project/src/zip.js'

const portrait = (name, bytes) => ({ name, mime: 'image/png', data: bytes.toString('base64') })
const bytesOf = asset => Buffer.from(asset.data, 'base64')

async function images(project) {
  const dir = join(project, 'assets')
  const result = {}
  for (const name of await readdir(dir)) {
    const file = join(dir, name)
    const { mtimeNs, ino } = await stat(file, { bigint: true })
    result[name] = { mtimeNs, ino, hash: sha256(await readFile(file)) }
  }
  return result
}

function checkDiff(cwd) {
  const git = spawnSync('git', [
    '-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '--no-prefix',
    '--no-ext-diff', '--no-textconv', '--unified=0', '--', 'before', 'after',
  ], { cwd, encoding: 'utf8', windowsHide: true })
  if (git.error) throw git.error
  assert.equal(git.status, 1, git.stderr || 'Git должен обнаружить правку формулы')
  const lines = git.stdout.split(/\r?\n/)
  assert.deepEqual(lines.filter(line => line.startsWith('diff --git ')),
    ['diff --git before/project.json after/project.json'])
  const edits = lines.filter(line => /^[+-](?!\+\+|--)/.test(line))
    .map(line => line[0] + line.slice(1).trim())
  assert.deepEqual(edits, ['-"calc": "self.печать > 0"', '+"calc": "self.печать > 1"'])
}

function checkGate(build, onDuty) {
  const game = createSession(build, { seed: 777 })
  const { sessionId, revision, map, entities } = game.view('gm')
  assert.equal(map.background, 'riverArt')
  assert.equal(entities.ira.portrait, 'ira')
  assert.equal(entities.lev.portrait, 'lev')
  const result = game.dispatch('gm', { sessionId, revision, requestId: 1,
    kind: 'set', actor: 'post', field: 'печать', value: 1 })
  assert.ok(result.ok, result.message)
  assert.equal(result.view.entities.watch.fields.наПосту, onDuty)
}

test('PK-28 и PK-29 · Ворота прилива, git diff одной формулы и перенос общего портрета двух героев', async t => {
  const root = await folder(t)
  const author = join(root, 'author'), recipient = join(root, 'На другом компьютере')
  await mkdir(author)
  await mkdir(recipient)
  const project = await example('tidegate', portrait, new URL('../web/portraits/', import.meta.url))
  const replacement = project.assets.lev
  project.assets.lev = { ...replacement, data: project.assets.ira.data }
  const old = join(author, 'Прежняя версия.npprj')
  await writeFile(old, encodeLegacyProject(project))
  const oldHash = sha256(await readFile(old))
  const info = {}
  const source = await readProject(old, info)
  assert.equal(info.legacy, true)
  const legacy = buildProject(source)
  checkGate(legacy, true)

  const work = join(author, 'Мастерская')
  await writeProject(work, source)
  const current = await readProject(work, info)
  assert.equal(info.legacy, false)
  assert.equal(buildProject(current).id, legacy.id)
  const art = join(work, 'assets')
  // Отличим повторную запись даже на диске с низкой точностью времени.
  for (const name of await readdir(art)) await utimes(join(art, name), 1234567890, 1234567890)
  const original = await images(work)
  await cp(work, join(author, 'before'), { recursive: true })
  current.rules.types.Страж.fields.наПосту.calc = 'self.печать > 1'
  await writeProject(work, current)
  assert.deepEqual(await images(work), original)
  // Сравниваем все файлы, кроме служебной резервной копии манифеста.
  await cp(work, join(author, 'after'), {
    recursive: true, filter: path => basename(path) !== 'project.json.bak',
  })
  checkDiff(author)
  assert.equal(sha256(await readFile(old)), oldHash)

  const archive = join(author, 'Застава.npprj')
  await exportProject(archive, await readProject(work))
  const moved = join(recipient, 'У реки.npprj')
  await copyFile(archive, moved)
  // Изолированный получатель располагает только переименованным архивом.
  assert.equal(await realpath(author), join(await realpath(root), 'author'))
  await rm(author, { recursive: true })
  assert.deepEqual(await readdir(recipient), ['У реки.npprj'])
  const files = readZip(await readFile(moved), moved)
  const { assets } = JSON.parse(files.get('project.json'))
  assert.notEqual(assets.ira.name, assets.lev.name)
  assert.equal(assets.ira.path, assets.lev.path)
  const paths = Object.values(assets).map(asset => asset.path)
  assert.equal(new Set(paths).size, paths.length - 1)
  assert.deepEqual([...files.keys()].filter(name => name.startsWith('assets/')).sort(), [...new Set(paths)].sort())
  for (const id of ['riverArt', 'courtArt']) assert.ok(files.get(assets[id].path).length > 1024 * 1024)
  for (const [id, asset] of Object.entries(assets))
    assert.ok(files.get(asset.path).equals(bytesOf(project.assets[id])), id)

  const received = await importProject(moved)
  checkGate(buildProject(received), false)
  const local = join(recipient, 'Караул')
  await writeProject(local, received)
  const copy = await readProject(local)
  assert.ok(bytesOf(copy.assets.lev).equals(bytesOf(copy.assets.ira)))
  copy.assets.lev = replacement
  await writeProject(local, copy)
  const edited = join(recipient, 'С новым портретом.npprj')
  await exportProject(edited, await readProject(local))
  const reopened = await importProject(edited)
  checkGate(buildProject(reopened), false)
  assert.ok(bytesOf(reopened.assets.lev).equals(bytesOf(replacement)))
  assert.ok(!bytesOf(reopened.assets.ira).equals(bytesOf(reopened.assets.lev)))
  for (const id of ['ira', 'riverArt', 'courtArt', 'panel'])
    assert.ok(bytesOf(reopened.assets[id]).equals(bytesOf(project.assets[id])), id)
})
