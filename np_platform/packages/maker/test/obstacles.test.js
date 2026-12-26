import test from 'node:test'
import assert from 'node:assert/strict'
import { grid } from '../board.js'
import { makeLandscape } from '../landscape.js'
import { applyObstacles, obstacleOrder, planObstacles } from '../obstacles.js'
import { Draft, newProject } from '../model.js'

// Independent cardinal flood used to verify connectivity, not the planner's tree.
function areas(tiles) {
  const size = tiles[0].length * tiles.length
  const w = tiles[0].length
  const labels = new Int32Array(size)
  let groups = 0
  for (let key = 0; key < size; key++) {
    if (!tiles[Math.floor(key / w)][key % w] || labels[key]) continue
    const todo = [key]
    labels[key] = ++groups
    while (todo.length) {
      const current = todo.pop(), x = current % w, y = Math.floor(current / w)
      for (const [col, row] of [[x - 1, y], [x + 1, y], [x, y + 1], [x, y - 1]]) {
        const next = row * w + col
        if (tiles[row]?.[col] && !labels[next]) { labels[next] = groups; todo.push(next) }
      }
    }
  }
  return { labels, groups }
}

function verify(tiles, plan, n) {
  const before = areas(tiles)
  const after = tiles.map(row => [...row])
  for (const key of plan.order.subarray(0, n)) {
    const row = after[Math.floor(key / plan.width)], x = key % plan.width
    assert.ok(row[x] > 0 && !plan.keep[key])
    row[x] = 0
  }
  const remaining = areas(after)
  assert.equal(remaining.groups, before.groups)
  for (const [index, group] of remaining.labels.entries()) {
    if (group) assert.equal(group, before.labels[index])
  }
}

test('wall plans have exact counts, stable prefixes and preserve all remaining routes on a 128×96 grid', () => {
  const tiles = grid(128, 96)
  const zone = [{ cells: [{ x: 8, y: 3 }, { x: 8, y: 4 }] }]
  const actors = [{ x: 3, y: 0 }, { x: 120, y: 92 }]
  for (let y = 0; y < tiles.length; y++) {
    tiles[y][70] = 0
    if (y % 12) tiles[y][50] = 0
  }
  const run = seed => obstacleOrder(tiles, actors, zone, seed)
  const p = run(0)
  assert.equal(p.components, 2)
  assert.deepEqual(p.order, run(0).order)
  assert.notDeepEqual(p.order.slice(0, 100), run(1).order.slice(0, 100))
  assert.equal(p.keep[3], 3)
  assert.equal(p.keep[4 * 128 + 8], 2)
  assert.ok(p.order.length > 5000)
  for (const n of [1, 200, 5000, p.order.length]) verify(tiles, p, n)
})

test('generator leaves bridges and isolated cells alone and rejects invalid requests', () => {
  for (const shape of [[[1]], [[0, 0]], [[1, 1, 1]], [[1, 0, 1]], [[1], [1], [1]]])
    assert.equal(obstacleOrder(shape, [], [], 42).order.length, 0)
  assert.throws(() => obstacleOrder([[0]], [{ x: 0, y: 0 }], [], 1), /фигур/)
  for (const bad of [NaN, -1, 0.1, 2 ** 32]) assert.throws(() => obstacleOrder([[1]], [], [], bad), /Seed/)
  const tiles = [[1, 0, 1, 1], [1, 1, 1, 1], [1, 0, 1, 1]]
  const actors = [{ x: 0, y: 0 }, { x: 2, y: 0 }]
  for (let i = 0; i < 128; i++) {
    const plan = obstacleOrder(tiles, actors, [], i)
    assert.equal(plan.order.includes(5), false)
    verify(tiles, plan, plan.order.length)
  }
})

test('applying a generator preview only changes prices and is one undo step', () => {
  const s = newProject('Застава')
  const terrain = grid(11, 12, [], 2)
  s.campaign.scene.map = { x: 'x', y: 'y', terrain, landscape: makeLandscape(terrain),
    fog: { radius: 5 }, pieces: [] }
  const draft = new Draft(s)
  const plan = planObstacles(draft.value, null, 100)
  assert.deepEqual(draft.value, s)
  const apply = count => draft.edit('Преграды', next => applyObstacles(next, null, plan, count))
  for (const count of [0, -1, 1.5, plan.order.length + 1]) assert.throws(() => apply(count), /допустимо/)
  apply(9)
  const changed = draft.value.campaign.scene.map
  assert.equal(changed.terrain.flat().filter(n => n === 0).length, 9)
  assert.deepEqual({ ...changed, terrain }, s.campaign.scene.map)
  assert.equal(draft.past.length, 1)
  draft.travel(false)
  assert.deepEqual(draft.value, s)
  assert.equal(draft.dirty, false)
})
