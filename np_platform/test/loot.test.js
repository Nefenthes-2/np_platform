import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { table } from '../packages/engine/qa/table.js'
import { buildProject, decodeProject, decodeSave, encodeProject } from '../packages/project/index.js'

const project = JSON.parse(await readFile(new URL('../examples/loot.json', import.meta.url), 'utf8'))
const action = (actor, action, args = {}) => ({
  kind: 'action', actor, action, args: typeof args === 'string' ? { цель: args } : args,
})
const route = (actor, x, y) => ({ ...action(actor, 'Идти', { x, y }), kind: 'route' })
const pick = (actor, color, pile = 'pile') => action(actor, color === 'red' ? 'ВзятьАлую' : 'ВзятьСинюю', pile)
const drop = (actor, x, y) => action(actor, 'Выложить', { x, y })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const again = actor => action(actor, 'НоваяВахта')
const heroes = ['ira', 'lev']
const items = ['rubyLens', 'skyLens']
const view = game => game.table.status().view

function game(t) {
  const instance = gameController()
  t.after(() => instance.close())
  return instance
}

// Сверяем ID, а не только количество. Установленная линза остаётся той же
// сущностью. Пустая россыпь сохраняет координаты, но не занимает клетку.
function conserved({ entities }) {
  const slots = []
  for (const id of heroes) {
    const bag = entities[id].fields.вещи
    assert.ok(bag.length <= 1)
    slots.push(...bag)
    const granted = entities[id].actions.filter(a => a.via?.source)
    assert.deepEqual(granted.map(a => a.name).sort(), bag.length ? ['Выложить', 'Зажечь', 'Передать'] : [])
    assert.ok(granted.every(a => a.via.source === bag[0]))
  }
  for (const id of ['pile', 'spare']) {
    const { fields, position } = entities[id]
    assert.equal(fields.наЗемле, fields.вещи.length > 0)
    assert.equal(!!position, fields.наЗемле)
    slots.push(...fields.вещи)
  }
  for (const [i, id] of ['redLamp', 'blueLamp'].entries()) {
    const lamp = entities[id].fields
    assert.equal(lamp.стекло, lamp.горит ? items[i] : null)
    if (lamp.стекло) slots.push(lamp.стекло)
  }
  assert.deepEqual(slots.sort(), items)
  for (const item of items) {
    const owner = heroes.find(id => entities[id].fields.вещи.includes(item))
    assert.equal(entities[item].fields.хозяин, owner ?? null)
    assert.equal(entities[item].position, undefined)
  }
}

function privateBag(data, own) {
  const text = JSON.stringify(data)
  if (own !== 'rubyLens') assert.doesNotMatch(text, /rubyLens|Чайка|искрой в клюве/u)
  if (own !== 'skyLens') assert.doesNotMatch(text, /skyLens|Парус|лунной дорожке/u)
  if (own) {
    const entities = (data.view ?? data).entities
    const owner = entities[own].fields.хозяин
    assert.deepEqual(entities[owner].fields.вещи, [own])
    assert.equal(entities[owner].panels[0].rows.find(r => r.item)?.item, own)
  }
}

function local() {
  const desk = table(project)
  const gm = () => desk.view('gm')
  function send(body, user = 'gm') {
    const result = desk.send(body, user)
    conserved(gm())
    return result
  }
  function deny(body, user, code = 'RULE') {
    assert.equal(desk.check(body, user).code, code)
    assert.equal(desk.deny(body, user).code, code)
  }
  function confirm() {
    send(assign('ira', 'a'))
    send(assign('lev', 'b'))
  }
  return { desk, gm, send, deny, confirm }
}

