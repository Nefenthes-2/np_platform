import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { hostTransfer, receiveTransfer } from '../desktop/host-transfer.js'
import { excursion, restoreExcursion } from '../desktop/excursion.js'
import { createSessionChanges } from '../desktop/session-changes.js'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave, limits } from '../packages/project/index.js'

const chunk = 48 * 1024
const digest = data => createHash('sha256').update(data).digest('hex')
const pair = () => ({ project: randomBytes(chunk + 37), save: randomBytes(chunk - 1) })
const inbox = (root, id) => join(root, 'transfers', 'in-' + id)
const outbox = (root, id) => join(root, 'transfers', 'out-' + id)
const listing = root => fs.existsSync(join(root, 'transfers')) ? fs.readdirSync(join(root, 'transfers')) : []
const read = (dir, name) => fs.readFileSync(join(dir, name))
const marker = (dir, phase) => JSON.parse(read(dir, phase + '.json'))

function folder(t) {
  const parent = fs.realpathSync.native(tmpdir())
  const path = fs.mkdtempSync(join(parent, 'np-host-transfer-'))
  t.after(() => {
    assert.equal(dirname(resolve(path)), parent)
    assert.ok(basename(path).startsWith('np-host-transfer-'))
    assert.ok(!fs.lstatSync(path).isSymbolicLink())
    fs.rmSync(path, { recursive: true, force: true, maxRetries: 3 })
  })
  return path
}

function room(t, extra = {}) {
  const old = folder(t), next = folder(t)
  const state = { sessionId: 'old-session', hostId: 'owner', gmId: 'guide', revision: 3,
    buildId: 'a'.repeat(64), title: 'Вылазка', version: '1.2.3', stamp: 'secret-stamp' }
  const seats = ['owner', 'guide', 'next', 'guest'].map((id, i) => ({
    id, name: ['Катя', 'Егор', 'Борис', 'Ира'][i], host: i === 0, gm: i === 1, canHost: i !== 3,
  }))
  const bytes = pair(), events = [], commits = []
  const desk = hostTransfer({
    root: old, people: () => seats, snapshot: () => state,
    capture() { events.push('capture'); return bytes },
    async flush() { events.push('flush') },
    notify() { events.push(desk.status('owner').phase) },
    committed() {
      const { id } = desk.status('owner')
      commits.push({ frozen: desk.frozen(), record: marker(outbox(old, id), 'committed') })
    },
    ...extra,
  })
  t.after(() => desk.dispose())
  const owner = (op, data) => desk.command('owner', op, data)
  const send = (op, data) => desk.command('next', op, data)
  const offer = (to = 'next') => owner('offer', { to })
  async function begin() {
    const { id } = await offer()
    const { token } = await send('accept', { id })
    return { id, token }
  }
  const receive = (id, opts) => receiveTransfer({ root: next, id, exchange: send, verify: () => true, ...opts })
  return { ...desk, old, next, state, seats, bytes, events, commits, owner, send, offer, begin, receive }
}

function sendTo(session, body) {
  const { sessionId, revision } = session.view('gm')
  const command = { sessionId, revision, requestId: randomUUID(), ...body }
  const result = session.dispatch('gm', command)
  assert.ok(result.ok, result.message)
  return { command, result }
}

function campaign() {
  const source = JSON.parse(fs.readFileSync(new URL('../examples/crossing.json', import.meta.url), 'utf8'))
  source.campaign.ui.parameters = [{ id: 'ira', field: 'урон' }]
  source.rules.types.Путник.fields.жребий = 0
  source.rules.types.Путник.actions.Жребий = { do: ["self.жребий = roll('1d20')"] }
  source.campaign.scene.modes.Fight.actions.push('Жребий')
  const build = buildProject(source), session = createSession(build, { seed: 414 })
  const changes = createSessionChanges(build)
  const edit = sendTo(session, { kind: 'set', actor: 'ira', field: 'урон', value: 3 })
  assert.ok(changes.record({ user: 'gm', author: 'Егор', ...edit }))
  sendTo(session, { kind: 'assign', actor: 'ira', player: 'guest' })
  sendTo(session, { kind: 'mode', mode: 'Fight' })
  sendTo(session, { kind: 'endTurn', actor: 'ira' })
  const options = { grid: 'square', biome: 'ruins', size: 'small', seed: 'Поворот', density: 62,
    fog: false, actors: ['ira', 'lev'] }
  const trip = excursion({ build, session }, options)
  const { x, y } = trip.details.sites[0]
  sendTo(trip.session, { kind: 'route', action: 'Идти', actor: 'ira', args: { x, y } })
  sendTo(trip.session, { kind: 'action', action: 'Осмотреть', actor: 'ira' })
  const view = trip.session.view('gm')
  const capture = () => ({
    project: encodeProject(source),
    save: encodeSave(build, { ...session.save(), sessionChanges: changes.save(),
      excursion: { version: 1, options, state: trip.session.save() } }),
  })
  return { build, session, trip, view, changes, capture }
}

