import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession, transferState } from '../index.js'
import { table } from '../qa/table.js'
import { ship } from '../qa/atlas.js'
import { guests } from '../qa/guests.js'
import { paidEnergy } from '../qa/frontier.js'

const walk = (actor, x, y, kind = 'action') => ({ kind, actor, action: 'Walk', args: { x, y } })
const route = (actor, x, y) => walk(actor, x, y, 'route')
const cells = (actor, ...cells) => ({ kind: 'cells', actor, action: 'Walk', cells })
const assign = (actor, player = 'a') => ({ kind: 'assign', actor, player })
const fight = { kind: 'mode', mode: 'Fight' }
const signal = { kind: 'action', actor: 'p1', action: 'Signal' }

function party(...points) {
  const source = JSON.parse(readFileSync(new URL('../../../examples/travel-five.json', import.meta.url)))
  const { entities, scene } = source.campaign
  for (const [i, [x, y]] of points.entries()) {
    const id = 'p' + (i + 1)
    if (!entities[id]) {
      scene.map.pieces.push(id)
      scene.participants.push(id)
    }
    entities[id] = { type: 'Walker', fields: { x, y } }
  }
  return source
}

function reject(t, command, user, code) {
  const prior = t.save()
  const check = t.check(command, user)
  assert.equal(check.code, code)
  const { view, ...result } = t.deny(command, user)
  assert.deepEqual(result, check)
  assert.deepEqual(t.save(), prior)
  return result
}

test('Вход сверху, выход снизу, возвращение и расстановка ведущего сохраняют порядок остальных', () => {
  const source = party()
  source.campaign.scene.map.pieces.reverse()
  const t = table(source)
  for (const id of ['p1', 'p2', 'p3']) t.send(assign(id))
  const step = walk('p3', 2, 4)
  t.send(walk('p3', 2, 5), 'a')
  const before = t.save()
  const cost = [{ id: 'p3', field: 'energy', amount: 1 }]
  assert.deepEqual(t.check(cells('p3', step.args, step.args)).cells, [{ ...step.args, costs: cost }])
  assert.deepEqual(t.check(step), { ok: true, costs: cost })
  assert.deepEqual(t.save(), before)
  t.send(step, 'a')
  const stack = (...ids) => [{ x: 2, y: 4, ids }]
  assert.deepEqual(t.send(route('p1', 2, 4), 'a').map.stacks, stack('p2', 'p3', 'p1'))
  assert.deepEqual(t.send(walk('p2', 3, 4), 'a').map.stacks, stack('p3', 'p1'))
  assert.deepEqual(t.send(walk('p2', 2, 4), 'a').map.stacks, stack('p3', 'p1', 'p2'))
  t.view().map.stacks[0].ids.reverse()
  t.save().stacks[0].ids.reverse()
  t.reopen()
  assert.deepEqual(t.view('gm').map.stacks, stack('p3', 'p1', 'p2'))
  assert.equal(t.view().map.stacks, undefined)
  t.send(assign('p2'))
  assert.deepEqual(t.view().map.stacks, stack('p3', 'p1', 'p2'))
  const place = { kind: 'place', actor: 'p1', x: 2, y: 4 }
  assert.equal(t.deny(place).code, 'CELL')
  assert.deepEqual(t.send({ ...place, x: 3 }).map.stacks, stack('p3', 'p2'))
  const view = t.send({ kind: 'remove', actor: 'p2' })
  assert.equal(view.map.stacks, undefined)
  assert.deepEqual(view.entities.p3.position, step.args)
  assert.equal(view.entities.p2.fields.steps, 2)
  assert.equal(Object.hasOwn(t.save(), 'stacks'), false)
  t.reopen()
})