test('В тренировке оба смотрителя находят линзы, зажигают фонари и вместе начинают следующий рейс', async t => {
  assert.deepEqual(project.assets, {})
  assert.deepEqual(await example('loot'), project)
  const illustrated = await example('loot', (name, bytes) =>
    ({ name, mime: 'image/png', data: bytes.toString('base64') }))
  const copy = decodeProject(encodeProject(illustrated))
  assert.equal(buildProject(copy).id, buildProject(illustrated).id)
  const practice = game(t)
  const status = await practice.train(copy, { seed: 7 })
  assert.equal(status.practice, true)
  const current = () => view(practice).entities
  async function send(body) {
    const reply = await practice.table.dispatch(body)
    assert.ok(reply.ok, reply.message)
  }
  for (const id of heroes) {
    assert.ok(current()[id].controlled)
    assert.equal(current()[id].portrait, id)
  }
  for (const id of ['redLamp', 'blueLamp']) assert.equal(current()[id].portrait, 'panel')
  assert.deepEqual(current().pile.position, { x: 2, y: 3 })
  assert.match(current().pile.fields.находка, /алая и синяя/)
  await send(pick('ira', 'red'))
  assert.match(current().pile.fields.находка, /лежит синяя/)
  await send(pick('lev', 'blue'))
  assert.equal(current().pile, undefined)
  assert.equal(current().spare, undefined)
  assert.match(current().ira.fields.цель, /8, 2/)
  assert.match(current().lev.fields.цель, /8, 4/)
  for (const [actor, y, target] of [['ira', 2, 'redLamp'], ['lev', 4, 'blueLamp']]) {
    await send(route(actor, 5, 3))
    await send(route(actor, 8, y))
    await send(action(actor, 'Зажечь', target))
    assert.ok(current()[target].fields.горит)
    assert.deepEqual(current()[actor].fields.вещи, [])
    assert.equal(current()[actor].fields.победа, actor === 'lev')
  }
  for (const id of heroes) {
    assert.match(current()[id].fields.цель, /Паром у причала/)
    assert.equal(current()[id].fields.рейсы, 1)
    assert.ok(current()[id].panels[0].rows.some(r => r.actions.includes('НоваяВахта')))
  }
  await send(again('lev'))
  assert.equal(current().pile, undefined)
  assert.ok(current().redLamp.fields.горит)
  await send(again('ira'))
  assert.deepEqual(current().ira.position, { x: 1, y: 3 })
  assert.deepEqual(current().lev.position, { x: 2, y: 4 })
  assert.match(current().pile.fields.находка, /алая и синяя/)
  assert.equal(current().redLamp.fields.горит, false)
  assert.equal(current().blueLamp.fields.горит, false)
  assert.equal(current().lev.fields.рейсы, 1)
  privateBag(view(practice))
})

test('Одна и две россыпи, передача соседу и отказ при полной сумке. На земле нет копий', () => {
  const { desk, gm, send, deny, confirm } = local()
  conserved(gm())
  confirm()
  privateBag(desk.view('a'))
  send(pick('ira', 'red'), 'a')
  privateBag(desk.view('a'), 'rubyLens')
  privateBag(desk.view('b'))
  send(assign('ira', 'c'))
  privateBag(desk.view('a'))
  privateBag(desk.view('c'), 'rubyLens')
  deny(drop('ira', 2, 2), 'a', 'CONTROL')
  send(assign('ira', 'a'))
  privateBag(desk.view('c'))
  deny(pick('ira', 'blue'), 'a')
  send(drop('ira', 2, 2), 'a')
  assert.deepEqual(gm().entities.pile.fields.вещи, ['skyLens'])
  assert.deepEqual(gm().entities.spare.position, { x: 2, y: 2 })
  assert.deepEqual(gm().entities.spare.fields.вещи, ['rubyLens'])
  deny(pick('ira', 'red'), 'a')
  desk.reopen()
  conserved(gm())
  confirm()
  // На месте объединения остаётся та россыпь, которая уже там лежала.
  send(pick('ira', 'blue'), 'a')
  send(drop('ira', 2, 2), 'a')
  assert.deepEqual(gm().entities.spare.fields.вещи, items)
  assert.equal(gm().entities.pile.position, undefined)
  send(pick('ira', 'blue', 'spare'), 'a')
  send(drop('ira', 2, 3), 'a')
  send(pick('ira', 'red', 'spare'), 'a')
  send(drop('ira', 2, 3), 'a')
  assert.deepEqual(gm().entities.pile.fields.вещи, ['skyLens', 'rubyLens'])
  assert.equal(desk.view('a').entities.spare, undefined)
  send(pick('ira', 'red'), 'a')
  send(action('ira', 'Передать', 'lev'), 'a')
  privateBag(desk.view('a'))
  privateBag(desk.view('b'), 'rubyLens')
  deny(drop('ira', 2, 3), 'a', 'ACTION')
  send(pick('ira', 'blue'), 'a')
  deny(action('lev', 'Передать', 'ira'), 'b')
  send(drop('lev', 2, 3), 'b')
  send(drop('ira', 2, 3), 'a')
  assert.deepEqual(gm().entities.pile.fields.вещи, items)
  assert.equal(gm().entities.spare.position, undefined)
  privateBag(desk.view('a'))
  privateBag(desk.view('b'))
})