function recover({ project, save }) {
  const build = buildProject(decodeProject(project, 'transfer.npprj'))
  const { excursion: side, sessionChanges, ...base } = decodeSave(save, build)
  const session = createSession(build, { state: base })
  return { session, trip: restoreExcursion({ build, session }, side), changes: createSessionChanges(build, sessionChanges) }
}

test('PK-23 · вылазка, очередь боя, закрытая правка и следующий бросок. Назначения требуют подтверждения', async t => {
  const game = campaign(), original = game.capture()
  const r = room(t, { capture: game.capture })
  const { sessionId, revision } = game.view
  Object.assign(r.state, { sessionId, revision, buildId: game.build.id, title: game.build.name, version: game.build.version })
  const { id } = await r.offer(), phases = []
  const old = outbox(r.old, id), next = inbox(r.next, id)
  let isolated, during, authorized
  const exact = await r.receive(id, {
    verify(data) {
      isolated = recover(data)
      during = [r.frozen(), r.commits.length, marker(old, 'prepared'), marker(next, 'prepared')]
    },
    async exchange(op, data) {
      if (op === 'commit') authorized = [r.frozen(), marker(next, 'uncertain')]
      return r.send(op, data)
    },
    progress: event => phases.push(event.phase),
  })
  assert.deepEqual(exact, original)
  assert.equal(r.commits.length, 1)
  const [{ frozen, record }] = r.commits
  assert.equal(frozen, true)
  assert.deepEqual(during, [true, 0, record, record])
  assert.deepEqual(authorized, [true, record])
  assert.deepEqual(record, { format: 1, id, revision, buildId: game.build.id,
    project: { size: exact.project.length, checksum: digest(exact.project) },
    save: { size: exact.save.length, checksum: digest(exact.save) } })
  assert.deepEqual(marker(next, 'received'), record)
  assert.equal(phases[0], 'preparing')
  assert.deepEqual(phases.slice(-3), ['verifying', 'committing', 'committed'])
  for (const dir of [old, next]) {
    assert.equal(fs.readdirSync(dir).length, 3)
    assert.deepEqual(read(dir, 'project.npprj'), exact.project)
    assert.deepEqual(read(dir, 'game.npsave'), exact.save)
  }
  const restored = recover(exact)
  assert.notEqual(restored.trip.session.view('gm').sessionId, sessionId)
  assert.notEqual(restored.session.view('gm').sessionId, game.session.view('gm').sessionId)
  assert.deepEqual(restored.changes.save(), game.changes.save())
  assert.equal(restored.session.view('gm').turns.current, 'lev')
  assert.deepEqual(restored.trip.details, game.trip.details)
  assert.deepEqual(restored.trip.session.save(), isolated.trip.session.save())
  for (const [a, b] of [[game.session, restored.session], [game.trip.session, restored.trip.session]]) {
    assert.deepEqual(b.save(), { ...a.save(), pending: ['ira'] })
    assert.equal(b.view('guest').entities.ira?.controlled ?? false, false)
    assert.equal(b.dispatch('gm', { kind: 'time', amount: 1, sessionId: a.view('gm').sessionId,
      revision: a.view('gm').revision, requestId: randomUUID() }).code, 'SESSION')
  }
  assert.deepEqual(game.capture(), original)
  const roll = session => sendTo(session, { kind: 'action', actor: 'lev', action: 'Жребий' })
    .result.view.journal.at(-1).receipts[0].rolls
  // Independent reference loaded in memory, never submit a move to the fenced room.
  const expected = roll(isolated.session)
  assert.equal(expected.length, 1)
  assert.deepEqual(roll(restored.session), expected)
  assert.deepEqual(game.capture(), original)
})

