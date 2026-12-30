// Real desktop controllers and Web HTTP documents over independent loopback TLS rooms.
// No simulated extension, fixed port, profile, filesystem save or pre-existing table.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { controller } from '../packages/runner/ui/dialogs.js'
import { openRules } from '../desktop/open-rules.js'
import { mediaVersion } from '../web/media.js'
import { open, room, roomPort, tab } from './web-client.js'

const state = game => game.table.status()
const sid = game => state(game).view.sessionId
const exchange = (game, op, payload = {}, sessionId = sid(game)) =>
  game.exchange('workshop.' + op, payload, sessionId)
const preview = async (game, edit, stamp) => exchange(game, 'preview', {
  stamp: stamp ?? (await exchange(game, 'list')).stamp, edit,
})
const apply = (game, plan, sessionId) => exchange(game, 'apply', { token: plan.token }, sessionId)
const blank = label => ({ kind: 'create', source: null, label })
const fighter = { kind: 'create', source: 'template:fighter', label: 'Дозорная', participant: true, position: { x: 1, y: 2 } }
const move = actor => ({ kind: 'action', actor, action: 'move', args: { x: 2, y: 2 } })
const sheet = (s, members = []) => ({ kind: 'paper', paperId: s.paper.id,
  page: members.length ? 'group' : 'personal', members })
const dot = { op: 'add', version: 0, line: { color: '#35623a', size: 9, points: [111, 32] } }
const gmOnly = /только действующему ведущему/
const outdated = /Партия изменилась/

async function until(ready) {
  const end = Date.now() + 10000
  while (!(await ready())) {
    if (Date.now() > end) assert.fail('Изменение не дошло до всех участников комнаты.')
    await pause(10)
  }
}

function game(t) {
  const table = gameController()
  t.after(() => table.close())
  return table
}

async function live(t) {
  const owner = game(t)
  owner.play(openRules())
  const password = randomUUID()
  const { endpoint } = await owner.table.host({ host: room.host, port: 0, password, name: 'Организатор' })
  async function join(name) {
    const client = game(t)
    await client.table.join({ ...endpoint, name, password })
    return client
  }
  const gm = await join('Тая'), player = await join('Лея'), spectator = await join('Павел')
  const seats = [owner, gm, player, spectator]
  const synced = () => until(() => seats.every(g => sid(g) === sid(owner)))
  async function delegate(from, to) {
    const previous = sid(from)
    assert.ok((await from.table.dispatch({ kind: 'delegate', player: state(to).me })).ok)
    await synced()
    assert.notEqual(sid(to), previous)
    assert.equal(state(to).view.role, 'gm')
    assert.deepEqual(seats.filter(g => !!state(g).extras?.workshop).map(g => state(g).me), [state(to).me])
  }
  await delegate(owner, gm)
  return { owner, gm, player, spectator, synced, delegate }
}

async function forbidden(member, catalog, plan) {
  assert.equal(state(member).view.role, 'player')
  assert.equal(state(member).extras?.workshop, undefined)
  await assert.rejects(exchange(member, 'list'), gmOnly)
  await assert.rejects(preview(member, blank('Подмена'), catalog.stamp), gmOnly)
  // Even a leaked, still valid token is insufficient and cannot be consumed by a bystander.
  await assert.rejects(apply(member, plan), gmOnly)
}

