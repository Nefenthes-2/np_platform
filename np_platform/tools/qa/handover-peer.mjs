// One private Runner process. IPC controls the test, never a delivery path
// between games. Only the original owner constructs the campaign.
import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import tls from 'node:tls'
import { gameController } from '../../desktop/game.js'
import { example } from '../../desktop/examples.js'
import { presetGenerator } from '../../packages/engine/wilderness.js'
import { decodeProject, encodeProject } from '../../packages/project/index.js'
import { pictureIndex } from '../../packages/runner/src/pictures.js'

if (!process.send) throw Error('Запускайте через test/handover-process.test.js')
const loopback = '127.0.0.1'
const phases = [], copies = new Map()
const game = gameController({
  storage: { root: process.cwd() },
  onChange({ connection, extras }) {
    const phase = connection + '/' + (extras?.move?.phase ?? '')
    if (phases.at(-1) !== phase) phases.push(phase)
  },
})

async function image(name) {
  const bytes = await readFile(new URL('../../web/portraits/' + name, import.meta.url))
  return { name, mime: 'image/png', data: bytes.toString('base64') }
}

async function play(seed) {
  const source = await example('crossing')
  source.assets.ira = await image('ira.png')
  source.campaign.ui.entities.ira.portrait = 'ira'
  source.campaign.ui.parameters = [{ id: 'ira', field: 'урон' }]
  const walker = source.rules.types.Путник
  walker.fields.жребий = 0
  walker.actions.Жребий = { do: ["self.жребий = roll('1d20')"] }
  source.campaign.scene.modes.Fight.actions.push('Жребий')
  game.play(source, { seed })
}

function command(body) {
  if (body.kind !== 'excursion' && body.kind !== 'returnTrip') return game.table.dispatch(body)
  const { sessionId, revision } = game.table.status().view
  return game.table.dispatch({ sessionId, revision, requestId: randomUUID(), ...body })
}

async function launchTrip() {
  const template = { ...presetGenerator('forest'), fog: false, backgrounds: [{ asset: 'clearing', weight: 100 }] }
  const { stamp } = game.generators('catalog')
  game.generators('write', { stamp, templates: [template], assets: { clearing: await image('panel.png') } })
  const options = { template, grid: 'square', seed: 'Застава', actors: ['ira', 'lev'] }
  const result = await command({ kind: 'excursion', options })
  if (!result.ok) throw Error(result.message)
}

// Independently inspect the bytes received by this client after TLS and
// before Runner decodes them. Never retain credentials, tokens or RPC headers.
let watch, socket
function observe(stream) {
  socket = stream
  let rest = Buffer.alloc(0)
  stream.on('data', data => {
    rest = rest.length ? Buffer.concat([rest, data]) : data
    while (rest.length >= 4) {
      const word = rest.readUInt32BE(), end = 4 + (word & 0x7fffffff)
      if (rest.length < end) break
      const binary = word >= 0x80000000
      const size = binary ? rest.readUInt32BE(4) : 0
      const text = rest.toString('utf8', binary ? 8 : 4, end - size)
      const raw = rest.subarray(end - size, end)
      rest = rest.subarray(end)
      if (!watch || stream !== socket) continue
      const msg = JSON.parse(text)
      if (/;base64,|"type":"Buffer"/i.test(text)) watch.textMedia = true
      if (msg.type !== 'result') continue
      if (msg.exchange === 'copy.begin') {
        const { size, checksum } = msg.result
        watch.file = { size, checksum }
      }
      if (msg.exchange === 'move.commit' && msg.result.committed && watch.fault === 'lose-receipt') {
        // The sender has already committed. Cut the actual socket before
        // channel() can deliver this result to receiveTransfer().
        watch.cut = true
        return stream.destroy()
      }
      if (msg.exchange !== watch.op + '.chunk') continue
      if (!binary || 'data' in msg.result || 'data' in msg) watch.textMedia = true
      watch.hash.update(raw)
      watch.sizes.push(size)
      if (watch.fault === 'pause' && watch.sizes.length === 1) stream.pause()
    }
  })
}

function join({ observe: monitor, ...options }) {
  options.host = loopback
  if (!monitor) return game.table.join(options)
  // Observe only the socket created synchronously by this join. Restore
  // the native export before awaiting the handshake. No frames are injected.
  const connect = tls.connect
  try {
    tls.connect = (...args) => {
      const stream = connect(...args)
      observe(stream)
      return stream
    }
    syncBuiltinESMExports()
    return game.table.join(options)
  } finally {
    tls.connect = connect
    syncBuiltinESMExports()
  }
}

function status() {
  const state = game.table.status()
  const { portraits, addresses, ...info } = state
  return { ...info, pictures: pictureIndex(state), phases, transferring: game.transferring }
}

async function execute(op, data) {
  switch (op) {
    case 'host':
      await play(data.seed)
      await game.table.host({ name: data.name, password: data.password, host: loopback, port: 0 })
      return status()
    case 'join':
      await join(data)
      return status()
    case 'status': return status()
    case 'snapshot': return { project: encodeProject(game.project()), save: game.download() }
    case 'trip':
      await launchTrip()
      return status()
    case 'dispatch': {
      const { ok, code, message } = await command(data)
      return { ok, code, message }
    }
    case 'exchange': {
      const result = await game.exchange(data.op, data.payload, data.sessionId)
      if (data.op === 'copy.receive') copies.set(result.name.split('.').at(-1), result.bytes)
      return result
    }
    case 'recover':
      game.recover(decodeProject(copies.get('npprj')), copies.get('npsave'))
      return status()
    case 'watch':
      watch = { ...data, version: socket.getProtocol(), hash: createHash('sha256'), sizes: [], textMedia: false }
      return
    case 'wire': {
      const { hash, ...info } = watch
      return { ...info, checksum: hash.copy().digest('hex') }
    }
    case 'resume': return void socket.resume()
    case 'close': return void game.close()
    default: throw Error('Неизвестный шаг проверки')
  }
}

process.on('disconnect', () => {
  game.close()
  socket?.destroy()
})
process.on('message', async ({ id, op, data }) => {
  try {
    const result = await execute(op, data)
    if (process.connected) process.send({ id, result })
  } catch (error) {
    if (process.connected) process.send({ id, error: { code: error.code, message: error.message, stack: error.stack } })
  }
})