test('Хост в роли игрока и удалённый ГМ. Закрытая часть адресна, предложение не замораживает игру', async t => {
  const r = room(t)
  assert.deepEqual(r.status('owner'), { phase: 'idle' })
  for (const user of ['gm', 'next', 'guide', 'unknown'])
    await assert.rejects(r.command(user, 'offer', { to: 'next' }), { code: 'FORBIDDEN' })
  for (const to of ['owner', 'guest', 'unknown'])
    await assert.rejects(r.offer(to), { code: 'UNAVAILABLE' })
  await assert.rejects(r.owner('offer', { to: 'next', hostId: 'owner' }), { code: 'INVALID' })
  const { id } = await r.offer()
  const details = r.status('next')
  assert.equal(details.phase, 'offered')
  assert.equal(details.id, id)
  assert.deepEqual(r.status('owner'), details)
  assert.deepEqual([details.from, details.to, details.fromName, details.toName], ['owner', 'next', 'Катя', 'Борис'])
  assert.match(details.warning, /скрытый мир.*Session Pack.*отозвать/)
  assert.equal(details.revision, 3)
  assert.equal(r.frozen(), false)
  assert.deepEqual(r.events, ['offered'])
  await assert.rejects(r.offer('guide'), { code: 'BUSY' })
  for (const user of ['guide', 'guest', 'unknown']) {
    assert.deepEqual(r.status(user), { phase: 'offered', message: details.message })
    for (const op of ['accept', 'cancel', 'chunk', 'commit'])
      await assert.rejects(r.command(user, op, { id }), { code: 'FORBIDDEN' })
  }
  await assert.rejects(r.owner('accept', { id }), { code: 'FORBIDDEN' })
  await assert.rejects(r.send('accept', { id, to: 'guest' }), { code: 'INVALID' })
  await assert.rejects(r.send('accept', { id: randomUUID() }), { code: 'STALE' })
  details.to = 'guide'
  assert.equal(r.status('owner').to, 'next')
  await r.send('cancel', { id })
  await assert.rejects(r.send('accept', { id }), { code: 'STALE' })
  const replacement = await r.offer('guide')
  assert.notEqual(id, replacement.id)
  await assert.rejects(r.owner('cancel', { id }), { code: 'STALE' })
  await r.owner('cancel', replacement)
  assert.deepEqual(listing(r.old), [])
})

test('Двоичные порции по 48 КиБ. Одноразовый поток, чужое место, неверный порядок и подмена квитанции', async t => {
  const r = room(t), expected = Buffer.concat([r.bytes.project, r.bytes.save])
  const key = await r.begin()
  assert.ok(r.frozen())
  assert.deepEqual(r.events.slice(0, 5), ['offered', 'preparing', 'flush', 'capture', 'sending'])
  r.disconnect('guest')
  assert.equal(r.status('next').phase, 'sending')
  await assert.rejects(r.send('accept', { id: key.id }), { code: 'STALE' })
  const get = offset => r.send('chunk', { ...key, offset })
  await assert.rejects(get(1), { code: 'ORDER' })
  await assert.rejects(r.command('guide', 'chunk', { ...key, offset: 0 }), { code: 'FORBIDDEN' })
  await assert.rejects(r.send('chunk', { ...key, token: '0'.repeat(64), offset: 0 }), { code: 'STALE' })
  await assert.rejects(r.send('chunk', { ...key, offset: 0, size: 70000 }), { code: 'INVALID' })
  await assert.rejects(r.send('commit', { ...key, receipt: digest(expected) }), { code: 'ORDER' })
  r.bytes.project.fill(0)
  r.bytes.save.fill(0)
  for (let offset = 0; offset < expected.length; offset += chunk) {
    const part = await get(offset)
    assert.ok(Buffer.isBuffer(part.data))
    assert.equal(part.data.buffer.byteLength, part.data.byteLength)
    assert.deepEqual(part.data, expected.subarray(offset, offset + chunk))
    assert.equal(part.done, offset + chunk >= expected.length)
    part.data.fill(0)
    await assert.rejects(get(offset), { code: 'ORDER' })
  }
  await assert.rejects(get(expected.length), { code: 'ORDER' })
  await assert.rejects(r.send('commit', { ...key, receipt: digest(expected) }), { code: 'DAMAGED' })
  for (const user of ['owner', 'next', 'guide', 'guest']) {
    const info = r.status(user)
    assert.ok(!JSON.stringify(info).includes(key.token))
    assert.doesNotMatch(JSON.stringify(info), /secret-stamp|old-session|checksum|[a-z]:\\/iu)
    if (user === 'owner' || user === 'next') assert.equal(info.sent, expected.length)
    else assert.deepEqual(Object.keys(info).sort(), ['message', 'phase'])
  }
  await r.owner('cancel', { id: key.id })
  assert.match(r.status('owner').message, /нельзя отозвать/)
  assert.equal(r.frozen(), false)
  assert.deepEqual(listing(r.old), [])
})