test('Мастерская · делегированный ГМ меняет живую партию ровно один раз, управление и приватные листы сохраняются', async t => {
  const { owner, gm, player, spectator, synced } = await live(t)
  const summary = await exchange(gm, 'list')
  assert.equal(summary.map.grid, 'square')
  assert.deepEqual(summary.entities, [])
  assert.ok(summary.formulas.length)
  assert.ok(summary.sources.some(item => item.id === fighter.source && item.canPlace))
  const hero = await preview(gm, fighter, summary.stamp)
  assert.equal(hero.id, summary.nextId)
  assert.equal(state(gm).view.entities[hero.id], undefined)
  assert.deepEqual(await apply(gm, hero), { ok: true, sessionId: sid(gm) })
  await synced()
  const assignee = state(player).me, watcher = state(spectator).me
  assert.ok((await gm.table.dispatch({ kind: 'assign', actor: hero.id, player: assignee })).ok)
  await until(() => state(player).view.entities[hero.id]?.controlled)
  await until(() => state(spectator).extras?.controllers?.[hero.id] === assignee)
  for (const seat of [owner, gm, player, spectator]) assert.equal(controller(state(seat), hero.id)?.name, 'Лея')
  assert.equal(state(spectator).view.assignments, undefined)
  assert.equal(controller({ ...state(spectator), view: { entities: { [hero.id]: { anonymous: true } } } }, hero.id), undefined)
  const previous = sid(gm), seats = owner.table.members()
  const catalog = await exchange(gm, 'list')
  const edit = blank('Сигнальная доска')
  const plan = await preview(gm, edit, catalog.stamp)
  assert.ok(plan.token && plan.lines.some(line => line.includes(edit.label)))
  assert.equal(plan.id, catalog.nextId)
  await forbidden(owner, catalog, plan)
  await forbidden(spectator, catalog, plan)
  for (const game of [owner, player, spectator])
    assert.doesNotMatch(JSON.stringify(state(game)), /Сигнальная доска|Подмена/)
  const personal = sheet(state(gm)), conversation = sheet(state(player), [assignee, watcher])
  assert.ok((await gm.table.dispatch({ ...personal, ...dot })).ok)
  assert.ok((await player.table.dispatch({ ...conversation, ...dot })).ok)
  assert.ok((await player.table.dispatch({ kind: 'sketch', board: 'start', op: 'add',
    line: { shape: 'arrow', color: '#9e7328', from: { x: 0.5, y: 0.5 }, to: { x: 2.5, y: 0.5 } } })).ok)
  const mapNotes = state(player).sketches
  assert.equal(mapNotes.length, 1)
  assert.equal(sid(owner), previous)
  assert.equal((await exchange(gm, 'list')).stamp, catalog.stamp)

  const race = await Promise.allSettled([apply(gm, plan, previous), apply(gm, plan, previous)])
  const successes = race.filter(r => r.status === 'fulfilled')
  assert.equal(successes.length, 1)
  assert.equal(race.find(r => r.status === 'rejected').reason.code, 'SESSION')
  const after = sid(gm)
  assert.notEqual(after, previous)
  assert.deepEqual(successes[0].value, { ok: true, sessionId: after })
  await synced()
  assert.deepEqual(owner.table.members(), seats)
  assert.equal(state(gm).view.role, 'gm')
  assert.equal(state(owner).view.role, 'player')
  for (const member of [owner, gm, player, spectator]) {
    const current = state(member)
    assert.equal(current.view.entities[plan.id].label, edit.label)
    assert.equal(current.view.entities[plan.id].type, 'NPBlank')
    assert.equal(current.paper.id, personal.paperId)
    assert.deepEqual(current.sketches, mapNotes)
  }
  assert.equal(state(player).view.entities[hero.id].controlled, true)
  assert.doesNotMatch(state(player).notice, /Дождитесь подтверждения управления/)
  assert.equal(state(spectator).view.entities[hero.id].controlled, false)
  assert.equal((await gm.table.check(personal)).sheet.lines[0].owner, state(gm).me)
  assert.equal((await owner.table.check(personal)).sheet.lines.length, 0)
  assert.equal((await spectator.table.check(conversation)).sheet.lines[0].owner, assignee)
  assert.equal((await gm.table.check(conversation)).code, 'FORBIDDEN')
  assert.equal((await owner.table.check(conversation)).code, 'FORBIDDEN')
  await assert.rejects(apply(gm, plan, previous), { code: 'SESSION' })
  await assert.rejects(apply(gm, plan), outdated)
  assert.equal((await exchange(gm, 'list')).entities.length, 2)
  assert.ok((await player.table.dispatch(move(hero.id))).ok)
  await until(() => state(gm).view.entities[hero.id].position.x === 2)
  assert.equal(sid(owner), after)
  const restored = game(t)
  restored.recover(owner.project(), owner.download())
  assert.equal(state(restored).view.entities[plan.id].label, edit.label)
  assert.equal(state(restored).view.entities[hero.id].position.x, 2)
  assert.deepEqual(state(restored).paper.pages, [])
  assert.ok(state(restored).view.pending.includes(hero.id))
  assert.equal(controller({ ...state(restored), members: state(gm).members }, hero.id), undefined)
})

