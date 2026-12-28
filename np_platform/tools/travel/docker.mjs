// From np_platform: node tools/travel/docker.mjs [--host=20|22|24] [--large] [--ink] [--blocked] [--frontier|--templates] [--out=result.json]
// --baseline=PATH uses the old np_platform runtime and checks the original 1/5 regression.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { runTravel } from './scenario.mjs'

const { values } = parseArgs({ options: {
  host: { type: 'string', default: '20' }, out: { type: 'string' },
  baseline: { type: 'string' }, large: { type: 'boolean', default: false },
  blocked: { type: 'boolean', default: false },
  ink: { type: 'boolean', default: false },
  frontier: { type: 'boolean', default: false }, templates: { type: 'boolean', default: false },
} })
const images = {
  20: 'node@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0',
  22: 'node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400',
  24: 'node@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202',
}
assert.ok(Object.hasOwn(images, values.host), 'Choose --host=20, --host=22, or --host=24')
assert.ok(!values.baseline || !values.blocked, 'Old builds do not understand blockPieces')
assert.ok(!values.baseline || !values.ink, 'Old builds do not understand sketches')
const game = values.frontier || values.templates
assert.ok(!game || !(values.baseline || values.ink || values.blocked || values.large || (values.frontier && values.templates)),
  'Choose either --frontier or --templates as a separate scenario')
const root = fileURLToPath(new URL('../../', import.meta.url))
const platform = values.baseline ? resolve(values.baseline) : root
const version = JSON.parse(readFileSync(join(platform, 'package.json'), 'utf8')).version
const docker = (...args) => execFileSync('docker', args, {
  encoding: 'utf8', windowsHide: true, timeout: 90000, maxBuffer: 8 * 1024 * 1024,
}).trim()
assert.equal(docker('info', '--format', '{{.OSType}}'), 'linux', 'Docker must run Linux containers')
for (const ref of Object.values(images)) {
  try { docker('image', 'inspect', '--format', '{{.Id}}', ref) }
  catch { docker('pull', '--platform', 'linux/amd64', ref) }
}

const id = 'np-travel-' + randomUUID().slice(0, 12)
const stage = mkdtempSync(join(tmpdir(), id + '-'))
const containers = new Set()
const label = 'np.qa.run=' + id
let network
function cleanup() {
  for (const cid of containers) {
    try { docker('rm', '--force', cid); containers.delete(cid) }
    catch { console.error('Cannot remove test container', cid) }
  }
  if (network) {
    try { docker('network', 'rm', network); network = undefined }
    catch { console.error('Cannot remove test network', network) }
  }
  if (dirname(resolve(stage)) === resolve(tmpdir()) && basename(stage).startsWith(id + '-'))
    rmSync(stage, { recursive: true, force: true })
}
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, () => { cleanup(); process.exit(code) })
}

function copy(source, target, files) {
  for (const path of files) cpSync(join(source, path), join(stage, target, path), {
    recursive: true, force: false, errorOnExist: true, filter(file) {
      const info = lstatSync(file)
      assert.ok(!info.isSymbolicLink(), 'Unexpected symlink in test sources')
      return info.isDirectory() ? !['.git', 'node_modules'].includes(basename(file)) : /\.(js|mjs)$|package\.json$|travel-five\.json$/.test(file)
    },
  })
}

function create(role, major) {
  const cid = docker('create', '--name', id + '-' + role, '--label', label, '--network', network,
    '--user', 'node', '--cap-drop=ALL', '--security-opt', 'no-new-privileges', '--platform', 'linux/amd64',
    '--workdir', '/home/node/np', '--interactive', images[major], 'node', 'np_platform/tools/travel/peer.mjs')
  assert.match(cid, /^[0-9a-f]{64}$/)
  containers.add(cid)
  docker('cp', stage + sep + '.', cid + ':/home/node/np')
  return { cid, role, major }
}

async function start({ cid, role, major }) {
  const child = spawn('docker', ['start', '-a', '-i', cid], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  let listener, error
  const stop = e => { error = e; listener?.reject(e) }
  child.once('error', stop)
  child.once('exit', () => stop(Error(role + ' exited')))
  child.stdin.once('error', stop)
  createInterface({ input: child.stdout }).on('line', line => {
    try {
      const msg = JSON.parse(line)
      if (msg.error) throw Error(role + ': ' + msg.error)
      listener.resolve(msg)
    } catch (e) { stop(e) }
  })
  function expect(op) {
    if (error) throw error
    assert.ok(!listener, 'One control message at a time per peer')
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(role + ': timeout waiting for ' + op)), 60000)
      listener = { resolve, reject, timer }
    }).finally(() => { clearTimeout(listener.timer); listener = null })
  }
  const { version, os, arch } = await expect('start')
  assert.equal(version.split('.')[0], 'v' + major)
  assert.equal(os + '/' + arch, 'linux/x64')
  return {
    role, version,
    async rpc(op, data = {}) {
      const reply = expect(op)
      child.stdin.write(JSON.stringify({ op, ...data }) + '\n')
      return (await reply).value
    },
    close: () => child.stdin.end(),
  }
}

