import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject, exportProject, importProject, readSave, writeSave } from '../index.js'
import { folder } from './sample.js'

function command(session, data) {
  const { sessionId, revision } = session.view('gm')
  return { sessionId, revision, requestId: revision + 1, ...data }
}

function play(session, data) {
  const request = command(session, data)
  const result = session.dispatch('gm', request)
  assert.ok(result.ok, result.message)
  return { request, view: result.view, receipt: result.view.journal.at(-1).receipts[0] }
}

const step = (actor, x, y) => ({ kind: 'action', actor, action: 'Move.Walk', args: { x, y } })
const punch = (actor, target) => ({ kind: 'action', actor, action: 'Attack.Punch', args: { target } })
const bite = { kind: 'action', actor: 'goblin', action: 'Attack.Bite', args: { target: 'human' } }
const endTurn = actor => ({ kind: 'endTurn', actor })

test('Barfight — перенос игры и продолжение со второго укуса гоблина до конца боя', async t => {
  const directory = await folder(t)
  const project = join(directory, 'Barfight.npprj')
  const save = join(directory, 'После укуса.npsave')
  const source = await example('barfight')
  await exportProject(project, source)
  const build = buildProject(source)
  const live = createSession(build, { seed: 175 })
  const start = live.save()
  assert.deepEqual(start.turns.order, ['human', 'goblin', 'bartender'])

  // Предпросмотр стоимости, шаг в стену и попытка ударить издалека не тратят ход.
  const offer = live.check('gm', command(live, step('human', 1, 2)))
  assert.deepEqual(offer.costs, [{ id: 'human', field: 'AP', amount: 2 }])
  for (const data of [step('human', 0, 0), punch('human', 'goblin')]) {
    assert.equal(live.dispatch('gm', command(live, data)).ok, false)
  }
  assert.deepEqual(live.save(), start)

  play(live, step('human', 2, 2))
  play(live, step('human', 2, 3))
  const hit = play(live, punch('human', 'goblin'))
  assert.equal(hit.view.entities.human.fields.AP, 0)
  assert.equal(hit.view.entities.goblin.fields.HP, 10)
  play(live, endTurn('human'))
  const first = play(live, bite)
  assert.deepEqual(first.receipt.log, ['Крит!'])
  assert.deepEqual(first.receipt.rolls.map(roll => roll.total), [20, 3])
  assert.equal(first.view.entities.human.fields.HP, 10)
  assert.equal(first.view.entities.goblin.fields.AP, 2)

  // Повтор после потерянного ответа не проводит ещё одну атаку.
  const checkpoint = live.save()
  assert.equal(live.dispatch('gm', first.request).duplicate, true)
  assert.deepEqual(live.save(), checkpoint)
  await writeSave(save, build, checkpoint)

  // На другом столе доступны только два файла. Сравниваем с игрой без перерыва.
  const imported = buildProject(await importProject(project))
  assert.equal(imported.id, build.id)
  const state = await readSave(save, imported)
  assert.deepEqual(state, checkpoint)
  const resumed = createSession(imported, { state })
  assert.equal(resumed.view('gm').turns.current, 'goblin')
  assert.equal(resumed.dispatch('gm', first.request).code, 'SESSION')
  const continued = play(live, bite)
  const second = play(resumed, bite)
  assert.deepEqual(second.receipt, continued.receipt)
  assert.deepEqual(second.receipt.rolls.map(roll => roll.total), [3, 1])
  assert.deepEqual(resumed.save().world, live.save().world)
  assert.equal(second.view.entities.human.fields.HP, 7)
  assert.equal(second.view.entities.goblin.fields.AP, 0)

  play(resumed, endTurn('goblin'))
  for (const [x, y] of [[2, 8], [3, 7], [3, 6], [3, 5]]) {
    play(resumed, step('bartender', x, y))
  }
  const next = play(resumed, endTurn('bartender'))
  assert.equal(next.view.turns.round, 2)
  assert.equal(next.view.entities.human.fields.AP, 4)
  play(resumed, punch('human', 'goblin'))
  play(resumed, punch('human', 'goblin'))
  play(resumed, endTurn('human'))
  play(resumed, bite)
  const knockout = play(resumed, bite)
  assert.equal(knockout.view.entities.human.fields.standing, false)
  play(resumed, { kind: 'remove', actor: 'human' })
  play(resumed, endTurn('goblin'))
  const last = play(resumed, punch('bartender', 'goblin'))
  assert.equal(last.view.entities.goblin.fields.standing, false)
  assert.equal(last.view.entities.bartender.fields.standing, true)
  play(resumed, { kind: 'remove', actor: 'goblin' })

  await writeSave(save, imported, resumed.save())
  const finished = await readSave(save, imported)
  assert.deepEqual(finished.turns.order, ['bartender'])
  assert.deepEqual(await readSave(save + '.bak', imported), checkpoint)
})
