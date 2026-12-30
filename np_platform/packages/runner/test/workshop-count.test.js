import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { gameController } from '../../../desktop/game.js'
import { openRules } from '../../../desktop/open-rules.js'
import { createRunnerService } from '../index.js'

function start(t, source) {
  const game = gameController()
  t.after(() => game.close())
  game.play(source, { seed: 1 })
  return game
}

async function actions(client) {
  const { sessionId } = (client.table ?? client).status().view
  const { stamp, nextId, sources } = await client.exchange('workshop.list', {}, sessionId)
  return {
    nextId, sources,
    preview: async edit => client.exchange('workshop.preview', { stamp, edit }, sessionId),
    apply: async token => client.exchange('workshop.apply', { token }, sessionId),
  }
}

test('Вне карты · одна проверка, одно применение, общая заготовка и восстановление', async t => {
  const game = start(t, openRules({ map: false }))
  const { table } = game
  const before = table.status().view
  const { preview, apply, nextId } = await actions(game)
  const { token, lines, id } = await preview({
    kind: 'create', source: null, count: 64,
    custom: [{ name: 'Вес', type: 'Number', value: 7 }],
  })
  assert.equal(id, nextId)
  assert.ok(lines.some(line => line.includes('× 64')))
  assert.deepEqual(table.status().view, before)
  const receipt = await apply(token)
  assert.equal(receipt.id, id)
  assert.notEqual(receipt.sessionId, before.sessionId)
  await assert.rejects(apply(token))
  const rows = Object.values(table.status().view.entities)
  assert.equal(rows.length, 64)
  assert.equal(new Set(rows.map(e => e.id)).size, 64)
  assert.equal(new Set(rows.map(e => e.type)).size, 1)
  assert.ok(rows.every(e => e.fields.Вес === 7 && !e.position))
  game.restore(game.download())
  assert.deepEqual(table.status().view.entities, Object.fromEntries(rows.map(e => [e.id, e])))
  const next = await actions(game)
  const plain = { kind: 'create', source: null, count: 3 }
  await next.apply((await next.preview(plain)).token)
  assert.equal(Object.keys(table.status().view.entities).length, 67)
})

test('Вне карты · некорректное количество, позиция или подмена типа отклоняются целиком', async t => {
  const game = start(t, openRules())
  const { table } = game
  const { preview, apply } = await actions(game)
  const before = table.status().view
  const blank = { kind: 'create', source: null, count: 2 }
  for (const count of [0, -1, 1.5, '2', true, null, 65]) await assert.rejects(preview({ ...blank, count }), /1.*64/)
  await assert.rejects(preview({ ...blank, position: { x: 1, y: 1 } }), /вне карты/)
  await assert.rejects(preview({ ...blank, source: 'template:missing' }))
  await assert.rejects(preview({ ...blank, kind: 'group' }))
  await assert.rejects(preview({ ...blank, actor: 'someone' }))
  assert.deepEqual(table.status().view, before)
  const { id } = await apply((await preview({ ...blank, count: 1 })).token)
  const next = await actions(game)
  await assert.rejects(next.preview({ ...blank, kind: 'convert', id }))
  assert.deepEqual(Object.keys(table.status().view.entities), [id])
})

test('Вне карты · ссылки на себя индивидуальны, внешняя связь общая, занятые ID пропускаются', async t => {
  const source = openRules()
  source.rules.types.Parcel = { fields: { amount: 0 }, relations: { owner: 'Character', twin: 'Parcel' } }
  source.campaign.entities.empty_1 = { type: 'Character' }
  const game = start(t, source)
  const { table } = game
  const before = table.status().view
  const { preview, apply, sources } = await actions(game)
  const sample = sources.find(item => item.id === 'type:Parcel')
  const self = sample.fields.find(field => field.name === 'twin').options[0].id
  const edit = { kind: 'create', source: sample.id, count: 3, fields: { amount: 15, owner: 'empty_1', twin: self } }
  await assert.rejects(preview({ ...edit, fields: { ...edit.fields, owner: 'none' } }), /связь/)
  assert.deepEqual(table.status().view, before)
  await apply((await preview(edit)).token)
  const items = Object.values(table.status().view.entities).filter(item => item.type === 'Parcel')
  assert.deepEqual(items.map(item => item.id).sort(), ['empty_0', 'empty_2', 'empty_3'])
  for (const item of items) {
    assert.equal(item.fields.twin, item.id)
    assert.equal(item.fields.owner, 'empty_1')
    assert.equal(item.fields.amount, 15)
  }
})

async function until(ready) {
  const end = Date.now() + 8000
  while (!ready()) {
    if (Date.now() > end) assert.fail('Изменение не дошло до комнаты.')
    await pause(10)
  }
}

test('TLS · количество доступно только ведущему, видимость и передача прав проверяются при подтверждении', async t => {
  const { table } = start(t, openRules())
  const password = 'Локальная проверка'
  const { endpoint } = await table.host({ host: '127.0.0.1', port: 0, name: 'Хозяин', password })
  async function join(name) {
    const guest = createRunnerService()
    t.after(() => guest.close())
    await guest.join({ ...endpoint, name, password })
    return guest
  }
  const gm = await join('Тая'), player = await join('Лев')
  assert.ok(table.dispatch({ kind: 'delegate', player: gm.status().me }).ok)
  await until(() => gm.status().view.role === 'gm' && player.status().gmId === gm.status().me)
  const edit = { kind: 'create', source: 'template:npc', count: 3, hidden: true }
  await assert.rejects(actions(player))
  const remote = await actions(gm)
  const result = await remote.apply((await remote.preview(edit)).token)
  await until(() => [table, gm, player].every(t => t.status().view.sessionId === result.sessionId))
  const rows = Object.values(gm.status().view.entities)
  assert.equal(rows.length, 3)
  assert.ok(rows.every(item => item.hidden && item.fields.hp === 8 && !item.position))
  for (const viewer of [table, player]) {
    assert.equal(viewer.status().extras?.workshop, undefined)
    assert.deepEqual(Object.keys(viewer.status().view.entities), [])
  }
  const next = await actions(gm)
  const plan = await next.preview({ ...edit, hidden: false })
  assert.ok(table.dispatch({ kind: 'delegate', player: table.status().me }).ok)
  await until(() => gm.status().view.role === 'player')
  await assert.rejects(next.apply(plan.token))
  assert.equal(Object.keys(table.status().view.entities).length, 3)
  assert.equal(gm.status().extras?.workshop, undefined)
})
