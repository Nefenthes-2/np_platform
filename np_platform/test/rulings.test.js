import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../desktop/examples.js'
import { buildProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { guests } from '../packages/engine/qa/guests.js'

const project = async () => buildProject(await example('expedition'))
const card = { kind: 'item', title: 'Пломба курьера', text: 'Открывает футляр', quantity: 2, visibility: 'owner' }
const add = (slot, content, by) => ({
  kind: 'ruling', actor: 'ira', slot, card: content,
  ...(by ? { change: { field: 'кошелёк', by } } : {}),
})
const seat = player => ({ kind: 'assign', actor: 'ira', player })

test('Импровизация. Изменение кошелька ровно один раз, даже после загрузки и исправления описания', async () => {
  const build = await project()
  const game = createSession(build, { seed: 414 })
  const send = cmd => {
    const { sessionId, revision } = game.view('gm')
    const result = game.dispatch('gm', { sessionId, revision, requestId: revision, ...cmd })
    assert.equal(result.ok, true, result.message)
    return result.view
  }
  send(seat('guest'))
  const { sessionId, revision } = send({ kind: 'pause', paused: true })
  const command = { sessionId, revision, requestId: revision, ...add(0, card, -3) }
  assert.equal(game.dispatch('gm', command).ok, true)
  assert.equal(game.dispatch('gm', command).duplicate, true)
  assert.equal(game.view('gm').entities.ira.fields.кошелёк, 5)
  const offer = game.view('guest').entities.ira.rulings[0]
  assert.deepEqual(offer, card)
  offer.title = 'Лишняя правка'
  const saved = decodeSave(encodeSave(build, game.save()), build)
  const restored = game.restore(saved)
  assert.equal(restored.entities.ira.rulings[0].title, card.title)
  assert.equal(restored.entities.ira.fields.кошелёк, 5)
  assert.doesNotMatch(JSON.stringify(game.view('guest')), /Пломба/)
  send(seat('guest'))
  send(add(0, { ...card, quantity: 1 }))
  assert.equal(game.view('guest').entities.ira.rulings[0].quantity, 1)
  const end = send(add(0, null))
  assert.equal(end.entities.ira.rulings, undefined)
  assert.equal(end.entities.ira.fields.кошелёк, 5)
  const finished = game.save()
  game.restore(finished)
  assert.equal(game.view('gm').entities.ira.rulings, undefined)
  saved.rulings[0].card.visibility = 'public'
  assert.throws(() => game.restore(saved), /записи на листах/i)
  assert.deepEqual(game.save(), { ...finished, pending: ['ira'] })
})

test('Импровизация. Предмет и поправка появляются вместе. Выход за лимит и правка позиции откатываются', async () => {
  const game = createSession(await project(), { seed: 500 })
  const { sessionId, revision } = game.view('gm')
  const command = { sessionId, revision, requestId: 'gift', ...add(1, card) }
  const old = game.save()
  for (const change of [{ field: 'здоровье', by: 2 }, { field: 'x', by: 1 }, { field: 'ранг', by: 1 }]) {
    const result = game.dispatch('gm', { ...command, change })
    assert.equal(result.ok, false)
    assert.deepEqual(game.save(), old)
  }
  assert.equal(game.dispatch('gm', { ...command, change: { field: 'здоровье', by: -1 } }).ok, true)
  const saved = game.save()
  assert.equal(game.view('gm').entities.ira.fields.здоровье, 22)
  assert.equal(game.dispatch('gm', { ...command, revision: 1, requestId: 'replay', ...add(1, card, 3) }).ok, false)
  assert.deepEqual(game.save(), saved)
  const broken = structuredClone(saved)
  broken.journal[0].command.change.by = -2
  assert.throws(() => game.restore(broken), /поправка/i)
})

test('Импровизация. Два игрока по TLS, три уровня доступа, отзыв и уход из поля зрения', async t => {
  const { gm, a, b, send, one, two } = await guests(t, await project())
  await send(gm, seat(one.me))
  await send(gm, { kind: 'assign', actor: 'lev', player: two.me })
  await send(gm, add(0, { ...card, kind: 'note', title: 'Засада', text: 'У заброшенной хижины', quantity: 1, visibility: 'gm' }))
  await send(gm, add(1, card))
  await send(gm, add(2, { ...card, kind: 'effect', title: 'Хромота', text: 'Пока не отдохнёт', quantity: 1, visibility: 'public' }))
  assert.equal(gm.status().view.entities.ira.rulings.length, 3)
  assert.deepEqual(a.status().view.entities.ira.rulings.map(r => r.title), ['Пломба курьера', 'Хромота'])
  assert.deepEqual(b.status().view.entities.ira.rulings.map(r => r.title), ['Хромота'])
  assert.doesNotMatch(JSON.stringify(a.status().view), /Засада|хижины/)
  assert.doesNotMatch(JSON.stringify(b.status().view), /Засада|Пломба|футляр/)
  assert.equal((await a.dispatch(add(0, card, 10))).ok, false)
  await send(gm, seat(null))
  assert.doesNotMatch(JSON.stringify(a.status().view), /Пломба/)
  await send(gm, { kind: 'hide', actor: 'ira', hidden: true })
  assert.doesNotMatch(JSON.stringify(b.status().view), /Хромота|Пломба|хижины/)
})
