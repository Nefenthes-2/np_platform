import test from 'node:test'
import assert from 'node:assert/strict'
import { lineOfSight, visibilityMask } from '../index.js'
import { sightGrid } from '../vision.js'

test('Луч между клетками симметричен и совпадает с видимостью внутри круга', () => {
  const tiles = Array.from({ length: 9 }, (_, y) =>
    Array.from({ length: 15 }, (_, x) => x === 6 && y !== 5 ? 0 : 1))
  const grid = sightGrid({ tiles })
  assert.equal(lineOfSight(grid, { x: 2, y: 4 }, { x: 6, y: 4 }), true)
  assert.equal(lineOfSight(grid, { x: 2, y: 4 }, { x: 7, y: 4 }), false)
  assert.equal(lineOfSight(grid, { x: 2, y: 5 }, { x: 7, y: 5 }), true)
  for (let y = 0; y < 9; y++) for (let x = 0; x < 15; x++) {
    const a = { x, y }, mask = visibilityMask(grid, [{ x, y, radius: 8 }])
    for (let v = 0; v < 9; v++) for (let u = 0; u < 15; u++) {
      const b = { x: u, y: v }, sight = lineOfSight(grid, a, b)
      assert.equal(sight, lineOfSight(grid, b, a))
      assert.equal(!!mask[v * 15 + u], sight && (x - u) ** 2 + (y - v) ** 2 <= 64)
    }
  }
})

test('Оформление задаёт прозрачность отдельно от цены. Две смежные стены закрывают угол', () => {
  const map = {
    tiles: [[1, 0, 1, 1, 1, 1, 1]],
    landscape: { rows: ['gwggtgg'], legend: { g: {}, w: { opaque: false }, t: { opaque: true } } },
  }
  const a = { x: 0, y: 0, radius: 6 }
  assert.deepEqual([...visibilityMask(map, [a])], [1, 1, 1, 1, 1, 0, 0])
  assert.deepEqual([...visibilityMask({ tiles: map.tiles }, [a])], [1, 1, 0, 0, 0, 0, 0])
  assert.equal(lineOfSight({ tiles: [[1, 0], [0, 1]] }, a, { x: 1, y: 1 }), false)
  assert.equal(lineOfSight({ tiles: [[1, 1], [0, 1]] }, a, { x: 1, y: 1 }), true)
  assert.equal(lineOfSight(map, a, { x: 88, y: 0 }), false)
  assert.equal(lineOfSight(map, { x: -1, y: 0 }, a), false)
  assert.deepEqual([...visibilityMask(map, [])], [0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual([...visibilityMask(map, [a, { x: 6, y: 0, radius: 1 }])], Array(7).fill(1))
})
