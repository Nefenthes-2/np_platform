import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { createSession, transferState } from '../index.js'
import { hexDistance } from '../grid.js'
import { table } from '../qa/table.js'
import { ship } from '../qa/atlas.js'
import { plaza, walk, route, cells, assign, paidEnergy } from '../qa/frontier.js'

const points = result => result.cells.map(({ x, y }) => [x, y])
const cost = amount => [{ id: 'p1', field: 'energy', amount }]

test('Политика правил и отдельный выбор карты, без новых полей в script, исходнике или снимке', () => {
  for (const [policy, local, expected] of [
    [undefined, undefined], ['square', undefined], ['square', 'square'], ['both', undefined],
    ['both', 'square'], ['both', 'hex', 'hex'], ['hex', undefined, 'hex'], ['hex', 'hex', 'hex'],
  ]) {
    const source = plaza()
    if (policy) source.rules.grid = policy
    else delete source.rules.grid
    if (local) source.campaign.scene.map.grid = local
    const build = buildProject(source)
    const original = structuredClone(build)
    const game = createSession(build)
    assert.equal(build.grid, policy)
    assert.equal(Object.hasOwn(build.script, 'grid'), false)
    for (const user of ['gm', 'player']) {
      const { map } = game.view(user)
      assert.equal(map.grid, expected)
      assert.equal(Object.hasOwn(map, 'grid'), !!expected)
    }
    const saved = game.save()
    assert.equal(Object.hasOwn(saved, 'grid'), false)
    assert.equal(createSession(build, { state: saved }).view('gm').map.grid, expected)
    assert.deepEqual(build, original)
    assert.equal(build.scene.map.grid, local)
    assert.equal(buildProject(source).id, build.id)
  }
})

test('Прямой createSession отклоняет несовместимую или неизвестную сетку, включая неактивную доску', () => {
  const build = buildProject(ship())
  for (const [policy, grid] of [
    [undefined, 'hex'], ['square', 'hex'], ['hex', 'square'], ['both', 'both'], ['both', null],
    ['both', 1], ['diamond', undefined], [null, undefined],
  ]) {
    for (const board of ['home', 'hold']) {
      const bad = structuredClone(build)
      bad.grid = policy
      const { scene } = bad
      const map = board === 'home' ? scene.map : scene.atlas.boards[board].map
      map.grid = grid
      assert.throws(() => createSession(bad), { code: 'MAP' })
    }
  }
  for (const background of ['missing', false, null, {}, '']) {
    const bad = structuredClone(build)
    bad.scene.atlas.boards.hold.map.background = background
    assert.throws(() => createSession(bad), { code: 'MAP' })
  }
})

test('Нельзя перенести разведку на другую геометрию, даже если в самой сцене grid не задан', () => {
  const source = plaza()
  const t = table(source)
  t.send(assign())
  t.send(walk(3, 2), 'a')
  const saved = t.save()
  source.rules.grid = 'both'
  const changed = buildProject(source)
  assert.deepEqual(changed.scene, t.build.scene)
  assert.throws(() => transferState(t.build, changed, saved), { code: 'INCOMPATIBLE' })
  delete source.rules.grid
  const square = buildProject(source)
  const before = createSession(square).save()
  const { state } = transferState(square, changed, before)
  assert.deepEqual(createSession(changed, { state }).save().world, before.world)
})

