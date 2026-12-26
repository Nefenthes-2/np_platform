// Run named tests only. A helper fixture under test/ should not count as a test.
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const dirs = ['test', 'packages/engine/test', 'packages/project/spec', 'packages/maker/test', 'packages/runner/test']
const files = dirs.flatMap(dir => readdirSync(join(root, dir), { recursive: true })
  .filter(name => name.endsWith('.test.js'))
  .map(name => relative(root, join(root, dir, name))))
if (!files.length) throw Error('Missing platform tests')
const check = spawnSync(process.execPath, ['--test', ...files.sort()], { cwd: root, stdio: 'inherit' })
if (check.error) throw check.error
process.exitCode = check.status ?? 1
