// One real Runner per process. Stdio coordinates the test, not the table.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import { createSession } from '../../packages/engine/index.js'
import { createRunnerService } from '../../packages/runner/index.js'
import { buildProject, encodeSave, decodeSave } from '../../packages/project/index.js'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const positions = view => Object.fromEntries(Object.values(view.entities)
  .filter(e => e.position).map(e => [e.id, [e.position.x, e.position.y, e.fields.steps, e.fields.energy, e.fields.signals]]))
const frames = []
let current, actor, session, build, recording, initialRevision, failure, baseline
const runner = createRunnerService({ onChange(status) {
  current = status
  if (!recording || failure) return
  try {
    assert.ok(status.view, 'Runner disconnected')
    const { view } = status
    const previous = frames.at(-1)?.revision ?? initialRevision
    if (view.revision === previous) return
    assert.equal(view.revision, previous + 1, 'missed or reversed publication')
    if (actor) {
      assert.equal(view.role, 'player')
      assert.equal(view.assignments, undefined)
      const own = view.entities[actor]
      assert.ok(own?.assigned)
      assert.ok(Object.entries(view.entities).every(([id,e]) => id === actor || (!e.controlled && !e.assigned)))
      if (baseline) assert.equal(own.fields.energy + own.fields.steps, 1000)
      else if (view.mode.id === 'Travel') assert.equal(own.fields.energy, 1000)
      else assert.ok(own.fields.energy === 999 || own.fields.energy === 1000)
      assert.equal(view.map.fog.rows[own.position.y][own.position.x], '2')
      assert.ok(view.journal.every(e => !e.command && !e.receipts && !e.witnesses && !('stackedOn' in e)))
    }
    frames.push({ revision: view.revision, pieces: positions(view) })
  } catch (e) { failure = e }
} })

async function at(instant) {
  while (Date.now() < instant) await wait(instant - Date.now())
}

async function send(method, cmd, instant) {
  if (instant) await at(instant)
  const sent = Date.now()
  const t = performance.now()
  const { ok, code, duplicate, view, path, costs } = await runner[method](cmd)
  const ms = performance.now() - t
  return { sent, ms, ok, code, duplicate, revision: view?.revision, path, costs }
}

