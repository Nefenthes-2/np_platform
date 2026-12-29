import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { openRules } from '../desktop/open-rules.js'
import { example } from '../desktop/examples.js'
import { blankProject } from '../packages/project/index.js'

const view = game => game.table.status().view
const ask = (game, op, data = {}, sessionId = view(game).sessionId) =>
  game.exchange('workshop.' + op, data, sessionId)
const list = game => ask(game, 'list')

function controller(t) {
  const game = gameController()
  t.after(() => game.close())
  return game
}

function reopen(t, source, game) {
  // У второго контроллера есть только исходная кампания и байты сохранения.
  const next = controller(t)
  next.recover(source, game.download())
  assert.notEqual(view(next).sessionId, view(game).sessionId)
  assert.equal(view(next).revision, view(game).revision)
  return next
}

async function play(game, command) {
  const result = await game.table.dispatch(command)
  assert.ok(result.ok, result.message)
  return result.view
}

async function sync(host, client) {
  const { sessionId, revision } = view(host)
  const until = Date.now() + 8000
  while (view(client)?.sessionId !== sessionId || view(client)?.revision !== revision) {
    assert.equal(client.table.status().connection, 'client')
    if (Date.now() >= until) assert.fail('Игрок не получил обновлённое состояние стола')
    await wait(10)
  }
  return view(client)
}

function specimen(catalog, kind, label) {
  const source = catalog.sources.find(row => row.kind === kind && row.label === label)
  assert.ok(source?.id, 'Нет образца «' + label + '»')
  return source
}

function formula(catalog, field) {
  const row = catalog.formulas.find(item => item.label.startsWith(field + ' '))
  assert.ok(row?.id, 'Нет формулы «' + field + '»')
  return row
}

async function change(game, catalog, edit) {
  const { sessionId } = view(game)
  const before = game.download()
  const plan = await ask(game, 'preview', { stamp: catalog.stamp, edit }, sessionId)
  assert.ok(plan.token && plan.title && Array.isArray(plan.lines))
  assert.ok(game.download().equals(before), 'Предпросмотр изменил сохранение')
  const result = await ask(game, 'apply', { token: plan.token }, sessionId)
  assert.equal(result.ok, true)
  assert.equal(result.sessionId, view(game).sessionId)
  assert.notEqual(result.sessionId, sessionId)
  if (['create', 'convert', 'rename', 'capture'].includes(edit.kind)) {
    // Именно этот ID получает выбор объекта в клиенте после применения.
    assert.equal(result.id, edit.id ?? catalog.nextId)
    assert.equal(result.id, plan.id)
    assert.ok(view(game).entities[result.id])
  }
  return result.id
}

async function refused(game, catalog, edit, match) {
  const before = game.download()
  const { sessionId, revision } = view(game)
  await assert.rejects(ask(game, 'preview', { stamp: catalog.stamp, edit }, sessionId), match)
  assert.ok(game.download().equals(before), 'Отказ изменил байты сохранения')
  assert.equal(view(game).sessionId, sessionId)
  assert.equal(view(game).revision, revision)
}

test('Мастерская. Чистый стол, первая карта и пустой объект со своими полями после открытия сохранения', async t => {
  const source = blankProject()
  const game = controller(t)
  game.play(source)
  const initial = await list(game)
  assert.ok(initial.stamp && initial.nextId)
  assert.equal(initial.map, null)
  assert.equal(initial.canAddMap, true)
  assert.deepEqual(initial.entities, [])
  assert.deepEqual(initial.sources, [])
  assert.deepEqual(view(game).turns.participants, [])
  // Лимит обмена 112 КиБ проверяется по байтам UTF-8.
  await refused(game, initial, { kind: 'create', source: null, label: 'Я'.repeat(60 * 1024) }, { code: 'INVALID' })

  const map = { kind: 'map', width: 6, height: 4, grid: 'square' }
  await refused(game, initial, { ...map, height: 97 }, /96/)
  await change(game, initial, map)
  const mapped = await list(game)
  assert.equal(mapped.canAddMap, false)
  assert.deepEqual(mapped.map, { x: 'x', y: 'y', width: 6, height: 4, grid: 'square' })
  const id = await change(game, mapped, { kind: 'create', source: null, hidden: true })
  assert.deepEqual(view(game).entities[id].fields, {})
  const blank = await list(game)
  assert.equal(blank.entities.find(row => row.id === id).blank, true)
  await change(game, blank, {
    kind: 'convert', id, source: null, hidden: true,
    custom: [
      { name: 'счёт', type: 'Number', value: 0 },
      { name: 'найдена', type: 'Boolean', value: false },
      { name: 'запись', type: 'String', value: 'Сигнал у переправы' },
    ],
  })
  await change(game, await list(game), { kind: 'rename', id, label: 'Тайная записка' })
  const restored = reopen(t, source, game)
  const catalog = await list(restored)
  assert.deepEqual(catalog.map, mapped.map)
  assert.equal(catalog.entities.length, 1)
  const [note] = catalog.entities
  assert.equal(note.id, id)
  assert.equal(note.label, 'Тайная записка')
  assert.equal(note.hidden, true)
  assert.equal(note.position, undefined)
  assert.deepEqual(view(restored).entities[id].fields, { счёт: 0, найдена: false, запись: 'Сигнал у переправы' })
  assert.deepEqual(view(restored).turns.participants, [])
  assert.deepEqual(game.project(), blankProject())
})

