import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { uploadFile } from '../desktop/music-transfer.js'
import { encodeImport, sourceType } from '../web/import-media.js'
import { gameController } from '../desktop/game.js'
import { examplePacks } from '../tools/pack-examples.js'
import { sample } from '../packages/project/spec/sample.js'
import { blankProject, buildProject, decodeSave, encodeEntity, encodePack, encodeSave } from '../packages/project/index.js'
import { mediaRoom } from './web-blocks.js'

const json = value => Buffer.from(JSON.stringify(value))
const scene = () => blankProject(sample(), { width: 5, height: 4 })
const hero = () => encodeEntity(sample(), 'вика')
const art = () => readFile(new URL('../examples/art/ira.png', import.meta.url))

function setup(t, source) {
  const gm = gameController()
  t.after(() => gm.close())
  gm.play(source)
  const status = () => gm.table.status()
  const send = (op, payload) => gm.exchange(op, payload, status().view.sessionId)
  const ws = (op, payload = {}) => send('workshop.' + op, payload)
  const upload = async (name, data) => {
    const id = await uploadFile(send, new File([data], name), 'import', status().view.sessionId)
    return ws('import', { id })
  }
  async function add(name, data, selection = {}) {
    const file = await upload(name, data)
    const preview = await ws('preview', request(file, selection))
    const result = await ws('apply', { token: preview.token })
    assert.equal(result.ok, true)
    assert.equal(result.sessionId, status().view.sessionId)
    return preview.id
  }
  return { gm, status, ws, send, upload, add }
}

function request({ stamp, material, items }, selection = {}) {
  return { stamp, edit: { kind: 'import', material, selection: { key: items[0].key, ...selection } } }
}

test('Вика приходит со своим листом, получает письмо и портрет. Нужны только исходный проект и сохранение', async t => {
  const source = scene()
  const { gm, status, add, ws } = setup(t, source)
  const position = { x: 1, y: 1 }
  const id = await add('героиня.npent', hero(), { participant: true, position })
  const item = await add('письмо.npent', encodeEntity(sample(), 'письмо.1'), { owner: id })
  const bytes = await art()
  await add('лист.png', bytes, { portrait: id })
  await add('рисунок.png', bytes, { background: true })
  const save = gm.download(), basis = buildProject(source)
  assert.deepEqual(gm.project(), source)
  assert.equal(save.subarray(0, 2).toString(), 'PK')
  assert.ok(save.indexOf(bytes) > 0)
  assert.equal(save.indexOf(bytes), save.lastIndexOf(bytes))
  assert.ok(!save.includes(bytes.toString('base64')))
  const state = decodeSave(save, basis)
  assert.equal(state.buildId, basis.id)
  assert.ok(!('rules' in state.imports))
  assert.ok(!state.imports.campaign.templates)
  assert.deepEqual(Object.keys(state.imports.campaign.entities), [id, item])
  const restored = setup(t, structuredClone(source))
  restored.gm.recover(source, save)
  assert.deepEqual(restored.status().view.entities, status().view.entities)
  assert.equal(restored.status().view.map.background, status().view.map.background)
  assert.equal(restored.status().view.entities[id].position.x, 1)
  assert.ok(restored.status().view.entities[item])
  assert.deepEqual(restored.gm.download(), save)
  const removal = await ws('preview', { stamp: status().extras.workshop.stamp, edit: { kind: 'removeBackground' } })
  await ws('apply', { token: removal.token })
  assert.ok(!status().view.map.background)
  assert.ok(status().view.entities[id].portrait)
  for (const extra of [{ rules: {} }, { buildId: 'stale' }, { campaign: { scene: { id: 'moved' } } }]) {
    const imports = { ...state.imports, ...extra }
    assert.throws(() => restored.gm.restore(encodeSave(basis, { ...state, imports })))
    assert.deepEqual(restored.gm.download(), save)
  }
})