test('Срезы Uint8Array, точная граница файлов и последний байт. Приём, уведомление и проба не меняют комплект', async t => {
  for (const [p, s] of [[1, 1], [1, chunk - 1], [chunk, chunk], [chunk - 1, 2], [chunk + 1, 2 * chunk]]) {
    const r = room(t, { notify() { throw Error('Закрыта вкладка') } })
    r.bytes.project = randomBytes(p)
    r.bytes.save = randomBytes(s)
    const { id } = await r.offer()
    const offsets = [], seen = []
    const result = await r.receive(id, {
      async exchange(op, data) {
        const reply = await r.send(op, data)
        if (op !== 'chunk') return reply
        offsets.push(data.offset)
        const bytes = new Uint8Array(reply.data.length + 20)
        bytes.set(reply.data, 5)
        return { ...reply, data: bytes.subarray(5, bytes.length - 15) }
      },
      verify({ project, save }) { project.fill(0); save.fill(0) },
      progress(event) { seen.push(event); throw Error('Нет окна') },
    })
    assert.deepEqual(result, r.bytes)
    assert.deepEqual(offsets, Array.from({ length: Math.ceil((p + s) / chunk) }, (_, i) => i * chunk))
    assert.deepEqual(seen.at(-1), { id, phase: 'committed', size: p + s, received: p + s })
    assert.equal(r.commits.length, 1)
  }
})

test('PK-24 · во время flush блокировка синхронна. Разрыв прерывает ожидание, поздний результат безопасен', async t => {
  let release
  const pending = new Promise(resolve => { release = resolve })
  const r = room(t, { flush: () => pending })
  const first = await r.offer()
  const accepted = r.send('accept', first)
  assert.equal(r.frozen(), true)
  assert.equal(r.status('owner').phase, 'preparing')
  await assert.rejects(r.send('accept', first), { code: 'STALE' })
  await assert.rejects(r.offer(), { code: 'BUSY' })
  r.disconnect('next')
  await assert.rejects(accepted, { code: 'STALE' })
  assert.ok(!r.frozen())
  const other = await r.offer()
  release()
  await wait(1)
  assert.ok(!r.events.includes('capture'))
  assert.equal(r.status('owner').id, other.id)
  const starting = r.send('accept', other)
  r.clear()
  await assert.rejects(starting, { code: 'STALE' })
  assert.deepEqual(listing(r.old), [])
  assert.equal(r.commits.length, 0)
})

test('Каждое предложение привязано к столу, правам, участнику и точной редакции, в том числе без хода', async t => {
  const r = room(t)
  for (const [field, next] of Object.entries({ sessionId: 'other', revision: 4, title: 'Иная карта',
    buildId: 'f'.repeat(64), version: '2', hostId: 'guide', gmId: 'owner', stamp: 'changed-library' })) {
    const old = r.state[field]
    const offer = await r.offer()
    r.state[field] = next
    await assert.rejects(r.send('accept', offer), { code: 'STALE' })
    r.state[field] = old
    assert.ok(!r.frozen())
  }
  assert.ok(!r.events.includes('capture'))
  for (const change of [
    () => { r.state.stamp += '!' },
    () => { r.state.revision++ },
    () => { r.seats[2].name = 'Другой' },
    () => { r.seats[2].canHost = false },
    () => { r.seats[2].host = true },
    () => { r.seats.push({ ...r.seats[0] }) },
    () => { r.seats.splice(2, 1) },
    () => { r.disconnect('next') },
    () => { r.disconnect('owner') },
    () => { r.disconnect('guide') },
    () => { r.clear() },
  ]) {
    const seats = structuredClone(r.seats)
    const key = await r.begin()
    await r.send('chunk', { ...key, offset: 0 })
    change()
    await assert.rejects(r.send('chunk', { ...key, offset: chunk }), { code: 'STALE' })
    assert.ok(!r.frozen())
    r.seats.splice(0, r.seats.length, ...seats)
    assert.deepEqual(listing(r.old), [])
  }
  assert.equal(r.commits.length, 0)
})