test('Снимок и перенос редакции сохраняют порядок. Подмена координат, состава или нижней фигуры отклоняется', () => {
  const source = party()
  const t = table(source)
  const old = t.save()
  assert.ok(!Object.hasOwn(old, 'stacks'))
  assert.deepEqual(createSession(t.build, { state: old }).save(), old)
  t.send(route('p3', 2, 4))
  t.send(route('p1', 2, 4))
  const saved = t.save()
  for (const change of [
    s => { delete s.stacks }, s => { s.stacks = [] },
    s => { s.stacks[0].ids.reverse() }, s => { s.stacks[0].ids = ['p3', 'p2', 'p1'] },
    s => { s.stacks[0].ids.push('p1') }, s => { s.stacks[0].ids.push('p5') },
    s => { s.stacks[0].x++ }, s => { s.stacks[0].other = 'p2' },
    s => { s.stacks[0].ids = ['p1'] }, s => { s.stacks.push(s.stacks[0]) },
    s => { s.world.entities.p3.fields.x++ },
  ]) {
    const bad = structuredClone(saved)
    change(bad)
    assert.throws(() => t.session.restore(bad), err => ['STATE', 'MAP'].includes(err.code))
    assert.deepEqual(t.save(), saved)
  }
  source.campaign.ui.entities.p1.label = 'Разведчица'
  source.rules.types.Walker.fields.notes = { type: 'String', default: '' }
  const next = buildProject(source)
  const { state } = transferState(t.build, next, saved)
  const moved = createSession(next, { state: decodeSave(encodeSave(next, state), next) })
  assert.deepEqual(moved.view('gm').map.stacks, saved.stacks)
  const started = moved.dispatch('gm', { ...fight, revision: state.revision,
    sessionId: moved.view('gm').sessionId, requestId: 'fight' })
  assert.ok(started.ok)
  const original = t.send(fight)
  for (const id of saved.stacks[0].ids)
    assert.deepEqual(started.view.entities[id].position, original.entities[id].position)
})

test('Согласие на встречу не переносится на новый состав и на ушедшего и вернувшегося соседа', () => {
  for (const change of ['independent', 'join', 'return', 'leave']) {
    const t = table(party([2, 3], [2, 4], [2, 5]))
    t.send(assign('p1'))
    const intent = t.request(walk('p1', 2, 4))
    assert.ok(t.check(intent).ok)
    if (change === 'independent') t.send(walk('p5', 3, 10))
    else if (change === 'join') t.send(walk('p3', 2, 4))
    else {
      t.send(walk('p2', 3, 4))
      if (change === 'return') t.send(walk('p2', 2, 4))
    }
    if (change !== 'independent') {
      reject(t, intent, 'a', change === 'join' ? 'OCCUPIED' : 'STALE')
      continue
    }
    assert.ok(t.check(intent).ok)
    assert.deepEqual(t.send(intent, 'a').map.stacks, [{ x: 2, y: 4, ids: ['p2', 'p1'] }])
    const before = t.save()
    assert.equal(t.session.dispatch('a', intent).duplicate, true)
    assert.deepEqual(t.save(), before)
    t.reopen()
    assert.equal(t.session.dispatch('a', intent).code, 'SESSION')
  }
})

function passage() {
  const source = party([8, 8], [10, 8], [6, 8], [5, 8])
  for (const y of [7, 9]) source.campaign.scene.map.terrain[y].fill(0, 7, 10)
  return source
}