test('Один каталог и одно согласие. Отмена, ошибка и старая проверка не изменяют мир', async t => {
  const { gm, upload, ws, add, status } = setup(t, scene())
  const bytes = gm.download()
  const old = await upload('игрок.npent', hero())
  await ws('cancel', { material: old.material })
  await assert.rejects(ws('preview', request(old)), /изменилась/)
  await assert.rejects(upload('битый.npent', json({})))
  const file = await upload('письмо.npent', encodeEntity(sample(), 'письмо.1'))
  await assert.rejects(ws('preview', request(file, { owner: 'nobody' })))
  assert.deepEqual(gm.download(), bytes)
  const next = await upload('вика.npent', hero())
  const review = await ws('preview', request(next, { participant: true }))
  const other = await upload('ещё.npent', hero())
  await assert.rejects(ws('apply', { token: review.token }))
  const fresh = await ws('preview', request(other, { template: true }))
  await ws('apply', { token: fresh.token })
  const saved = gm.download()
  await assert.rejects(ws('apply', { token: fresh.token }))
  assert.deepEqual(gm.download(), saved)
  assert.deepEqual(status().view.entities, {})
  const stamp = status().extras.workshop.stamp
  const created = await ws('preview', { stamp, edit: { kind: 'create', source: null, position: { x: 1, y: 2 } } })
  await ws('apply', { token: created.token })
  await add('портрет.png', await art(), { portrait: created.id })
  gm.restore(gm.download())
  assert.ok(status().view.entities[created.id].portrait)
  assert.ok((await ws('list')).sources.some(row => row.id === 'template:' + fresh.id))
})

test('Лист карты .json, штрихи и импорт с другой стоимостью возвращаются вместе', async t => {
  const { gm, add, status } = setup(t, blankProject())
  const initial = [[1,1,1],[1,1,1]]
  await add('карта.json', json(initial))
  const { sessionId, revision } = status().view
  const paint = await gm.table.dispatch({ sessionId, revision, kind: 'paint', cells: [{ x: 1, y: 0 }], material: 'g' })
  assert.ok(paint.ok, paint.error?.message)
  const now = [[2,2,2],[3,3,3]]
  const save = gm.download()
  await assert.rejects(add('новая.json', json(now)), /замену/)
  assert.deepEqual(gm.download(), save)
  await add('новая.json', json(now), { replace: true })
  const { map } = status().view
  assert.deepEqual(map.tiles[1], now[1])
  assert.equal(map.landscape.rows[0][1], 'g')
  gm.restore(gm.download())
  assert.deepEqual(status().view.map, map)
})

test('Импортированные пакеты хранятся отдельно, их приоритеты и бинарные иллюстрации переносятся в другую комнату', async t => {
  const { source, packs: [lens, meter, gauge] } = await examplePacks()
  source.packs = []
  delete source.pack_format
  const { gm, add, status, send } = setup(t, source)
  for (const pack of [lens, meter]) await add('правила.nppack', encodePack(pack))
  assert.equal(status().extras.packs.count, 1)
  const settings = { [lens.id]: { priority: 20 } }
  const preview = await send('packs.preview', { order: [meter.id, lens.id], settings })
  await send('packs.confirm', { id: preview.id })
  await add('шкала.nppack', encodePack(gauge))
  assert.equal(status().extras.packs.count, 0)
  const save = gm.download()
  const image = Object.values(gauge.assets)[0].data
  assert.ok(save.includes(Buffer.from(image, 'base64')))
  assert.ok(!save.includes(image))
  const state = decodeSave(save, buildProject(source))
  assert.deepEqual(state.packChoices.choices, { order: [meter.id, lens.id, gauge.id], settings })
  assert.deepEqual(gm.project(), source)
  const runner = setup(t, source)
  runner.gm.recover(source, save)
  assert.deepEqual(runner.status().view.entities, status().view.entities)
  assert.equal(runner.status().extras.packs.count, 0)
  await assert.rejects(runner.add('дубль.nppack', encodePack(gauge)), /подключён/)
})

test('Сетевой .npent с портретом передаётся порциями по HTTP и TLS без встроенного Base64', async t => {
  const { gm, owner, player } = await mediaRoom(t, scene())
  const png = await readFile(new URL('../web/portraits/lev.png', import.meta.url))
  const source = sample()
  source.assets.лев = { name: 'Лев.png', mime: 'image/png', data: png.toString('base64') }
  source.campaign.ui.entities.вика.portrait = 'лев'
  const original = encodeEntity(source, 'вика')
  assert.ok(original.includes(source.assets.лев.data))
  const chunks = []
  const send = async (op, payload, sessionId) => {
    assert.equal(sessionId, gm.view.sessionId)
    if (op === 'upload.chunk') {
      const { id, data, offset } = payload
      assert.ok(data.length <= 48 * 1024)
      chunks.push(data)
      return gm.call(op, { id, offset }, { raw: data })
    }
    if (op === 'upload.begin') assert.equal(payload.mime, sourceType)
    return gm.call(op, payload)
  }
  const id = await uploadFile(send, new File([original], 'Вика.NPENT'), 'import', gm.view.sessionId)
  assert.ok(chunks.length > 1)
  const wire = Buffer.concat(chunks)
  assert.ok(!wire.includes(source.assets.лев.data))
  assert.ok(wire.includes(png))
  assert.equal(wire.indexOf(png), wire.lastIndexOf(png))
  const file = await gm.call('workshop.import', { id })
  assert.ok(!JSON.stringify(file).includes(source.assets.лев.data))
  const plan = await gm.call('workshop.preview', request(file, { position: { x: 2, y: 1 }, participant: true }))
  await gm.call('workshop.apply', { token: plan.token })
  await Promise.all([gm, owner, player].map(p => p.poll(s => s.view.entities[plan.id]?.portrait)))
  const after = gm.view.sessionId
  const damaged = Buffer.from(wire)
  damaged[wire.indexOf(png) + 32] ^= 1
  const bad = await gm.upload('import', 'Вика.npent', sourceType, damaged)
  await gm.call('workshop.import', { id: bad }, { code: 400 })
  assert.equal(gm.view.sessionId, after)
})

