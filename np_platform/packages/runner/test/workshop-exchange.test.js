import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { gameBuild } from '../qa/fixture.js'
import { createRunnerService } from '../index.js'

const sessionId = table => table.status().view.sessionId
const exchange = (table, token, op = 'workshop.apply') => table.exchange(op, { token }, sessionId(table))
const hand = player => ({ kind: 'delegate', player })
const stroke = {
  kind: 'sketch', board: 'маяк', op: 'add', requestId: 'map-stroke',
  line: { shape: 'arrow', color: '#674d32', from: { x: .5, y: .5 }, to: { x: 1.5, y: .5 } },
}
const page = (table, kind = 'personal', members = []) =>
  ({ kind: 'paper', paperId: table.status().paper.id, page: kind, members })
const mark = { op: 'add', version: 0, line: { points: [5, 6, 9, 25], color: '#d76224', size: 7 } }
const expired = { code: 'SESSION' }

function gate() {
  let open
  const wait = new Promise(resolve => { open = resolve })
  return { wait, open }
}

async function until(ready) {
  const end = Date.now() + 8000
  while (!ready()) {
    if (Date.now() > end) assert.fail('Изменение не дошло до получателя.')
    await pause(5)
  }
}

function party(t, apply) {
  const from = { ...gameBuild(), projectId: 'workshop-qa' }
  const to = structuredClone(from)
  to.id = 'fixture.2'
  to.script.entities.шлюпка = { type: 'Техник' }
  const engine = createSession(from)
  const owner = createRunnerService({ extensions: {
    exchange: (seat, op, payload) => apply({ seat, op, token: payload.token, replace }),
  } })
  t.after(() => owner.close())
  owner.open(engine, from)
  let commits = 0

  function replace(seat, options = {}, commit) {
    const next = engine.workshop(from, to)
    return owner.replace(next.session, to, () => { commit?.(); commits++ },
      { keepLeader: true, workshopSeat: seat, ...options })
  }
  return { owner, replace, to, commits: () => commits }
}

async function room(t, apply) {
  const state = party(t, apply), { owner } = state
  const password = 'Вахта в мастерской'
  const { endpoint } = await owner.host({ host: '127.0.0.1', port: 0, name: 'Организатор', password })
  async function join(name) {
    const guest = createRunnerService()
    t.after(() => guest.close())
    await guest.join({ ...endpoint, name, password })
    return guest
  }
  const gm = await join('Тая'), guest = await join('Лев')
  assert.ok(owner.dispatch(hand(gm.status().me)).ok)
  await until(() => [gm, guest].every(p => sessionId(p) === sessionId(owner)))
  return { ...state, gm, guest }
}

test('Мастерская по TLS. Квитанцию получает только запрос ведущего, который сменил редакцию', async t => {
  const pending = gate(), started = new Set()
  t.after(pending.open)
  const { owner, gm, guest, commits } = await room(t, async ({ seat, token, replace }) => {
    if (token !== 'commit') {
      started.add(token)
      await pending.wait
    } else replace(seat)
    // Neither this old-session value nor private replies from other RPCs may cross the boundary.
    return { secret: 'не выдавать' }
  })
  const before = sessionId(gm), me = gm.status().me, player = guest.status().me
  const seats = owner.members(), paper = gm.status().paper.id
  assert.ok((await gm.dispatch({ kind: 'assign', actor: 'ира', player })).ok)
  assert.ok((await gm.dispatch(stroke)).ok)
  assert.ok((await gm.dispatch({ ...page(gm), ...mark })).ok)
  assert.ok((await guest.dispatch({ ...page(guest, 'group', [player, me]), ...mark })).ok)
  const previous = gm.status().sketches
  assert.equal(previous.length, 1)
  const stale = [
    assert.rejects(exchange(gm, 'other'), expired),
    assert.rejects(exchange(gm, 'list', 'workshop.list'), expired),
    assert.rejects(exchange(guest, 'guest'), expired),
  ]
  await until(() => started.size === stale.length)
  const answer = await exchange(gm, 'commit')
  pending.open()
  await Promise.all(stale)
  const after = sessionId(owner)
  assert.notEqual(after, before)
  assert.deepEqual(answer, { ok: true, sessionId: after })
  assert.equal(commits(), 1)
  await until(() => sessionId(guest) === after)
  assert.equal(gm.status().me, me)
  assert.equal(gm.status().view.role, 'gm')
  assert.equal(owner.status().view.role, 'player')
  assert.deepEqual(owner.members(), seats)
  assert.ok(gm.status().view.entities.шлюпка)
  assert.equal(guest.status().view.entities.ира.controlled, true)
  assert.deepEqual(gm.status().sketches, previous)
  assert.deepEqual(guest.status().sketches, previous)
  assert.equal(gm.status().paper.id, paper)
  assert.equal((await gm.check(page(gm))).sheet.lines.length, 1)
  assert.equal((await owner.check(page(owner))).sheet.lines.length, 0)
  assert.equal((await gm.check(page(gm, 'group', [me, player]))).sheet.lines[0].owner, player)
  assert.equal(owner.status().paper.pages.length, 0)
  assert.equal((await gm.dispatch({ ...stroke, sessionId: before })).code, 'SESSION')
  assert.equal((await gm.dispatch({ ...page(gm), ...mark, sessionId: before })).code, 'SESSION')
  await assert.rejects(gm.exchange('workshop.apply', { token: 'commit' }, before), expired)
  assert.equal(commits(), 1)
})

