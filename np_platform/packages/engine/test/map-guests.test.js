import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { buildProject } from '../../project/index.js'
import { guests } from '../qa/guests.js'
import { expedition } from '../qa/expedition.js'

test('TLS. Фон и маска доступны только действующему ГМу. Скрытие, передача роли и возврат к авто', async ctx => {
  const p = expedition()
  const { map } = p.campaign.scene
  delete map.fog
  map.background = 'план'
  p.assets.план = { name: 'plan.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
  p.campaign.ui.entities.ira.portrait = 'план'
  const { gm, a, b, one, two, send } = await guests(ctx, buildProject(p))
  const tables = [gm, a, b]
  const paint = visibility => ({ kind: 'paint', cells: [{ x: 11, y: 3 }], visibility })
  async function give(from, player) {
    const reply = await from.dispatch({ kind: 'delegate', player })
    assert.ok(reply.ok, reply.message)
    const limit = Date.now() + 5000
    while (tables.some(t => t.status().gmId !== player)) {
      assert.ok(Date.now() < limit, 'Смена роли не дошла до обоих гостей')
      await delay(5)
    }
  }
  function checkClosed(active) {
    for (const t of tables) {
      const { view, portraits } = t.status()
      if (t === active) {
        assert.equal(view.role, 'gm')
        assert.equal(view.worldTools.visibility[3][11], '1')
        assert.equal(view.map.background, 'план')
        assert.ok(portraits.план)
        assert.ok(view.entities.panel)
      } else {
        assert.equal(view.role, 'player')
        assert.equal(view.map.fog.rows[3][11], '0')
        assert.equal(view.map.tiles[3][11], null)
        assert.equal(view.map.background, undefined)
        assert.equal(portraits.план, undefined)
        assert.equal(view.worldTools, undefined)
        assert.equal(view.entities.panel, undefined)
        assert.equal(view.entities.ira.portrait, undefined)
        assert.deepEqual(view.journal, [])
      }
    }
  }
  await send(gm, { kind: 'assign', actor: 'ira', player: one.me })
  await send(gm, { kind: 'assign', actor: 'lev', player: two.me })
  for (const t of tables) assert.ok(t.status().portraits.план)
  const before = gm.save()
  assert.equal((await a.dispatch(paint('hide'))).ok, false)
  assert.deepEqual(gm.save(), before)
  await send(gm, paint('hide'))
  checkClosed(gm)
  assert.equal((await a.check({ kind: 'action', actor: 'ira', action: 'Сигнал', args: { x: 11, y: 3 } })).ok, false)
  await give(gm, one.me)
  checkClosed(a)
  assert.equal((await gm.dispatch(paint('auto'))).ok, false)
  assert.equal((await b.dispatch(paint('show'))).ok, false)
  await give(a, two.me)
  checkClosed(b)
  await send(b, paint('auto'))
  for (const t of tables) {
    const { view, portraits } = t.status()
    assert.equal(view.map.background, 'план')
    assert.ok(portraits.план)
    assert.ok(view.entities.panel)
    assert.equal(view.map.fog, undefined)
  }
  await send(b, paint('hide'))
  await give(b, b.status().hostId)
  checkClosed(gm)
})