test('Изменение роли внутри flush и изменение ревизии в capture прерывают подготовку', async t => {
  const r = room(t, { async flush() {
    r.state.gmId = 'owner'
    r.seats[0].gm = true
    r.seats[1].gm = false
  } })
  await assert.rejects(r.begin(), { code: 'STALE' })
  assert.equal(r.events.includes('capture'), false)
  assert.equal(r.frozen(), false)
  const b = room(t, { capture() { b.state.revision++; return b.bytes } })
  await assert.rejects(b.begin(), { code: 'STALE' })
  assert.equal(b.frozen(), false)
  assert.deepEqual(listing(b.old), [])
})

test('Отказ текущей записи или сборки не отдаёт файлов и не раскрывает путей из исключений', async t => {
  const failure = () => { throw Error('C:/private/NP/token') }
  for (const [options, code] of [
    [{ flush: async () => failure() }, 'FLUSH'], [{ flush: () => false }, 'FLUSH'],
    [{ capture: failure }, 'FAILED'], [{ capture: () => ({}) }, 'DAMAGED'],
    [{ capture: () => ({ save: Buffer.alloc(0), project: Buffer.alloc(1) }) }, 'LIMIT'],
    [{ capture: () => ({ save: Buffer.alloc(limits.fileBytes + 1), project: Buffer.alloc(1) }) }, 'LIMIT'],
  ]) {
    const r = room(t, options)
    await assert.rejects(r.begin(), e => {
      assert.equal(e.code, code)
      assert.equal(e.stack, undefined)
      assert.doesNotMatch(e.message, /private|token/)
      return true
    })
    assert.equal(r.frozen(), false)
    assert.deepEqual(listing(r.old), [])
  }
})

test('Тайм-аут ожидания и dispose прерывают неподтверждённую передачу', async t => {
  const r = room(t, { timeoutMs: 40, flush: () => new Promise(() => {}) })
  const offer = await r.offer()
  await wait(80)
  await assert.rejects(r.send('accept', offer), { code: 'STALE' })
  assert.match(r.status('owner').message, /истекло/)
  const work = assert.rejects(r.begin(), { code: 'STALE' })
  await wait(90)
  await work
  assert.ok(!r.frozen())
  const b = room(t)
  const key = await b.begin()
  b.dispose()
  assert.equal(b.frozen(), false)
  await assert.rejects(b.send('chunk', { ...key, offset: 0 }), { code: 'UNAVAILABLE' })
  assert.deepEqual(listing(b.old), [])
})

test('Приёмник отвергает подмену заголовка, позиции, длины, двоичных данных и обеих сумм до проверки игры', async t => {
  const r = room(t)
  for (const [at, modify] of [
    ['accept', x => { x.format++ }], ['accept', x => { x.id = randomUUID() }],
    ['accept', x => { x.token = null }], ['accept', x => { x.save.size = -1 }],
    ['accept', x => { x.project.size = limits.fileBytes + 1 }],
    ['accept', x => { x.project.checksum = 'a'.repeat(64) }],
    ['accept', x => { x.save.checksum = 'b'.repeat(64) }],
    ['chunk', x => { x.id = randomUUID() }], ['chunk', x => { x.offset++ }],
    ['chunk', x => { x.data = x.data.subarray(1) }], ['chunk', x => { x.done = true }],
    ['chunk', x => { x.data = 'строковые данные недопустимы' }],
    ['chunk', x => { x.data[0] ^= 0xff }],
  ]) {
    const { id } = await r.offer()
    const requests = []
    await assert.rejects(r.receive(id, {
      async exchange(op, data) {
        requests.push(op)
        const reply = await r.send(op, data)
        if (op === at) modify(reply)
        return reply
      },
      verify() { requests.push('verify') },
    }), { code: 'DAMAGED' })
    assert.equal(requests.at(-1), 'cancel')
    assert.ok(!requests.includes('verify') && !requests.includes('commit'))
    assert.equal(r.frozen(), false)
    assert.deepEqual(listing(r.old), [])
    assert.deepEqual(listing(r.next), [])
  }
})

