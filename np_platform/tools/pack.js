// Windows folder distribution. Installation happens only in a new directory.
// No in-place changes to a previous package, the checkout or Electron.
import { cp, copyFile, mkdir, readFile, lstat, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { basename, extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { distributeGuides } from './guide/distribute.mjs'
import { exportLanguages } from './language-samples.mjs'
import { exportGeneratorSamples } from './generator-samples.mjs'
import { exportPackSamples } from './pack-examples.js'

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

async function allocate(product) {
  const name = `${product.replace(' ', '-')}-${pkg.version}-win-x64`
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
async function assemble(component) {
  const suite = component === 'platform'
  const product = suite ? 'NP Platform' : component === 'maker' ? 'NP Maker' : 'NP Runner'
  const dir = await allocate(product)
  console.log('Building ' + dir)
  await copy(electron, dir)
  await copyFile(join(electron, 'electron.exe'), join(dir, product + '.exe'))
  const app = join(dir, 'resources', 'app')
  await mkdir(app)
  const { name, version, type, main, description } = pkg
  await writeFile(join(app, 'package.json'), JSON.stringify({
    name: name + '-' + component, version, productName: product, npComponent: component, type, main, description,
  }, null, 2))
  const common = [
    'top-bar.js', 'top-bar.css', 'blank-source.js', 'blank-dialog.js', 'blank-dialog.css', 'open-rules.js', 'launch-icons.js', 'escape.js', 'hints.js',
    'playable.js', 'catalog.js', 'components.js', 'diagnostic.js', 'documents.js', 'examples.js', 'files.js',
    'conflict-reports.js', 'maker-review.js',
    'generator-file.js', 'library.css', 'library.js', 'main.js', 'mark.svg', 'panels.css',
    'preload.cjs', 'protocol.js', 'question-bridge.js', 'question.js', 'shell.js', 'signal-demo.js',
    'theme.css', 'unavailable.html', 'unavailable.js', 'smoke.js', 'smoke-templates.js', 'smoke-frontier.js',
  ]
  const editor = [
    'maker-profile.css', 'maker-profile.js', 'maker-english.js', 'maker-english-guide.js', 'maker-preferences.js',
    'maker-layout.js', 'maker-layout.css', 'maker-docks.js',
    'maker.html', 'maker-app.js', 'inspect.js', 'try-action.js', 'smoke-maker.js', 'smoke-packs-maker.js', 'pack-inspector.js',
  ]
  const table = [
    'workshop.js', 'workshop-catalog.js', 'workshop-layer.js', 'workshop-edits.js', 'workshop-formulas.js', 'workshop-access.js',
    'party-imports.js', 'table-import.js', 'import-files.js', 'import-entities.js', 'import-maps.js',
    'app.js', 'index.html', 'edition.js', 'excursion.js', 'excursion-entities.js', 'game.js',
    'generator-library.js', 'practice.js', 'training.js', 'sound.js', 'sound-set.js', 'music-transfer.js', 'sound.css', 'smoke-audio.js', 'smoke-runner.js',
    'smoke-packs-runner.js',
    'party-state.js', 'room-services.js', 'portal-votes.js', 'priority-desk.js', 'host-transfer.js', 'material-files.js',
    'session-changes.js', 'parameter-undo.js', 'transfer-files.js', 'material-dialogs.js',
  ]
  const specific = suite ? [...editor, ...table,
    'platform.js', 'platform.css', 'platform.html', 'platform-host.js', 'platform-maker.js', 'platform-preload.cjs', 'guide-preload.cjs',
    'recent.js', 'shore.svg', 'smoke-platform.js', 'smoke-platform-tour.js', 'smoke-platform-maker.js', 'smoke-platform-paper.js', 'smoke-platform-access.js',
    'smoke-platform-table.js', 'smoke-platform-editors.js', 'table-samples.js', 'calibration-sample.js',
    'smoke-platform-fragments.js', 'smoke-platform-calibration.js',
    'smoke-platform-gestures.js', 'smoke-platform-zones.js', 'smoke-platform-graph.js', 'smoke-platform-inspector.js',
  ] : component === 'maker' ? editor : table
  await mkdir(join(app, 'desktop'))
  for (const file of [...common, ...specific]) {
    const src = join(root, 'desktop', file)
    if (!(await lstat(src)).isFile()) throw Error('Expected file: ' + src)
    await copyFile(src, join(app, 'desktop', file))
  }
  if (suite) {
    // The editor walkthrough checks the chapter order and each arrow against the source lesson.
    const book = join('tools', 'guide')
    await mkdir(join(app, book), { recursive: true })
    for (const file of ['geometry.mjs', 'platform-editors.json']) {
      const src = join(root, book, file)
      if (!(await lstat(src)).isFile()) throw Error('Expected file: ' + src)
      await copyFile(src, join(app, book, file))
    }
  }
  if (component !== 'maker') {
    await mkdir(join(app, 'web'))
    for (const file of ['media.js', 'import-media.js']) {
      await copyFile(join(root, 'web', file), join(app, 'web', file))
    }
  }
  for (const part of ['packages/engine', 'packages/project', 'packages/shared',
      ...(suite ? ['packages/maker', 'packages/runner'] : ['packages/' + component])]) {
    await copy(join(root, part), join(app, part), ['.html', '.css', '.js', '.cjs', '.svg', '.png'])
  }
  await copy(join(root, 'examples'), join(app, 'examples'), ['.npscript', '.json', '.png', '.jpg', '.svg', '.md'])
  await copy(join(root, '..', 'npscript_core_engine', 'src'), join(app, 'core'), ['.js', '.json'])
  await writeFile(join(app, 'script.js'), "export * from './core/index.js'\n")
  await copyFile(join(root, 'docs', product.replace(' ', '-') + '.txt'), join(dir, 'НАЧАТЬ.txt'))

  await copyFile(join(root, 'docs', 'Adventures.txt'), join(dir, 'Adventures.txt'))
  if (component !== 'maker') await exportLanguages(dir)
  const child = spawnSync(join(electron, 'electron.exe'), [join(root, 'tools', 'export-campaigns.js'), basename(dir)], {
    cwd: root, windowsHide: true, stdio: 'inherit', timeout: 90000,
  })
  if (child.error) throw child.error
  if (child.status !== 0) throw Error('Campaign export failed')
  await exportGeneratorSamples(dir)
  await exportPackSamples(dir)
  await distributeGuides(root, dir)
  for (const key of [...library.map(row => row.key), 'guard', 'guard-shift', 'expedition-signal'])
    if (!(await lstat(join(dir, 'campaigns', key + '.npprj'))).isFile()) throw Error('Missing ' + key)
  console.log('Ready · ' + relative(root, join(dir, product + '.exe')))
}

const targets = process.argv[2] ? [process.argv[2]] : ['platform', 'maker', 'runner']
for (const component of targets) {
  if (!['platform', 'maker', 'runner'].includes(component)) throw Error('Choose platform, maker or runner.')
  await assemble(component)
}
