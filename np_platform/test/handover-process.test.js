import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodePack, decodeProject, decodeSave, upgradePacks } from '../packages/project/index.js'
import { readZip } from '../packages/project/src/zip.js'

const peerScript = fileURLToPath(new URL('../tools/qa/handover-peer.mjs', import.meta.url))
const digest = data => createHash('sha256').update(data).digest('hex')
const chunk = 48 * 1024
const timeout = 90000
const seed = 414

// Each instance owns a fresh data root and an independent Node event loop.
// The parent orchestrates IPC and checks evidence. Games speak only via TLS.
function peer(root, name) {
  const cwd = join(root, name)
  mkdirSync(cwd)
  const child = spawn(process.execPath, ['--preserve-symlinks', peerScript], {
    cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced',
  })
  const pending = new Map()
  let serial = 0, errors = '', interrupted = false
  child.stderr.setEncoding('utf8').on('data', text => { errors = (errors + text).slice(-4096) })
  child.on('error', error => { errors += error.message })
  child.on('message', ({ id, result, error }) => pending.get(id)?.(error, result))
  // Node 20 on Windows can omit "close" after an explicit IPC disconnect.
  const closed = new Promise(resolve => {
    function finish(code, signal) {
      const error = Error(name + ' завершён (' + (signal ?? code) + '). ' + errors)
      for (const complete of pending.values()) complete(error)
      resolve({ code, signal })
    }
    child.once('exit', finish)
    child.once('error', () => { if (!child.pid) finish(null, 'spawn') })
  })

  function call(op, data, ms = 30000) {
    return new Promise((resolve, reject) => {
      if (!child.connected) return reject(Error(name + ' отключён. ' + errors))
      const id = ++serial
      function complete(error, result) {
        clearTimeout(timer)
        pending.delete(id)
        if (error) reject(Object.assign(Error(error.message), error))
        else resolve(result)
      }
      const timer = setTimeout(() => complete(Error(name + ' не ответил на ' + op + '. ' + errors)), ms)
      pending.set(id, complete)
      child.send({ id, op, data }, error => { if (error) complete(error) })
    })
  }

  async function stop() {
    const guard = setTimeout(() => child.kill(), 5000)
    try {
      if (child.connected) await call('close', null, 3000).catch(() => {})
      if (child.connected) child.disconnect()
      const exit = await closed
      return { name, interrupted, errors, ...exit }
    } finally { clearTimeout(guard) }
  }
  return {
    cwd, pid: child.pid, call, stop,
    async abort() {
      interrupted = true
      assert.ok(child.kill(), 'Не удалось прервать тестового получателя')
      await closed
    },
    exchange: (sessionId, op, payload) => call('exchange', { sessionId, op, payload }),
    async act(body) {
      const result = await call('dispatch', body)
      assert.ok(result.ok, name + ' · ' + body.kind + ' · ' + result.code + ' ' + result.message)
    },
    async until(check, label, op = 'status') {
      const limit = Date.now() + 15000
      do {
        const info = await call(op)
        if (check(info)) return info
        await delay(15)
      } while (Date.now() < limit)
      assert.fail(name + ' · ' + label)
    },
  }
}

async function room(t) {
  const parent = realpathSync.native(tmpdir())
  const root = mkdtempSync(join(parent, 'np-handover-'))
  const peers = []
  t.after(async () => {
    const exits = await Promise.all(peers.map(p => p.stop()))
    assert.equal(dirname(root), parent)
    assert.ok(basename(root).startsWith('np-handover-'))
    assert.ok(!lstatSync(root).isSymbolicLink())
    assert.equal(realpathSync.native(root), root)
    rmSync(root, { force: true, recursive: true, maxRetries: 3 })
    for (const { name, interrupted, errors, code } of exits) {
      if (!interrupted) assert.equal(code, 0, name + ' · ' + errors)
    }
  })
  for (const role of ['owner', 'recipient', 'player']) peers.push(peer(root, role))
  const [owner, next, player] = peers
  assert.equal(new Set(peers.map(p => p.pid)).size, 3)
  const password = randomUUID()
  const { endpoint, view } = await owner.call('host', { name: 'Катя', password, seed })
  assert.equal(endpoint.host, '127.0.0.1')
  const invite = { ...endpoint, password }
  const [guest, hero] = await Promise.all([
    next.call('join', { ...invite, name: 'Борис', observe: true }),
    player.call('join', { ...invite, name: 'Алла' }),
  ])
  const { extras } = await owner.call('status')
  assert.deepEqual(new Set(extras.hosts), new Set([guest.me, hero.me]))
  const host = { host: '127.0.0.1', port: 0, password: randomUUID(), name: 'Борис' }
  async function offer(sessionId) {
    const { id } = await owner.exchange(sessionId, 'move.offer', { to: guest.me })
    await next.until(s => s.extras?.move?.id === id, 'нет предложения')
    return id
  }
  return { owner, next, player, invite, host, offer, guestId: guest.me, playerId: hero.me, sid: view.sessionId }
}

