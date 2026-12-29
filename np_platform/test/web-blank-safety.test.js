import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { decodeProject, encodeProject } from '../packages/project/index.js'
import { browserTable } from '../web/table.js'
import { open, room, roomPort, tab } from './web-client.js'

function seat(t, options = {}) {
  const table = browserTable(options)
  t.after(() => table.close())
  const marker = () => table.snapshot().marker
  const status = () => table.snapshot().status
  const call = (method, data) => table.call(method, data, marker())
  return {
    status, call, save: () => table.download(marker()), project: () => table.project(marker()),
    workshop: (op, payload = {}) => call('exchange', {
      op: 'workshop.' + op, payload, sessionId: status().view.sessionId,
    }),
  }
}

async function fighter(seat) {
  const { stamp } = await seat.workshop('list')
  const edit = { kind: 'create', source: 'template:fighter', label: 'Дозорный',
    participant: true, position: { x: 1, y: 2 } }
  const { token } = await seat.workshop('preview', { stamp, edit })
  await seat.workshop('apply', { token })
}

test('Web · мастерская требует подтверждения замены и до первого хода', async t => {
  const owner = seat(t)
  await owner.call('blank', { source: 'open' })
  assert.ok(!owner.status().editedSetup)
  const project = owner.project()
  await fighter(owner)
  assert.equal(owner.status().view.revision, 0)
  assert.equal(Object.keys(owner.status().view.entities).length, 1)
  assert.deepEqual(owner.project(), project)
  assert.equal(owner.status().editedSetup, true)
  assert.equal(owner.status().needsProject, true)
  const save = owner.save()
  assert.equal(owner.status().editedSetup, true, 'скачивание не подтверждает запись на диск')
  await owner.call('npprj', project)
  assert.ok(!owner.status().editedSetup && !owner.status().needsProject)
  await owner.call('restore', save)
  assert.equal(Object.keys(owner.status().view.entities).length, 1)
  assert.ok(!owner.status().needsProject)
})

test('Web · без #owner новый стол требует свою базу, одноимённый стол и чужой сейв её не заменяют', async t => {
  const server = await open(t)
  const local = tab(server)
  await local.start()
  await local.info(403)
  const blank = { source: 'open', name: 'Площадь', grid: 'hex' }
  await local.send('blank', blank)
  const project = await local.send('project'), save = await local.send('save')
  assert.equal(local.last.status.needsProject, true)
  await local.send('blank', blank)
  const other = await local.send('save'), id = local.view.sessionId
  await local.send('restore', save, 400)
  assert.deepEqual(await local.send('save'), other)
  const kept = (await local.send('status')).status
  assert.equal(kept.view.sessionId, id)
  assert.equal(kept.needsProject, true)
  await local.send('npprj', project)
  await local.send('restore', save)
  assert.ok(!local.last.status.needsProject)
  assert.deepEqual(await local.send('save'), save)
})

test('Web · редакция из памяти, возврат к библиотеке и смена на собственный файл', async t => {
  const owner = seat(t)
  await owner.call('example', 'expedition')
  assert.ok(!owner.status().needsProject)
  const base = owner.project()
  const proposal = await owner.call('compareSample')
  assert.ok(!owner.status().needsProject)
  await owner.call('applyEdition', proposal.token)
  const changed = owner.project(), save = owner.save()
  assert.notDeepEqual(changed, base)
  assert.equal(owner.status().needsProject, true)
  await owner.call('applyEdition', (await owner.call('comparePrevious')).token)
  assert.ok(!owner.status().needsProject)
  await owner.call('applyEdition', (await owner.call('comparePrevious')).token)
  assert.equal(owner.status().needsProject, true)
  await owner.call('restore', save)
  assert.equal(owner.status().needsProject, true)
  await assert.rejects(owner.call('editionProject', base), { code: 'INCOMPATIBLE' })
  const source = decodeProject(changed, 'edited.npprj')
  source.name += ' · правка'
  const external = await owner.call('editionProject', encodeProject(source))
  await assert.rejects(owner.call('applyEdition', proposal.token))
  assert.equal(owner.status().needsProject, true)
  await owner.call('applyEdition', external.token)
  assert.ok(!owner.status().needsProject)
  await owner.call('applyEdition', (await owner.call('comparePrevious')).token)
  assert.equal(owner.status().needsProject, true)
  await owner.call('npprj', changed)
  await owner.call('restore', save)
  assert.ok(!owner.status().needsProject)
  await owner.call('blankFile', { ext: 'npprj', bytes: changed, options: { source: 'file' } })
  assert.equal(owner.status().needsProject, true)
})

test('Web · удалённый ведущий меняет мастерскую, скачать пару и видеть признаки записи может только хост', async t => {
  const port = await roomPort()
  const host = seat(t), gm = seat(t, { joinPort: port, canJoin: value => value === port })
  await host.call('blank', { source: 'open' })
  await host.call('host', { ...room, port })
  await gm.call('join', { ...room, port, name: 'Ира' })
  const { sessionId, revision } = host.status().view
  const delegated = await host.call('dispatch', {
    kind: 'delegate', player: gm.status().me, sessionId, revision, requestId: 1,
  })
  assert.ok(delegated.ok)
  for (let i = 0; i < 100 && gm.status().view.role !== 'gm'; i++) await pause(10)
  assert.equal(gm.status().view.role, 'gm')
  await fighter(gm)
  assert.equal(host.status().view.role, 'player')
  assert.equal(host.status().view.revision, 0)
  assert.throws(gm.save)
  assert.throws(gm.project)
  assert.equal(gm.status().needsProject, undefined)
  assert.equal(gm.status().editedSetup, undefined)
  assert.ok(host.save().length && host.project().length)
  assert.equal(host.status().editedSetup, true)
  assert.equal(host.status().needsProject, true)
})
