import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { example } from '../desktop/examples.js'
import { buildProject, decodePack, decodeSave, encodeProject } from '../packages/project/index.js'
import { mediaVersion } from '../web/media.js'
import { backupStore } from '../web/backup-store.js'
import { autosaves } from '../web/autosave.js'
import { open, room, roomPort, tab } from './web-client.js'

const binary = 'application/octet-stream'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const set = value => ({ kind: 'set', actor: 'ira', field: 'урон', value })

async function fixture(t, configure) {
  const storageRoot = await mkdtemp(join(tmpdir(), 'NP-room-http-'))
  const backups = autosaves({ store: backupStore(join(storageRoot, 'autosaves')) })
  const server = await open(t, { storageRoot, backups })
  t.after(() => rm(storageRoot, { recursive: true, force: true }))
  const source = await example('crossing')
  source.pack_format = 2
  source.packs = [2, 3].map(урон => ({ id: урон === 2 ? 'weak' : 'strong', version: '1', format: 2,
    entities: { ira: { fields: { урон } } } }))
  source.campaign.ui.parameters = [{ id: 'ira', field: 'урон' }]
  const png = await readFile(new URL('../web/portraits/goblin.png', import.meta.url))
  const portrait = png.toString('base64')
  source.assets = { ...source.assets, sentry: { name: 'goblin.png', mime: 'image/png', data: portrait } }
  source.campaign.ui.entities.goblin.portrait = 'sentry'
  configure?.(source)
  const project = encodeProject(source)
  async function seat(owner = false, joinPort = null) {
    const client = tab(server, { owner, joinPort })
    const { token } = await client.start()
    async function exchange(op, payload = {}, code = 200, options = {}) {
      const sessionId = options.sessionId ?? client.last.status.view?.sessionId
      const headers = { origin: new URL(server.url).origin, 'x-np-client': 'runner-v1',
        'content-type': 'application/json', 'x-np-session': token, 'x-np-before': client.last.marker,
        'x-np-media': mediaVersion, 'x-np-page': String(client.page), ...options.headers }
      const response = await fetch(server.url + 'api/exchange', { method: 'POST', headers,
        body: JSON.stringify({ op, payload, sessionId }), signal: AbortSignal.timeout(30000) })
      const bytes = Buffer.from(await response.arrayBuffer())
      const file = response.headers.get('content-type') === binary
      assert.equal(response.status, code, op + ' ' + (file ? 'file' : bytes.toString().slice(0, 320)))
      assert.equal(response.headers.get('cache-control'), 'no-store')
      if (file) {
        assert.equal(response.headers.get('x-np-sha256'), hash(bytes))
        assert.equal(Number(response.headers.get('content-length')), bytes.length)
        assert.equal(response.headers.get('content-encoding'), null)
        return { name: decodeURIComponent(response.headers.get('x-np-name')), bytes }
      }
      assert.equal(bytes.includes(portrait.slice(0, 240)), false)
      assert.equal(bytes.includes(storageRoot), false)
      const packet = JSON.parse(bytes.toString())
      if (code !== 200) {
        assert.deepEqual(Object.keys(packet), ['error'])
        return packet.error
      }
      return packet.result
    }
    const poll = async predicate => {
      const end = Date.now() + 12000
      do {
        const { status } = await client.send('status')
        if (predicate(status)) return status
        await pause(15)
      } while (Date.now() < end)
      throw Error('Timed out waiting for a Web status')
    }
    return Object.assign(client, { exchange, poll })
  }
  const owner = await seat(true)
  await owner.send('npprj', project)
  async function host() {
    const opts = { ...room, port: await roomPort(), password: randomUUID() }
    await owner.send('host', opts)
    return opts
  }
  return { owner, host, seat, project, png, basis: buildProject(source), storageRoot, backups }
}