test('Открытые правила. Игрок управляет тем же героем после замены заготовки и правки урона', { timeout: 30000 }, async t => {
  const source = openRules({ grid: 'hex', width: 7, height: 5 })
  const host = controller(t)
  const guest = controller(t)
  host.play(source, { seed: 175 })
  const password = randomUUID()
  const { endpoint } = await host.table.host({ host: '127.0.0.1', port: 0, password })
  const { me } = await guest.table.join({ ...endpoint, name: 'Ольга', password })
  const initial = await list(host)
  assert.equal(initial.map.grid, 'hex')
  assert.equal(initial.sources.some(row => row.type === 'NPBlank'), false)
  await assert.rejects(list(guest), /ведущ|прав|запрещ/i)
  const secret = await change(host, initial, {
    kind: 'create', source: specimen(initial, 'template', 'Припасы').id, hidden: true,
    fields: { contents: 'Сигнальный огонь' }, position: { x: 4, y: 1 },
  })
  assert.equal((await sync(host, guest)).entities[secret], undefined)
  const actor = await change(host, await list(host), {
    kind: 'create', source: null, label: 'Дозорная', participant: true,
  })
  await sync(host, guest)
  await play(host, { kind: 'assign', actor, player: me })
  assert.equal((await sync(host, guest)).entities[actor].assigned, true)

  const blank = await list(host)
  const fighter = specimen(blank, 'template', 'Боец')
  assert.equal(fighter.canPlace, true)
  await change(host, blank, {
    kind: 'convert', id: actor, source: fighter.id, label: 'Дозорная',
    participant: true, position: { x: 2, y: 2 },
  })
  const ready = await sync(host, guest)
  assert.equal(ready.entities[actor].type, 'Character')
  assert.equal(ready.entities[actor].controlled, true)
  assert.equal(ready.entities[actor].fields.damage, 4)
  assert.deepEqual(ready.entities[actor].position, { x: 2, y: 2 })
  const typed = await list(host)
  await refused(host, typed, { kind: 'convert', id: actor, source: null }, /заготовку/i)
  const target = await change(host, typed, {
    kind: 'create', source: specimen(typed, 'template', 'Разрушаемый объект').id,
    label: 'Заслонка', position: { x: 3, y: 2 },
  })
  const before = await sync(host, guest)
  assert.equal(before.entities[target].fields.hp, 6)
  assert.equal(before.entities[target].assigned, false)
  const attack = { kind: 'action', actor, action: 'attack', args: { target } }
  const catalog = await list(host)
  const damage = formula(catalog, 'Character.damage')
  const edit = { kind: 'formula', id: damage.id, expression: 'max(0, 2 * self.power + self.bonus)' }
  const plan = await ask(host, 'preview', { stamp: catalog.stamp, edit })
  await assert.rejects(ask(guest, 'apply', { token: plan.token }), /ведущ|прав|запрещ/i)

  // Пока ведущий читал прогноз, игрок нанёс 4 − 1 урона. Старое подтверждение устарело.
  const first = await play(guest, attack)
  assert.equal(first.entities[target].fields.hp, 3)
  const damaged = host.download()
  await assert.rejects(ask(host, 'apply', { token: plan.token }), /изменилась|заново/i)
  assert.ok(host.download().equals(damaged))

  const fresh = await list(host)
  const saved = host.table.save()
  const invalid = { ...edit, expression: 'self.неизвестноеПоле' }
  // Даже с действующей меткой стола игрок не увидит диагностику закрытого правила.
  await assert.rejects(ask(guest, 'preview', { stamp: fresh.stamp, edit: invalid }), error => {
    assert.match(error.message, /ведущ|прав|запрещ/i)
    assert.doesNotMatch(error.message, /Character|неизвестноеПоле/)
    return true
  })
  await refused(host, fresh, { ...edit, expression: 'max(0, self.power +' }, /выражение оборвано/i)
  await refused(host, fresh, invalid, /Character.*нет поля.*неизвестноеПоле/i)
  assert.equal((await sync(host, guest)).entities[actor].fields.damage, 4)
  await change(host, fresh, edit)
  const changed = await sync(host, guest)
  assert.notEqual(changed.sessionId, first.sessionId)
  assert.equal(changed.revision, first.revision)
  assert.equal(changed.entities[actor].controlled, true)
  assert.equal(changed.entities[actor].fields.damage, 8)
  assert.equal(changed.entities[target].fields.hp, 3)
  assert.equal(changed.entities[secret], undefined)
  assert.equal(JSON.stringify(changed).includes('Сигнальный огонь'), false)
  assert.equal(view(host).assignments[actor], me)
  assert.deepEqual(view(host).pending, [])
  assert.deepEqual(host.table.save().journal, saved.journal)
  const next = await play(guest, attack)
  assert.equal(next.entities[target].fields.hp, 0)
  assert.deepEqual(host.project(), source)

  const reopened = reopen(t, source, host)
  const reloaded = formula(await list(reopened), 'Character.damage')
  assert.equal(reloaded.original, damage.expression)
  assert.equal(reloaded.expression, edit.expression)
  assert.equal(view(reopened).entities[actor].fields.damage, 8)
  assert.equal(view(reopened).entities[target].fields.hp, 0)
  assert.equal(view(reopened).entities[secret].fields.contents, 'Сигнальный огонь')
  assert.deepEqual(view(reopened).pending, [actor])
})

