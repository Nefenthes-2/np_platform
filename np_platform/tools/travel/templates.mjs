// Six separate containers. The guest images have no generated templates,
// artwork or saves. A room, invitations and player seats live across both trips.
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'

const digest = value => createHash('sha256').update(value).digest('hex')
const photo = new URL('../../examples/art/tidegate-court.jpg', import.meta.url)
const actors = ['p1', 'p2', 'p3', 'p4', 'p5']

export function templatePeer(runner) {
  let game, source, original, template, library, art, home
  const send = (kind, body = {}) => {
    const { sessionId, revision } = runner.status().view
    const reply = game.table.dispatch({ kind, sessionId, revision, requestId: randomUUID(), ...body })
    assert.ok(reply.ok, reply.message)
  }
  const trip = () => ({ options: { template, grid: template.grid, actors, seed: 'Сигнал за перевалом' } })
  return async ({ start, step, waitFor, message }) => {
    if (start) {
      const { gameController } = await import('../../desktop/game.js')
      const host = Object.values(networkInterfaces()).flat().find(v => !v.internal && v.family === 'IPv4')?.address
      assert.ok(host, 'Missing Docker bridge address')
      source = JSON.parse(readFileSync(new URL('../../examples/travel-five.json', import.meta.url)))
      source.rules.grid = 'both'
      game = gameController({ runner: () => runner })
      game.play(source, { seed: 414 })
      const { endpoint } = await runner.host({ host, port: 0, password: start })
      return endpoint
    }
    if (message) return runner.sendChat(message)
    if (step === 'open') {
      original = digest(game.download())
      home = runner.status().view
      const { presetGenerator } = await import('../../packages/engine/wilderness.js')
      const data = readFileSync(photo)
      art = digest(data)
      const image = { data: data.toString('base64'), name: 'court.jpg', mime: 'image/jpeg' }
      const heat = Array.from({ length: 25 }, (_, i) => i % 5 > 2 ? 100 : 0)
      template = {
        ...presetGenerator('blank'), name: 'Разведка', grid: 'square', fog: true, radius: 5,
        backgrounds: [{ asset: 'newArt', weight: 99 }],
        siteCount: 1, sites: [{ label: 'Шахта', weight: 50, heat, secret: 'Подъёмник работает ночью' }],
        entityCount: 4, entities: [{ label: 'Образец', min: 2, max: 4, interaction: 'take',
          weight: 40, heat, icon: 'bag', secret: 'Запасной аккумулятор' }],
      }
      library = game.generators('write', { stamp: game.generators('catalog').stamp, templates: [template], assets: { newArt: image } })
      send('excursion', trip())
    }
    if (step === 'edit') {
      const before = runner.status().view
      template = { ...template, grid: 'hex', fog: false, name: 'Обратный путь' }
      library = game.generators('write', { stamp: game.generators('catalog').stamp, templates: [template] })
      assert.deepEqual(runner.status().view, before)
      assert.equal(runner.status().excursion.options.template.grid, 'square')
      const { gameController } = await import('../../desktop/game.js')
      const copy = gameController()
      try {
        copy.play(source)
        const bytes = game.download()
        copy.restore(bytes)
        assert.deepEqual(copy.generators('catalog').templates, [template])
        assert.equal(copy.table.status().excursion.options.template.grid, 'square')
        // A new game asks for confirmation of both sets of grants.
        const read = b => JSON.parse(b).value
        const expected = read(bytes), reopened = read(copy.download())
        for (const [a, b] of [[expected, reopened], [expected.excursion.state, reopened.excursion.state]]) {
          assert.deepEqual(a.pending, [])
          assert.deepEqual([...b.pending].sort(), actors)
          b.pending = []
        }
        assert.equal(digest(JSON.stringify(reopened)), digest(JSON.stringify(expected)))
      } finally { copy.close() }
    }
    if (step === 'replace') send('replaceTrip', trip())
    if (step === 'return') {
      send('returnTrip')
      const resumed = runner.status().view
      assert.deepEqual({ ...resumed, sessionId: home.sessionId }, home)
      assert.equal(game.generators('catalog').templates[0].name, library.templates[0].name)
      game.generators('reset', { stamp: game.generators('catalog').stamp })
      assert.equal(digest(game.download()), original)
    }
    const until = Date.now() + 25000
    while (waitFor) {
      const { connection, view } = runner.status()
      assert.equal(connection, 'client')
      if (view.sessionId === waitFor.sessionId && view.revision === waitFor.revision) break
      assert.ok(Date.now() < until, 'Guest did not receive ' + waitFor.stage)
      await wait(10)
    }
    const state = runner.status()
    const { portraits, view, chat, members } = state
    assert.equal(members.filter(m => m.online).length, 6)
    if (!game) {
      assert.equal(existsSync(photo), false)
      assert.equal(view.role, 'player')
      assert.equal(state.excursion, undefined)
      assert.doesNotMatch(JSON.stringify(view), /Сигнал за перевалом|Подъёмник работает ночью|Запасной аккумулятор|generatorLibrary|assignments/)
      if (view.map.fog) {
        assert.equal(view.map.background, undefined)
        assert.equal(portraits.newArt, undefined)
      }
    } else if (state.excursion) {
      assert.equal(state.excursion.spawns.length, 4)
      assert.equal(state.excursion.sites.length, 1)
      assert.ok(state.excursion.spawns.every(p => p.x >= 16))
    }
    const background = portraits.newArt && digest(Buffer.from(portraits.newArt.split(',')[1], 'base64'))
    if (game && state.excursion) assert.equal(background, art)
    return {
      sessionId: view.sessionId, revision: view.revision, grid: view.map.grid ?? 'square',
      assigned: Object.values(view.entities).filter(e => e.assigned).map(e => e.id),
      players: Object.fromEntries(actors.filter(a => view.entities[a]).map(a => {
        const { position, fields } = view.entities[a]
        return [a, { ...position, steps: fields.шаги ?? fields.steps }]
      })),
      background, fog: !!view.map.fog, chat: chat.at(-1)?.text,
    }
  }
}