test('В узком проходе можно пересечь полную группу. Видимые стены и запрет автора дают разные отказы', () => {
  for (const author of [false, true]) {
    const source = passage()
    if (author) source.rules.types.Walker.actions.Walk.when += ' && self.signals == 0'
    const t = table(source)
    t.send(assign('p4'))
    for (const id of ['p2', 'p3']) t.send(route(id, 8, 8))
    t.send(route('p4', 7, 8), 'a')
    if (author) t.send({ ...signal, actor: 'p4' }, 'a')
    const step = walk('p4', 8, 8)
    assert.equal(t.view().map.fog.rows[7][9], '0')
    reject(t, step, 'a', 'RULE')
    t.send(assign('p1'))
    assert.equal(t.view().map.fog.rows[7][9], '2')
    for (const cmd of [step, route('p4', 8, 8)]) reject(t, cmd, 'a', author ? 'RULE' : 'OCCUPIED')
    assert.deepEqual(t.check(cells('p4', step.args)).cells, [])
    if (author) continue
    const through = route('p4', 10, 8)
    const preview = t.check(through)
    assert.deepEqual(preview.path, [8, 9, 10].map(x => ({ x, y: 8 })))
    assert.equal(preview.costs[0].amount, 3)
    const before = t.save().stacks
    const view = t.send(through, 'a')
    assert.deepEqual(view.map.stacks, before)
    assert.equal(view.entities.p4.fields.energy, 1000)
    assert.equal(view.entities.p4.fields.steps, 5)
    assert.deepEqual(paidEnergy(t.save(), 'p4'), [1, 1, 1, 1, 1])
    const result = t.send(fight)
    assert.deepEqual(['p1', 'p2', 'p3'].map(id => result.entities[id].position.x).sort(), [7, 8, 9])
  }
})

test('Скрытый наблюдатель рядом с группой или в ней не выдаёт себя кодом OCCUPIED, ценой или журналом', () => {
  for (const inside of [false, true]) {
    const source = passage()
    source.campaign.entities.p5.fields = { x: 9, y: 8 }
    const t = table(source)
    t.send(assign('p4'))
    t.send(route('p3', 8, 8))
    if (inside) t.send(walk('p5', 8, 8))
    t.send({ kind: 'hide', actor: 'p5', hidden: true })
    t.send(route('p4', 7, 8), 'a')
    assert.deepEqual(t.view().map.stacks, [{ x: 8, y: 8, ids: ['p1', 'p3'] }])
    const step = walk('p4', 8, 8)
    for (const cmd of [step, route('p4', 8, 8)]) {
      const result = reject(t, cmd, 'a', 'RULE')
      assert.doesNotMatch(JSON.stringify(result), /p5|занят|мест|стен|групп|маршрут/i)
    }
    assert.deepEqual(t.check(cells('p4', step.args)).cells, [])
    assert.doesNotMatch(JSON.stringify(t.view()), /"p5"|"receipts"|"motion"/)
  }
})

test('Две группы делят одного соседа. Чтобы не запереть вторую, первая занимает другую клетку', () => {
  const source = party([8, 8], [7, 8], [10, 8], [9, 8])
  const grid = source.campaign.scene.map.terrain
  for (const y of [7, 9]) grid[y].fill(0, 7, 12)
  grid[8][11] = 0
  const t = table(source)
  t.send(walk('p2', 8, 8))
  t.send(walk('p4', 10, 8))
  assert.equal(t.save().stacks.length, 2)
  t.reopen()
  const view = t.send({ ...fight, participants: ['p5'] })
  assert.deepEqual(view.turns.order, ['p5'])
  assert.deepEqual(['p1', 'p2', 'p3', 'p4'].map(id => view.entities[id].position),
    [8, 7, 10, 9].map(x => ({ x, y: 8 })))
  const { receipts } = t.save().journal.at(-1)
  assert.deepEqual(receipts.map(r => r.events[0].name), ['change', 'recharge'])
  assert.equal(receipts[1].events[0].id, 'p5')
  t.reopen()
})

function initiative() {
  const source = party([10, 8], [10, 9])
  const { modes } = source.campaign.scene
  modes.Travel.after = [{ action: 'Signal', to: 'Fight' }]
  Object.assign(modes.Fight, {
    participants: ['p1', 'p2'], initiative: { field: 'y', descending: false }, turnStart: 'старт',
  })
  source.rules.types.Walker.triggers.Ход = { event: 'старт', do: ['self.signals += self.y'] }
  return source
}

