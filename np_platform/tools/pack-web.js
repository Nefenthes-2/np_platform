// Standalone Runner distribution. Only the Node runtime is external.
import { cp, copyFile, mkdir, writeFile, readFile, lstat } from 'node:fs/promises'
import { basename, join, relative, dirname, extname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { library } from '../desktop/catalog.js'
import { example } from '../desktop/examples.js'
import { encodeProject, readProject } from '../packages/project/index.js'
import { signalEdition } from '../desktop/signal-demo.js'
import { exportLegacy090, exportPrevious, exportTabletop } from './travel/previous.mjs'
import { checkWebModules } from './web-modules.mjs'

import { distributeGuides } from './guide/distribute.mjs'
import { exportLanguages } from './language-samples.mjs'
import { exportGeneratorSamples } from './generator-samples.mjs'
import { exportPackSamples } from './pack-examples.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = join(root, 'dist')
const { version, engines } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (!/^[\w.-]+$/.test(version)) throw Error('Bad version')
await mkdir(dist, { recursive: true })
if ((await lstat(dist)).isSymbolicLink()) throw Error('Select a local dist directory.')
async function fresh() {
  const name = 'NP-Runner-Web-' + version
  for (let n = 1; n <= 999; n++) {
    const dir = join(dist, n === 1 ? name : name + '-' + n)
    try { await mkdir(dir); return dir } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  throw Error('Choose a clean destination.')
}
const dir = await fresh()
async function copy(file, destination = file) {
  const from = join(root, file)
  const to = join(dir, destination)
  if (!(await lstat(from)).isFile()) throw Error('Expected file: ' + file)
  await mkdir(dirname(to), { recursive: true })
  await copyFile(from, to)
}

async function sources(folder, to = folder) {
  const src = join(root, folder)
  await cp(src, join(dir, to), { recursive: true, force: false, errorOnExist: true,
    async filter(file) {
      const info = await lstat(file)
      if (info.isSymbolicLink()) throw Error('Unexpected link in ' + folder)
      const name = basename(file)
      if (name.startsWith('.') || ['node_modules', 'test', 'spec', 'qa', 'dist', 'out'].includes(name)) return false
      if (info.isDirectory()) return true
      return ['.js', '.json', '.svg', '.css'].includes(extname(file)) && !name.endsWith('.test.js')
    },
  })
}
for (const part of ['engine', 'project', 'runner']) {
  await copy('packages/' + part + '/index.js')
  await sources('packages/' + part + '/src')
}
await sources('packages/runner/ui')
await copy('packages/engine/vision.js')
await copy('packages/engine/grid.js')
await copy('packages/engine/wilderness.js')
await copy('packages/engine/generator-placement.js')
await copy('packages/project/generators.js')
await copy('packages/project/blank-type.js')
await sources('packages/shared')
await sources('packages/runner/locales')
await copy('packages/runner/locale.js')
await sources('../npscript_core_engine/src', 'core')
await writeFile(join(dir, 'script.js'), "export * from './core/index.js'\n")
await writeFile(join(dir, 'package.json'), JSON.stringify({
  name: 'np-runner-web', version, private: true, type: 'module', engines, scripts: { start: 'node web/run.js' },
}, null, 2) + '\n')
for (const file of [
  'NP-Runner-Web.cmd', 'packages/runner/view.js', 'packages/runner/style.css',
  ...['run.js','installation.js','autosave.js','backup-store.js','server.js','lifecycle.js','table.js','controls.js','recovery.js','recovery.css','index.html','app.js','bridge.js','media.js','media-client.js','import-media.js','style.css'].map(n => 'web/' + n),
  ...['examples.js','catalog.js','game.js','excursion.js','excursion-entities.js','generator-library.js','generator-file.js','edition.js','signal-demo.js','practice.js','training.js','question.js','sound.js','sound-set.js','music-transfer.js','sound.css','theme.css','library.js','library.css','panels.css','mark.svg'].map(n => 'desktop/' + n),
  ...['blank-source.js','blank-dialog.js','blank-dialog.css','launch-icons.js','escape.js','hints.js','open-rules.js',
    'workshop.js','workshop-catalog.js','workshop-layer.js','workshop-edits.js','workshop-formulas.js','workshop-access.js',
    'party-imports.js','table-import.js','import-files.js','import-entities.js','import-maps.js',
    'playable.js', 'party-state.js', 'room-services.js', 'portal-votes.js', 'priority-desk.js', 'host-transfer.js', 'material-files.js',
    'session-changes.js', 'parameter-undo.js', 'transfer-files.js', 'conflict-reports.js'].map(n => 'desktop/' + n),
  ...library.flatMap(story => ['examples/' + story.file, 'examples/art/' + story.cover]),
  'examples/art/tidegate-court.jpg',
  ...['ira','lev','panel','goblin','human','bartender'].map(n => 'web/portraits/' + n + '.png'),
]) await copy(file)
await copy('web/START.txt', 'НАЧАТЬ.txt')
await copy('docs/Adventures.txt', 'Adventures.txt')
await distributeGuides(root, dir)
await exportLanguages(dir)
// The optional update is a file chosen by the GM. Never serve raw campaign files over HTTP.
const portrait = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })
const road = await example('expedition', portrait, new URL('../web/portraits/', import.meta.url))
await exportPrevious(dir, road)
await exportPrevious(dir, await example('crossing', portrait, new URL('../web/portraits/', import.meta.url)))
for (const { key } of library) {
  const source = await example(key, portrait, new URL('../web/portraits/', import.meta.url))
  await exportTabletop(dir, key, source)
  await exportLegacy090(dir, key, source)
  if (['loot', 'farhex', 'watch5'].includes(key))
    await writeFile(join(dir, key + '.npprj'), encodeProject(source), { flag: 'wx' })
}
await writeFile(join(dir, 'expedition-signal.npprj'), encodeProject(signalEdition(road)), { flag: 'wx' })
const gate = await example('tidegate', portrait, new URL('../web/portraits/', import.meta.url))
await writeFile(join(dir, 'tidegate.npprj'), encodeProject(gate), { flag: 'wx' })
for (const name of ['guard', 'guard-shift', 'travel-five', 'relay']) {
  const source = await readProject(join(root, 'examples', name + '.json'))
  await writeFile(join(dir, name + '.npprj'), encodeProject(source), { flag: 'wx' })
}
await exportGeneratorSamples(dir)
await exportPackSamples(dir)
const art = await readFile(join(root, 'examples/art/README.md'), 'utf8')
await writeFile(join(dir, 'examples/art/README.md'), art
  .replace(/Четыре обложки[^\n]+/, 'Четыре обложки, портреты и жетон созданы в ImageGen. Для игрового стола включены уменьшенные копии портретов.')
  .replace(/\(\.\/(ira|lev|panel|human|bartender|goblin)\.png\)/g, '(../../web/portraits/$1.png)'))

