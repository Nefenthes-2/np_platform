import test from 'node:test'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { buildProject, decodeProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { createRunnerService } from '../packages/runner/index.js'

const project = decodeProject(readFileSync(new URL('../examples/guard-shift.json', import.meta.url)))
const build = buildProject(project)
const stance = actor => ({ kind: 'action', actor, action: 'Страж.Стойка' })
const pass = { kind: 'action', actor: 'ira', action: 'Передать', args: { target: 'lev' } }
const end = actor => ({ kind: 'endTurn', actor })
const charge = [{ id: 'badge', field: 'заряды', amount: 1 }]

async function listen(gm, password) {
  // Порты рабочих столов остаются за пределами этого диапазона.
  for (let i = 0; i < 8; i++) {
    try {
      const room = await gm.host({ host: '127.0.0.1', port: randomInt(49152, 65536), password })
      return room.endpoint
    } catch (e) {
      if (!/Порт уже занят|EADDRINUSE|EACCES/.test(e.message)) throw e
    }
  }
  assert.fail('Не удалось открыть временную комнату на 127.0.0.1.')
}

async function table(state, play) {
  const gm = createRunnerService()
  const updates = new EventEmitter()
  const guest = () => createRunnerService({ onChange: () => updates.emit('view') })
  const ira = guest(), lev = guest()
  const views = () => [gm, ira, lev].map(service => service.status().view)
  async function send(service, cmd) {
    const before = gm.status().view.revision
    const reply = await service.dispatch(cmd)
    assert.equal(reply.ok, true, reply.message)
    assert.equal(reply.view.revision, before + 1)
    const signal = AbortSignal.timeout(6000)
    while (!views().every(view => view?.revision === before + 1)) await once(updates, 'view', { signal })
    return reply.view
  }
  async function deny(service, cmd, reason) {
    const before = gm.save()
    if (cmd.kind === 'action') {
      const preview = await service.check(cmd)
      assert.equal(preview.ok, false)
      assert.equal(preview.code, reason)
    }
    const denied = await service.dispatch(cmd)
    assert.equal(denied.ok, false)
    assert.equal(denied.code, reason)
    assert.deepEqual(gm.save(), before)
  }
  try {
    const opened = gm.open(createSession(build, { state }), build)
    if (state) {
      assert.deepEqual(opened.view.pending.slice().sort(), ['ira', 'lev'])
      assert.deepEqual(opened.view.turns, state.turns)
      assert.deepEqual(gm.save().world, state.world)
    }
    const password = randomUUID()
    const endpoint = await listen(gm, password)
    const iraSeat = await ira.join({ ...endpoint, name: 'Ира', password })
    const levSeat = await lev.join({ ...endpoint, name: 'Лев', password })
    assert.notEqual(iraSeat.me, levSeat.me)
    for (const seat of [iraSeat, levSeat]) {
      assert.equal(seat.connection, 'client')
      assert.equal(seat.view.role, 'player')
      assert.equal(seat.view.parameters, undefined)
      assert.ok(!Object.values(seat.view.entities).some(e => e.controlled))
    }
    assert.throws(() => ira.save(), /ведущему/)
    await deny(ira, stance('ira'), 'CONTROL')
    await send(gm, { kind: 'assign', actor: 'ira', player: iraSeat.me })
    await send(gm, { kind: 'assign', actor: 'lev', player: levSeat.me })
    for (const [service, actor] of [[ira, 'ira'], [lev, 'lev']]) {
      const heroes = Object.values(service.status().view.entities).filter(e => e.controlled)
      assert.deepEqual(heroes.map(e => e.id), [actor])
    }
    await deny(lev, stance('ira'), 'CONTROL')
    return await play({ gm, ira, lev, views, send, deny })
  } finally {
    ira.close()
    lev.close()
    gm.close()
  }
}

async function checkCost(service, cmd, expected) {
  const preview = await service.check(cmd)
  assert.equal(preview.ok, true, preview.message)
  assert.deepEqual(preview.costs, expected)
}

function badgeActions(service, actor) {
  return service.status().view.entities[actor].actions.filter(a => a.via?.source === 'badge').map(a => a.name).sort()
}

function afterPass({ ira, lev, views }, stood) {
  assert.deepEqual(badgeActions(ira, 'ira'), [])
  assert.deepEqual(badgeActions(lev, 'lev'), ['Передать', 'Страж.Стойка'])
  for (const { entities: e } of views()) {
    assert.equal(e.badge.fields.владелец, 'lev')
    assert.equal(e.badge.fields.заряды, stood ? 1 : 2)
    assert.deepEqual([e.ira.fields.защита, e.lev.fields.защита], [4, stood ? 10 : 7])
    assert.deepEqual([e.ira.fields.силы, e.lev.fields.силы], [3, 4])
    assert.deepEqual([e.ira.fields.страж, e.lev.fields.страж], [false, true])
    const applications = stood ? 1 : 0
    assert.deepEqual([e.ira.fields.активации, e.lev.fields.активации], [applications, applications])
    assert.equal(e.ira.statuses.Стойка, undefined)
    assert.deepEqual(e.lev.statuses.Стойка, stood ? { stacks: 1, remaining: 2 } : undefined)
  }
}

for (const stood of [true, false]) {
  const branch = stood ? 'Стойка перед передачей · защита 4 и 10' : 'сразу передать · защита 4 и 7'
  test('Смена караула · два игрока по TLS · ' + branch, async () => {
    const bytes = await table(undefined, async game => {
      const { gm, ira, lev, send, deny } = game
      assert.equal(gm.status().view.turns.current, 'ira')
      assert.deepEqual(badgeActions(ira, 'ira'), ['Передать', 'Страж.Стойка'])
      assert.deepEqual(badgeActions(lev, 'lev'), [])
      await checkCost(ira, stance('ira'), charge)
      for (const { entities: e } of game.views()) {
        assert.equal(e.badge.fields.владелец, 'ira')
        assert.equal(e.badge.fields.заряды, 2)
        assert.deepEqual([e.ira.fields.защита, e.lev.fields.защита], [7, 4])
      }
      await deny(ira, { ...pass, args: { target: 'ira' } }, 'RULE')
      if (stood) {
        const ready = await send(ira, stance('ira'))
        assert.equal(ready.entities.ira.fields.защита, 10)
        assert.equal(ready.entities.ira.fields.силы, 4)
        assert.equal(ready.entities.badge.fields.заряды, 1)
      }
      await checkCost(ira, pass, [{ id: 'ira', field: 'силы', amount: 1 }])
      await send(ira, pass)
      afterPass(game, stood)
      const entry = gm.status().view.journal.at(-1)
      assert.deepEqual(entry.receipts.flatMap(r => r.log ?? []), stood ? [] : ['Караул принят'])
      // Это всё ещё ход Иры. Отказ связан именно с потерей способности.
      assert.equal(ira.status().view.turns.current, 'ira')
      await deny(ira, stance('ira'), 'ACTION')
      await deny(ira, pass, 'ACTION')
      await deny(lev, stance('lev'), 'TURN')
      const next = await send(ira, end('ira'))
      assert.equal(next.turns.current, 'lev')
      afterPass(game, stood)
      return encodeSave(build, gm.save())
    })

    // Реальное сохранение в памяти, новая комната и выдача обеих ролей заново.
    await table(decodeSave(bytes, build), async game => {
      const { ira, lev, send, deny } = game
      afterPass(game, stood)
      await deny(ira, end('ira'), 'TURN')
      await checkCost(lev, stance('lev'), charge)
      const active = await send(lev, stance('lev'))
      assert.equal(active.entities.badge.fields.заряды, stood ? 0 : 1)
      assert.equal(active.entities.lev.fields.защита, 10)
      assert.equal(active.entities.lev.fields.силы, 4)
      if (stood) await deny(lev, stance('lev'), 'RULE')
      const next = await send(lev, end('lev'))
      assert.equal(next.turns.current, 'ira')
      assert.equal(next.turns.round, 2)
      assert.equal(next.entities.lev.statuses.Стойка.remaining, 1)
      await deny(ira, stance('ira'), 'ACTION')
    })
  })
}