test('Ведущий, игрок и переход после действия вычисляют инициативу по новым позициям до первого хода', () => {
  for (const entry of ['gm', 'player', 'after']) {
    const t = table(initiative())
    t.send(assign('p1'))
    t.send(walk('p2', 10, 8))
    const before = t.save()
    if (entry === 'after') assert.equal(t.check(signal).ok, true)
    assert.deepEqual(t.save(), before)
    const battle = entry === 'gm' ? t.send(fight)
      : t.send(entry === 'after' ? signal : { ...fight, actor: 'p1' }, 'a')
    assert.deepEqual(battle.turns.order, ['p2', 'p1'])
    assert.equal(battle.turns.current, 'p2')
    assert.equal(battle.revision, before.revision + 1)
    assert.deepEqual(battle.entities.p1.position, { x: 10, y: 8 })
    assert.equal(battle.entities.p1.fields.signals, entry === 'after' ? 1 : 0)
    assert.deepEqual(battle.entities.p2.fields, { x: 10, y: 7, steps: 1, energy: 1000, signals: 7 })
    assert.deepEqual(paidEnergy(t.save(), 'p2'), [1])
    const last = t.save().journal.at(-1)
    assert.deepEqual(last.initiative, [8, 7])
    assert.equal(last.after, entry === 'after' ? 0 : undefined)
    assert.equal(last.motion, undefined)
    assert.equal(last.receipts.length, entry === 'after' ? 3 : 2)
    const explored = t.save().explored
    t.reopen()
    assert.deepEqual(t.view('gm').turns, battle.turns)
    assert.deepEqual(t.save().explored, explored)
    assert.equal(t.view('gm').entities.p2.fields.signals, 7)
  }
})

test('Конечная клетка зоны с товарищем. Шаг и маршрут одинаково помнят вход, тратят ресурс и бросают один раз', () => {
  let world, explored
  for (const kind of ['action', 'route']) {
    const source = party([2, 3], [2, 4])
    source.campaign.scene.zones[0].cells = [{ x: 2, y: 4 }]
    source.campaign.scene.map.fog.radius = 1
    source.rules.types.Walker.actions.Walk.do.push("self.signals += roll('1d6')")
    const t = table(source)
    t.send(assign('p1'))
    const before = t.save()
    const step = walk('p1', 2, 4, kind)
    const cost = [{ id: 'p1', field: 'energy', amount: 1 }]
    assert.deepEqual(t.check(cells('p1', step.args)).cells, [{ ...step.args, costs: cost }])
    const check = t.check(step)
    assert.deepEqual(check.costs, cost)
    if (kind === 'route') assert.deepEqual(check.path, [step.args])
    assert.deepEqual(t.save(), before)
    const view = t.send(step, 'a')
    assert.equal(view.mode.id, 'Fight')
    assert.equal(view.map.stacks, undefined)
    assert.deepEqual(view.entities.p2.position, step.args)
    assert.deepEqual(view.entities.p1.position, { x: 2, y: 3 })
    assert.equal(view.map.fog.rows[5][2], '1')
    assert.equal(view.entities.p1.fields.steps, 1)
    assert.equal(view.entities.p1.fields.energy, 1000)
    assert.equal(view.journal.at(-1).travel, undefined)
    assert.equal(view.revision, before.revision + 1)
    const saved = t.save(), last = saved.journal.at(-1)
    assert.deepEqual(paidEnergy(saved, 'p1'), [1])
    assert.deepEqual(last.receipts.map(r => r.events[0].name), ['recharge', 'change', 'recharge', 'change', 'recharge'])
    assert.equal(last.receipts.flatMap(r => r.rolls).length, 1)
    assert.deepEqual(last.motion, { from: { x: 2, y: 3 }, path: [step.args], zone: 0 })
    if (world) {
      assert.deepEqual(saved.world, world)
      assert.deepEqual(saved.explored, explored)
    }
    world = saved.world
    explored = saved.explored
    t.reopen()
    assert.deepEqual(t.save().world, world)
  }
})

