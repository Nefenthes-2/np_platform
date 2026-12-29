// The browser and the HTTP server never receive the installation key. The launcher
// finds another copy through local IPC, independently of the HTTP port it acquired.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { serveRunner } from './server.js'
import { autosaves, defaults, policy } from './autosave.js'
import { backupStore } from './backup-store.js'

const windows = process.platform === 'win32'
const home = windows ? process.env.LOCALAPPDATA || homedir() : process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state')
const canonical = path => windows ? realpathSync.native(path).toLowerCase() : realpathSync.native(path)
const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 40)
const nonce = () => randomBytes(32).toString('hex')
const unverified = () => Error('Не удалось подтвердить, что запущен NP Runner из этой папки. Адрес не открыт.')

async function installation(profile, port, desktopPort) {
  const name = digest(canonical(fileURLToPath(new URL('../', import.meta.url))))
  const folder = join(profile, name)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const keyFile = join(folder, 'launch.key')
  try { writeFileSync(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  let key = readFileSync(keyFile)
  // Two simultaneous first launches can overlap the exclusive file creation.
  for (let i = 0; key.length === 0 && i < 10; i++) {
    await pause(20)
    key = readFileSync(keyFile)
  }
  if (key.length !== 32) throw unverified()
  const scope = digest([canonical(folder), port, desktopPort, 'v1'].join('|'))
  const pipe = windows ? '\\\\.\\pipe\\np-runner-' + scope : join(tmpdir(), 'np-runner-' + scope + '.sock')
  const file = join(folder, 'preferences.json')
  function settings() {
    try {
      const current = JSON.parse(readFileSync(file, 'utf8'))
      return { background: current.background === true, options: policy(current.options ?? defaults) }
    }
    catch (error) {
      if (error.code === 'ENOENT') return { background: false, options: defaults }
      throw Error('Не удалось прочитать настройки NP Runner. Проверьте файл ' + file)
    }
  }
  function write(changes) {
    const temp = file + '.' + nonce()
    try {
      writeFileSync(temp, JSON.stringify({ ...settings(), ...changes }) + '\n', { flag: 'wx', mode: 0o600, flush: true })
      renameSync(temp, file)
    } catch {
      try { unlinkSync(temp) } catch {}
      throw Error('Не удалось записать настройку на диск. Режим работы сохранён без изменений.')
    }
  }
  function sign(text) { return createHmac('sha256', key).update(scope).update(text).digest('hex') }
  function verify(text, signature) {
    if (!/^[0-9a-f]{64}$/.test(signature) || !timingSafeEqual(Buffer.from(sign(text)), Buffer.from(signature)))
      throw unverified()
  }
  return { pipe, settings, sign, verify, folder, write }
}

// Only short, line-delimited messages are accepted. Each side must demonstrate
// possession of the installation key, with a new challenge for each connection.
async function readLine(socket) {
  let text = ''
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
    text += chunk.toString('utf8')
    if (text.length > 512) break
    if (text.endsWith('\n') && !text.slice(0, -1).includes('\n')) return text.slice(0, -1)
  }
  throw unverified()
}
function guard(socket) {
  socket.setTimeout(5000, () => socket.destroy())
  socket.on('error', () => socket.destroy())
}

async function reply(socket, config, ready) {
  guard(socket)
  const challenge = nonce()
  socket.write(challenge + '\n')
  const [request, proof] = (await readLine(socket)).split(' ')
  if (!/^[0-9a-f]{64}$/.test(request)) throw unverified()
  config.verify('open ' + challenge + request, proof)
  const service = await ready
  const url = service.ownerURL()
  socket.end(url + ' ' + config.sign('url ' + challenge + request + url) + '\n')
}

async function reuse(config) {
  const socket = createConnection(config.pipe)
  guard(socket)
  try {
    const challenge = await readLine(socket)
    if (!/^[0-9a-f]{64}$/.test(challenge)) throw unverified()
    const request = nonce()
    socket.write(request + ' ' + config.sign('open ' + challenge + request) + '\n')
    const [url, proof] = (await readLine(socket)).split(' ')
    config.verify('url ' + challenge + request + url, proof)
    if (!/^http:\/\/127\.0\.0\.1:\d{4,5}\/#owner=[0-9a-f]{64}$/.test(url)) throw unverified()
    return url
  } finally { socket.destroy() }
}

export async function launchRunner({
  port = 47831, desktopPort = 47821, profile = join(home, 'NP-Runner-Web'),
  idleMs = 30000, returnWindowMs = 20000, heartbeatMs = 25000,
} = {}) {
  const config = await installation(profile, port, desktopPort)
  const { pipe } = config
  let ready
  const clients = new Set()
  const channel = createServer(socket => {
    clients.add(socket)
    socket.once('close', () => clients.delete(socket))
    reply(socket, config, ready).catch(() => socket.destroy())
  })
  function listen() {
    return new Promise((resolve, reject) => {
      channel.once('error', reject)
      channel.listen(pipe, () => { channel.off('error', reject); resolve() })
    })
  }
  try { await listen() }
  catch (error) {
    if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
    try { return { url: await reuse(config), reused: true } }
    catch (error) {
      // Unix can leave the socket file behind after a crash. Never remove a
      // socket which accepted a connection, even if authentication failed.
      if (windows || !['ECONNREFUSED', 'ENOENT'].includes(error.code)) throw unverified()
      if (error.code === 'ECONNREFUSED') {
        const node = lstatSync(pipe)
        if (!node.isSocket() || node.uid !== process.getuid()) throw unverified()
        unlinkSync(pipe)
      }
      await listen()
    }
  }
  function release() {
    for (const socket of clients) socket.destroy()
    return new Promise(resolve => channel.close(resolve))
  }
  try {
    const settings = config.settings()
    const backups = autosaves({
      store: backupStore(join(config.folder, 'autosaves')),
      options: settings.options, configure: options => config.write({ options }),
    })
    const options = { port, desktopPort, idleMs, returnWindowMs, heartbeatMs, backups, storageRoot: config.folder,
      background: settings.background, saveBackground: background => config.write({ background }) }
    ready = serveRunner(options).catch(error => {
      if (error.code !== 'EADDRINUSE') throw error
      // A foreign listener is neither probed nor opened, even if it serves NP-looking HTML.
      return serveRunner({ ...options, port: 0 })
    })
    const runner = await ready
    const finished = runner.finished.then(release)
    return { url: runner.ownerURL(), reused: false, runner, finished }
  } catch (error) {
    await release()
    throw error
  }
}