const result = { version, id, started: new Date().toISOString(), large: values.large, blocked: values.blocked, baseline: !!values.baseline }
try {
  copy(resolve(platform, '../npscript_core_engine'), 'npscript_core_engine', ['package.json', 'src'])
  copy(platform, 'np_platform', ['package.json', 'script.js', 'packages/engine/vision.js',
    ...(!values.baseline ? ['packages/engine/grid.js', 'packages/project/generators.js'] : []),
    ...['engine','project','runner'].flatMap(name => ['src','index.js','package.json'].map(sub => 'packages/' + name + '/' + sub))])
  if (values.baseline) {
    // The pre-Travel host has no stepEnd. Use the original same-cost protocol fixture.
    const { copyFileSync, mkdirSync } = await import('node:fs')
    mkdirSync(join(stage, 'np_platform/examples'), { recursive: true })
    copyFileSync(join(root, 'tools/travel/legacy/0.6.0/travel-five.json'), join(stage, 'np_platform/examples/travel-five.json'))
  } else copy(root, 'np_platform', ['examples/travel-five.json'])
  copy(root, 'np_platform', ['tools/travel/peer.mjs'])
  if (values.ink) copy(root, 'np_platform', ['packages/runner/ui/brush.js'])
  result.ink = values.ink
  if (game) {
    result.frontier = values.frontier
    result.templates = values.templates
    copy(root, 'np_platform', ['packages/engine/wilderness.js', 'packages/engine/generator-placement.js',
      values.frontier ? 'tools/travel/frontier.mjs' : 'tools/travel/templates.mjs',
      ...['game', 'edition', 'examples', 'practice', 'excursion', 'excursion-entities',
        'generator-library', 'generator-file', 'catalog', 'signal-demo'].map(n => 'desktop/' + n + '.js')])
    // No guest has the atlas or the background files on disk.
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(stage, 'np_platform/examples/art'), { recursive: true })
    mkdirSync(join(stage, 'np_platform/web/portraits'), { recursive: true })
  }
  network = docker('network', 'create', '--driver', 'bridge', '--internal', '--label', label, id)
  assert.equal(docker('network', 'inspect', '--format', '{{.Internal}}', network), 'true')
  const configs = [values.host, '20', '22', '24', '22', '24'].map((major, i) => create(i ? 'p' + i : 'gm', major))
  if (game) {
    for (const file of values.templates ? ['examples/art/tidegate-court.jpg'] : ['examples/tidegate.json', 'examples/art/tidegate-court.jpg', 'examples/art/tidegate-river.png',
        'web/portraits/ira.png', 'web/portraits/lev.png', 'web/portraits/panel.png'])
      docker('cp', join(root, file), configs[0].cid + ':/home/node/np/np_platform/' + file)
  }
  const peers = await Promise.all(configs.map(start))
  const addresses = JSON.parse(docker('network', 'inspect', '--format', '{{json .Containers}}', network))
  assert.equal(new Set(Object.values(addresses).map(e => e.IPv4Address)).size, 6)
  result.network = { internal: true, containers: 6, transport: 'Runner TLS', images,
    peers: Object.fromEntries(peers.map(({ role, version }) => [role, version])) }
  console.log(version, id, result.network.peers)
  try {
    if (values.frontier) await (await import('./frontier.mjs')).runFrontier(peers, result)
    else if (values.templates) await (await import('./templates.mjs')).runTemplates(peers, result)
    else await runTravel(peers, result)
    result.ok = true
  } finally { peers.forEach(p => p.close()) }
} catch (error) {
  result.ok = false
  result.error = error.message
  throw error
} finally {
  cleanup()
  result.cleaned = !containers.size && !network
  result.finished = new Date().toISOString()
  if (values.out) writeFileSync(values.out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
  assert.ok(result.cleaned, 'Inspect remaining test resources with label ' + label)
}
console.log(JSON.stringify(result.summary, null, 2))