let frontier, templates
async function run({ op, ...arg }) {
  if (failure) throw failure
  if (op === 'templates') {
    templates ??= (await import('./templates.mjs')).templatePeer(runner)
    return templates(arg)
  }
  if (op === 'frontier') {
    frontier ??= (await import('./frontier.mjs')).frontierPeer(runner)
    return frontier(arg)
  }
  if (op === 'host') {
    const host = Object.values(networkInterfaces()).flat().find(v => !v.internal && v.family === 'IPv4')?.address
    assert.ok(host, 'Missing Docker bridge address')
    const source = JSON.parse(readFileSync(new URL('../../examples/travel-five.json', import.meta.url)))
    if (arg.large) {
      source.campaign.scene.map.terrain = Array.from({ length: 96 }, () => Array(128).fill(1))
      const step = source.rules.types.Walker.actions.Walk
      step.when = step.when.replace('x < 36', 'x < 128').replace('y < 17', 'y < 96')
    }
    if (arg.blocked) source.campaign.scene.modes.Travel.blockPieces = true
    build = buildProject(source)
    session = createSession(build)
    runner.open(session, build)
    const { endpoint } = await runner.host({ host, port: 0, password: arg.password })
    return { endpoint, buildId: build.id }
  }
  if (op === 'join') {
    baseline = arg.baseline
    actor = arg.actor
    const { me } = await runner.join({ ...arg.options, name: actor })
    return me
  }
  if (op === 'check' || op === 'dispatch') return send(op, arg.cmd, arg.at)
  if (op === 'sketches') {
    const { seatColor } = await import('../../packages/runner/ui/brush.js')
    const end = Date.now() + 10000
    while (current?.sketches?.length !== arg.count && Date.now() < end) await wait(5)
    const { members, me, sketches } = runner.status()
    assert.equal(sketches.length, arg.count)
    const i = members.findIndex(m => m.id === me)
    assert.ok(i >= 0)
    return { color: seatColor(members[i], i), hash: digest(sketches), colors: sketches.map(s => s.color),
      owners: sketches.map(s => s.owner), save: actor ? null : digest(runner.save()) }
  }
  if (op === 'burst') {
    // No barrier between steps. Keep the intent's original revision across check and dispatch.
    await at(arg.at)
    const records = []
    for (let i = 0; i < arg.count; i++) {
      const start = Date.now()
      const { revision, entities } = current.view
      const { x, y } = entities[actor].position
      const cmd = {
        kind: 'action', actor, action: 'Walk', args: { x: x + (i % 2 ? -1 : 1), y },
        requestId: 'burst-' + actor + '-' + i, revision,
      }
      const check = await send('check', cmd)
      if (!check.ok) throw Error(actor + ' check #' + i + ': ' + check.code)
      await wait((i * 13 + Number(actor[1]) * 7) % 39)
      const result = await send('dispatch', cmd)
      records.push({ cmd, check, result })
      if (!result.ok) break
      if (i + 1 < arg.count) await at(start + 105 + Number(actor[1]) * 3)
    }
    return records
  }
  if (op === 'sync') {
    const end = Date.now() + 10000
    while (current?.view?.revision < arg.revision && Date.now() < end) await wait(2)
    if (failure) throw failure
    const { view, members, connection } = runner.status()
    assert.equal(view?.revision, arg.revision)
    assert.equal(connection, actor ? 'client' : 'host')
    assert.equal(members.filter(m => m.online).length, 6)
    if (arg.start) {
      initialRevision = view.revision
      recording = true
    }
    if (actor) {
      const rows = view.map.fog.rows
      const { x, y } = view.entities[actor].position
      for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
        const cell = rows[j][i]
        assert.equal(cell === '2', (i - x) ** 2 + (j - y) ** 2 <= 36)
        assert.equal(view.map.tiles[j][i], cell === '0' ? null : 1)
      }
    }
    return {
      digest: digest(view), mode: view.mode.id, turn: view.turns.current,
      pieces: positions(view), stacks: view.map.stacks ?? [],
      projections: arg.users?.map(user => digest(session.view(user))),
    }
  }
  if (op === 'audit') {
    recording = false
    if (actor) return { frames }
    const state = runner.save()
    assert.equal(state.journal.length, state.revision)
    const keys = new Set()
    const applied = []
    for (const [i, e] of state.journal.entries()) {
      assert.equal(e.command.revision, i)
      assert.equal(e.revision, i + 1)
      const key = e.user + '/' + e.command.requestId
      assert.ok(!keys.has(key), 'duplicate receipt')
      keys.add(key)
      if (e.kind !== 'assign') applied.push({ id: e.command.requestId, actor: e.command.actor,
        revision: e.revision, kind: e.command.kind, args: e.command.args, action: e.command.action })
    }
    const save = encodeSave(build, state)
    const reopened = createSession(build, { state: decodeSave(save, build) })
    const restored = reopened.view('gm')
    // The host view decorates free moves for the UI. Save v1 has no such field.
    assert.equal(digest(reopened.save().journal), digest(state.journal), 'saved command journal')
    assert.equal(digest(restored.journal), digest(current.view.journal), 'projected host journal')
    assert.equal(restored.mode.id, current.view.mode.id)
    assert.deepEqual(positions(restored), positions(current.view))
    return { frames, applied, saveBytes: save.length }
  }
  throw Error('Unknown QA operation')
}

const reply = msg => process.stdout.write(JSON.stringify(msg) + '\n')
reply({ version: process.version, os: process.platform, arch: process.arch })
for await (const line of createInterface({ input: process.stdin })) {
  try { reply({ value: await run(JSON.parse(line)) }) }
  catch (e) { reply({ error: e.stack }) }
}
recording = false
runner.close()
