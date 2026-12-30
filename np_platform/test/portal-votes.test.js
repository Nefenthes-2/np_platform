import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { encodeProject } from '../packages/project/index.js'
import { mediaVersion } from '../web/media.js'
import { portalTable, step } from './portal-table.js'
import { open, room, roomPort, tab } from './web-client.js'

function game(t) {
  const gm = gameController()
  t.after(() => gm.close())
  return gm
}

const state = game => game.table.status()
const portal = game => state(game).view.portal
const tally = game => state(game).extras?.portal
const decide = (id, accept) => ({ kind: 'portal', id, accept })
const hide = (id, hidden) => ({ kind: 'zoneVisibility', id, hidden })

async function until(predicate) {
  const end = Date.now() + 15000
  while (!(await predicate())) {
    if (Date.now() > end) assert.fail('Изменение не дошло до участников комнаты.')
    await pause(10)
  }
}

async function live(t, options) {
  const gm = game(t)
  gm.play(portalTable(options))
  const password = randomUUID()
  const { endpoint } = await gm.table.host({ host: room.host, port: 0, password, name: 'Ведущая' })
  async function join(name) {
    const client = game(t)
    await client.table.join({ ...endpoint, name, password })
    return client
  }
  const a = await join('Мира'), b = await join('Юра')
  assert.ok(gm.table.dispatch(step(2)).ok)
  await until(() => portal(a) && portal(b))
  return { gm, a, b }
}

const vote = (game, choice, revision = portal(game)?.revision, extra = {}) =>
  game.exchange('portal.vote', { choice, revision, ...extra }, state(game).view.sessionId)

test('TLS · один голос на место, игроки меняют выбор, последнее слово за ведущей', async t => {
  const { gm, a, b } = await live(t)
  const { revision, choices } = portal(a)
  assert.deepEqual(choices.map(c => c.id), ['arch', 'stairs'])
  assert.equal(tally(gm).eligible, 2)
  assert.doesNotMatch(JSON.stringify(state(a)), /concealed|switcher|spawn/)
  const before = gm.table.save()
  await assert.rejects(vote(gm, 'arch'))
  await assert.rejects(vote(a, 'arch', revision, { player: state(b).me }))
  await assert.rejects(vote(a, 'missing'))
  assert.equal((await a.table.dispatch(decide('arch', true))).ok, false)
  await Promise.all([vote(a, 'stairs'), vote(b, null)])
  await vote(a, 'stairs')
  await until(() => tally(a)?.against === 1 && tally(b)?.choices[1].votes === 1)
  assert.equal(tally(a).own, 'stairs')
  assert.equal(tally(b).own, null)
  assert.equal(tally(gm).own, undefined)
  await vote(b, 'stairs')
  assert.deepEqual(tally(gm).choices.map(c => c.votes), [0, 2])
  assert.equal(tally(gm).against, 0)
  assert.deepEqual(gm.table.save(), before)
  assert.ok(gm.table.dispatch(decide('arch', true)).ok)
  await until(() => [gm, a, b].every(g => state(g).view.map.board.id === 'arch' && !tally(g) && !portal(g)))
  assert.deepEqual(state(a).view.entities.north.position, { x: 3, y: 3 })
  assert.notDeepEqual(state(a).view.entities.south.position, { x: 3, y: 3 })
  await assert.rejects(vote(a, 'stairs', revision))
})

test('TLS · отмена, скрытие, конец связи и новый вход не наследуют старые голоса', async t => {
  const { gm, a, b } = await live(t, { one: true })
  const { revision } = portal(a)
  await vote(b, 'arch')
  await b.table.leave()
  await until(() => tally(gm).eligible === 1 && !tally(gm).choices[0].votes)
  await vote(a, null)
  assert.ok(gm.table.dispatch(decide('arch', false)).ok)
  await until(() => !portal(a))
  assert.equal(state(a).view.map.board.id, 'start')
  assert.ok(gm.table.dispatch(step(1)).ok)
  assert.ok(gm.table.dispatch(step(2)).ok)
  await until(() => portal(a)?.revision > revision)
  assert.equal(tally(a).against, 0)
  await assert.rejects(vote(a, 'arch', revision))
  await vote(a, 'arch')
  assert.ok(gm.table.dispatch(hide('arch', true)).ok)
  await until(() => !portal(a) && !tally(a))
  assert.ok(!state(a).view.map.zones?.length)
  assert.ok(gm.table.dispatch(step(1)).ok)
  assert.ok(gm.table.dispatch(step(2)).ok)
  assert.equal(portal(gm), undefined)
})

