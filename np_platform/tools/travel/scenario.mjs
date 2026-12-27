import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

const elapsed = values => {
  const list = [...values].sort((a,b) => a - b)
  const p = k => +list[Math.ceil(list.length * k) - 1].toFixed(2)
  return { samples: values.length, median: p(.5), p95: p(.95), max: p(1) }
}
const visible = (pieces, actor) => {
  const [x,y] = pieces[actor]
  return Object.fromEntries(Object.entries(pieces).filter(([, [a,b]]) => (x-a)**2 + (y-b)**2 <= 36))
}

async function drawingRound(gm, guests, users, allAtOnce) {
  const desks = [gm, ...guests]
  const read = sizes => Promise.all(desks.map((desk,i) => desk.rpc('sketches', { count: sizes[i] })))
  const empty = desks.map(() => 0)
  const [before, ...players] = await read(empty)
  assert.equal(new Set([before, ...players].map(p => p.color)).size, 6)
  const curves = players.map(({color}, i) => ({
    kind: 'sketch', board: 'plaza', op: 'add', requestId: 'ink-' + i,
    line: {
      shape: ['inward', 'line', 'arrow'][i % 3], color,
      from: { x: 1.04, y: 5.52 + i * .2 }, to: { x: 4.65, y: 5.58 + i * .2 },
      via: Array.from({length: 126}, (_,k) => ({
        x: +(1.05 + k * .028).toFixed(3),
        y: +(5.52 + i * .2 + Math.sin(k / 20) * .32).toFixed(3),
      })),
    },
  }))
  const results = await allAtOnce(curves)
  assert.ok(results.every(r => r.ok), JSON.stringify(results))
  const [board, ...copies] = await read(desks.map(() => 5))
  assert.ok(copies.every(c => c.hash === board.hash))
  assert.equal(board.save, before.save)
  assert.deepEqual(board.colors.sort(), players.map(p => p.color).sort())
  assert.deepEqual(board.owners.sort(), [...users].sort())
  const again = await allAtOnce(curves)
  assert.ok(again.every(r => r.ok && r.duplicate))
  // Only the first three players know the northern part of the plaza.
  const north = { ...curves[0], requestId:'north', line: {
    ...curves[0].line, from:{ x:1.6,y:1.5 }, via:[{ x:2.2,y:1.25 }], to:{ x:3.26,y:1.7 },
  } }
  assert.ok((await guests[0].rpc('dispatch', { cmd:north })).ok)
  const counts = [6, 6, 6, 6, 5, 5]
  const filtered = await read(counts)
  assert.ok(filtered.slice(1,4).every(row => row.hash === filtered[0].hash))
  assert.ok(filtered.slice(4).every(row => row.hash === board.hash))
  assert.equal((await guests[4].rpc('dispatch', { cmd:north })).ok, false)
  const clear = { kind:'sketch', board:'plaza', op:'clearAll' }
  assert.equal((await guests[0].rpc('dispatch', { cmd: clear })).ok, false)
  assert.ok((await gm.rpc('dispatch',{ cmd: clear })).ok)
  const [after] = await read(empty)
  assert.equal(after.save, before.save)
  return { lines:6, colors:board.colors, points:128, owners:5, duplicateChecks:5,
    visible:counts.slice(1), matchingCopies:5, unchangedSave:true, timingMs:elapsed(results.map(r => r.ms)) }
}

