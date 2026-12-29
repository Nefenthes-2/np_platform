import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gameController } from '../desktop/game.js'
import { materialActions } from '../desktop/material-dialogs.js'
import { example } from '../desktop/examples.js'
import { decodePack, decodeProject } from '../packages/project/index.js'
import { setTimeout as wait } from 'node:timers/promises'

async function local(t) {
  const root = await mkdtemp(join(tmpdir(), 'np-material-dialog-'))
  const gm = gameController({ storage: { root } })
  const guest = gameController()
  t.after(async () => {
    guest.close()
    gm.close()
    await rm(root, { force: true, recursive: true })
  })
  const source = await example('crossing')
  source.campaign.ui.parameters = [{ id: 'ira', field: 'урон' }]
  gm.play(source)
  return { root, gm, guest, source }
}

test('Экспорт и открытие в Maker дают только выбранную правку. Устаревший выбор отклонён', async t => {
  const { root, gm, source } = await local(t)
  const { view } = gm.table.dispatch({ kind: 'set', actor: 'ira', field: 'урон', value: 4 })
  const id = view.sessionId
  const { revision, items } = await gm.exchange('changes.list', {}, id)
  const arg = { revision, keys: [items[0].key] }
  const file = join(root, 'mod.nppack')
  let request
  const dialogs = { confirm: async () => true, destination: async () => file }
  const api = materialActions(gm, dialogs, data => { request = data; return { ok: true } })
  assert.ok((await api('changes.open', arg, id)).ok)
  assert.deepEqual(request.source, source)
  assert.equal(request.valid(), true)
  assert.equal(decodePack(request.pack).entities.ira.fields.урон, 4)
  assert.ok((await api('changes.export', arg, id)).ok)
  const pack = decodePack(await readFile(file))
  assert.equal(pack.entities.ira.fields.урон, 4)
  assert.deepEqual(await readdir(root), ['mod.nppack'])
  await assert.rejects(api('changes.export', arg, id), /имя уже занято/)
  assert.equal(gm.table.dispatch({ kind: 'set', actor: 'ira', field: 'урон', value: 5 }).ok, true)
  assert.equal(gm.table.status().extras.changes.revision, revision)
  assert.equal(gm.table.status().view.entities.ira.fields.урон, 4)
  dialogs.destination = async () => {
    gm.table.dispatch({ kind: 'set', actor: 'ira', field: 'урон', value: 3 })
    return file
  }
  await assert.rejects(api('changes.export', arg, id), /изменились/)
  assert.equal(request.valid(), false)
  assert.deepEqual(decodePack(await readFile(file)), pack)
})

test('Отмена локального выбора пути не расходует разовое разрешение, получение не возвращает путь в окно', async t => {
  const { root, gm, guest, source } = await local(t)
  const password = 'Test-only'
  const { endpoint } = await gm.table.host({ host: '127.0.0.1', port: 0, password })
  const { me } = await guest.table.join({ ...endpoint, name: 'Светлана', password })
  const sessionId = guest.table.status().view.sessionId
  const preview = await gm.exchange('copy.preview', { to: me, kind: 'project' }, sessionId)
  const permit = await gm.exchange('copy.grant', { id: preview.id }, sessionId)
  for (let i = 0; i < 120 && !guest.table.status().extras?.copies.offers.length; i++) await wait(25)
  let cancel = true
  const path = join(root, 'project.npprj')
  const api = materialActions(guest, {
    destination: (_title, _name, ext) => {
      assert.equal(ext, 'npprj')
      return cancel ? null : path
    },
  })
  assert.deepEqual(await api('copy.receive', permit, sessionId), { ok: false })
  assert.equal(gm.table.status().extras.copies.offers[0].active, false)
  cancel = false
  assert.deepEqual(await api('copy.receive', permit, sessionId), { ok: true })
  assert.deepEqual(decodeProject(await readFile(path)), source)
  await assert.rejects(api('copy.receive', permit, sessionId))
  assert.equal(gm.table.status().extras.copies.offers.length, 0)
})
