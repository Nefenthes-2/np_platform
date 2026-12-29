import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { example } from '../desktop/examples.js'
import { signalEdition } from '../desktop/signal-demo.js'
import { previousCampaign } from '../tools/travel/previous.mjs'
import { createSession } from '../packages/engine/index.js'
import { sameTravel, travelAction } from '../packages/runner/ui/actions.js'
import { travelLog } from '../packages/runner/ui/travel-log.js'
import {
  buildProject, encodeLegacyProject, encodeProject, decodeProject, encodeSave, decodeSave,
} from '../packages/project/index.js'

const command = (game, data) => {
  const { sessionId, revision } = game.view('gm')
  return { sessionId, revision, requestId: revision + 1, ...data }
}
const walk = (actor,x,y) => ({ kind: 'route', action: 'Идти', actor, args: { x,y } })

for (const key of ['crossing','expedition']) {
  test(key + ' · в путешествии можно пройти через товарища или намеренно встать на его клетку', async () => {
    const source = await example(key)
    const game = createSession(buildProject(source))
    const [x,y] = key === 'crossing' ? [2,2] : [12,48]
    if (key === 'crossing') {
      const moved = game.dispatch('gm', command(game,walk('lev',x,y)))
      assert.ok(moved.ok, moved.message)
    }
    for (const actor of ['ira','lev']) {
      const assign = game.dispatch('gm', command(game,{ kind: 'assign', player: 'guest', actor }))
      assert.ok(assign.ok)
    }
    const before = game.save()
    const join = game.check('guest', command(game,walk('ira',x,y)))
    assert.ok(join.ok, join.message)
    assert.deepEqual(join.path, [{ x, y }])
    const target = key === 'crossing' ? { x:3, y:2 } : { x:12, y:49 }
    const request = command(game,walk('ira',target.x,target.y))
    const check = game.check('guest',request)
    assert.deepEqual(check.path, [{ x,y },target])
    assert.deepEqual(game.save(),before)
    const answer = game.dispatch('guest',request)
    assert.ok(answer.ok,answer.message)
    assert.deepEqual(answer.view.entities.ira.position,target)
    assert.deepEqual(answer.view.entities.lev.position,{ x,y })
    assert.deepEqual(answer.view.turns.current,null)
    if (key === 'expedition') {
      assert.equal(answer.view.entities.ira.fields.шаги,2)
      assert.equal(check.costs[0].amount,2)
    }
    const together = game.dispatch('guest', command(game,walk('ira',x,y)))
    assert.ok(together.ok, together.message)
    assert.deepEqual(together.view.map.stacks, [{ x,y,ids:['lev','ira'] }])
    assert.deepEqual(together.view.entities.ira.position, together.view.entities.lev.position)
  })
}

test('.42b · после переноса архивов с портретами сохраняются ID сборок и цена следующего шага', async () => {
  const expected = {
    crossing: '291b890db1889260df96e74901fc50e6591178d510fbd307a64fdc2be2023e45',
    expedition: '3bf8dcb5d431c7477ef0bbe6800ee347252dfe7e6a7e63c8315449cde4b2d8d8',
    signal: '5797cd41009371d8fcd40daff0dd950ce073b3568fb5a8a07b1549b60539c8ad',
  }
  const portrait = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })
  for (const key of ['crossing','expedition','signal']) {
    const source = await example(key === 'signal' ? 'expedition' : key, portrait, new URL('../web/portraits/',import.meta.url))
    const old = previousCampaign(source)
    const prior = key === 'signal' ? signalEdition(old) : old
    const source42b = decodeProject(encodeLegacyProject(prior))
    const build = buildProject(source42b)
    assert.equal(build.id,expected[key])
    const current = buildProject(key === 'signal' ? signalEdition(source) : source)
    assert.notEqual(current.id,build.id)
    const game = createSession(build)
    const data = key === 'crossing' ? walk('ira',2,2) : walk('ira',13,47)
    const answer = game.dispatch('gm',command(game,data))
    assert.ok(answer.ok,answer.message)
    const bytes = encodeSave(build,game.save())
    assert.throws(() => decodeSave(bytes,current), { code:'BUILD_MISMATCH' })
    const copy = buildProject(decodeProject(encodeProject(source42b)))
    assert.equal(copy.id,expected[key])
    const restored = createSession(copy,{ state:decodeSave(bytes,copy) })
    assert.deepEqual(restored.view('gm').entities.ira.position,data.args)
    const next = key === 'crossing' ? walk('ira',3,2) : walk('ira',14,47)
    const request = command(restored,next)
    const forecast = restored.check('gm',request)
    assert.ok(forecast.ok,forecast.message)
    assert.deepEqual(forecast.path,[next.args])
    assert.deepEqual(forecast.costs,key === 'crossing' ? [] : [{ id:'ira', field:'силы', amount:1 }])
    assert.deepEqual(restored.save(),game.save())
    const moved = restored.dispatch('gm',request)
    assert.ok(moved.ok,moved.message)
    assert.deepEqual(moved.view.entities.ira.position,next.args)
    if (key !== 'crossing') assert.equal(moved.view.entities.ira.fields.шаги,2)
  }
})