function checkWire(wire, bytes) {
  assert.equal(wire.version, 'TLSv1.3')
  assert.equal(wire.textMedia, false)
  assert.ok(bytes.length > chunk)
  assert.deepEqual(wire.sizes, Array.from({ length: Math.ceil(bytes.length / chunk) },
    (_, i) => Math.min(chunk, bytes.length - i * chunk)))
  assert.equal(wire.checksum, digest(bytes))
}

function checkpoint(peer, id, phase, expected) {
  assert.match(id, /^[a-f0-9-]{36}$/)
  const path = join(peer.cwd, 'transfers', (phase === 'committed' ? 'out-' : 'in-') + id)
  const read = name => readFileSync(join(path, name))
  const marker = JSON.parse(read(phase + '.json'))
  assert.equal(marker.id, id)
  for (const [kind, file] of [['project', 'project.npprj'], ['save', 'game.npsave']]) {
    const bytes = read(file)
    assert.equal(bytes.compare(expected[kind]), 0, file)
    assert.deepEqual(marker[kind], { size: bytes.length, checksum: digest(bytes) })
  }
  return marker
}

const assign = (actor, player) => ({ kind: 'assign', actor, player })
const inspect = { kind: 'action', action: 'Осмотреть', actor: 'ira' }
const roll = actor => ({ kind: 'action', actor, action: 'Жребий' })

async function grant(owner, sessionId, to, kind, options = {}) {
  const { keys, persistent = false } = options
  const preview = await owner.exchange(sessionId, 'copy.preview', { to, kind, ...(keys && { keys }) })
  const { id } = await owner.exchange(sessionId, 'copy.grant', { id: preview.id, persistent })
  return { id, preview }
}

const homeMoves = playerId => [
  { kind: 'set', actor: 'ira', field: 'урон', value: 3 },
  assign('ira', playerId),
  { kind: 'mode', mode: 'Fight' },
  roll('ira'),
  { kind: 'endTurn', actor: 'ira' },
]

async function startTrip({ owner, next, player, playerId }) {
  for (const body of homeMoves(playerId)) await owner.act(body)
  const { view, excursion } = await owner.call('trip')
  const [site] = excursion.sites
  await player.until(s => s.view?.sessionId === view.sessionId && s.view.entities.ira?.controlled, 'нет Иры')
  await player.act({ kind: 'route', action: 'Идти', actor: 'ira', args: { x: site.x, y: site.y } })
  await player.act(inspect)
  const live = await owner.call('status')
  assert.equal(live.view.entities.ira.fields.осмотры, 1)
  assert.equal(live.extras.changes.count, 2)
  const synced = await next.until(s => s.view?.sessionId === view.sessionId &&
    s.view.revision === live.view.revision && s.pictures.clearing, 'нет общей карты вылазки')
  assert.equal(synced.extras.changes, undefined)
  assert.equal(synced.excursion, undefined)
  return live
}