test('Невозможный первый ход откатывает всё, включая бросок, вход в зону и память разведки', () => {
  const source = initiative()
  source.campaign.scene.zones[0].cells = [{ x: 10, y: 8 }]
  const hero = source.rules.types.Walker
  hero.triggers.Ход.do.push('self.y = 8')
  hero.actions.Walk.do.push("self.signals += roll('1d6')")
  const t = table(source)
  t.send(assign('p2'))
  const step = walk('p2', 10, 8)
  for (const cmd of [step, route('p2', 10, 8)]) {
    reject(t, cmd, 'a', 'RULE')
    reject(t, cmd, 'gm', 'MAP')
  }
  assert.deepEqual(t.check(cells('p2', step.args)).cells, [])
  t.send({ kind: 'pause', paused: true })
  t.send(step)
  t.send({ kind: 'pause', paused: false })
  assert.equal(t.deny(fight).code, 'MAP')
  reject(t, { ...signal, actor: 'p2' }, 'a', 'RULE')
  assert.deepEqual(t.save().stacks, [{ x: 10, y: 8, ids: ['p1', 'p2'] }])
  t.reopen()
})

test('У края карты три соседа. Строгий свободный режим тоже разделяет группы', () => {
  const source = party([0, 0], [0, 2], [2, 0], [2, 2], [3, 3])
  source.campaign.scene.modes.Watch = { flow: 'free', blockPieces: true, movement: ['Walk'] }
  const t = table(source)
  for (const id of ['p2', 'p3', 'p4']) t.send(route(id, 0, 0))
  reject(t, route('p5', 0, 0), 'gm', 'OCCUPIED')
  const view = t.send({ kind: 'mode', mode: 'Watch' })
  assert.equal(view.map.stacks, undefined)
  assert.equal(view.entities.p1.actions.find(a => a.name === 'Walk').input.stackable, undefined)
  assert.deepEqual(['p1', 'p2', 'p3', 'p4'].map(id => view.entities[id].position),
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }])
  t.reopen()
})

test('Десятая фигура не попадает за кольцо стен. Пролом открывает единственную достижимую клетку', () => {
  const source = party([12, 8], [9, 5], [12, 5], [15, 5], [15, 8], [15, 11], [12, 11], [9, 11], [9, 8], [16, 8])
  const { entities, scene } = source.campaign
  delete scene.map.fog
  source.rules.types.Board = { fields: { road: { type: 'List<List<Number>>' } } }
  const grid = scene.map.terrain
  entities.ground = { type: 'Board', fields: { road: structuredClone(grid) } }
  scene.map.terrain = { id: 'ground', field: 'road' }
  const t = table(source)
  for (const id of scene.participants.slice(1, -1)) t.send(route(id, 12, 8))
  t.send({ kind: 'place', actor: 'p10', x: 12, y: 7 })
  t.send(assign('p10'))
  for (let y = 6; y <= 10; y++) for (let x = 10; x <= 14; x++) {
    if (Math.max(Math.abs(x - 12), Math.abs(y - 8)) === 2) grid[y][x] = 0
  }
  const terrain = { kind: 'set', actor: 'ground', field: 'road', value: grid }
  t.send(terrain)
  reject(t, walk('p10', 12, 8), 'a', 'OCCUPIED')
  grid[6][12] = 1
  t.send(terrain)
  t.send(walk('p10', 12, 8), 'a')
  grid[6][12] = 0
  t.send(terrain)
  t.reopen()
  assert.equal(t.deny(fight).code, 'MAP')
  assert.equal(t.save().stacks[0].ids.length, 10)
  grid[6][12] = 1
  t.send(terrain)
  const view = t.send(fight)
  assert.equal(view.map.stacks, undefined)
  const positions = scene.participants.map(id => view.entities[id].position)
  assert.deepEqual(positions.at(-1), { x: 12, y: 6 })
  assert.deepEqual(positions.map(({ x, y }) => Math.max(Math.abs(x - 12), Math.abs(y - 8))),
    [0, 1, 1, 1, 1, 1, 1, 1, 1, 2])
  assert.equal(new Set(positions.map(p => p.x + ',' + p.y)).size, 10)
  t.reopen()
})

