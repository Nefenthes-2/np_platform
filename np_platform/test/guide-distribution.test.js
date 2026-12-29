import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { distributeGuides } from '../tools/guide/distribute.mjs'

const bytes = Buffer.from('small guide fixture')
const image = createHash('sha256').update(bytes).digest('hex') + '.png'
const html = '<img src="images/' + image + '"><img src="images/' + image + '">'

async function folders(t) {
  const root = await mkdtemp(join(tmpdir(), 'NP-guide-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const src = join(root, 'out/guides')
  const target = join(root, 'package')
  await mkdir(target)
  async function prepare() {
    await mkdir(join(src, 'images'), { recursive: true })
    await writeFile(join(src, 'index.html'), html)
    await writeFile(join(src, 'internal.json'), 'private notes')
  }
  return { root, src, target, prepare }
}

test('Сборка без подборки не создаёт пустой справочник', async t => {
  const { root, target } = await folders(t)
  assert.equal(await distributeGuides(root, target), false)
  assert.deepEqual(await readdir(target), [])
})

test('Упаковка переносит только оглавление и один экземпляр иллюстрации для двух шагов', async t => {
  const { root, src, target, prepare } = await folders(t)
  await prepare()
  await writeFile(join(src, 'images', image), bytes)
  assert.equal(await distributeGuides(root, target), true)
  const guide = join(target, 'guides')
  assert.deepEqual((await readdir(guide)).sort(), ['images', 'index.html'])
  assert.deepEqual(await readdir(join(guide, 'images')), [image])
  assert.deepEqual(await readFile(join(guide, 'images', image)), bytes)
  assert.equal(await readFile(join(guide, 'index.html'), 'utf8'), html)
  await assert.rejects(distributeGuides(root, target), { code: 'EEXIST' })
})

test('Потерянный, незаявленный или подменённый кадр останавливает упаковку', async t => {
  const { root, src, target, prepare } = await folders(t)
  await prepare()
  const file = join(src, 'images', image)
  await assert.rejects(distributeGuides(root, target), /do not match/)
  await writeFile(file, 'changed')
  await assert.rejects(distributeGuides(root, target), /Unexpected image/)
  await writeFile(file, bytes)
  await writeFile(join(src, 'images', 'extra-file.png'), bytes)
  await assert.rejects(distributeGuides(root, target), /do not match/)
  await assert.rejects(readFile(join(target, 'guides/index.html')), { code: 'ENOENT' })
})
