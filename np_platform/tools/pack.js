// Windows folder distribution. Installation happens only in a new directory.
// No in-place changes to a previous package, the checkout or Electron.
import { cp, copyFile, mkdir, readFile, lstat, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { basename, extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { exportGeneratorSamples } from './generator-samples.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = join(root, 'dist')
const electron = join(root, 'node_modules', 'electron', 'dist')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (process.platform !== 'win32' || process.arch !== 'x64')
  throw Error('This distribution requires Windows x64.')
if (!/^[\w.-]+$/.test(pkg.version)) throw Error('Invalid version')
if ((await readFile(join(electron, 'version'), 'utf8')).trim() !== pkg.devDependencies.electron)
  throw Error('The local Electron version differs from the lock file. Run npm ci.')
await mkdir(dist, { recursive: true })
if ((await lstat(dist)).isSymbolicLink()) throw Error('Choose a local dist directory.')

async function allocate() {
  const name = `NP-${pkg.version}-win-x64`
  for (let i = 1; i < 1000; i++) {
    const dir = join(dist, i > 1 ? name + '-' + i : name)
    try { await mkdir(dir); return dir } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw Error('No unused output directory.')
}

async function copy(src, dest, allowed) {
  const omit = new Set(['test', 'tests', 'spec', 'checks', 'qa', 'node_modules', 'dist', 'out', 'coverage'])
  await cp(src, dest, {
    recursive: true, errorOnExist: true, force: false,
    async filter(file) {
      const info = await lstat(file)
      if (info.isSymbolicLink()) throw Error('Unexpected symbolic link at ' + file)
      if (!allowed) return !['electron.exe', 'default_app.asar'].includes(basename(file))
      if (basename(file).startsWith('.')) return false
      if (info.isDirectory()) return file === src || !omit.has(basename(file))
      return allowed.includes(extname(file)) && !file.endsWith('.test.js')
    },
  })
}

const { library } = await import('../desktop/catalog.js')
const dir = await allocate()
console.log('Building ' + dir)
await copy(electron, dir)
await copyFile(join(electron, 'electron.exe'), join(dir, 'NP.exe'))
const app = join(dir, 'resources', 'app')
await mkdir(app)
const { name, version, type, main, description } = pkg
await writeFile(join(app, 'package.json'), JSON.stringify({ name, version, productName: 'NP', type, main, description }, null, 2))
for (const part of ['desktop', 'packages/engine', 'packages/project', 'packages/shared', 'packages/maker', 'packages/runner']) {
  await copy(join(root, part), join(app, part), ['.html', '.css', '.js', '.cjs', '.svg', '.png'])
}
await copy(join(root, 'examples'), join(app, 'examples'), ['.npscript', '.json', '.png', '.jpg', '.svg', '.md'])
await copy(join(root, '..', 'npscript_core_engine', 'src'), join(app, 'core'), ['.js', '.json'])
await writeFile(join(app, 'script.js'), "export * from './core/index.js'\n")
await copyFile(join(root, 'docs', 'START.txt'), join(dir, 'НАЧАТЬ.txt'))

const child = spawnSync(join(electron, 'electron.exe'), [join(root, 'tools', 'export-campaigns.js'), basename(dir)], {
  cwd: root, windowsHide: true, stdio: 'inherit', timeout: 90000,
})
if (child.error) throw child.error
if (child.status !== 0) throw Error('Campaign export failed')
await exportGeneratorSamples(dir)
for (const key of [...library.map(row => row.key), 'guard', 'guard-shift', 'expedition-signal'])
  if (!(await lstat(join(dir, 'campaigns', key + '.npprj'))).isFile()) throw Error('Missing ' + key)
console.log('Ready · ' + relative(root, join(dir, 'NP.exe')))