test('PK-23 · три процесса TLS, передача вылазки, подтверждение прав и продолжение боя', { timeout }, async t => {
  const game = await room(t)
  const { owner, next, player, offer, invite, host } = game
  const live = await startTrip(game)
  const { sessionId, revision } = live.view
  const before = await owner.call('snapshot')
  const source = decodeProject(before.project), basis = buildProject(source)
  const state = decodeSave(before.save, basis)
  assert.equal(state.turns.current, 'lev')
  assert.equal(state.excursion.state.revision, revision)
  const prior = await grant(owner, sessionId, game.playerId, 'save', { persistent: true })
  await player.until(s => s.extras?.copies.offers.some(o => o.id === prior.id), 'старое разрешение не выдано')
  const id = await offer(sessionId)
  const publicView = await player.until(s => s.extras?.move?.phase === 'offered', 'нет уведомления')
  assert.deepEqual(Object.keys(publicView.extras.move).sort(), ['message', 'phase'])
  await next.call('watch', { op: 'move' })
  assert.deepEqual(await next.exchange(sessionId, 'move.receive', { id, host }), { ok: true })
  const wire = await next.call('wire')
  checkWire(wire, Buffer.concat([before.project, before.save]))
  const original = checkpoint(owner, id, 'committed', before)
  assert.equal(original.buildId, basis.id)
  assert.equal(original.revision, revision)
  assert.deepEqual(checkpoint(next, id, 'received', before), original)
  const old = await owner.until(s => s.connection === 'offline', 'исходный стол не закрыт')
  assert.equal(old.view, null)
  assert.equal(old.endpoint, null)
  await assert.rejects(owner.call('snapshot'))
  const ended = await player.until(s => s.connection === 'offline', 'игрок не отключён')
  assert.match(ended.message, /нового приглашения/)
  const fresh = await next.call('status')
  assert.equal(fresh.connection, 'host')
  assert.equal(fresh.me, fresh.hostId)
  assert.equal(fresh.me, fresh.gmId)
  assert.equal(fresh.members.length, 1)
  assert.notEqual(fresh.view.sessionId, sessionId)
  assert.equal(fresh.view.revision, revision)
  assert.deepEqual(fresh.excursion, live.excursion)
  assert.deepEqual(fresh.view.map, live.view.map)
  assert.deepEqual(fresh.pictures, live.pictures)
  assert.deepEqual(fresh.extras.changes, live.extras.changes)
  const current = await next.call('snapshot')
  assert.equal(current.project.compare(before.project), 0)
  const restored = decodeSave(current.save, basis)
  assert.deepEqual(restored, { ...state, pending: ['ira'],
    excursion: { ...state.excursion, state: { ...state.excursion.state, pending: ['ira'] } } })

  await assert.rejects(player.call('join', { ...invite, name: 'Алла' }))
  const address = { ...fresh.endpoint, name: 'Алла' }
  await assert.rejects(player.call('join', { ...address, password: invite.password }), /пароль/)
  const joined = await player.call('join', { ...address, password: host.password })
  assert.notEqual(joined.me, game.playerId)
  assert.equal(joined.view.sessionId, fresh.view.sessionId)
  assert.equal(joined.pictures.clearing.sha256, live.pictures.clearing.sha256)
  assert.deepEqual(joined.extras.copies.offers, [])
  await assert.rejects(player.exchange(joined.view.sessionId, 'copy.receive', { id: prior.id }), /недоступны/)
  assert.equal((await player.call('dispatch', inspect)).code, 'CONTROL')
  assert.equal((await next.call('dispatch', { ...inspect, sessionId, revision })).code, 'SESSION')
  await next.act(assign('ira', joined.me))
  await player.until(s => s.view.entities.ira?.controlled, 'нет управления в вылазке')
  await player.act(inspect)
  const resumed = await next.call('status')
  assert.equal(resumed.view.revision, revision + 2)
  assert.equal(resumed.view.entities.ira.fields.осмотры, 2)
  await next.act({ kind: 'returnTrip' })
  const home = await next.call('status')
  assert.equal(home.view.turns.current, 'lev')
  assert.equal(home.view.entities.ira.fields.урон, 3)
  assert.deepEqual(home.view.pending, ['ira'])
  assert.notEqual(home.view.sessionId, game.sid)
  assert.equal(home.view.revision, state.revision)
  const returned = await owner.call('join', { ...fresh.endpoint, name: 'Катя', password: host.password })
  assert.equal(returned.view.role, 'player')
  assert.notEqual(returned.me, returned.hostId)
  assert.equal(returned.extras.changes, undefined)
  assert.equal((await owner.call('dispatch', roll('lev'))).code, 'CONTROL')
  await next.act(assign('ira', joined.me))
  await next.act(assign('lev', returned.me))
  await player.until(s => s.view?.sessionId === home.view.sessionId && s.view.entities.ira?.controlled,
    'нет управления Ирой в основной партии')
  await owner.until(s => s.view.entities.lev?.controlled, 'нет управления Львом в основной партии')
  await owner.act(roll('lev'))
  const after = decodeSave((await next.call('snapshot')).save, basis)

  // Independent engine, same seed, no listener and no restore. A shared
  // loader bug (e.g. restarting the RNG) must not affect the reference.
  const reference = createSession(basis, { seed })
  function run(body, user = 'gm') {
    const { sessionId, revision } = reference.view(user)
    const result = reference.dispatch(user, { ...body, requestId: randomUUID(), sessionId, revision })
    assert.ok(result.ok, result.message)
  }
  for (const body of homeMoves(game.playerId)) run(body)
  assert.deepEqual(state.world, reference.save().world)
  run(assign('ira', joined.me))
  run(assign('lev', returned.me))
  run(roll('lev'), returned.me)
  const expected = reference.save()
  const rolls = expected.journal.at(-1).receipts[0].rolls
  assert.equal(rolls.length, 1)
  assert.deepEqual(after.journal.at(-1).receipts[0].rolls, rolls)
  for (const key of ['world', 'turns', 'assignments', 'pending', 'revision'])
    assert.deepEqual(after[key], expected[key], key)
  assert.deepEqual(after.sessionChanges, state.sessionChanges)
  assert.equal(after.excursion, undefined)
  assert.deepEqual(checkpoint(owner, id, 'committed', before), original)
  t.diagnostic('TLS · ' + wire.sizes.length + ' порций, проект ' + before.project.length +
    ' байт, сохранение ' + before.save.length + ' байт')
})

