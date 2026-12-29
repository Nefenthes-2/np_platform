import test from 'node:test'
import assert from 'node:assert/strict'
import { cellCenter, hexDistance } from '../../engine/grid.js'
import { brushSegment } from '../ui/world-strokes.js'

const board = grid => ({ grid, tiles: Array.from({ length: 19 }, () => Array(27).fill(0)) })

for (const grid of ['square', 'hex']) {
  const map = board(grid)

  test(grid + ' · wall brush, clipping, overlap and radius', () => {
    const cells = new Map()
    const center = { x: 13, y: 9 }
    for (let radius = 0; radius <= 3; radius++) {
      brushSegment(map, cells, null, cellCenter(map, center), radius)
      assert.equal(cells.size, grid === 'square' ? (radius * 2 + 1) ** 2 : 1 + 3 * radius * (radius + 1))
    }
    cells.clear()
    const corner = cellCenter(map, { x: 0, y: 0 })
    brushSegment(map, cells, null, corner, 2)
    brushSegment(map, cells, corner, corner, 2)
    assert.equal(cells.size, grid === 'square' ? 9 : 7)
    for (const { x, y } of cells.values()) assert.equal(map.tiles[y]?.[x], 0)
  })

  test(grid + ' · a single fast pointer move leaves no gaps or duplicate tiles', () => {
    const start = { x: 2, y: 10 }
    const p = cellCenter(map, start)
    for (let y = 0; y < 19; y++) for (let x = 0; x < 27; x++) {
      const q = cellCenter(map, { x, y })
      const cells = new Map()
      brushSegment(map, cells, null, p, 0)
      brushSegment(map, cells, p, q, 0)
      const route = Array.from(cells.values())
      assert.deepEqual(route[0], start)
      assert.deepEqual(route.at(-1), { x, y })
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1], b = route[i]
        assert.equal(grid === 'hex' ? hexDistance(a, b) : Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), 1)
      }
      brushSegment(map, cells, q, p, 0)
      assert.equal(cells.size, route.length)
    }
  })
}