test('Открытые правила без карты. Удалённый ведущий создаёт цель, назначенный игрок сразу её атакует', { timeout: 30000 }, async t => {
  const owner = controller(t)
  const leader = controller(t)
  const player = controller(t)
  const source = openRules({ map: false })
  owner.play(source)
  const initial = await list(owner)
  const actor = await change(owner, initial, {
    kind: 'create', source: specimen(initial, 'template', 'Боец').id, participant: true,
  })
  const password = randomUUID()
  const { endpoint } = await owner.table.host({ host: '127.0.0.1', port: 0, password })
  const seat = await leader.table.join({ ...endpoint, name: 'Ирина', password })
  const guest = await player.table.join({ ...endpoint, name: 'Олег', password })
  await play(owner, { kind: 'assign', actor, player: guest.me })
  await play(owner, { kind: 'delegate', player: seat.me })
  assert.equal((await sync(owner, leader)).role, 'gm')
  await sync(owner, player)
  const catalog = await list(leader)
  const edit = { kind: 'create', source: specimen(catalog, 'template', 'Разрушаемый объект').id }
  const previous = view(leader).sessionId
  const plan = await ask(leader, 'preview', { stamp: catalog.stamp, edit }, previous)
  const result = await ask(leader, 'apply', { token: plan.token }, previous)
  assert.equal(result.ok, true)
  // Как в окне мастерской, при смене сессии по TLS квитанция может прийти без ID.
  const target = result.id ?? plan.id
  assert.equal(target, catalog.nextId)
  assert.equal(view(leader).entities[target].fields.hp, 6)
  assert.notEqual(result.sessionId, previous)
  assert.equal(result.sessionId, view(leader).sessionId)
  assert.equal(view(leader).role, 'gm')
  assert.equal(view(leader).assignments[actor], guest.me)
  assert.equal((await sync(owner, player)).entities[actor].controlled, true)
  const hit = await play(player, { kind: 'action', actor, action: 'attack', args: { target } })
  assert.equal(hit.entities[target].fields.hp, 3)
  const recovered = reopen(t, source, owner)
  assert.equal(view(recovered).entities[target].fields.hp, 3)
  assert.deepEqual(view(recovered).pending, [actor])
})

