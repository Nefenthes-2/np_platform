import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { neighbors } from '../packages/engine/grid.js'
import { createRunnerService } from '../packages/runner/index.js'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'

const options = {
  grid: 'hex', biome: 'ruins', size: 'small', seed: 'Лесной поворот 42',
  density: 62, fog: true, actors: ['ira', 'lev'],
}

async function setup(t, policy = 'both') {
  const source = await example('crossing')
  if (policy !== 'default') source.rules.grid = policy
  const game = gameController()
  t.after(() => game.close())
  game.play(source, { seed: 414 })
  return game
}

function command(table, body) {
  const { sessionId, revision } = table.status().view
  return { requestId: randomUUID(), sessionId, revision, ...body }
}

function send(game, body) {
  const result = game.table.dispatch(command(game.table, body))
  assert.ok(result.ok, result.message)
  return result.view
}

const start = extra => ({ kind: 'excursion', options: { ...options, ...extra } })
const back = { kind: 'returnTrip' }

function step(table, actor) {
  const { map, entities } = table.status().view
  const target = neighbors(map, entities[actor].position).find(({ x, y }) =>
    map.tiles[y]?.[x] > 0 && !Object.values(entities).some(e => e.position?.x === x && e.position?.y === y))
  assert.ok(target)
  return { kind: 'action', action: 'Идти', actor, args: target }
}

test('Вне плана · шесть комбинаций, временные осмотры, возврат к прерванному бою байт в байт', async t => {
  const game = await setup(t)
  send(game, { kind: 'mode', mode: 'Fight' })
  send(game, { kind: 'endTurn', actor: 'ira' })
  const before = game.download(), original = game.project()
  const old = command(game.table, { kind: 'endTurn', actor: 'lev' })
  for (const grid of ['hex', 'square']) for (const biome of ['forest', 'ruins', 'cave']) {
    const view = send(game, start({ biome, grid, fog: false }))
    assert.equal(view.map.grid ?? 'square', grid)
    assert.equal(view.turns.mode, 'free')
    assert.deepEqual(game.project(), original)
    assert.throws(() => game.compareEdition(original), /вернитесь/)
    const { sites } = game.table.status().excursion
    assert.equal(sites.length, 3)
    const { x, y } = sites[0]
    const action = { kind: 'action', actor: 'ira', action: 'Осмотреть', args: {} }
    assert.equal(game.table.dispatch(action).ok, false)
    const there = send(game, { kind: 'route', action: 'Идти', actor: 'ira', args: { x, y } })
    assert.deepEqual(there.entities.ira.position, { x, y })
    assert.ok(there.entities.ira.fields.шаги > 0)
    assert.equal(send(game, action).entities.ira.fields.осмотры, 1)
    const trip = command(game.table, step(game.table, 'lev'))
    const restored = send(game, back)
    assert.equal(restored.turns.current, 'lev')
    assert.equal(game.table.status().excursion, undefined)
    assert.equal(game.table.dispatch(old).code, 'SESSION')
    assert.equal(game.table.dispatch(trip).code, 'SESSION')
    assert.deepEqual(game.download(), before)
  }
})

test('Вне плана · валидация, авторские ограничения и устаревшие попытки не меняют стол', async t => {
  for (const policy of ['default', 'square', 'hex']) {
    const game = await setup(t, policy)
    const table = game.table
    const grid = policy === 'hex' ? 'hex' : 'square'
    const stale = command(table, start({ grid }))
    send(game, { kind: 'pause', paused: true })
    const before = game.download()
    assert.equal(table.dispatch(stale).code, 'STALE')
    for (const extra of [{ grid: grid === 'square' ? 'hex' : 'square' }, { actors: ['shore'] }, { actors: [] },
      { actors: ['ira', 'ira'] }, { actors: ['absent'] }, { density: -1 }, { fog: 'да' }, { seed: ' ' },
      { size: 'huge' }, { biome: 'snow' }, { terrain: [[1]] }]) {
      const result = table.dispatch(command(table, start({ grid, ...extra })))
      assert.equal(result.code, 'LOCATION', JSON.stringify(extra))
      assert.deepEqual(game.download(), before)
    }
    const ok = command(table, start({ grid }))
    assert.ok(table.dispatch(ok).ok)
    assert.equal(table.dispatch(ok).code, 'STALE')
    assert.equal(table.dispatch(command(table, start({ grid }))).code, 'LOCATION')
    assert.ok(send(game, back).paused)
  }
})