const step = { kind: 'action', actor: 'ira', action: 'Идти', args: { x: 2, y: 2 } }

async function pauseTransfer(next, sid, id, host) {
  await next.call('watch', { op: 'move', fault: 'pause' })
  const receive = next.exchange(sid, 'move.receive', { id, host }).catch(error => error)
  await next.until(w => w.sizes.length === 1, 'нет начальной порции', 'wire')
  return { receive }
}

test('PK-24 · обе отмены, затем потеря получателя после первой порции до фиксации', { timeout }, async t => {
  const { owner, next, player, offer, host, playerId, sid } = await room(t)
  await owner.act(assign('ira', playerId))
  const before = await owner.call('snapshot')
  const ready = await player.until(s => s.view.entities.ira.controlled, 'нет управления')
  for (const by of [owner, next]) {
    const id = await offer(sid)
    await assert.rejects(player.exchange(sid, 'move.cancel', { id }), /права/)
    assert.deepEqual(await by.exchange(sid, 'move.cancel', { id }), { id, cancelled: true })
    await next.until(s => s.extras?.move?.phase === 'idle', 'отмена не дошла до получателя')
    await assert.rejects(next.exchange(sid, 'move.receive', { id, host }), /недоступно/)
    assert.equal((await owner.call('snapshot')).save.compare(before.save), 0)
  }

  const id = await offer(sid)
  const { receive } = await pauseTransfer(next, sid, id, host)
  const frozen = await owner.call('status')
  assert.equal(frozen.extras.move.phase, 'sending')
  assert.ok(frozen.extras.move.sent > 0 && frozen.extras.move.sent < frozen.extras.move.size)
  assert.equal(frozen.transferring, true)
  assert.equal((await owner.call('dispatch', { kind: 'time', amount: 1 })).code, 'PAUSED')
  assert.equal((await player.call('dispatch', step)).code, 'PAUSED')
  assert.equal((await owner.call('snapshot')).save.compare(before.save), 0)
  await next.abort()
  assert.match((await receive).message, /recipient завершён/)
  const continued = await owner.until(s => s.extras?.move?.phase === 'idle' && !s.transferring,
    'после обрыва игра не разблокировалась')
  assert.equal(continued.connection, 'host')
  assert.equal(continued.view.sessionId, sid)
  assert.equal(continued.view.revision, ready.view.revision)
  assert.equal((await owner.call('snapshot')).save.compare(before.save), 0)
  assert.ok(!existsSync(join(owner.cwd, 'transfers', 'out-' + id)))
  assert.ok(!existsSync(join(next.cwd, 'transfers', 'in-' + id, 'received.json')))
  await player.act(step)
  const after = await owner.call('status')
  assert.equal(after.view.revision, ready.view.revision + 1)
  assert.deepEqual(after.view.entities.ira.position, step.args)
})