test('PK-24 · отмена владельцем, обрыв на середине потока, отказ пробного запуска и несовместимая сборка', async t => {
  const r = room(t)
  const other = campaign().capture()
  for (const [reason, code] of [['owner', 'STALE'], ['disconnect', 'DISCONNECTED'],
    ['failed', 'VERIFY'], ['refused', 'VERIFY'], ['mismatch', 'VERIFY']]) {
    if (reason === 'mismatch') {
      const source = decodeProject(other.project)
      source.version = '1.2.3'
      r.bytes.project = encodeProject(source)
      r.bytes.save = other.save
    }
    const { id } = await r.offer()
    const ops = []
    await assert.rejects(r.receive(id, {
      async exchange(op, data) {
        ops.push(op)
        const answer = await r.send(op, data)
        if (op === 'chunk' && reason === 'owner') await r.owner('cancel', { id })
        if (op === 'chunk' && reason === 'disconnect') {
          r.disconnect('next')
          throw Error('C:/private/room')
        }
        return answer
      },
      async verify(data) {
        if (reason === 'mismatch') return recover(data)
        if (reason === 'failed') throw Error('C:/private/room')
        return false
      },
    }), e => e.code === code && !e.message.includes('private'))
    assert.equal(ops.at(-1), 'cancel')
    assert.ok(!ops.includes('commit'))
    assert.equal(r.frozen(), false)
    assert.equal(r.commits.length, 0)
    assert.deepEqual(listing(r.old), [])
    assert.deepEqual(listing(r.next), [])
  }
})

test('PK-24 · до публикации маркера можно отменить даже уже начатую последнюю сверку', async t => {
  for (const reason of ['owner', 'disconnect', 'stamp']) {
    const r = room(t)
    const { id } = await r.offer()
    let response
    await assert.rejects(r.receive(id, {
      async exchange(op, data) {
        const reply = r.send(op, data)
        if (op === 'commit') {
          if (reason === 'owner') await r.owner('cancel', { id })
          if (reason === 'disconnect') r.disconnect('next')
          if (reason === 'stamp') r.state.stamp += '!'
          response = await reply
        }
        return reply
      },
    }), { code: 'STALE' })
    assert.equal(response.committed, false)
    assert.equal(r.frozen(), false)
    assert.deepEqual(listing(r.old), [])
    assert.deepEqual(listing(r.next), [])
    assert.equal(r.commits.length, 0)
    const fresh = await r.offer()
    assert.notEqual(fresh.id, id)
  }
})

test('PK-24 · одно подтверждение при двух commit, ни разрыв, ни смена роли не разблокируют старый стол', async t => {
  const r = room(t)
  const { id } = await r.offer()
  let duplicate, request
  await r.receive(id, {
    async exchange(op, data) {
      const response = r.send(op, data)
      if (op === 'commit') {
        request = data
        duplicate = await r.send(op, data).catch(e => e.code)
      }
      return response
    },
  })
  assert.equal(duplicate, 'STALE')
  assert.equal(r.commits.length, 1)
  assert.equal(r.status('owner').phase, 'committed')
  r.disconnect('next')
  r.clear()
  r.state.sessionId = 'changed'
  assert.equal(r.frozen(), true)
  for (const [op, data] of [['accept', { id }], ['cancel', { id }], ['commit', request]])
    await assert.rejects(r.send(op, data), { code: 'COMMITTED' })
  await assert.rejects(r.offer(), { code: 'COMMITTED' })
  r.dispose()
  assert.equal(r.frozen(), true)
  assert.equal(r.commits.length, 1)
  assert.deepEqual(read(outbox(r.old, id), 'game.npsave'), r.bytes.save)
})

test('PK-24 · потерянный ответ, неверная квитанция или исключение после фиксации сохраняют неопределённость', async t => {
  for (const reason of ['lost', 'wrong', 'callback']) {
    let count = 0
    const r = room(t, { committed() {
      count++
      if (reason === 'callback') throw Error('C:/private/connection')
    } })
    const { id } = await r.offer()
    const ops = [], progress = []
    await assert.rejects(r.receive(id, {
      async exchange(op, data) {
        ops.push(op)
        const reply = await r.send(op, data)
        if (op === 'commit') {
          r.disconnect('next')
          if (reason === 'lost') throw Error('C:/private/lost')
          reply.receipt = '0'.repeat(64)
        }
        return reply
      },
      progress: e => progress.push(e.phase),
    }), e => e.code === 'UNCERTAIN' && /Не запускайте/.test(e.message) && !/private/.test(e.message))
    assert.equal(ops.at(-1), 'commit')
    assert.equal(progress.at(-1), 'uncertain')
    assert.ok(!progress.includes('committed'))
    assert.equal(count, 1)
    assert.equal(r.frozen(), true)
    const old = outbox(r.old, id), next = inbox(r.next, id)
    assert.deepEqual(marker(old, 'committed'), marker(next, 'uncertain'))
    assert.deepEqual(read(next, 'game.npsave'), r.bytes.save)
    assert.deepEqual(read(old, 'project.npprj'), r.bytes.project)
    assert.equal(fs.existsSync(join(next, 'received.json')), false)
    let again = 0
    await assert.rejects(r.receive(id, { exchange() { again++ } }), { code: 'STORAGE' })
    assert.equal(again, 0)
    r.clear()
    r.dispose()
    assert.equal(r.frozen(), true)
    assert.deepEqual(marker(old, 'committed'), marker(next, 'uncertain'))
  }
})