test('Мастерская · ход, смена ведущего и новый предпросмотр отзывают прежнюю правку', async t => {
  const { owner, gm, spectator, player, delegate, synced } = await live(t)
  const pending = await preview(gm, blank('Устаревший эскиз'))
  const former = sid(gm)
  assert.ok((await gm.table.dispatch({ kind: 'time', amount: 1 })).ok)
  await assert.rejects(apply(gm, pending), outdated)
  assert.equal(sid(gm), former)
  const before = await exchange(gm, 'list')
  const replaced = await preview(gm, blank('Первый вариант'), before.stamp)
  const hidden = await preview(gm, { ...blank('Закрытый чертёж'), hidden: true }, before.stamp)
  assert.notEqual(hidden.token, replaced.token)
  await assert.rejects(apply(gm, replaced), outdated)
  assert.ok((await apply(gm, hidden)).ok)
  await synced()
  assert.equal(state(gm).view.entities[hidden.id].hidden, true)
  for (const other of [owner, spectator, player])
    assert.equal(state(other).view.entities[hidden.id], undefined)

  const abandoned = await preview(gm, blank('Заказ прошлого ведущего'))
  await delegate(gm, spectator)
  assert.equal(state(spectator).view.entities[hidden.id].label, 'Закрытый чертёж')
  assert.doesNotMatch(JSON.stringify(state(gm)), /Закрытый чертёж|Заказ прошлого ведущего/)
  await assert.rejects(apply(spectator, abandoned), outdated)
  const current = await exchange(spectator, 'list')
  const actual = await preview(spectator, blank('Правка нового ведущего'), current.stamp)
  await forbidden(gm, current, actual)
  assert.ok((await apply(spectator, actual)).ok)
  await synced()
  await delegate(spectator, gm)
  await assert.rejects(apply(gm, abandoned), outdated)
  await assert.rejects(exchange(spectator, 'list'), gmOnly)
  const final = await exchange(gm, 'list')
  assert.deepEqual(final.entities.map(e => e.label).sort(), ['Закрытый чертёж', 'Правка нового ведущего'])
  assert.doesNotMatch(JSON.stringify(state(spectator)), /Закрытый чертёж/)
})

async function document(app, options) {
  const client = tab(app, options)
  const { token } = await client.start()
  async function send(action, payload = {}, code = 200, { sessionId = client.view.sessionId, page = client.page } = {}) {
    const headers = { origin: new URL(app.url).origin, 'x-np-client': 'runner-v1', 'content-type': 'application/json',
      'x-np-session': token, 'x-np-before': client.last.marker, 'x-np-media': mediaVersion, 'x-np-page': String(page) }
    const response = await fetch(app.url + 'api/exchange', { method: 'POST', headers,
      body: JSON.stringify({ op: 'workshop.' + action, payload, sessionId }), signal: AbortSignal.timeout(10000) })
    const packet = await response.json()
    assert.equal(response.status, code, action + ' · ' + (packet.error || 'неожиданный ответ'))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    if (code !== 200) {
      assert.deepEqual(Object.keys(packet), ['error'])
      assert.doesNotMatch(packet.error, /[A-Za-z]:[\\/]|file:|Error:|\n\s+at |"token"/)
    }
    return packet
  }
  async function poll(condition) {
    await until(async () => condition((await client.send('status')).status))
  }
  return Object.assign(client, { exchange: send, poll })
}