test('PK-24 · владелец в роли игрока отменяет передачу в процессе, удалённый ГМ продолжает игру',
  { timeout }, async t => {
    const { owner, next, player, offer, host, guestId, playerId } = await room(t)
    await owner.act({ kind: 'delegate', player: playerId })
    const remote = await player.until(s => s.view?.role === 'gm', 'роль не передана')
    const { sessionId } = remote.view
    const local = await owner.call('status')
    assert.equal(local.view.role, 'player')
    assert.equal(local.me, local.hostId)
    assert.equal(local.gmId, remote.me)
    await assert.rejects(player.exchange(sessionId, 'move.offer', { to: guestId }), /права/)
    const before = await owner.call('snapshot')
    const id = await offer(sessionId)
    const { receive } = await pauseTransfer(next, sessionId, id, host)
    assert.equal((await player.call('dispatch', assign('ira', guestId))).code, 'PAUSED')
    await owner.exchange(sessionId, 'move.cancel', { id })
    await next.call('resume')
    assert.equal((await receive).code, 'DISCONNECTED')
    const current = await next.until(s => s.extras?.move?.phase === 'idle', 'не пришла отмена')
    assert.match(current.extras.move.message, /нельзя отозвать/)
    assert.equal(current.connection, 'client')
    assert.equal(current.gmId, remote.me)
    assert.equal(current.view.sessionId, sessionId)
    assert.equal((await owner.call('snapshot')).save.compare(before.save), 0)
    assert.ok(!existsSync(join(owner.cwd, 'transfers', 'out-' + id)))
    assert.ok(!existsSync(join(next.cwd, 'transfers', 'in-' + id)))
    await player.act(assign('ira', guestId))
    await next.until(s => s.view.entities.ira.controlled, 'назначение после отмены не дошло')
    await next.act(step)
    const after = await player.until(s => s.view.revision === remote.view.revision + 2, 'шаг не дошёл до ГМа')
    assert.deepEqual(after.view.entities.ira.position, step.args)
  })