export async function runTemplates([gm, ...guests], report) {
  const password = randomUUID()
  const endpoint = await gm.rpc('templates', { start: password })
  const ids = await Promise.all(guests.map(g => g.rpc('join', { actor: g.role, options: { ...endpoint, password } })))
  for (const [i, actor] of actors.entries()) {
    const result = await gm.rpc('dispatch', { cmd: { kind: 'assign', actor, player: ids[i] } })
    assert.ok(result.ok)
  }
  await guests[1].rpc('templates', { message: 'Отряд в сборе' })
  const checkpoints = report.checkpoints = []
  const sync = async (stage, step) => {
    const host = await gm.rpc('templates', { step })
    const { sessionId, revision, grid } = host
    const frames = await Promise.all(guests.map(g => g.rpc('templates', { waitFor: { sessionId, revision, stage } })))
    for (const [i, frame] of frames.entries()) {
      const actor = actors[i]
      assert.deepEqual(frame.assigned, [actor])
      assert.deepEqual(frame.players[actor], host.players[actor])
      assert.equal(frame.chat, 'Отряд в сборе')
      assert.equal(frame.grid, grid)
      assert.equal(frame.background, grid === 'hex' ? host.background : undefined)
      assert.equal(frame.fog, grid !== 'hex')
    }
    if (step) checkpoints.push({ stage, grid, revision })
    return host
  }
  const timings = []
  async function walk(first) {
    let host = first
    for (let i = 1; i <= 8; i++) {
      const targets = actors.map(a => {
        const { x, y } = first.players[a]
        return { x: x + (i % 2) * (x === 1 ? -1 : 1), y }
      })
      const at = Date.now() + 50
      const { sessionId, revision } = host
      const replies = await Promise.all(guests.map((g, j) => g.rpc('dispatch', { at,
        cmd: { sessionId, revision, actor: actors[j], kind: 'action', action: 'Идти', args: targets[j] } })))
      for (const r of replies) {
        assert.ok(r.ok && !r.duplicate, r.code || 'Duplicate')
        timings.push(r.ms)
      }
      host = await sync(first.grid + '-' + i)
      assert.equal(host.revision, revision + 5)
      for (const [j, actor] of actors.entries()) assert.deepEqual(host.players[actor], { ...targets[j], steps: i })
    }
    return host
  }
  const first = await sync('fog', 'open')
  const last = await walk(first)
  const edited = await sync('edited', 'edit')
  assert.deepEqual(edited, last)
  const invalid = await guests[0].rpc('dispatch', { cmd: { kind: 'replaceTrip' } })
  assert.equal(invalid.code, 'FORBIDDEN')
  const next = await sync('artwork', 'replace')
  assert.notEqual(first.sessionId, next.sessionId)
  assert.equal(next.grid, 'hex')
  assert.ok(next.background)
  await walk(next)
  const back = await sync('home', 'return')
  assert.notEqual(back.sessionId, first.sessionId)
  assert.notEqual(back.sessionId, next.sessionId)
  timings.sort((a, b) => a - b)
  report.summary = {
    seats: guests.length, accepted: timings.length, stale: 0, duplicated: 0,
    medianMs: +timings[Math.floor(timings.length / 2)].toFixed(2),
    p95Ms: +timings[Math.ceil(timings.length * 0.95) - 1].toFixed(2),
    background: next.background, saveRestored: true, campaignRestored: true,
  }
}
