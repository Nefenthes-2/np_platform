// Produce only annotated steps from the independent, hidden desktop
// rehearsals. Never include a test profile or any of its saves in a guide.
import { execFileSync } from 'node:child_process'
import { constants, copyFile, mkdir, readFile, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { readProject, encodeProject } from '../../packages/project/index.js'
import { makerResults, makerResult } from './maker-results.mjs'
import { sections } from './sections.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const [destination] = process.argv.slice(2)
assert.ok(destination, 'node tools/guide/platform-capture.mjs <new directory>')
const out = resolve(destination)
const frames = join(out, 'desktop')
const work = await realpath(tmpdir())
const electron = join(root, 'node_modules/electron/dist/electron.exe')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
await mkdir(dirname(out), { recursive: true })
await mkdir(out)
await mkdir(frames)
const seen = new Set()

async function copyFrame(from, into, id, actions) {
  assert.match(id, /^[a-z0-9]+-[a-z0-9-]+$/)
  assert.ok(!seen.has(id), id)
  seen.add(id)
  const png = await readFile(join(from, id + '.png'))
  const marks = JSON.parse(await readFile(join(from, id + '.json'), 'utf8'))
  assert.equal(png.readUInt32BE(16), 1366, id)
  assert.equal(png.readUInt32BE(20), 768, id)
  assert.equal(marks.length, actions.length, id)
  for (const ext of ['.png', '.json']) {
    await copyFile(join(from, id + ext), join(into, id + ext), constants.COPYFILE_EXCL)
  }
}

function route(id) {
  if (id.startsWith('pm9-')) return 'maker'
  if (id.startsWith('ps9-')) return 'paper'
  if (id.startsWith('pa94-')) return 'access'
  if (id.startsWith('t95-')) return 'table'
  if (id.startsWith('in60-')) return 'inspector'
  if (id.startsWith('ed7-')) return 'editors'
  if (id.startsWith('fr61-')) return 'fragments'
  if (id.startsWith('ca61-')) return 'calibration'
  if (id.startsWith('mk51-')) return 'gestures'
  if (id.startsWith('zl51-')) return 'zones'
  if (id.startsWith('pg51-')) return 'graph'
  if (/^np9-(online|host|invitation|player)$/.test(id)) return 'network'
  return 'full'
}

for (const name of ['full', 'network', 'maker', 'paper', 'access', 'table', 'gestures', 'inspector', 'editors', 'fragments', 'calibration', 'zones', 'graph']) {
  console.log('NP Platform ·', name)
  const output = execFileSync(electron, [root, '--smoke', '--smoke-platform', '--smoke-platform-' + name], {
    cwd: root, timeout: 240_000, windowsHide: true, env, encoding: 'utf8',
  })
  const folder = /^NP smoke · (.+)$/m.exec(output)?.[1]
  assert.ok(folder, 'Expected a fresh smoke profile')
  const profile = await realpath(folder)
  assert.equal(dirname(profile), work)
  assert.match(basename(profile), /^NP-smoke-[A-Za-z0-9]{6}$/)
  // Check that the download still reproduces what the reader just built.
  // Never publish the temporary profile or use its contents as input to the guide.
  const lesson = makerResults.find(item => item.profile === name)
  if (lesson) {
    const expected = await makerResult(lesson.id)
    const actual = encodeProject(await readProject(join(profile, 'Черновик')))
    assert.ok(actual.equals(expected.bytes), 'Please refresh ' + lesson.name + ' after the tutorial changed.')
  }
  for (const { source, steps } of sections('--platform').chapters) {
    if (source === 'web') continue
    for (const [id, , actions] of steps) {
      if (route(id) !== name) continue
      assert.match(id, /^(np9|pm9|ps9|pa94|t95|mk51|zl51|pg51|in60|fr61|ca61|ed7)-[a-z0-9-]+$/)
      await copyFrame(profile, frames, id, actions)
    }
  }
}

// Each exercise creates a clean browser context and writes only its own frames.
const exercises = new Map([
  ['v51', 'portal-vote'], ['lt51', 'loot'], ['fh51', 'farhex'], ['w551', 'watch5'],
  ['tp7', 'table-presence'], ['tn7', 'turn-notice'], ['pm7', 'personal-map'], ['qs7', 'quick-access'], ['mo7', 'modifiers'],
  ['we7', 'workshop-edits'],
  ['tu60', 'handover'], ['qp60', 'placement'], ['mt60', 'media-table'],
  ['dk60', 'desk-flow'], ['ir60', 'import-retry'], ['pv60', 'player-view'],
])
const web = join(out, 'web')
await mkdir(web)
for (const name of exercises.values()) {
  console.log('Runner Web ·', name)
  const folder = join(out, name)
  execFileSync(process.execPath, ['--preserve-symlinks', join(root, 'tools/qa/' + name + '.mjs'), '--guide-screens=' + folder, '--desktop'], {
    cwd: root, timeout: 240_000, windowsHide: true, env, stdio: 'inherit',
  })
}
for (const { source, steps } of sections('--platform').chapters) {
  for (const [id, , actions] of steps) {
    if (source !== 'web') continue
    const name = exercises.get(id.split('-')[0])
    assert.ok(name, id)
    await copyFrame(join(out, name), web, id, actions)
  }
}
const book = join(out, 'NP-Platform-guide.html')
execFileSync(process.execPath, [join(root, 'tools/guide/build.mjs'), out, book, '--platform'], {
  cwd: root, windowsHide: true, stdio: 'inherit',
})
console.log(book)