test('TLS · передача роли сбрасывает опрос и старые полномочия', async t => {
  const { gm, a, b } = await live(t)
  await vote(a, 'stairs')
  const sid = state(a).view.sessionId
  assert.ok(gm.table.dispatch({ kind: 'delegate', player: state(a).me }).ok)
  await until(() => state(a).view.role === 'gm' && state(b).view.sessionId !== sid)
  assert.equal((await gm.table.dispatch(decide('arch', true))).ok, false)
  assert.equal(tally(a)?.choices[1].votes ?? 0, 0)
  await assert.rejects(b.exchange('portal.vote', { revision: 1, choice: 'arch' }, sid))
  if (!portal(a)) {
    assert.ok((await a.table.dispatch(step(1))).ok)
    assert.ok((await a.table.dispatch(step(2))).ok)
    await until(() => portal(gm))
  }
  await vote(gm, 'arch')
  await until(() => tally(a)?.choices[0].votes === 1)
  assert.ok((await a.table.dispatch(decide('stairs', true))).ok)
  await until(() => state(gm).view.map.board.id === 'stairs')
})

test('Web · голос из активного документа, обновление счётчиков и закрытие вопроса без перехода', async t => {
  const app = await open(t)
  const host = tab(app, { owner: true })
  await host.start()
  await host.send('npprj', encodeProject(portalTable({ one: true })))
  const opts = { ...room, port: await roomPort(), password: randomUUID() }
  await host.send('host', opts)
  const client = tab(app, { joinPort: opts.port })
  const { token } = await client.start()
  await client.send('join', { ...opts, name: 'Лена' })
  await host.send('status')
  assert.ok((await host.dispatch(step(2), randomUUID())).result.ok)
  await until(async () => (await client.send('status')).status.view?.portal)
  const { revision } = client.view.portal
  const headers = { origin: new URL(app.url).origin, 'x-np-client': 'runner-v1', 'content-type': 'application/json',
    'x-np-session': token, 'x-np-before': client.last.marker, 'x-np-media': mediaVersion, 'x-np-page': String(client.page) }
  const body = JSON.stringify({ op: 'portal.vote', payload: { choice: 'arch', revision }, sessionId: client.view.sessionId })
  const answer = await fetch(app.url + 'api/exchange', { method: 'POST', headers, body })
  assert.equal(answer.status, 200)
  assert.equal((await answer.json()).result.ok, true)
  await until(async () => (await host.send('status')).status.extras.portal.choices[0].votes === 1)
  assert.ok((await host.dispatch(decide('arch', false), randomUUID())).result.ok)
  await until(async () => !(await client.send('status')).status.extras.portal)
  assert.equal(client.view.map.board.id, 'start')
  assert.equal(client.view.portal, undefined)
})

test('TLS · текстура закрытой двери уходит из всех гостевых представлений', async t => {
  const data = (await readFile(new URL('../web/portraits/panel.png', import.meta.url))).toString('base64')
  const { gm, a, b } = await live(t, { one: true, texture: { name: 'Фактура', mime: 'image/png', data } })
  await until(() => [a, b].every(g => state(g).portraits.weave))
  assert.equal(state(a).portraits.weave, 'data:image/png;base64,' + data)
  const { revision } = portal(a)
  assert.ok(gm.table.dispatch(hide('arch', true)).ok)
  await until(() => [a, b].every(g => !portal(g) && !state(g).portraits.weave))
  assert.ok(state(gm).portraits.weave)
  assert.doesNotMatch(JSON.stringify(state(b)), /weave|concealed/)
  await assert.rejects(vote(a, 'arch', revision))
  assert.ok(gm.table.dispatch(hide('arch', false)).ok)
  await until(() => [a, b].every(g => state(g).portraits.weave))
  assert.equal(portal(a), undefined)
})