export async function runTravel([gm, ...guests], report) {
  const password = randomUUID()
  const { endpoint, buildId } = await gm.rpc('host', { password, large: report.large, blocked: report.blocked })
  report.buildId = buildId
  const actors = guests.map(p => p.role)
  const users = await Promise.all(guests.map(g => g.rpc('join', { actor: g.role, baseline: report.baseline, options: { ...endpoint, password } })))
  assert.equal(new Set(users).size, 5)
  for (const [i, player] of users.entries()) {
    const reply = await gm.rpc('dispatch', { cmd: { kind: 'assign', actor: actors[i], player } })
    assert.ok(reply.ok)
  }
  let revision = 5
  const checkpoints = report.checkpoints = []
  async function sync(stage) {
    const start = checkpoints.length === 0
    const [host, ...views] = await Promise.all([gm.rpc('sync', { revision, users, start }),
      ...guests.map(p => p.rpc('sync', { revision, start }))])
    for (const [i,v] of views.entries()) {
      assert.equal(v.digest, host.projections[i], guests[i].role + ' stale projection after ' + stage)
      assert.deepEqual(v.pieces, visible(host.pieces, actors[i]))
      const groups = host.stacks.map(({ x, y, ids }) => ({ x, y, ids: ids.filter(id => id in v.pieces) }))
      assert.deepEqual(v.stacks, groups.filter(group => group.ids.length > 1))
    }
    checkpoints.push({ stage, revision, mode: host.mode, turn: host.turn, pieces: host.pieces, matchingViews: 5 })
    return host
  }
  const initial = await sync('ready')
  assert.equal(initial.mode, 'Travel')
  const lateral = (i,x,y=2+2*i,kind='action') => ({
    actor: actors[i], action: 'Walk', args: { x, y }, kind, revision, requestId: 'r' + revision + '-' + actors[i],
  })
  const checkAll = cmds => Promise.all(cmds.map((cmd,i) => guests[i].rpc('check', { cmd })))
  const allAtOnce = cmds => {
    const at = Date.now() + 100
    return Promise.all(cmds.map((cmd,i) => guests[i].rpc('dispatch', { cmd, at })))
  }
  if (report.ink) report.sketches = await drawingRound(gm, guests, users, allAtOnce)
  const first = actors.map((_,i) => lateral(i,3))
  const checks = await checkAll(first)
  assert.ok(checks.every(r => r.ok))
  const replies = await allAtOnce(first)
  const accepted = replies.filter(r => r.ok).length
  report.firstWave = { revision, accepted, results: replies.map(r => r.code ?? 'ok'), checks: checks.map(r => r.ok),
    spreadMs: Math.max(...replies.map(r => r.sent)) - Math.min(...replies.map(r => r.sent)) }
  console.log('Same revision', report.firstWave)
  if (report.baseline) {
    assert.equal(accepted, 1)
    assert.equal(replies.filter(r => r.code === 'STALE').length, 4)
    revision++
    await sync('legacy')
    report.summary = report.firstWave
    return
  }
  assert.equal(accepted, 5)
  const receiptById = new Map(), framesMs = [], checkMs = [], delays = [], spreads = []
  const denials = {}
  let rebased = 0, duplicates = 0, stale = 0
  const perActor = Object.fromEntries(actors.map(id => [id, 0]))
  function acceptedOnce(cmd, result, paidSteps) {
    assert.ok(result.ok && !result.duplicate, JSON.stringify({ cmd, result }))
    assert.ok(!receiptById.has(cmd.requestId), cmd.requestId)
    receiptById.set(cmd.requestId, { cmd, committed: result.revision, paidSteps })
    revision++
  }
  function denied(reply, code) {
    assert.equal(reply.ok, false)
    assert.equal(reply.code, code)
    denials[code] = (denials[code] ?? 0) + 1
  }
  function independent(cmd, check, result, steps) {
    if (check.code === 'STALE' || result.code === 'STALE') stale++
    assert.equal(check.ok, true, JSON.stringify({ cmd, check }))
    if (cmd.kind === 'route') assert.equal(check.path.length, steps)
    assert.equal(check.costs.find(e => e.id === cmd.actor && e.field === 'energy')?.amount, steps)
    acceptedOnce(cmd, result)
    perActor[cmd.actor]++
    if (cmd.revision < result.revision - 1) rebased++
    checkMs.push(check.ms)
    framesMs.push(result.ms)
    delays.push(result.sent + result.ms - check.sent)
  }
  function wave(cmds, checks, replies, steps) {
    const times = replies.map(r => r.sent)
    spreads.push(Math.max(...times) - Math.min(...times))
    for (const [i,cmd] of cmds.entries()) independent(cmd, checks[i], replies[i], steps)
  }

  wave(first, checks, replies, 1)
  await sync('five steps')
  const repeated = await Promise.all(first.map((cmd,i) => guests[i].rpc('dispatch', { cmd })))
  assert.ok(repeated.every(r => r.ok && r.duplicate && r.revision === revision))
  duplicates += repeated.length
  denied(await guests[0].rpc('dispatch', { cmd: { ...first[0], args: { x: 2, y: 2 } } }), 'CONFLICT')
  denied(await guests[0].rpc('dispatch', { cmd: { ...first[0], requestId: 'old-own' } }), 'STALE')
  denied(await guests[0].rpc('dispatch', { cmd: { kind: 'action', actor: 'p1', action: 'Signal',
    args: {}, requestId: 'old-signal', revision: 5 } }), 'STALE')
  denied(await guests[0].rpc('dispatch', { cmd: lateral(1,4) }), 'CONTROL')
  await sync('replays and strict commands')

  // Five simultaneous clients, all holding the same original revision.
  let x = 3
  for (let i = 1; i < 54; i++) {
    const length = i < 48 ? 1 : 2
    x += i < 48 ? (i % 24 < 12 ? 1 : -1) : (i % 2 ? -2 : 2)
    const cmds = actors.map((_,j) => lateral(j,x,undefined,length === 1 ? 'action' : 'route'))
    const expected = await checkAll(cmds)
    const results = await allAtOnce(cmds)
    wave(cmds, expected, results, length)
    if ((i + 1) % 12 === 0) await sync('wave ' + (i + 1))
  }
  assert.equal(x, 2)
  await sync('parallel routes')
  console.log('Synchronized waves', revision, elapsed(framesMs))

  // No per-step coordination here. Each client checks, waits a different length,
  // dispatches once and starts its next move on its own local clock.
  const count = 48, at = Date.now() + 150
  const synchronized = framesMs.length
  const bursts = await Promise.all(guests.map(g => g.rpc('burst', { count, at })))
  for (const records of bursts) {
    for (const { cmd, check, result } of records) independent(cmd, check, result, 1)
    assert.equal(records.length, count)
  }
  const last = await sync('five continuous runners')
  for (const [i,id] of actors.entries()) assert.deepEqual(last.pieces[id], [2,2+i*2,108,1000,0])
  for (const id of actors) assert.equal(perActor[id], spreads.length + count)
  assert.equal(stale, 0)
  report.parallel = {
    requests: framesMs.length, simultaneousWaves: spreads.length, independentBursts: count * guests.length,
    stale, rebased, perActor, sendSpreadMs: elapsed(spreads), checkMs: elapsed(checkMs), dispatchMs: elapsed(framesMs),
    barrierDispatchMs: elapsed(framesMs.slice(0, synchronized)),
    continuousDispatchMs: elapsed(framesMs.slice(synchronized)),
    continuousCheckToReplyMs: elapsed(delays.slice(synchronized)),
    checkToReplyMs: elapsed(delays),
  }
  console.log('Independent moves', report.parallel)

  // Both contenders saw an empty cell. The three other lanes must not stall.
  const race = actors.map((_,i) => lateral(i,3,i < 2 ? 3 : undefined))
  assert.ok((await checkAll(race)).every(r => r.ok))
  const contested = await allAtOnce(race)
  const winner = contested.slice(0,2).findIndex(r => r.ok)
  assert.notEqual(winner, -1)
  const loser = 1 - winner
  for (const [i,r] of contested.entries()) {
    if (i === loser) denied(r,'OCCUPIED')
    else acceptedOnce(race[i],r)
  }
  const after = await sync('one winner')
  assert.deepEqual(after.pieces[actors[loser]], last.pieces[actors[loser]])
  assert.deepEqual(after.pieces[actors[winner]], [3,3,109,1000,0])
  const same = await guests[winner].rpc('dispatch', { cmd: race[winner] })
  assert.ok(same.ok && same.duplicate)
  duplicates++
  report.race = { winner: actors[winner], loser: actors[loser], code: contested[loser].code }

  // Pass through the winner, then cross the diagonals simultaneously on the return.
  const passage = lateral(loser, 4, 2 + 2 * winner, 'route')
  const preview = await guests[loser].rpc('check', { cmd: passage })
  assert.ok(preview.ok, preview.code)
  const paid = report.blocked ? 3 : 2
  assert.equal(preview.costs[0].amount, paid)
  assert.equal(preview.path.length, paid)
  if (report.blocked) assert.ok(!preview.path.some(c => c.x === 3 && c.y === 3))
  else assert.deepEqual(preview.path, [{ x: 3, y: 3 }, passage.args])
  report.race.passage = { paid, path: preview.path }
  acceptedOnce(passage, await guests[loser].rpc('dispatch', { cmd: passage }), paid)
  const other = lateral(winner, 4, 2 + 2 * loser)
  acceptedOnce(other, await guests[winner].rpc('dispatch', { cmd: other }))
  const crossed = await sync(report.blocked ? 'detour' : 'pass through')
  assert.equal(crossed.pieces[actors[loser]][2], 108 + paid)
  const back = actors.map((_,i) => lateral(i,2,undefined,i < 2 ? 'route' : 'action'))
  const routes = await checkAll(back)
  assert.deepEqual(routes[0].path[0], { x: 3, y: 3 })
  assert.deepEqual(routes[1].path[0], { x: 3, y: 3 })
  const returned = await allAtOnce(back)
  returned.forEach((result,i) => acceptedOnce(back[i], result))
  const home = await sync('simultaneous crossings')
  for (const [i, id] of actors.entries()) assert.equal(home.pieces[id][2], i === loser ? 110 + paid : i === winner ? 112 : 110)

  // A fresh choice of a visible companion is different from the earlier race.
  // Gather on p3. Only p1 leaves to trigger the encounter, beyond the others' sight.
  const formation = report.blocked ? {} : { p2: [2,5], p4: [3,6], p5: [2,7] }
  if (!report.blocked) {
    const ids = ['p3']
    for (const i of [1,3,4,0]) {
      const cmd = lateral(i,2,6,'route')
      const check = await guests[i].rpc('check', { cmd })
      assert.ok(check.ok, check.code)
      assert.equal(check.path.length, Math.abs(4-2*i))
      acceptedOnce(cmd, await guests[i].rpc('dispatch', { cmd }))
      ids.push(actors[i])
      const group = await sync('joining p3: ' + actors[i])
      assert.deepEqual(group.stacks, [{ x:2, y:6, ids }])
    }
    const leave = lateral(0,2,2,'route')
    acceptedOnce(leave, await guests[0].rpc('dispatch', { cmd: leave }))
    const remaining = await sync('one traveller leaves')
    assert.deepEqual(remaining.stacks, [{ x:2, y:6, ids:ids.slice(0,-1) }])
    report.gathering = { ids, remaining: remaining.stacks, formation }
  }
  for (let target = 7; target <= 32; target += 5) {
    const route = lateral(0,target,2,'route')
    acceptedOnce(route, await guests[0].rpc('dispatch', { cmd: route }))
    await wait(100)
  }
  const edge = await sync('last free cell')
  assert.equal(edge.mode,'Travel')
  assert.equal(edge.pieces.p1[0],32)
  const old = actors.map((_,i) => lateral(i,i ? 3 : 33, i && !report.blocked ? 6 : undefined))
  assert.ok((await checkAll(old)).every(r => r.ok))
  acceptedOnce(old[0], await guests[0].rpc('dispatch', { cmd: old[0] }))
  const tooLate = await Promise.all(guests.slice(1).map((g,i) => g.rpc('dispatch', { cmd: old[i+1] })))
  tooLate.forEach(r => denied(r,'STALE'))
  const battle = await sync('Fight stops pending movement')
  assert.equal(battle.mode,'Fight')
  assert.equal(battle.turn,'p1')
  assert.deepEqual(battle.stacks, [])
  for (const actor of actors.slice(1)) {
    const before = edge.pieces[actor]
    assert.deepEqual(battle.pieces[actor], [...(formation[actor] ?? before.slice(0,2)), ...before.slice(2)])
  }
  const p2Step = () => lateral(1,3,report.blocked ? 4 : 5)
  denied(await guests[1].rpc('dispatch', { cmd: p2Step() }), 'TURN')
  const step = lateral(0,34)
  acceptedOnce(step, await guests[0].rpc('dispatch', { cmd: step }))
  denied(await guests[0].rpc('dispatch', { cmd: { ...step, args: { x: 35, y: 2 }, requestId: 'old-fight' } }), 'STALE')
  const end = { actor: 'p1', kind: 'endTurn', requestId: 'end-fight', revision }
  acceptedOnce(end, await guests[0].rpc('dispatch', { cmd: end }))
  assert.equal((await sync('second turn')).turn, 'p2')
  const second = p2Step()
  acceptedOnce(second, await guests[1].rpc('dispatch', { cmd: second }))
  const finish = await sync('second actor moves')

  const [authority, ...clients] = await Promise.all([gm,...guests].map(g => g.rpc('audit')))
  const recorded = new Set(authority.applied.map(entry => entry.id))
  const dropped = [...receiptById.keys()].filter(id => !recorded.has(id)).length
  const doubled = authority.applied.length - recorded.size
  assert.equal(dropped, 0, 'acknowledged but missing from the host journal')
  assert.equal(doubled, 0, 'duplicate journal entry')
  assert.equal(authority.applied.length, receiptById.size)
  assert.equal(authority.frames.length, revision - 5)
  const expected = structuredClone(initial.pieces)
  let fighting = false
  for (const [i,entry] of authority.applied.entries()) {
    const { cmd, committed, paidSteps } = receiptById.get(entry.id)
    assert.equal(entry.revision, committed)
    assert.equal(entry.actor, cmd.actor)
    assert.equal(entry.kind, cmd.kind)
    assert.equal(entry.action, cmd.action)
    assert.deepEqual(entry.args, cmd.args)
    if (cmd.action === 'Walk') {
      const row = expected[cmd.actor]
      const distance = Math.max(Math.abs(cmd.args.x-row[0]),Math.abs(cmd.args.y-row[1]))
      if (cmd.kind === 'action') assert.equal(distance, 1)
      row[0] = cmd.args.x
      row[1] = cmd.args.y
      row[2] += paidSteps ?? distance
      row[3] = fighting ? row[3] - (paidSteps ?? distance) : 1000
    }
    if (cmd.requestId === old[0].requestId) {
      fighting = true
      for (const [id, point] of Object.entries(formation)) expected[id].splice(0, 2, ...point)
    }
    assert.equal(authority.frames[i].revision, committed)
    assert.deepEqual(authority.frames[i].pieces, expected)
    for (const [j,client] of clients.entries()) {
      assert.equal(client.frames[i].revision, committed)
      assert.deepEqual(client.frames[i].pieces, visible(expected,actors[j]))
    }
  }
  for (const client of clients) assert.equal(client.frames.length, authority.frames.length)
  assert.deepEqual(expected, finish.pieces)
  report.summary = {
    sketches: report.sketches,
    parallel: report.parallel, race: report.race, gathering: report.gathering, deliberateRefusals: denials, duplicateConfirmations: duplicates,
    committed: receiptById.size, revision, paidSteps: Object.values(expected).reduce((s,r) => s+r[2],0),
    playerFramesChecked: clients.length * authority.frames.length,
    completeViewsChecked: clients.length * checkpoints.length, saveBytes: authority.saveBytes, savedAndRestored: true,
    dropped, doubled, final: finish.pieces,
  }
}