test('Web · архивы передаются двоично, к отчёту и выборочному экспорту привязаны роль и документ', async t => {
  const { owner, host, seat, basis, storageRoot, project, png } = await fixture(t)
  const run = owner.exchange
  const files = await readdir(join(storageRoot, 'logs', 'conflicts'))
  assert.ok(files.length)
  assert.equal((await run('report.open')).text, await readFile(join(storageRoot, 'logs', 'conflicts', files[0]), 'utf8'))
  await run('report.read', {}, 415, { headers: { 'x-np-media': '0' } })
  const old = owner.page
  await owner.start()
  await run('report.read', {}, 410, { headers: { 'x-np-page': old } })
  await run('changes.open', {}, 400)
  const opts = await host()
  const guest = await seat(false, opts.port)
  await guest.send('join', { ...opts, name: 'Лилия' })
  const to = guest.last.status.me
  await guest.exchange('report.read', {}, 400)
  await guest.exchange('changes.list', {}, 400)
  await guest.exchange('copy.begin', {}, 400)
  await guest.exchange('copy.grant', {}, 400)
  assert.equal((await owner.dispatch(set(4))).result.ok, true)
  const { revision } = await run('changes.list')
  await run('changes.capture', { revision, id: 'goblin', label: 'Дозорный' })
  const { items, revision: latest } = await run('changes.list')
  const keys = [items.find(r => r.kind === 'entity').key]
  const picked = await run('changes.export', { keys, revision: latest, priority: 12, conflict_policy: 'atomic' })
  assert.match(picked.name, /\.nppack$/)
  const bundle = decodePack(picked.bytes)
  assert.equal(bundle.conflict_policy, 'atomic')
  assert.equal(bundle.priority, 12)
  assert.ok(picked.bytes.includes(png))
  assert.equal(bundle.entities.ira, undefined)
  for (const kind of ['project', 'save', 'pack']) {
    const review = await run('copy.preview', { kind, to, ...(kind === 'pack' && { keys }) })
    assert.ok(review.warning)
    const ticket = await run('copy.grant', { id: review.id, persistent: false })
    const output = await guest.exchange('copy.receive', ticket)
    if (kind === 'project') assert.deepEqual(output.bytes, project)
    if (kind === 'save') assert.equal(decodeSave(output.bytes, basis).sessionChanges.changes.length, 2)
    if (kind === 'pack') {
      assert.deepEqual(decodePack(output.bytes).entities, bundle.entities)
      assert.ok(output.bytes.includes(png))
    }
    await guest.exchange('copy.receive', ticket, 400)
  }
  const review = await run('copy.preview', { kind: 'project', to })
  const grant = await run('copy.grant', { id: review.id, persistent: true })
  await run('copy.revoke', grant)
  await guest.exchange('copy.receive', grant, 400)
  await run('move.offer', { to }, 400)
})

test('Web · ГМ запрашивает копию и приоритеты, владелец подтверждает, F5 и смена роли закрывают прежние запросы', async t => {
  const { owner, host, seat, basis, backups } = await fixture(t)
  const opts = await host()
  const gm = await seat(false, opts.port)
  await gm.send('join', { ...opts, name: 'Инна' })
  const previous = gm.view.sessionId
  assert.ok((await owner.dispatch({ kind: 'delegate', player: gm.last.status.me })).result.ok)
  await gm.poll(status => status.view?.role === 'gm')
  await gm.exchange('report.open', {}, 400, { sessionId: previous })
  await owner.exchange('report.read', {}, 400)
  assert.match((await gm.exchange('report.open')).text, /weak/)
  await gm.info(403)
  await gm.send('project', null, 400)
  const request = await gm.exchange('changes.checkpoint')
  assert.ok(request.pending)
  const ask = await owner.poll(status => status.extras?.checkpoint)
  await owner.exchange('changes.answer', { id: ask.extras.checkpoint.id, approve: true })
  const manual = (await backups.list()).items.find(r => r.reason === 'manual')
  assert.ok(manual)
  assert.equal(decodeSave((await backups.read(manual.id)).save, basis).revision, owner.view.revision)
  const { id } = await gm.exchange('packs.preview', { settings: { weak: { priority: 7 } } })
  assert.ok((await gm.exchange('packs.confirm', { id })).pending)
  await owner.poll(status => status.extras?.packs?.approval?.id === id)
  const before = gm.view.sessionId
  assert.equal((await owner.exchange('packs.answer', { id, approve: true })).ok, true)
  await gm.poll(status => status.view?.sessionId !== before && status.view?.role === 'gm')
  assert.equal(gm.view.entities.ira.fields.урон, 2)
  await gm.exchange('changes.list', {}, 400, { sessionId: before })
  await owner.send('status')
  const save = await owner.send('save')
  assert.equal(decodeSave(save, basis).packChoices.choices.settings.weak.priority, 7)
})