test('Runner Web · чистый стол, назначение, смена редакции через HTTP и повторный вход документа', async t => {
  const app = await open(t)
  const host = await document(app, { owner: true })
  await host.send('blank', { source: 'open', map: true })
  assert.ok(host.view.map)
  assert.deepEqual(host.view.entities, {})
  const opts = { ...room, port: await roomPort(), password: randomUUID() }
  await host.send('host', opts)
  async function join(name) {
    const seat = await document(app, { joinPort: opts.port })
    await seat.send('join', { ...opts, name })
    return seat
  }
  const gm = await join('Тая'), player = await join('Лея'), spectator = await join('Инна')
  await host.send('status')
  const to = gm.last.status.me
  assert.ok((await host.dispatch({ kind: 'delegate', player: to }, randomUUID())).result.ok)
  const sync = async id => Promise.all([host, gm, player, spectator].map(p => p.poll(s => s.view?.sessionId === id)))
  await sync(host.view.sessionId)
  assert.equal(gm.view.role, 'gm')
  assert.equal(host.view.role, 'player')
  const { result: catalog } = await gm.exchange('list')
  const { result: hero } = await gm.exchange('preview', { stamp: catalog.stamp, edit: fighter })
  const created = await gm.exchange('apply', { token: hero.token })
  assert.equal(created.result.ok, true)
  assert.equal(created.status.view.sessionId, created.result.sessionId)
  await sync(created.result.sessionId)
  assert.ok((await gm.dispatch({ kind: 'assign', actor: hero.id, player: player.last.status.me }, randomUUID())).result.ok)
  await player.poll(s => s.view.entities[hero.id]?.controlled)
  const personal = sheet(player.last.status)
  assert.ok((await player.dispatch({ ...personal, ...dot }, randomUUID())).result.ok)
  const { result: { stamp } } = await gm.exchange('list')
  const previous = gm.view.sessionId
  const edit = blank('Табличка с номером')
  const { result: plan } = await gm.exchange('preview', { stamp, edit })
  for (const denied of [host, spectator]) {
    assert.equal(denied.last.status.extras?.workshop, undefined)
    assert.match((await denied.exchange('list', {}, 400)).error, gmOnly)
    assert.match((await denied.exchange('preview', { stamp, edit }, 400)).error, gmOnly)
    assert.match((await denied.exchange('apply', { token: plan.token }, 400)).error, gmOnly)
  }
  const applied = await gm.exchange('apply', { token: plan.token })
  const id = applied.status.view.sessionId
  assert.notEqual(id, previous)
  assert.deepEqual(applied.result, { ok: true, sessionId: id })
  assert.equal(applied.status.me, to)
  assert.equal(applied.status.view.entities[plan.id].label, edit.label)
  await sync(id)
  await gm.exchange('apply', { token: plan.token }, 400, { sessionId: previous })
  assert.match((await gm.exchange('apply', { token: plan.token }, 400)).error, outdated)
  assert.equal(spectator.view.entities[plan.id].label, edit.label)
  assert.equal(host.view.role, 'player')
  assert.equal(player.view.entities[hero.id].controlled, true)
  assert.doesNotMatch(player.last.status.notice, /Дождитесь подтверждения управления/)
  const read = p => p.send('check', { ...personal, sessionId: id, revision: p.view.revision, requestId: randomUUID() })
  assert.equal((await read(player)).result.sheet.lines[0].owner, player.last.status.me)
  assert.equal((await read(gm)).result.sheet.lines.length, 0)
  assert.ok((await player.dispatch(move(hero.id), randomUUID())).result.ok)
  await gm.poll(s => s.view.entities[hero.id].position.x === 2)
  const old = gm.page
  await gm.start()
  assert.equal(gm.last.status.me, to)
  assert.equal(gm.view.sessionId, id)
  await gm.exchange('list', {}, 410, { page: old })
  assert.equal((await gm.exchange('list')).result.entities.length, 2)
})