test('Контроль, туман, дальность и цвет фонаря проверяются на хосте. Скрытую цель нельзя получить по ID', () => {
  const { desk, send, deny, confirm } = local()
  const red = pick('ira', 'red')
  deny(red, 'a', 'CONTROL')
  confirm()
  deny(red, 'b', 'CONTROL')
  const mask = visibility => ({ kind: 'paint', cells: [{ x: 2, y: 3 }], visibility })
  send(mask('show'))
  assert.match(desk.view('observer').entities.pile.fields.находка, /алая и синяя/)
  privateBag(desk.view('observer'))
  deny(red, 'observer', 'CONTROL')
  send(mask('hide'))
  assert.equal(desk.view('a').entities.pile, undefined)
  deny(red, 'a')
  send(mask('auto'))
  send({ kind: 'hide', actor: 'pile', hidden: true })
  deny(red, 'a')
  send({ kind: 'hide', actor: 'pile', hidden: false })
  send(route('ira', 5, 3), 'a')
  assert.ok(desk.view('a').entities.pile)
  deny(red, 'a')
  const range = value => ({ kind: 'set', actor: 'pier', field: 'дальность', value })
  send(range(3))
  send(red, 'a')
  deny(drop('ira', 3, 3), 'a')
  deny(drop('ira', 5, 2), 'a')
  send(range(1))
  deny(action('ira', 'Передать', 'lev'), 'a')
  send(route('ira', 8, 3), 'a')
  assert.equal(desk.view('a').map.fog.rows[3][2], '1')
  assert.equal(desk.view('a').entities.pile, undefined)
  deny(action('ira', 'Зажечь', 'blueLamp'), 'a')
  send(action('ira', 'Зажечь', 'redLamp'), 'a')
  deny(pick('ira', 'blue'), 'a')
  send(pick('lev', 'blue'), 'b')
  privateBag(desk.view('a'))
  privateBag(desk.view('b'), 'skyLens')
})

async function room(t, bytes) {
  const gm = game(t)
  if (bytes) gm.recover(project, bytes)
  else gm.play(project, { seed: 7 })
  const password = randomUUID()
  const { endpoint } = await gm.table.host({ host: '127.0.0.1', port: 0, password, name: 'Ведущая' })
  async function join(name) {
    const guest = game(t)
    await guest.table.join({ ...endpoint, name, password })
    return guest
  }
  const players = [await join('Нина'), await join('Марк')]
  const observer = await join('Гость')
  async function sync() {
    const until = Date.now() + 12000
    while ([...players, observer].some(client => view(client)?.revision !== view(gm).revision)) {
      assert.ok(Date.now() < until, 'Обновление не дошло до всех участников')
      await wait(10)
    }
    conserved(view(gm))
    privateBag(observer.table.status())
  }
  async function send(client, command) {
    const answer = await client.table.dispatch(command)
    assert.ok(answer.ok, answer.message)
    await sync()
    return answer
  }
  async function confirm() {
    for (const [i, id] of heroes.entries()) await send(gm, assign(id, players[i].table.status().me))
  }
  return { gm, players, observer, sync, send, confirm }
}

// Оба клиента проверяют намерение на одной ревизии и отправляют запросы
// без ожидания ответа напарнику. Какая сторона первой дойдёт до хоста,
// заранее не предполагаем.
async function compete(room, colors, order = [0, 1]) {
  const { gm, players, sync } = room
  const { revision, sessionId } = view(gm)
  const commands = players.map((_, i) => ({
    ...pick(heroes[i], colors[i]), revision, sessionId, requestId: randomUUID(),
  }))
  const checks = await Promise.all(players.map((g, i) => g.table.check(commands[i])))
  assert.ok(checks.every(c => c.ok))
  const results = await Promise.all(order.map(i => players[i].table.dispatch(commands[i])))
  await sync()
  assert.equal(results.filter(r => r.ok).length, 1)
  const won = order[results.findIndex(r => r.ok)], lost = 1 - won
  assert.equal(results.find(r => !r.ok).code, 'STALE')
  assert.equal(view(gm).revision, revision + 1)
  assert.equal(view(gm).journal.filter(e => e.kind === 'action').length, 1)
  assert.equal((await room.send(players[won], commands[won])).duplicate, true)
  assert.equal(view(gm).revision, revision + 1)
  return { won, lost, commands }
}