test('Нет квитанции у копии места, игрока, другой операции, истёкшего запроса или отклонённого commit', async t => {
  let finished
  const { owner, gm, guest, commits, replace } = await room(t, ({ seat, token, replace }) => {
    if (token === 'finished') {
      finished = seat
      return { applied: false }
    }
    if (token === 'failed') replace(seat, {}, () => {
      throw Object.assign(Error('Правка отклонена.'), { expose: true, code: 'REJECTED' })
    })
    if (token === 'ordinary') replace()
    else replace(token === 'copy' ? { ...seat } : seat, { keepLeader: token !== 'handoff' })
  })
  const previous = sessionId(gm)
  await assert.rejects(exchange(gm, 'failed'), { code: 'REJECTED', message: 'Правка отклонена.' })
  await assert.rejects(exchange(gm, 'copy'), expired)
  await assert.rejects(exchange(gm, 'handoff'), expired)
  await assert.rejects(exchange(gm, 'wrong', 'workshop.list'), expired)
  await assert.rejects(exchange(guest, 'guest'), expired)
  assert.deepEqual(await exchange(gm, 'finished'), { applied: false })
  assert.throws(() => replace(finished), expired)
  assert.equal(sessionId(owner), previous)
  assert.equal(commits(), 0)
  // Replacing a game without the original trusted seat is never proof of this RPC.
  await assert.rejects(exchange(gm, 'ordinary'), expired)
  assert.notEqual(sessionId(owner), previous)
  assert.equal(commits(), 1)
})

test('Утрата и повторное получение роли до завершения обмена не возвращают право на старую правку', async t => {
  const suspended = gate(), entered = gate(), settled = gate()
  t.after(suspended.open)
  const { owner, gm, commits } = await room(t, async ({ seat, replace }) => {
    entered.open()
    await suspended.wait
    try { replace(seat); settled.open('committed') }
    catch (error) { settled.open(error.code) }
  })
  const rpc = assert.rejects(exchange(gm, 'late'), expired)
  await entered.wait
  assert.ok(owner.dispatch(hand(owner.status().me)).ok)
  await rpc
  assert.ok(owner.dispatch(hand(gm.status().me)).ok)
  await until(() => sessionId(gm) === sessionId(owner))
  suspended.open()
  assert.equal(await settled.wait, 'SESSION')
  assert.equal(commits(), 0)
  assert.equal(gm.status().view.role, 'gm')
  assert.equal(gm.status().view.entities.шлюпка, undefined)
})

test('Локальная мастерская сохраняет совместимые рисунки. Обычная смена редакции их сбрасывает', t => {
  const { owner, replace, to } = party(t)
  assert.ok(owner.dispatch(stroke).ok)
  const first = { ...page(owner), ...mark, requestId: 1 }
  assert.ok(owner.dispatch(first).ok)
  const before = owner.status()
  replace(undefined, { workshop: true })
  assert.deepEqual(owner.status().sketches, before.sketches)
  assert.equal(owner.check(page(owner)).sheet.lines.length, 1)
  assert.equal(owner.dispatch({ ...first, sessionId: before.view.sessionId }).code, 'SESSION')
  const second = { ...first, version: 1, line: { ...mark.line, points: [7, 22] } }
  assert.equal(owner.dispatch(second).ok, true)
  assert.equal(owner.dispatch(second).duplicate, true)
  assert.equal(owner.check(page(owner)).sheet.lines.length, 2)
  assert.equal(owner.dispatch({ ...stroke, sessionId: before.view.sessionId }).code, 'SESSION')
  assert.ok(owner.dispatch(stroke).ok)
  assert.equal(owner.status().sketches.length, 2)
  owner.replace(createSession(to), to, () => {}, { keepLeader: true })
  assert.deepEqual(owner.status().sketches, [])
})
