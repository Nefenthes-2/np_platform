import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeProject, decodeSave, decodePack, encodeProject, encodeSave, encodePack,
} from '../../project/index.js'
import { createRunnerService } from '../index.js'
import { copyDesk } from '../src/copy-desk.js'
import { digest } from '../src/channel.js'
import { chunkSize } from '../src/exchange.js'
import { gameBuild } from '../qa/fixture.js'

async function until(pred) {
  const end = Date.now() + 8000
  while (!pred()) {
    if (Date.now() > end) assert.fail('Изменение прав не дошло до получателя.')
    await pause(5)
  }
}

async function classroom(t) {
  const { script, scene, ui } = gameBuild()
  const actor = await readFile(new URL('../../../examples/art/ira.png', import.meta.url))
  const lamp = { name: 'Ира.png', mime: 'image/png', data: actor.toString('base64') }
  const hidden = { name: 'Линза.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
  const source = { format: 1, id: 'watch', name: script.name, version: script.version,
    rules: script, campaign: { scene, ui }, assets: { lamp, private: hidden } }
  const build = buildProject(source)
  let desk
  const files = {
    project: { bytes: encodeProject(source), name: 'Кампания.npprj' },
    pack: { name: 'Набор.nppack', items: ['Дозорный'], bytes: encodePack({
      format: 2, id: 'watchmen', version: '1', entities: { watch: { type: 'Техник', fields: { лимит: 8 } } },
      ui: { entities: { watch: { label: 'Дозорный', portrait: 'lamp' } } }, assets: { lamp },
    }) },
  }
  const owner = createRunnerService({ extensions: {
    summary: seat => desk.status(seat.id),
    exchange(seat, op, payload) {
      if (!op.startsWith('copy.')) throw Error('Нет операции')
      return desk.command(seat.id, op.slice(5), payload)
    },
    disconnect: id => desk.disconnect(id),
    reset: () => desk.clear(),
  } })
  t.after(() => owner.close())
  desk = copyDesk({
    people: () => owner.members(),
    snapshot() {
      const { sessionId, revision } = owner.ownerView()
      const online = owner.members()
      return { sessionId, revision, buildId: build.id, title: build.name, version: source.version, stamp: '',
        hostId: online.find(p => p.host).id, gmId: online.find(p => p.gm).id }
    },
    notify: () => owner.refreshExtras(),
    produce({ kind }) {
      if (kind === 'save') files.save = { name: 'Проба.npsave', bytes: encodeSave(build, owner.save()) }
      return files[kind]
    },
  })
  owner.open(createSession(build, { seed: 7 }), build)
  const password = 'Временная выдача'
  const { endpoint } = await owner.host({ host: '127.0.0.1', port: 0, name: 'Организатор', password })
  async function join(name) {
    const peer = createRunnerService()
    t.after(() => peer.close())
    await peer.join({ ...endpoint, name, password })
    return peer
  }
  const leader = await join('Ведущий'), reader = await join('Игрок')
  assert.ok(owner.dispatch({ kind: 'delegate', player: leader.status().me }).ok)
  await until(() => reader.status().gmId === leader.status().me && leader.status().view.role === 'gm')
  const { sessionId } = owner.ownerView()
  const to = reader.status().me
  const call = (table, name, payload) => table.exchange('copy.' + name, payload, sessionId)

  async function offer(kind, persistent = false) {
    const { id: requestId } = await call(reader, 'request', { kind })
    assert.equal(owner.status().extras.requests[0].from, to)
    await assert.rejects(call(leader, 'preview', { kind, to, requestId }))
    const { id, warning } = await call(owner, 'preview', { kind, to, requestId })
    if (kind === 'save') assert.match(warning, /Session Pack/)
    await assert.rejects(call(reader, 'begin', { id }))
    const grant = await call(owner, 'grant', { id, persistent })
    await until(() => reader.status().extras.offers.some(row => row.id === grant.id))
    assert.ok(!JSON.stringify(reader.status().extras).includes('Дозорный'))
    assert.deepEqual(leader.status().extras, { requests: [], offers: [], history: [] })
    return grant
  }
  return { owner, leader, reader, files, offer, call, build }
}

test('PK-42. Два клиента TLS. Только выбранный игрок получает проект, сохранение и пакет', async t => {
  const { owner, leader, reader, files, offer, call, build } = await classroom(t)
  const walk = { kind: 'action', actor: 'ира', action: 'Шаг', args: { x: 1, y: 1 } }
  assert.ok((await leader.dispatch(walk)).ok)
  const received = {}
  for (const kind of ['project', 'save', 'pack']) {
    const grant = await offer(kind)
    await assert.rejects(call(leader, 'begin', grant))
    const { token, size, checksum } = await call(reader, 'begin', grant)
    assert.equal(size, files[kind].bytes.length)
    await assert.rejects(call(leader, 'chunk', { token, offset: 0 }))
    const parts = []
    for (let offset = 0; offset < size; offset += chunkSize) {
      const part = await call(reader, 'chunk', { token, offset })
      assert.ok(Buffer.isBuffer(part.data))
      assert.equal(part.data.length, Math.min(chunkSize, size - offset))
      assert.equal(part.done, offset + part.data.length === size)
      parts.push(part.data)
    }
    const bytes = received[kind] = Buffer.concat(parts)
    assert.ok(bytes.equals(files[kind].bytes))
    assert.equal(digest(bytes), checksum)
    await assert.rejects(call(reader, 'begin', grant))
    assert.equal(owner.status().extras.history[0].result, 'sent')
    assert.deepEqual(reader.status().extras.history, [])
  }
  const restored = buildProject(decodeProject(received.project, 'Кампания.npprj'))
  assert.equal(restored.id, build.id)
  const world = createSession(restored, { state: decodeSave(received.save, restored) })
  assert.equal(world.view('gm').revision, 1)
  assert.deepEqual(world.view('gm').entities.ира, owner.ownerView().entities.ира)
  const pack = decodePack(received.pack)
  assert.equal(pack.entities.watch.fields.лимит, 8)
  assert.ok(pack.assets.lamp.data === restored.assets.lamp.data)
  assert.deepEqual(Object.keys(pack.assets), ['lamp'])
})

test('Остановка начатой выдачи вручную и после смены роли', async t => {
  const { owner, reader, leader, offer, call } = await classroom(t)
  for (const mode of ['отзыв', 'роль']) {
    const grant = await offer('project', true)
    const { token } = await call(reader, 'begin', grant)
    const part = await call(reader, 'chunk', { token, offset: 0 })
    assert.equal(part.done, false)
    const next = { token, offset: part.data.length }
    if (mode === 'отзыв') {
      await call(owner, 'revoke', grant)
    } else {
      assert.ok(owner.dispatch({ kind: 'delegate', player: owner.status().hostId }).ok)
      await until(() => reader.status().view.sessionId === owner.ownerView().sessionId)
      await assert.rejects(reader.exchange('copy.chunk', next, reader.status().view.sessionId))
    }
    await assert.rejects(call(reader, 'chunk', next))
    await until(() => reader.status().extras.offers.length === 0)
    assert.deepEqual(leader.status().extras.history, [])
  }
})

test('Отключение получателя отзывает начатую выдачу. Повторный вход с тем же именем не возвращает доступ', async t => {
  const { owner, reader, offer, call } = await classroom(t)
  const grant = await offer('project', true)
  const { token } = await call(reader, 'begin', grant)
  const first = await call(reader, 'chunk', { token, offset: 0 })
  assert.equal(first.done, false)
  const { endpoint, me } = reader.status()
  await reader.leave()
  await until(() => !owner.members().some(person => person.id === me))
  assert.equal(owner.status().extras.history[0].result, 'disconnected')
  assert.equal(owner.status().extras.offers.length, 0)
  await reader.join({ ...endpoint, name: 'Игрок', password: 'Временная выдача' })
  assert.notEqual(reader.status().me, me)
  assert.deepEqual(reader.status().extras.offers, [])
  await assert.rejects(call(reader, 'begin', grant))
  await assert.rejects(call(reader, 'chunk', { token, offset: first.data.length }))
})
