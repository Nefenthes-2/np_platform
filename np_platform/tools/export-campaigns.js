// Use the very same PNG decoder and resize path as the desktop library, so a
// save made in a built-in game also works with the corresponding .npprj file.
import { app } from 'electron'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { portrait } from '../desktop/files.js'
import { example } from '../desktop/examples.js'
import { library } from '../desktop/catalog.js'
import { buildProject, exportProject, importProject, readProject } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { signalEdition } from '../desktop/signal-demo.js'
import { exportLegacy090, exportPrevious, exportTabletop } from './travel/previous.mjs'

async function assemble() {
  const dir = resolve(process.argv.at(-1))
  const target = basename(dir)
  if (!/^NP-[a-zA-Z0-9._-]+-win-x64(?:-\d+)?$/.test(target)) throw Error('Expected a new Windows build name.')
  const stage = dirname(dir)
  assert.match(basename(stage), /^\.np-[a-zA-Z0-9]{6}$/)
  assert.equal(basename(dirname(stage)), 'dist')
  for (const path of [dirname(stage), stage, dir]) {
    const info = await lstat(path)
    assert.ok(info.isDirectory() && !info.isSymbolicLink())
  }
  const out = join(dir, 'campaigns')
  await mkdir(out)
  for (const [name, defense] of [['guard', 4], ['guard-shift', 7]]) {
    const source = await readProject(fileURLToPath(new URL('../examples/' + name + '.json', import.meta.url)))
    const file = join(out, name + '.npprj')
    await exportProject(file, source)
    const checked = buildProject(await importProject(file))
    assert.equal(checked.id, buildProject(source).id)
    assert.equal(createSession(checked).view('gm').entities.ira.fields.защита, defense)
    console.log(source.id, checked.id)
  }
  for (const { key } of library) {
    const source = await example(key, portrait)
    const file = join(out, key + '.npprj')
    await exportProject(file, source)
    const got = buildProject(await importProject(file))
    assert.equal(got.id, buildProject(source).id)
    if (key === 'relay') assert.equal(createSession(got).view('gm').turns.team.nextActor, 'lev')
    const opening = createSession(got).view('gm')
    assert.ok(opening.turns.participants.length > 0)
    console.log(key, got.id)
    await exportTabletop(out, key, source)
    await exportLegacy090(out, key, source)
    if (key === 'crossing' || key === 'expedition') await exportPrevious(out, source)
    if (key === 'expedition') {
      const updated = signalEdition(source)
      const versioned = join(out, 'expedition-signal.npprj')
      await exportProject(versioned, updated)
      assert.equal(buildProject(await importProject(versioned)).id, buildProject(updated).id)
    }
  }
}

app.setPath('userData', await mkdtemp(join(tmpdir(), 'NP-export-')))
app.whenReady().then(assemble).then(() => app.exit(0), error => {
  console.error(error)
  app.exit(1)
})