test('ГМ загружает портрет и лист по Web и TLS. Доступ и адресат проверяются при каждой операции', async t => {
  const { gm, owner, player, delegate } = await mediaRoom(t, scene())
  const bytes = await art()
  const id = await gm.upload('import', 'рисунок.png', 'image/png', bytes)
  await player.call('workshop.import', { id }, { code: 400 })
  const file = await gm.call('workshop.import', { id })
  assert.ok(!JSON.stringify(file).includes(bytes.toString('base64')))
  await gm.call('workshop.import', { id }, { code: 400 })
  await player.call('workshop.preview', request(file, { background: true }), { code: 400 })
  const plan = await gm.call('workshop.preview', request(file, { background: true }))
  const ok = await gm.call('workshop.apply', { token: plan.token })
  await Promise.all([gm, owner, player].map(p => p.poll(s => s.view.sessionId === ok.sessionId && s.view.map.background)))
  const portraitFile = await encodeImport(hero())
  const character = await gm.call('workshop.import', { id: await gm.upload('import', 'игрок.npent', sourceType, portraitFile) })
  const edit = request(character, { position: { x: 3, y: 1 }, participant: true })
  const preview = await gm.call('workshop.preview', edit)
  await delegate(gm, owner)
  await owner.call('workshop.apply', { token: preview.token }, { code: 400 })
  await delegate(owner, gm)
  await gm.call('workshop.apply', { token: preview.token }, { code: 400 })
  const next = await gm.call('workshop.import', { id: await gm.upload('import', 'игрок.npent', sourceType, portraitFile) })
  const latest = await gm.call('workshop.preview', { stamp: next.stamp, edit: { ...edit.edit, material: next.material } })
  await gm.call('workshop.apply', { token: latest.token })
  await Promise.all([gm, owner, player].map(p => p.poll(s => s.view.entities[latest.id])))
})

test('Даже первый пакет делегированного ведущего ожидает решения владельца. Отказ и согласие изолированы', async t => {
  const { source, packs: [lens] } = await examplePacks()
  source.packs = []
  delete source.pack_format
  const { gm, owner, player } = await mediaRoom(t, source)
  const before = gm.view.sessionId
  for (const approve of [false, true]) {
    const id = await gm.upload('import', 'линза.nppack', '', encodePack(lens))
    const file = await gm.call('workshop.import', { id })
    const plan = await gm.call('workshop.preview', request(file))
    assert.deepEqual(await gm.call('workshop.apply', { token: plan.token }), { ok: true, pending: true })
    const proposal = (await owner.poll(s => s.extras.packs?.approval)).extras.packs.approval
    assert.equal(proposal.packId, lens.id)
    assert.ok(!player.last.status.extras?.packs?.approval)
    const data = { id: proposal.id, approve }
    const detail = await owner.call('packs.proposal', { id: proposal.id })
    assert.deepEqual(detail.before, [])
    assert.equal(detail.after[0].id, lens.id)
    await player.call('packs.answer', data, { code: 400 })
    await owner.call('packs.answer', data)
    await gm.poll(s => !s.extras.packs?.pending)
    if (!approve) {
      await owner.call('packs.answer', data, { code: 400 })
      assert.equal(gm.view.sessionId, before)
      assert.ok(!gm.last.status.extras.packs)
    }
  }
  await Promise.all([owner, gm, player].map(p => p.poll(s => s.view.sessionId !== before && s.extras.packs)))
  assert.equal(gm.view.role, 'gm')
})
