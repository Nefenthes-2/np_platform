// Use the very same PNG decoder and resize path as the desktop library, so a
// save made in a built-in game also works with the corresponding .npprj file.
import { app } from 'electron'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { portrait } from '../desktop/files.js'
import { example } from '../desktop/examples.js'
import { library } from '../desktop/catalog.js'
import { buildProject, exportProject, importProject } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

async function assemble() {
  const target = process.argv.at(-1)
  if (!/^NP-[a-zA-Z0-9._-]+-win-x64(?:-\d+)?$/.test(target)) throw Error('Expected a new Windows build name.')
  const base = fileURLToPath(new URL('../dist/', import.meta.url))
  const dir = join(base, target)
  for (const path of [base, dir]) {
    const info = await lstat(path)
    assert.ok(info.isDirectory() && !info.isSymbolicLink())
  }
  const out = join(dir, 'campaigns')
  await mkdir(out)
  for (const { key } of library) {
    const source = await example(key, portrait)
    const file = join(out, key + '.npprj')
    await exportProject(file, source)
    const got = buildProject(await importProject(file))
    assert.equal(got.id, buildProject(source).id)
    const opening = createSession(got).view('gm')
    assert.ok(opening.turns.participants.length > 0)
    console.log(key, got.id)
  }
}

app.setPath('userData', await mkdtemp(join(tmpdir(), 'NP-export-')))
app.whenReady().then(assemble).then(() => app.exit(0), error => {
  console.error(error)
  app.exit(1)
})