test('Вне плана · .npsave содержит обе партии, после восстановления управление подтверждается заново', async t => {
  const game = await setup(t)
  const dir = await mkdtemp(join(tmpdir(), 'np-trip-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'road.npsave')
  send(game, { kind: 'assign', actor: 'ira', player: 'guest' })
  await game.save(file)
  assert.ok(!game.dirty)
  send(game, start())
  assert.ok(game.dirty)
  assert.equal(game.table.status().view.assignments.ira, 'guest')
  const position = send(game, step(game.table, 'ira')).entities.ira.position
  send(game, { kind: 'mark', ...position, text: 'Привязь', shared: false })
  await game.save(file)
  const saved = await readFile(file)
  assert.ok(!game.dirty)
  send(game, back)
  assert.ok(game.dirty)
  const { view, excursion } = await game.load(file)
  assert.ok(!game.dirty)
  assert.deepEqual(excursion.options, options)
  assert.deepEqual(view.entities.ira.position, position)
  assert.equal(view.map.marks[0].text, 'Привязь')
  assert.deepEqual(view.pending, ['ira'])
  const build = buildProject(game.project())
  for (const change of [s => s.version++, s => s.options.seed += '!', s => s.state.buildId = 'void',
    s => s.options.actors.push('unknown'), s => s.state.excursion = {}]) {
    const state = decodeSave(saved, build)
    change(state.excursion)
    assert.throws(() => game.restore(encodeSave(build, state)))
    assert.equal(game.table.status().view.sessionId, view.sessionId)
  }
  assert.deepEqual(send(game, back).pending, ['ira'])
  const again = game.restore(await readFile(file + '.bak'))
  assert.equal(again.excursion, undefined)
  assert.deepEqual(again.view.pending, ['ira'])
  assert.deepEqual(send(game, start()).assignments, {})
})

test('Вне плана · двое в TLS сохраняют комнату и назначения, видят туман без кода и записок ведущего', async t => {
  const game = await setup(t)
  const password = randomUUID()
  const { endpoint } = await game.table.host({ host: '127.0.0.1', port: 0, password })
  const clients = [createRunnerService(), createRunnerService()]
  t.after(() => clients.forEach(c => c.close()))
  const [a, b] = clients
  const seats = await Promise.all(clients.map((c, i) => c.join({ ...endpoint, name: ['Люба', 'Ян'][i], password })))
  const sync = async () => {
    const expected = game.table.status().view
    const until = Date.now() + 7000
    for (const client of clients) for (;;) {
      const { connection, view } = client.status()
      assert.equal(connection, 'client')
      if (view.sessionId === expected.sessionId && view.revision === expected.revision) break
      if (Date.now() > until) assert.fail('Изменение не дошло до гостя')
      await wait(10)
    }
  }
  for (const [i, actor] of options.actors.entries())
    send(game, { kind: 'assign', actor, player: seats[i].me })
  await a.sendChat('Старая тропа')
  await sync()
  const original = a.status().view
  const before = game.download()
  assert.equal((await a.dispatch(start())).code, 'FORBIDDEN')
  send(game, start())
  await sync()
  const { excursion } = game.table.status()
  for (const [i, client] of clients.entries()) {
    const status = client.status()
    assert.equal(status.me, seats[i].me)
    assert.equal(status.excursion, undefined)
    assert.ok(status.view.entities[options.actors[i]].controlled)
    assert.ok(status.view.map.fog.rows.length)
    assert.ok(status.view.map.tiles.flat().includes(null))
    for (const text of [options.seed, ...excursion.sites.map(s => s.secret)])
      assert.ok(!JSON.stringify(status).includes(text))
    assert.equal((await client.dispatch(back)).code, 'FORBIDDEN')
  }
  assert.equal((await a.dispatch(step(a, 'lev'))).code, 'CONTROL')
  assert.ok((await a.dispatch(step(a, 'ira'))).ok)
  await sync()
  assert.ok((await b.dispatch(step(b, 'lev'))).ok)
  await sync()
  send(game, back)
  await sync()
  const returned = a.status().view
  assert.notEqual(returned.sessionId, original.sessionId)
  assert.deepEqual({ ...returned, sessionId: original.sessionId }, original)
  assert.equal(a.status().chat.at(-1).text, 'Старая тропа')
  assert.deepEqual(game.download(), before)
  assert.ok((await a.dispatch({ kind: 'action', actor: 'ira', action: 'Идти', args: { x: 2, y: 2 } })).ok)
})
