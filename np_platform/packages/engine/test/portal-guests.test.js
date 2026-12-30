import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { buildProject } from '../../project/index.js'
import { guests } from '../qa/guests.js'
import { assign, cabins, cell, decide, edit, hide, image, layer, move, visual } from '../qa/portals.js'

test('TLS. Вопрос, текстура и тайный слой видны только по текущему обзору и роли. Решает действующий ГМ', async ctx => {
  const p = cabins({ fog: true })
  const { scene } = p.campaign
  for (const id of ['фон', 'узор', 'знак']) p.assets[id] = { ...image }
  scene.map.background = 'фон'
  scene.zones.at(-1).visual.texture = 'узор'
  scene.zones.push(
    layer('hint', [cell(1, 2)], {}, { visual: { ...visual, texture: 'фон' } }),
    layer('secret', [cell(2, 2)], { events: { enter: 'шорох' }, properties: { пароль: 'скрытый текст' } },
      { hidden: true, visual: { ...visual, texture: 'знак' } }),
  )
  const { gm, a, b, send, one, two } = await guests(ctx, buildProject(p))
  async function give(from, player) {
    const reply = await from.dispatch({ kind: 'delegate', player })
    assert.ok(reply.ok, reply.message)
    const limit = Date.now() + 5000
    while ([gm, a, b].some(t => t.status().gmId !== player)) {
      assert.ok(Date.now() < limit, 'Смена роли не дошла до обоих гостей')
      await delay(5)
    }
  }
  function secure(client) {
    const { portraits, view } = client.status()
    assert.equal(view.role, 'player')
    assert.doesNotMatch(JSON.stringify(view), /пароль|скрытый текст|шорох|secret|знак|фон|boardLayout|receipts|zoneEvent/)
    assert.equal(portraits.фон, undefined)
    assert.equal(portraits.знак, undefined)
  }
  for (const guest of [a, b]) {
    secure(guest)
    assert.equal(guest.status().view.map.zones, undefined)
    assert.equal(guest.status().portraits.узор, undefined)
  }
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  assert.ok(a.status().portraits.узор)
  assert.equal(b.status().portraits.узор, undefined)
  assert.deepEqual(a.status().view.map.zones.find(z => z.id === 'gate').cells, [cell(2, 2)])
  await send(a, move(2, 2))
  const prompt = gm.status().view.portal
  assert.ok(prompt)
  assert.deepEqual(a.status().view.portal, prompt)
  assert.equal(b.status().view.portal, undefined)
  assert.doesNotMatch(JSON.stringify(b.status().view), /stairs|Спуститься|gate|Люк/)
  for (const client of [a, b]) {
    secure(client)
    for (const cmd of [hide('gate'), edit('gate', [cell(5, 1)]), decide(), decide(false)]) {
      assert.equal((await client.dispatch(cmd)).ok, false)
      assert.equal(gm.status().view.revision, prompt.revision)
    }
  }
  await give(gm, two.me)
  assert.equal(b.status().view.role, 'gm')
  assert.deepEqual(b.status().view.portal, prompt)
  assert.ok(b.status().portraits.знак)
  assert.ok(b.status().portraits.фон)
  secure(gm)
  assert.equal(gm.status().view.portal, undefined)
  assert.equal((await gm.dispatch(decide())).ok, false)
  await send(b, hide('gate'))
  assert.equal(b.status().view.portal, undefined)
  assert.equal(a.status().view.portal, undefined)
  assert.equal(a.status().portraits.узор, undefined)
  await send(b, { kind: 'undoBrush' })
  assert.deepEqual(a.status().view.portal, prompt)
  assert.ok(a.status().portraits.узор)
  await send(b, decide())
  for (const client of [a, b, gm]) {
    const { view, portraits } = client.status()
    assert.equal(view.map.board.id, 'hold')
    assert.equal(view.portal, undefined)
    assert.equal(portraits.узор, undefined)
  }
  await give(b, b.status().hostId)
  secure(a)
  secure(b)
  assert.equal(gm.status().view.role, 'gm')
  assert.deepEqual(gm.status().view.entities.ira.position, cell(2, 2))
  assert.deepEqual(gm.status().view.entities.lev.position, cell(2, 1))
})