test('Нужны отдельная доверенная папка и корректный ID. Конфликт имён и подложный каталог не затираются', async t => {
  for (const root of [undefined, '../tmp', join(folder(t), 'absent')]) {
    const r = room(t, { root })
    assert.equal(r.status('owner').available, false)
    await assert.rejects(r.offer(), { code: 'UNAVAILABLE' })
    assert.equal(r.frozen(), false)
    await assert.rejects(r.receive(randomUUID(), { root }), { code: 'UNAVAILABLE' })
  }
  const r = room(t)
  for (const id of ['../foo', 'C:/private', 'con', randomUUID() + '/data', {}, null])
    await assert.rejects(r.receive(id), { code: 'INVALID' })
  assert.deepEqual(fs.readdirSync(r.next), [])
  const { id } = await r.offer()
  fs.mkdirSync(join(r.old, 'transfers'))
  fs.mkdirSync(outbox(r.old, id))
  fs.writeFileSync(join(outbox(r.old, id), 'project.npprj'), 'чужая копия')
  await assert.rejects(r.receive(id), { code: 'STORAGE' })
  assert.equal(read(outbox(r.old, id), 'project.npprj').toString(), 'чужая копия')
  assert.deepEqual(listing(r.next), [])
  assert.ok(!r.frozen())
  const b = room(t)
  fs.writeFileSync(join(b.next, 'transfers'), 'занято')
  await assert.rejects(b.receive((await b.offer()).id), { code: 'STORAGE' })
  assert.equal(b.status('owner').phase, 'idle')
  assert.ok(!b.events.includes('capture'))
  assert.equal(read(b.next, 'transfers').toString(), 'занято')
})

test('Изменение файлов между записью и commit на обеих сторонах обнаруживается до смены владельца', async t => {
  for (const target of ['old', 'next']) {
    const r = room(t)
    const { id } = await r.offer()
    const dir = target === 'old' ? outbox(r.old, id) : inbox(r.next, id)
    const ops = []
    await assert.rejects(r.receive(id, {
      exchange(op, data) { ops.push(op); return r.send(op, data) },
      verify() {
        const bytes = read(dir, 'game.npsave')
        bytes[bytes.length - 1] ^= 0xff
        fs.writeFileSync(join(dir, 'game.npsave'), bytes)
      },
    }), { code: 'STORAGE' })
    assert.equal(ops.includes('commit'), target === 'old')
    assert.equal(r.frozen(), false)
    assert.equal(r.commits.length, 0)
    assert.deepEqual(listing(r.old), [])
    assert.deepEqual(listing(r.next), [])
  }
})

test('Чужая папка, подставленная во время проверки, остаётся целой. В сообщении нет пути', async t => {
  const r = room(t)
  const { id } = await r.offer()
  const dir = inbox(r.next, id)
  await assert.rejects(r.receive(id, {
    verify() {
      fs.renameSync(dir, join(r.next, 'original'))
      fs.mkdirSync(dir)
      fs.writeFileSync(join(dir, 'game.npsave'), 'другая запись')
    },
  }), e => e.code === 'CLEANUP' && !e.message.includes(r.next))
  assert.equal(read(dir, 'game.npsave').toString(), 'другая запись')
  assert.equal(r.frozen(), false)
  assert.equal(r.commits.length, 0)
})

test('Отмена во время проверки после последней порции даёт однозначный отказ без сохранения рабочей копии', async t => {
  const r = room(t)
  const { id } = await r.offer()
  let final
  await assert.rejects(r.receive(id, {
    async verify() {
      await r.owner('cancel', { id })
      return true
    },
    exchange(op, data) {
      if (op === 'commit') final = data
      return r.send(op, data)
    },
  }), { code: 'STALE' })
  assert.equal(final.id, id)
  assert.equal(r.frozen(), false)
  assert.deepEqual(listing(r.next), [])
  assert.deepEqual(listing(r.old), [])
  await assert.rejects(r.send('commit', final), { code: 'STALE' })
})