test('TLS. Две руки тянутся за одной линзой. После загрузки доступ возвращается только при подтверждении', async t => {
  const first = await room(t)
  await first.confirm()
  const { won, lost, commands } = await compete(first, ['red', 'red'])
  const before = view(first.gm)
  assert.deepEqual(before.entities.pile.fields.вещи, ['skyLens'])
  assert.equal(before.entities.rubyLens.fields.хозяин, heroes[won])
  privateBag(first.players[won].table.status(), 'rubyLens')
  privateBag(first.players[lost].table.status())
  const bytes = first.gm.download()
  const build = buildProject(project)
  const saved = decodeSave(bytes, build)
  const next = await room(t, bytes)
  assert.deepEqual(view(next.gm).pending, heroes)
  assert.deepEqual(decodeSave(next.gm.download(), build).world, saved.world)
  assert.deepEqual(view(next.gm).journal, before.journal)
  for (const client of [...next.players, next.observer]) privateBag(client.table.status())
  assert.equal((await next.players[won].table.dispatch(drop(heroes[won], 2, 3))).code, 'CONTROL')
  await next.confirm()
  assert.deepEqual(view(next.gm).pending, [])
  const winner = next.players[won], other = next.players[lost]
  privateBag(winner.table.status(), 'rubyLens')
  privateBag(other.table.status())
  const revision = view(next.gm).revision
  assert.equal((await winner.table.dispatch(commands[won])).code, 'SESSION')
  assert.equal((await other.table.dispatch(pick(heroes[lost], 'red'))).code, 'RULE')
  assert.equal(view(next.gm).revision, revision)
  await next.send(other, pick(heroes[lost], 'blue'))
  assert.equal(view(next.gm).entities.pile.position, undefined)
  privateBag(winner.table.status(), 'rubyLens')
  privateBag(other.table.status(), 'skyLens')
  await next.send(other, drop(heroes[lost], 2, 3))
  await next.send(winner, action(heroes[won], 'Передать', heroes[lost]))
  privateBag(winner.table.status())
  privateBag(other.table.status(), 'rubyLens')
  assert.deepEqual(view(next.gm).entities.pile.fields.вещи, ['skyLens'])
})

test('TLS. При выборе разных линз вторая остаётся на земле до нового решения игрока', async t => {
  const party = await room(t)
  await party.confirm()
  await party.send(party.players[1], route('lev', 1, 3))
  assert.deepEqual(view(party.gm).map.stacks, [{ x: 1, y: 3, ids: heroes }])
  const colors = ['blue', 'red']
  const { won, lost } = await compete(party, colors, [1, 0])
  const picked = ['skyLens', 'rubyLens']
  assert.deepEqual(view(party.gm).entities.pile.fields.вещи, [picked[lost]])
  privateBag(party.players[won].table.status(), picked[won])
  privateBag(party.players[lost].table.status())
  await party.send(party.players[lost], pick(heroes[lost], colors[lost]))
  for (const [i, actor] of heroes.entries()) {
    privateBag(party.players[i].table.status(), picked[i])
    assert.equal(view(party.gm).entities[picked[i]].fields.хозяин, actor)
  }
  assert.equal(view(party.players[0]).entities.pile, undefined)
  assert.equal(view(party.players[1]).entities.pile, undefined)

  // Второй маршрут с обратным распределением линз. Сохраняем стол,
  // когда один согласился на повтор, а второй ещё не ответил.
  const [a, b] = party.players
  for (const [guest, actor, y, target] of [[a, 'ira', 4, 'blueLamp'], [b, 'lev', 2, 'redLamp']]) {
    await party.send(guest, route(actor, 5, 3))
    await party.send(guest, route(actor, 8, y))
    await party.send(guest, action(actor, 'Зажечь', target))
  }
  assert.equal(view(party.gm).entities.pier.fields.рейсы, 1)
  await party.send(a, again('ira'))
  const { desk, gm, confirm, send, deny } = local()
  desk.session.restore(decodeSave(party.gm.download(), desk.build))
  confirm()
  deny(again('ira'), 'a')
  assert.equal(gm().entities.pile.position, undefined)
  send(again('lev'), 'b')
  assert.deepEqual(gm().entities.pile.fields.вещи, items)
  assert.equal(gm().entities.pier.fields.рейсы, 1)
  assert.equal(gm().entities.pier.fields.победа, false)
})