test('The five-player library entry uses exactly the same document as the six-container test', async () => {
  const file = JSON.parse(await readFile(new URL('../examples/travel-five.json',import.meta.url)))
  assert.deepEqual(await example('travel-five'), file)
})

test('Караул и Смотр · авторские режимы и команда движения с именованными координатами', async () => {
  const project = await example('travel-five')
  const { scene, ui } = project.campaign
  const stop = 'СменитьПост'
  const { Walk, Signal } = project.rules.types.Walker.actions
  project.rules.types.Walker.actions = {
    [stop]: {
      params: { ряд: 'Number', столбец: 'Number' },
      when: 'abs(столбец - self.x) + abs(ряд - self.y) == 1',
      cost: Walk.cost, do: ['self.x = столбец', 'self.y = ряд', 'self.steps += 1'],
    }, Signal,
  }
  ui.actions = { [stop]: { label: 'К посту', input: { kind: 'cell', x: 'столбец', y: 'ряд' } },
    Signal: ui.actions.Signal }
  scene.mode = 'Караул'
  scene.modes = {
    Караул: { flow: 'free', actions: [stop], movement: [stop], to: ['Смотр'] },
    Смотр: { flow: 'turns', actions: [stop, 'Signal'], movement: [stop] },
  }
  scene.zones = [{ mode: 'Смотр', cells: [{ x: 4, y: 2 }] }]
  const build = buildProject(decodeProject(encodeProject(project)))
  const game = createSession(build)
  for (const [actor,player] of [['p1','red'],['p2','blue']])
    assert.ok(game.dispatch('gm',command(game,{ kind: 'assign',actor,player })).ok)
  const request = (actor, column, row) => command(game, { kind:'action', actor,
    action: stop, args: { ряд: row, столбец: column } })
  const first = request('p1',3,2), second = request('p2',3,4)
  const prior = game.view('blue')
  assert.equal(prior.mode.id,'Караул')
  assert.equal(travelAction(prior,'p2',stop).input.passThrough,true)
  assert.ok(game.dispatch('red',first).ok)
  assert.ok(sameTravel(prior,game.view('blue'),'p2',stop))
  assert.ok(game.check('blue',second).ok)
  assert.ok(game.dispatch('blue',second).ok)
  assert.equal(travelLog(game.view('blue').journal).at(-1).entries.length,2)
  const late = request('p2',4,4)
  assert.ok(game.dispatch('red',request('p1',4,2)).ok)
  assert.equal(game.view('red').mode.id,'Смотр')
  assert.equal(travelAction(game.view('red'),'p1',stop),undefined)
  assert.equal(game.dispatch('blue',late).code,'STALE')
  assert.equal(game.dispatch('blue',request('p2',4,4)).code,'TURN')
  const loaded = createSession(build,{state:decodeSave(encodeSave(build,game.save()),build)})
  assert.equal(loaded.view('gm').mode.id,'Смотр')
  assert.equal(loaded.view('gm').entities.p2.fields.steps,1)
  assert.equal(loaded.view('gm').entities.p1.fields.steps,2)
})