test('Атлас сохраняет только общих героев на прежней клетке. Авторская телепортация не создаёт новую группу', () => {
  const t = table(ship())
  t.send(assign('ira'))
  const join = { kind: 'route', actor: 'ira', action: 'Шаг', args: { x: 3, y: 2 } }
  const group = [{ x: 3, y: 2, ids: ['lev', 'ira'] }]
  assert.deepEqual(t.send(join, 'a').map.stacks, group)
  const board = value => ({ kind: 'set', actor: 'station', field: 'место', value })
  assert.deepEqual(t.send(board('hold')).map.stacks, group)
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'hold')
  assert.deepEqual(t.view('gm').map.stacks, group)
  t.send(assign('ira'))
  t.send(board('deck'))
  reject(t, { kind: 'action', actor: 'ira', action: 'Авария' }, 'a', 'RULE')
  const view = t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  assert.equal(view.map.board.id, 'hold')
  assert.equal(view.map.stacks, undefined)
  assert.equal(view.entities.lev, undefined)
  assert.equal(t.save().stacks, undefined)
  t.reopen()
  assert.deepEqual(t.view('gm').entities.lev.position, { x: 5, y: 2 })
})

test('Два гостя TLS видят одну группу, скрытие от ведущего и те же конечные позиции после начала боя', async ctx => {
  const build = buildProject(party([2, 3], [2, 4], [2, 5]))
  const { gm, a, b, one, two, send } = await guests(ctx, build)
  await send(gm, assign('p1', one.me))
  await send(gm, assign('p2', two.me))
  await send(gm, assign('p3', one.me))
  const step = walk('p1', 2, 4)
  assert.equal((await b.check(step)).code, 'CONTROL')
  const before = gm.save()
  const check = await a.check(cells('p1', step.args))
  assert.equal(check.cells.length, 1)
  assert.deepEqual(check.cells[0].costs, [{ id: 'p1', field: 'energy', amount: 1 }])
  assert.deepEqual(gm.save(), before)
  await send(a, step)
  assert.equal(gm.save().journal.at(-1).stackedOn, 'p2')
  for (const guest of [a, b]) assert.doesNotMatch(JSON.stringify(guest.status().view), /"stackedOn"/)
  for (const client of [a, b, gm]) {
    const view = client.status().view
    assert.deepEqual(view.map.stacks, [{ x: 2, y: 4, ids: ['p2', 'p1'] }])
    assert.equal(view.entities.p1.fields.steps, 1)
  }
  await send(gm, { kind: 'hide', actor: 'p2', hidden: true })
  assert.equal(a.status().view.map.stacks, undefined)
  assert.equal(a.status().view.entities.p2, undefined)
  const second = route('p3', 2, 4)
  assert.equal((await a.check(second)).code, 'RULE')
  assert.equal((await a.dispatch(second)).code, 'RULE')
  await send(gm, { kind: 'hide', actor: 'p2', hidden: false })
  await send(a, second)
  assert.deepEqual(b.status().view.map.stacks[0].ids, ['p2', 'p1', 'p3'])
  const revision = gm.save().revision
  await send(b, { ...fight, actor: 'p2' })
  const host = gm.status().view
  assert.equal(host.revision, revision + 1)
  assert.deepEqual(host.entities.p2.position, step.args)
  for (const client of [a, b]) {
    const view = client.status().view
    assert.equal(view.map.stacks, undefined)
    assert.equal(view.mode.id, 'Fight')
    assert.doesNotMatch(JSON.stringify(view.journal), /"motion"|"receipts"|"command"|"stacks"|"stackedOn"/)
    for (const id of ['p1', 'p2', 'p3']) {
      assert.deepEqual(view.entities[id].position, host.entities[id].position)
      assert.deepEqual(view.entities[id].fields, host.entities[id].fields)
    }
  }
})

