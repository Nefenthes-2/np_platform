// Build and verify the four linked products before publishing any of them.
// --to selects the local NP checkout whose dist will receive this build.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { build, registerArchive, review, windows } from './dist-history.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const { values, positionals } = parseArgs({
  options: {
    to: { type: 'string' }, plan: { type: 'boolean' }, prune: { type: 'boolean' },
    record: { type: 'boolean' },
  },
  allowPositionals: true,
})
const path = resolve(values.to ?? root)
const target = basename(path) === 'dist' ? dirname(path) : path
if ([values.plan, values.prune, values.record].filter(Boolean).length > 1 ||
    values.record && values.to || !values.record && positionals.length) throw Error('Unexpected distribution options')

if (values.plan || values.prune) {
  await review(target, Boolean(values.prune))
} else if (values.record) {
  // Standalone tools/archive.ps1 supplies its validated folder names.
  if (![3, 4].includes(positionals.length)) throw Error('Expected three Windows builds and optional Web')
  const [platform, maker, runner, web] = positionals
  await registerArchive(root, version, { platform, maker, runner, ...(web && { web }) })
} else {
  const { packWindows } = await import('./pack.js')
  const { packWeb } = await import('./pack-web.js')
  await build(target, version, [...windows, 'web'],
    (key, dir) => key === 'web' ? packWeb(dir) : packWindows(key, dir),
    stage => {
      const args = ['-NoProfile', '-NonInteractive', '-File', join(root, 'tools/archive.ps1'), '-Stage', stage]
      const run = exe => execFileSync(exe, args, { stdio: 'inherit', windowsHide: true })
      try { run('pwsh') } catch (error) {
        if (error.code !== 'ENOENT' || process.platform !== 'win32') throw error
        run('powershell.exe')
      }
    })
}
