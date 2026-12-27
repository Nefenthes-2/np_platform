import test from 'node:test'
import assert from 'node:assert/strict'
import { lineOfSight, visibilityMask } from '../index.js'
import { sightGrid } from '../vision.js'
import { hexDistance } from '../grid.js'

const floor = (width, height) => Array.from({ length: height }, () => Array(width).fill(1))
const count = mask => mask.reduce((sum, bit) => sum + bit, 0)

test('Открытая карта даёт шесть соседей, второе кольцо из двенадцати и обрезку на границе', () => {
  const map = { grid: 'hex', tiles: floor(15, 13) }
  for (const y of [5, 6]) {
    const visible = radius => visibilityMask(map, [{ x: 7, y, radius }])
    assert.equal(count(visible(0.9)), 1)
    assert.equal(count(visible(1)), 7)
    assert.equal(count(visible(2)), 19)
    assert.deepEqual(visible(2.99), visible(2))
    assert.equal(count(visible(3)), 37)
  }
  assert.equal(count(visibilityMask(map, [{ x: 0, y: 0, radius: 1 }])), 3)
  assert.equal(count(visibilityMask(map, [{ x: 0, y: 1, radius: 1 }])), 6)
  assert.equal(count(visibilityMask(map, [{ x: 0, y: 0, radius: 0 }, { x: 2, y: 1, radius: 0 }])), 2)
  assert.equal(lineOfSight(map, { x: -1, y: 2 }, { x: 0, y: 2 }), false)
})

test('Обе стороны общего ребра закрывают луч. На границе доски внешняя клетка не даёт просвет', () => {
  const map = { grid: 'hex', tiles: floor(5, 5) }
  const a = { x: 2, y: 2 }, b = { x: 2, y: 4 }
  map.tiles[3][1] = 0
  assert.ok(lineOfSight(map, a, b))
  map.tiles[3][2] = 0
  assert.equal(lineOfSight(map, a, b), false)
  assert.equal(lineOfSight(map, b, a), false)
  assert.ok(lineOfSight(map, a, { x: 1, y: 3 }))
  map.tiles[3][1] = 1
  assert.ok(lineOfSight(map, a, b))
  map.tiles[1][0] = 0
  assert.equal(lineOfSight(map, { x: 0, y: 0 }, { x: 0, y: 2 }), false)
})

test('Длинный косой луч задевает обе строки и учитывает прозрачность оформления поверх проходимости', () => {
  const a = { x: 0, y: 0 }, b = { x: 7, y: 1 }
  const map = { grid: 'hex', tiles: floor(8, 2) }
  map.tiles[0][4] = 0
  assert.equal(lineOfSight(map, a, b), false)
  map.landscape = {
    legend: { g: {}, w: { opaque: false }, f: { opaque: true } },
    rows: ['ggggwggg', 'gggggggg'],
  }
  assert.ok(lineOfSight(map, a, b))
  map.landscape.rows[1] = 'gggfgggg'
  assert.equal(lineOfSight(map, a, b), false)
  assert.equal(lineOfSight(map, b, a), false)
  assert.ok(lineOfSight(map, a, { x: 3, y: 1 }))
})

test('На обоих краях и внутри доски луч симметричен и согласован с маской по дальности в шагах', () => {
  const tiles = floor(13, 9)
  for (let y = 0; y < 9; y++) for (let x = 0; x < 13; x++) {
    if ((x * 13 + y * 7) % 11 < 2) tiles[y][x] = 0
  }
  const grid = sightGrid({ grid: 'hex', tiles })
  for (let y = 0; y < 9; y++) for (let x = 0; x < 13; x++) {
    const a = { x, y }, mask = visibilityMask(grid, [{ x, y, radius: 5.5 }])
    for (let v = 0; v < 9; v++) for (let u = 0; u < 13; u++) {
      const b = { x: u, y: v }, visible = lineOfSight(grid, a, b)
      assert.equal(visible, lineOfSight(grid, b, a))
      assert.equal(!!mask[v * 13 + u], visible && hexDistance(a, b) <= 5.5)
    }
  }
})