test('Подстановка содержимого запроса вместо подтверждения хоста не даёт разрешения запустить стол', async t => {
  const r = room(t)
  const { id } = await r.offer()
  await assert.rejects(r.receive(id, {
    async exchange(op, data) {
      if (op === 'commit') return { ...data, committed: true, confirmation: data.token }
      return r.send(op, data)
    },
  }), { code: 'UNCERTAIN' })
  assert.equal(r.commits.length, 0)
  assert.equal(marker(inbox(r.next, id), 'uncertain').id, id)
  r.disconnect('next')
  assert.ok(!r.frozen())
})

test('Каталог transfers через ссылку запрещён. Рабочие файлы через жёсткую ссылку не удаляются', async t => {
  const r = room(t)
  const outside = folder(t), redirect = join(r.old, 'transfers')
  try { fs.symlinkSync(outside, redirect, 'junction') }
  catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('Нет права на тестовую ссылку')
    throw error
  }
  try {
    await assert.rejects(r.begin(), { code: 'STORAGE' })
    assert.deepEqual(fs.readdirSync(outside), [])
  } finally { fs.unlinkSync(redirect) }
  const { id } = await r.offer()
  const dir = inbox(r.next, id), file = join(dir, 'game.npsave')
  const twin = join(outside, 'twin')
  await assert.rejects(r.receive(id, {
    verify() { fs.linkSync(file, twin) },
  }), { code: 'CLEANUP' })
  assert.deepEqual(fs.readFileSync(twin), r.bytes.save)
  assert.deepEqual(fs.readFileSync(file), r.bytes.save)
  assert.equal(r.frozen(), false)
  assert.equal(r.commits.length, 0)
})

test('Владелец с исходным ID gm. Метка состояния, пути, имена файлов и секреты потока не попадают в статус', async t => {
  const r = room(t)
  Object.assign(r.state, { hostId: 'gm', gmId: 'gm', title: 'Копия (/home/private/source)', version: 'C:/private/v1' })
  Object.assign(r.seats[0], { id: 'gm', gm: true })
  r.seats[1].gm = false
  r.seats[2].name = 'C:\\private\\user'
  const { id } = await r.command('gm', 'offer', { to: 'next' })
  const { token, confirmationHash } = await r.send('accept', { id })
  const record = marker(outbox(r.old, id), 'prepared')
  for (const entry of [record, ...r.seats.map(s => r.status(s.id))]) {
    const data = JSON.stringify(entry)
    assert.doesNotMatch(data, /private|secret-stamp|old-session|project\.npprj|game\.npsave/)
    for (const value of [token, confirmationHash, r.old, r.next]) assert.ok(!data.includes(value))
  }
  await r.command('gm', 'cancel', { id })
  assert.ok(!r.frozen())
})

test('После подтверждения старая комната остаётся закрытой даже при повреждении полученной копии', async t => {
  const r = room(t)
  const { id } = await r.offer()
  await assert.rejects(r.receive(id, {
    async exchange(op, data) {
      const reply = await r.send(op, data)
      if (op === 'commit') fs.truncateSync(join(inbox(r.next, id), 'game.npsave'), 1)
      return reply
    },
  }), e => e.code === 'UNCERTAIN' && /локальная проверка/.test(e.message))
  assert.equal(r.frozen(), true)
  assert.equal(r.commits.length, 1)
  assert.deepEqual(read(outbox(r.old, id), 'game.npsave'), r.bytes.save)
  assert.deepEqual(marker(inbox(r.next, id), 'uncertain'), marker(outbox(r.old, id), 'committed'))
})

test('Публикация уже произошла, но последняя проверка маркера не удалась. Возобновлять старый стол нельзя', async t => {
  const r = room(t)
  const { id } = await r.offer()
  const path = join(outbox(r.old, id), 'committed.json')
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', function (before, after) {
    rename(before, after)
    if (after === path) fs.appendFileSync(after, ' ')
  })
  await assert.rejects(r.receive(id), { code: 'UNCERTAIN' })
  assert.equal(r.status('owner').phase, 'uncertain')
  assert.equal(r.commits.length, 0)
  assert.equal(r.frozen(), true)
  r.clear()
  r.disconnect('next')
  assert.equal(r.frozen(), true)
  assert.deepEqual(read(outbox(r.old, id), 'game.npsave'), r.bytes.save)
  assert.deepEqual(marker(inbox(r.next, id), 'uncertain'), marker(outbox(r.old, id), 'committed'))
})