test('PK-24 · разрыв после фиксации до обработки квитанции оставляет два снимка и ни одного хоста',
  { timeout }, async t => {
    const { owner, next, player, offer, host, playerId, sid, invite } = await room(t)
    await owner.act(assign('ira', playerId))
    await player.until(s => s.view.entities.ira.controlled, 'нет управления')
    await player.act(step)
    const before = await owner.call('snapshot')
    const id = await offer(sid)
    await next.call('watch', { op: 'move', fault: 'lose-receipt' })
    await assert.rejects(next.exchange(sid, 'move.receive', { id, host }), error => {
      assert.equal(error.code, 'UNCERTAIN')
      assert.match(error.message, /Не запускайте/)
      return true
    })
    const wire = await next.call('wire')
    assert.ok(wire.cut)
    checkWire(wire, Buffer.concat([before.project, before.save]))
    const committed = checkpoint(owner, id, 'committed', before)
    assert.deepEqual(checkpoint(next, id, 'uncertain', before), committed)
    assert.ok(!existsSync(join(next.cwd, 'transfers', 'in-' + id, 'received.json')))
    const old = await owner.until(s => s.connection === 'offline', 'старый хост остался активен')
    assert.ok(old.phases.includes('host/committed'))
    await player.until(s => s.connection === 'offline', 'игрок не отключён')
    await assert.rejects(player.call('join', { ...invite, name: 'Алла' }))
    await assert.rejects(owner.call('dispatch', step), /откройте партию/)
    await assert.rejects(next.call('dispatch', step), /Нет связи|откройте партию/)
    for (const peer of [owner, next]) {
      const current = await peer.call('status')
      assert.equal(current.view, null)
      assert.ok(['offline', 'disconnected'].includes(current.connection))
      assert.ok(!current.transferring)
      await assert.rejects(peer.call('snapshot'))
    }
    const { phases } = await next.call('status')
    assert.ok(!phases.some(value => /^(?:host|local)\//.test(value)))
  })

function checkMedia(bytes, name, file) {
  const raw = readFileSync(new URL('../web/portraits/' + file, import.meta.url))
  const sha256 = digest(raw), path = 'assets/' + sha256 + '.png'
  const files = readZip(bytes, name)
  assert.deepEqual([...files.keys()].filter(key => key.startsWith('assets/')), [path])
  assert.equal(files.get(path).compare(raw), 0)
  assert.deepEqual(JSON.parse(files.get('index.json')).files[path], { size: raw.length, sha256 })
  const first = raw.subarray(0, 60)
  for (const [key, body] of files) {
    if (!key.endsWith('.json')) continue
    for (const text of [';base64,', first.toString('base64'), first.toString('hex'), Array.from(first).join(',')])
      assert.ok(!body.includes(text), 'Изображение закодировано текстом в ' + key)
  }
}

test('PK-42 · выдача трёх архивов через TLS, отзыв во время чтения и открытие полученной пары', { timeout }, async t => {
  const game = await room(t)
  const { owner, next, player, guestId } = game
  const live = await startTrip(game)
  const { sessionId } = live.view
  const before = await owner.call('snapshot')
  const { items } = await owner.exchange(sessionId, 'changes.list', {})
  assert.deepEqual(items.map(row => row.kind).sort(), ['library', 'parameter'])
  const keys = items.map(row => row.key)
  const files = {}
  for (const kind of ['project', 'save', 'pack']) {
    const { id, preview } = await grant(owner, sessionId, guestId, kind, kind === 'pack' ? { keys } : {})
    await next.until(s => s.extras?.copies.offers.some(o => o.id === id), 'выдача не дошла до получателя')
    await assert.rejects(player.exchange(sessionId, 'copy.receive', { id }), /недоступны/)
    await next.call('watch', { op: 'copy' })
    const { bytes, name } = await next.exchange(sessionId, 'copy.receive', { id })
    assert.ok(Buffer.isBuffer(bytes))
    assert.equal(name, preview.name)
    assert.equal(bytes.length, preview.size)
    const wire = await next.call('wire')
    checkWire(wire, bytes)
    assert.deepEqual(wire.file, { size: bytes.length, checksum: digest(bytes) })
    checkMedia(bytes, name, kind === 'project' ? 'ira.png' : 'panel.png')
    if (kind !== 'pack') assert.equal(bytes.compare(before[kind]), 0)
    files[kind] = bytes
    await assert.rejects(next.exchange(sessionId, 'copy.receive', { id }), /недоступны/)
    t.diagnostic(kind + ' · ' + bytes.length + ' байт в ' + wire.sizes.length + ' порциях')
  }

  const source = decodeProject(files.project), basis = buildProject(source)
  const stored = decodeSave(files.save, basis)
  assert.deepEqual(stored.excursion.options, live.excursion.options)
  const pack = decodePack(files.pack)
  assert.deepEqual(pack.entities, { ira: { fields: { урон: 3 } } })
  assert.deepEqual(Object.keys(pack.assets), ['clearing'])
  assert.equal(pack.generators[0].backgrounds[0].asset, 'clearing')
  assert.equal(pack.journal, undefined)
  const { upgraded } = upgradePacks(source)
  upgraded.packs.push(pack)
  const withPack = buildProject(upgraded)
  assert.equal(withPack.script.entities.ira.fields.урон, 3)
  assert.equal(withPack.generators[0].name, live.excursion.options.template.name)

  const { id } = await grant(owner, sessionId, guestId, 'save')
  await next.call('watch', { op: 'copy', fault: 'pause' })
  const receive = next.exchange(sessionId, 'copy.receive', { id }).catch(error => error)
  await next.until(w => w.sizes.length === 1, 'нет первой порции сохранения', 'wire')
  assert.ok((await owner.call('status')).extras.copies.offers.some(row => row.id === id && row.active))
  await owner.exchange(sessionId, 'copy.revoke', { id })
  await next.call('resume')
  assert.match((await receive).message, /недоступны/)
  // The automatic reader may have requested one more block before revoke.
  const partial = await next.call('wire')
  assert.ok(partial.sizes.length >= 1 && partial.sizes.length <= 2)
  assert.ok(partial.sizes.length * chunk < partial.file.size)
  await assert.rejects(next.exchange(sessionId, 'copy.receive', { id }), /недоступны/)
  const ledger = (await owner.call('status')).extras.copies
  assert.equal(ledger.offers.length, 0)
  assert.equal(ledger.history[0].result, 'revoked')
  assert.equal(ledger.history.filter(item => item.result === 'sent').length, 3)
  assert.equal((await owner.call('snapshot')).save.compare(before.save), 0)

  await owner.call('close')
  await next.until(s => s.connection === 'offline', 'получатель всё ещё в старой комнате')
  const loaded = await next.call('recover')
  assert.equal(loaded.connection, 'local')
  assert.deepEqual(loaded.excursion, live.excursion)
  assert.deepEqual(loaded.view.map, live.view.map)
  assert.deepEqual(loaded.view.pending, ['ira'])
  assert.deepEqual(loaded.extras.changes, live.extras.changes)
  await next.act(inspect)
  assert.equal((await next.call('status')).view.entities.ira.fields.осмотры, 2)
})