const { serveRunner } = await import(pathToFileURL(join(dir, 'web/server.js')).href)
const service = await serveRunner()
try {
  const html = await (await fetch(service.url)).text()
  if (!html.includes('NP Runner') || html.includes('/maker/')) throw Error('Bad Runner distribution')
  await checkWebModules(service.url)
  for (const resource of library.map(story => 'examples/art/' + story.cover)) {
    const response = await fetch(service.url + resource)
    if (!response.ok) throw Error('Missing ' + resource)
    await response.arrayBuffer()
  }
  // Loading HTML alone misses an incomplete library, especially when source art is absent.
  const headers = { origin: new URL(service.url).origin, 'content-type': 'application/json', 'x-np-client': 'runner-v1' }
  async function request(method, value) {
    const r = await fetch(service.url + 'api/' + method, { method: 'POST', headers, body: JSON.stringify(value) })
    const data = await r.json()
    if (!r.ok) throw Error(data.error)
    if (data.token) headers['x-np-session'] = data.token
    headers['x-np-before'] = data.marker
    return data.status
  }
  await request('start', {})
  for (const { key, portraits } of library) {
    const state = await request('example', key)
    const keys = new Set(Object.values(portraits))
    if (state.view?.map?.background) keys.add(state.view.map.background)
    if (state.view?.role !== 'gm' || Object.keys(state.portraits).length !== keys.size ||
        [...keys].some(id => !state.portraits[id]))
      throw Error('Cannot start ' + key)
  }
} finally { await service.close() }
console.log('Ready ' + relative(root, dir))