test('Обычный шаг в журнале не разрешает дописать встречу подменой координат второй фигуры', () => {
  const t = table(party())
  t.send(walk('p1', 3, 2))
  const fake = t.save()
  Object.assign(fake.world.entities.p2.fields, { x: 3, y: 2 })
  fake.stacks = [{ x: 3, y: 2, ids: ['p2', 'p1'] }]
  assert.throws(() => t.session.restore(fake), { code: 'STATE' })
  assert.equal(t.save().stacks, undefined)
  t.send(route('p2', 3, 2))
  t.send(route('p3', 3, 2))
  const save = t.save()
  assert.deepEqual(save.journal.map(row => row.stackedOn), [undefined, 'p1', 'p2'])
  assert.doesNotMatch(JSON.stringify(t.view().journal), /stackedOn/)
  for (const change of [
    s => { delete s.journal[1].stackedOn }, s => { s.journal[2].stackedOn = 'p1' },
    s => { s.journal[0].stackedOn = 'p3' },
    s => {
      Object.assign(s.world.entities.p2.fields, { x: 2, y: 4 })
      s.stacks[0].ids = ['p1', 'p3']
    },
  ]) {
    const bad = structuredClone(save)
    change(bad)
    assert.throws(() => t.session.restore(bad), { code: 'STATE' })
    assert.deepEqual(t.save(), save)
  }
  t.reopen()
})

test('Три героя в коридоре. Четвёртый занимает соседа, пересекает группу и освобождает место для боя', () => {
  const t = table(passage())
  t.send(assign('p4'))
  for (const id of ['p2', 'p3']) t.send(route(id, 8, 8))
  const group = [{ x: 8, y: 8, ids: ['p1', 'p2', 'p3'] }]
  t.send(route('p4', 7, 8), 'a')
  function blocked() {
    const saved = t.save()
    assert.equal(t.deny(fight).code, 'MAP')
    assert.equal(t.deny({ ...fight, actor: 'p4' }, 'a').code, 'RULE')
    assert.deepEqual(t.save(), saved)
    assert.equal(t.view().mode.id, 'Travel')
    assert.deepEqual(t.view().map.stacks, group)
    assert.equal(t.view().turns.current, null)
  }
  blocked()
  const across = route('p4', 9, 8)
  const before = t.save()
  const preview = t.check(across)
  assert.deepEqual(preview.path, [{ x: 8, y: 8 }, { x: 9, y: 8 }])
  assert.deepEqual(preview.costs, [{ id: 'p4', field: 'energy', amount: 2 }])
  assert.deepEqual(t.save(), before)
  const view = t.send(across, 'a')
  assert.deepEqual(view.map.stacks, group)
  assert.deepEqual(view.entities.p4.position, across.args)
  assert.equal(view.entities.p4.fields.energy, 1000)
  assert.equal(view.entities.p4.fields.steps, 4)
  assert.deepEqual(paidEnergy(t.save(), 'p4'), [1, 1, 1, 1])
  assert.equal(t.save().journal.at(-1).stackedOn, undefined)
  blocked()
  t.reopen()
  t.send(assign('p4'))
  blocked()
  t.send(walk('p4', 10, 8), 'a')
  const battle = t.send(fight)
  assert.equal(battle.mode.id, 'Fight')
  assert.equal(battle.map.stacks, undefined)
  assert.deepEqual(battle.entities.p1.position, { x: 8, y: 8 })
  assert.deepEqual(battle.entities.p2.position, { x: 9, y: 8 })
  assert.deepEqual(battle.entities.p3.position, { x: 7, y: 8 })
  assert.deepEqual(battle.entities.p4.position, { x: 10, y: 8 })
  assert.equal(battle.entities.p4.fields.energy, 1000)
  assert.equal(battle.entities.p4.fields.steps, 5)
  assert.deepEqual(paidEnergy(t.save(), 'p4'), [1, 1, 1, 1, 1])
  t.reopen()
})