test('Шесть соседей двух рядов, чётность в Fight и у края. Дальняя цель эффекта остаётся доступна', () => {
  const source = plaza()
  const { scene, ui } = source.campaign
  source.rules.types.Walker.actions.Signal.params = { x: 'Number', y: 'Number' }
  ui.actions.Signal.input = { kind: 'cell', x: 'x', y: 'y' }
  const t = table(source)
  t.send(assign())
  const even = [[3, 2], [2, 3], [1, 3], [1, 2], [1, 1], [2, 1]]
  const odd = [[3, 3], [3, 4], [2, 4], [1, 3], [2, 2], [3, 2]]
  assert.deepEqual(points(t.check(cells())), even)
  const denied = walk(3, 3)
  const before = t.save()
  assert.equal(t.check(denied).code, 'RULE')
  assert.equal(t.deny(denied, 'a').code, 'RULE')
  assert.equal(t.check(denied, 'gm').code, 'CELL')
  assert.deepEqual(t.save(), before)
  const custom = { ...cells(), cells: [denied.args, { x: 1, y: 1 }, { x: 2, y: 4 }] }
  assert.deepEqual(points(t.check(custom)), [[1, 1]])
  assert.deepEqual(points(t.check({ ...custom, action: 'Signal' })), [[3, 3], [1, 1], [2, 4]])
  const signal = { ...walk(2, 4), action: 'Signal' }
  assert.equal(t.send(signal, 'a').entities.p1.fields.signals, 1)
  assert.equal(t.check({ ...signal, kind: 'route' }).code, 'ACTION')
  t.send(walk(2, 3), 'a')
  assert.deepEqual(points(t.check(cells())), odd)
  assert.equal(t.check(walk(1, 2)).code, 'RULE')
  t.send({ kind: 'mode', mode: 'Fight' })
  assert.equal(t.check(walk(1, 2)).code, 'RULE')
  assert.equal(t.check(walk(3, 2)).ok, true)
  t.send({ kind: 'place', actor: 'p1', x: 0, y: 0 })
  assert.deepEqual(points(t.check(cells())), [[1, 0], [0, 1]])
  assert.equal(scene.map.grid, undefined)
})

test('A* и фактические списания совпадают на дешёвом обходе. Сквозь закрытый ряд нет квадратного среза', () => {
  const source = plaza()
  const { map } = source.campaign.scene
  delete map.fog
  map.terrain[2][3] = 9
  source.rules.types.Walker.actions.Walk.cost.energy = 'x == 3 && y == 2 ? 9 : 1'
  const t = table(source)
  t.send(assign())
  const cmd = route(4, 2)
  const before = t.save()
  const check = t.check(cmd)
  assert.equal(check.path.length, 3)
  assert.deepEqual(check.costs, cost(3))
  let from = { x: 2, y: 2 }
  for (const next of check.path) {
    assert.equal(hexDistance(from, next), 1)
    assert.notDeepEqual(next, { x: 3, y: 2 })
    from = next
  }
  assert.deepEqual(t.save(), before)
  const result = t.send(cmd, 'a')
  assert.deepEqual(result.entities.p1.position, cmd.args)
  assert.equal(result.entities.p1.fields.energy, 1000)
  assert.deepEqual(paidEnergy(t.save(), 'p1'), [1, 1, 1])
  assert.deepEqual(t.save().journal.at(-1).motion.path, check.path)
  t.reopen()
  assert.equal(t.view('gm').entities.p1.fields.steps, 3)
  for (const [x, y] of [[3, 2], [2, 3], [1, 3], [1, 2], [1, 1], [2, 1]]) map.terrain[y][x] = 0
  const blocked = table(source)
  assert.equal(blocked.check(route(3, 3), 'gm').code, 'ROUTE')
  assert.deepEqual(blocked.check(cells(), 'gm').cells, [])
})

test('Журнал отсекает подмену одного ребра недопустимой квадратной диагональю', () => {
  const t = table(plaza())
  t.send(route(4, 2))
  const saved = t.save()
  saved.journal[0].motion.path[0] = { x: 3, y: 3 }
  assert.throws(() => t.session.restore(saved), { code: 'STATE' })
  assert.deepEqual(t.view('gm').entities.p1.position, { x: 4, y: 2 })
})

test('Гонка Travel не превращает занятую цель в группу. Независимый маршрут другого игрока проходит', () => {
  const t = table(plaza())
  t.send(assign())
  t.send(assign('p2', 'b'))
  const conflict = t.request(walk(2, 3, 'p2'), 'b')
  const second = t.request(route(4, 4, 'p2'), 'b')
  t.send(walk(2, 3), 'a')
  assert.equal(t.session.check('b', conflict).code, 'OCCUPIED')
  assert.equal(t.session.dispatch('b', conflict).code, 'OCCUPIED')
  assert.equal(t.session.check('b', second).ok, true)
  assert.equal(t.session.dispatch('b', second).ok, true)
  assert.equal(t.session.dispatch('b', second).duplicate, true)
  assert.equal(t.view('gm').map.stacks, undefined)
  assert.deepEqual(t.view('gm').entities.p2.position, second.args)
  assert.equal(t.view('gm').entities.p2.fields.steps, 2)
  t.reopen()
})