test('Web · только локальный владелец принимает хост, только на loopback, после передачи нужна новая комната', async t => {
  const { owner, host, seat, storageRoot } = await fixture(t)
  const opts = await host()
  const recipient = await seat(true)
  const player = await seat(false, opts.port)
  await recipient.send('join', { ...opts, name: 'Нина' })
  await player.send('join', { ...opts, name: 'Ира' })
  const to = recipient.last.status.me
  const original = owner.view.sessionId
  await owner.poll(s => s.extras?.hosts?.includes(to))
  assert.ok((await owner.dispatch(set(4))).result.ok)
  const { id } = await owner.exchange('move.offer', { to })
  await recipient.poll(status => status.extras?.move?.id === id)
  const target = { ...room, port: await roomPort(), name: 'Нина', password: randomUUID() }
  await player.exchange('move.receive', { id, host: target }, 400)
  await recipient.exchange('move.receive', { id, host: { ...target, host: '0.0.0.0' } }, 400)
  assert.ok((await recipient.exchange('move.receive', { id, host: target })).ok)
  await owner.poll(s => s.connection === 'offline')
  await player.poll(s => s.connection === 'disconnected' || s.connection === 'offline')
  const next = await recipient.poll(s => s.connection === 'host')
  assert.notEqual(next.view.sessionId, original)
  assert.equal(next.view.entities.ira.fields.урон, 4)
  assert.equal(next.extras.changes.count, 1)
  assert.equal(next.endpoint.port, target.port)
  const paths = await readdir(join(storageRoot, 'transfers'))
  assert.ok(paths.includes('in-' + id) && paths.includes('out-' + id))
  const newcomer = await seat(false, target.port)
  await newcomer.send('join', { ...target, name: 'Ира' })
  assert.equal(newcomer.view.role, 'player')
  assert.equal(Object.values(newcomer.view.entities).some(entity => entity.controlled), false)
})

test('PK-39 · несовместимая смена приоритета оставляет мир и правки целыми, причина видна только ГМу', async t => {
  const { owner, host, seat } = await fixture(t, source => {
    source.packs = [3, 4].map(max => ({
      id: 'cap' + max, format: 2, version: '1', priority: 1,
      rules: { types: { Путник: { fields: { урон: { max } } } } },
    }))
    source.campaign.ui.fields.Путник.урон.visibility = 'gm'
  })
  const lower = { settings: { cap3: { priority: 2 } } }
  const reason = /сохранённое значение «ira\.урон».*границы/
  const unchanged = async gm => {
    const before = await owner.send('save')
    const edits = await gm.exchange('changes.list')
    const { sessionId } = gm.view
    assert.match(await gm.exchange('packs.preview', lower, 400), reason)
    assert.deepEqual(await owner.send('save'), before)
    assert.deepEqual(await gm.exchange('changes.list'), edits)
    assert.equal(gm.view.sessionId, sessionId)
    assert.equal(gm.view.entities.ira.fields.урон, 4)
    assert.equal(owner.last.status.extras.packs.approval, undefined)
  }
  assert.ok((await owner.dispatch(set(4))).result.ok)
  await unchanged(owner)
  const opts = await host()
  const gm = await seat(false, opts.port), guest = await seat(false, opts.port)
  await gm.send('join', { ...opts, name: 'Инна' })
  await guest.send('join', { ...opts, name: 'Лука' })
  assert.ok((await owner.dispatch({ kind: 'delegate', player: gm.last.status.me })).result.ok)
  await gm.poll(status => status.view?.role === 'gm')
  await unchanged(gm)
  for (const other of [owner, guest]) {
    const error = await other.exchange('packs.preview', lower, 400)
    assert.doesNotMatch(error, /урон|значение|границы/)
    assert.equal(other.view.entities.ira?.fields.урон, undefined)
  }
  // Recover on the same connection once the value fits both versions.
  assert.ok((await gm.dispatch(set(3))).result.ok)
  const allowed = await gm.exchange('packs.preview', lower)
  assert.ok(allowed.id)
  assert.equal(allowed.warnings, 0)
})
