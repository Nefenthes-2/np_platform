import test from 'node:test'
import assert from 'node:assert/strict'
import { cellCenter } from '../../engine/grid.js'
import { brushShape } from '../ui/world-strokes.js'

for (const grid of ['square', 'hex']) {
  const map = { grid, tiles: Array.from({ length: 10 }, () => Array(15).fill(1)) }
  map.tiles[3][2] = 0
  const p = (x, y) => cellCenter(map, { x, y })
  test(grid + ' · изменение контура не накапливает след, стену тоже можно рисовать', () => {
    const cells = new Map()
    brushShape(map, cells, p(2, 3), p(13, 9), 'area')
    assert.equal(cells.size, 84)
    brushShape(map, cells, p(2, 3), p(5, 6), 'rect')
    assert.equal(cells.size, 12)
    assert.ok(cells.has(47))
    assert.ok(!cells.has(63))
    brushShape(map, cells, p(5, 6), p(2, 3), 'area')
    assert.equal(cells.size, 16)
    assert.ok(cells.has(63))
    brushShape(map, cells, p(2, 3), p(2, 3), 'rect', 1)
    assert.equal(cells.size, grid === 'hex' ? 7 : 9)
  })
  test(grid + ' · линия включает оба конца при любом направлении', () => {
    const forward = new Map(), back = new Map()
    for (const [x, y] of [[0, 0], [1, 3], [3, 0], [14, 9], [0, 9], [14, 0], [7, 5]]) {
      for (const r of [0, 1, 3]) {
        brushShape(map, forward, p(0, 0), p(x, y), 'line', r)
        brushShape(map, back, p(x, y), p(0, 0), 'line', r)
        assert.deepEqual(forward, back)
        assert.ok(forward.has(0) && forward.has(y * 15 + x))
        for (const v of forward.values()) assert.ok(map.tiles[v.y][v.x] != null)
      }
    }
  })
}