test('Заслон. Во время хода Льва образец кампании и снимок раненого дают разные подкрепления', async t => {
  const source = await example('outpost')
  const game = controller(t)
  game.play(source, { seed: 175 })
  await play(game, { kind: 'action', actor: 'ira', action: 'Залп', args: { цели: ['scout', 'thrower'] } })
  const before = await play(game, { kind: 'endTurn', actor: 'ira' })
  assert.equal(before.turns.current, 'lev')
  assert.equal(before.entities.ira.fields.силы, 1)
  assert.equal(before.entities.scout.fields.здоровье, 5)
  assert.equal(before.entities.thrower.fields.здоровье, 6)
  const { journal } = game.table.save()

  const catalog = await list(game)
  const scout = specimen(catalog, 'campaign', 'Разведчик')
  const post = scout.fields.find(row => row.name === 'пост')
  assert.ok(post.relation && post.options.some(row => row.id === 'post'))
  const reinforcement = {
    kind: 'create', source: scout.id, label: 'Дозорный', fields: { имя: 'Дозорный', пост: 'post' },
    position: { x: 6, y: 2 },
  }
  await refused(game, catalog, { ...reinforcement, fields: { пост: 'ira' } }, /связь.*пост/i)
  await refused(game, catalog, { ...reinforcement, position: before.entities.lev.position }, /клетк.*lev|занят/i)
  const recruit = await change(game, catalog, reinforcement)
  const fresh = view(game).entities[recruit]
  assert.deepEqual(fresh.position, reinforcement.position)
  assert.equal(fresh.fields.здоровье, 8)
  assert.equal(fresh.fields.пост, 'post')
  assert.equal(fresh.fields.имя, 'Дозорный')

  await change(game, await list(game), { kind: 'capture', id: 'scout', label: 'После залпа' })
  const reopened = reopen(t, source, game)
  const captured = await list(reopened)
  const personal = specimen(captured, 'personal', 'После залпа')
  const copy = await change(reopened, captured, {
    kind: 'create', source: personal.id, position: { x: 6, y: 3 }, hidden: true,
  })
  await change(reopened, await list(reopened), { kind: 'forget', source: personal.id })
  const resumed = reopen(t, source, reopened)
  assert.equal((await list(resumed)).sources.some(row => row.id === personal.id), false)
  const now = view(resumed)
  assert.equal(now.entities[copy].fields.здоровье, 5)
  assert.equal(now.entities[copy].hidden, true)
  assert.equal(now.entities[recruit].fields.здоровье, 8)
  assert.equal(now.entities.scout.fields.здоровье, 5)
  assert.equal(now.entities.thrower.fields.здоровье, 6)
  assert.equal(now.entities.ira.fields.силы, 1)
  assert.deepEqual(now.turns, before.turns)
  assert.deepEqual(resumed.table.save().journal, journal)
  const next = await play(resumed, { kind: 'endTurn', actor: 'lev' })
  assert.equal(next.turns.round, 2)
  assert.equal(next.turns.current, 'ira')
})

test('Barfight. Правка атаки между укусами сохраняет ход, броски и уже полученный урон', async t => {
  const source = await example('barfight')
  const game = controller(t)
  game.play(source, { seed: 175 })
  for (const y of [2, 3])
    await play(game, { kind: 'action', actor: 'human', action: 'Move.Walk', args: { x: 2, y } })
  await play(game, { kind: 'endTurn', actor: 'human' })
  const bite = { kind: 'action', actor: 'goblin', action: 'Attack.Bite', args: { target: 'human' } }
  const first = await play(game, bite)
  assert.equal(first.entities.human.fields.HP, 12)
  assert.equal(first.entities.goblin.fields.AP, 2)
  assert.equal(first.entities.goblin.fields.ATK, 2)
  const rolls = game => game.table.save().journal.at(-1).receipts.flatMap(row => row.rolls)
  assert.deepEqual(rolls(game).map(row => row.total), [13, 6])
  const prior = game.table.save()
  const control = reopen(t, source, game)
  const catalog = await list(game)
  await change(game, catalog, {
    kind: 'formula', id: formula(catalog, 'Animate.ATK').id, expression: '2 + floor(self.STR / 3)',
  })
  const edited = reopen(t, source, game)
  assert.deepEqual(view(edited).turns, first.turns)
  assert.deepEqual(edited.table.save().journal, prior.journal)
  assert.equal(edited.table.save().world.seed, prior.world.seed)
  assert.equal(view(edited).entities.goblin.fields.ATK, 3)
  assert.equal(view(edited).entities.goblin.fields.AP, 2)
  assert.equal(view(edited).entities.human.fields.HP, 12)

  const ordinary = await play(control, bite)
  const stronger = await play(edited, bite)
  assert.deepEqual(rolls(control).map(row => row.total), [8, 1])
  assert.deepEqual(rolls(edited), rolls(control))
  assert.equal(edited.table.save().world.seed, control.table.save().world.seed)
  assert.equal(ordinary.entities.human.fields.HP, 9)
  assert.equal(stronger.entities.human.fields.HP, 8)
  assert.equal(stronger.entities.goblin.fields.AP, 0)
})
