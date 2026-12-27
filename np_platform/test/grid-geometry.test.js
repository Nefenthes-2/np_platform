import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cellAt, cellBox, cellCenter, gridKind, gridSize, hexDistance, hexHeight, hexPoints, isHex, neighbors, rowStep,
} from '../packages/engine/grid.js'

const hex = { grid: 'hex' }
const xy = (x, y) => ({ x, y })
// Радиус правильного шестиугольника с расстоянием 1 между вертикальными сторонами.
const radius = 1 / Math.sqrt(3)
const center = (x, y) => xy(x + (y % 2 ? 1 : .5), (1 + 1.5 * y) * radius)
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, actual + ' ≠ ' + expected)

test('Выбор сетки и прежняя квадратная геометрия без явного grid', () => {
  assert.equal(gridKind(), 'square')
  assert.equal(gridKind('both'), 'square')
  assert.equal(gridKind('both', hex), 'hex')
  assert.equal(gridKind('hex', {}), 'hex')
  assert.ok(isHex(hex))
  for (const map of [undefined, {}, { grid: 'square' }]) {
    assert.equal(isHex(map), false)
    assert.deepEqual(gridSize(map, 3, 2, 8), { width: 24, height: 16 })
    assert.deepEqual(cellBox(map, xy(2, 1), 8), { x: 16, y: 8, width: 8, height: 8 })
    assert.deepEqual(cellCenter(map, xy(2, 1), 8), xy(20, 12))
    assert.deepEqual(cellAt(map, xy(-.01, 8), 8), xy(-1, 1))
    assert.equal(neighbors(map, xy(1, 1)).length, 8)
  }
})

test('Остриём вверх · шесть вершин, высота и выступ только при наличии нечётного ряда', () => {
  close(hexHeight, 2 * radius)
  close(rowStep, 1.5 * radius)
  const vertices = hexPoints.split(',').map(pair => pair.trim().split(/\s+/).map(parseFloat))
  assert.deepEqual(vertices, [[50, 0], [100, 25], [100, 75], [50, 100], [0, 75], [0, 25]])
  assert.deepEqual(gridSize(hex, 0, 0), { width: 0, height: 0 })
  for (const [w, h] of [[1, 1], [4, 1], [1, 2], [4, 3], [128, 96]]) {
    for (const size of [1, 13.75, 64]) {
      const extent = gridSize(hex, w, h, size)
      close(extent.width, (w + (h > 1 ? .5 : 0)) * size)
      close(extent.height, (center(0, h - 1).y + radius) * size)
      for (const x of [0, w - 1]) for (let y = 0; y < h; y++) {
        const cell = xy(x, y), expected = center(x, y)
        const box = cellBox(hex, cell, size), p = cellCenter(hex, cell, size)
        close(box.x, (expected.x - .5) * size)
        close(box.y, (expected.y - radius) * size)
        close(box.width, size)
        close(box.height, 2 * radius * size)
        close(p.x, expected.x * size)
        close(p.y, expected.y * size)
        assert.deepEqual(cellAt(hex, p, size), cell)
      }
    }
  }
})

test('odd-r · по разные стороны каждого ребра находятся именно два соседа', () => {
  // Начиная с верхней правой грани, по часовой стрелке. Вершины не принадлежат
  // однозначно одной клетке, поэтому берём точки чуть внутри и снаружи.
  const corners = [[0, -1], [.5, -.5], [.5, .5], [0, 1], [-.5, .5], [-.5, -.5]]
  for (const [row, adjacent] of [
    [2, [xy(2, 1), xy(3, 2), xy(2, 3), xy(1, 3), xy(1, 2), xy(1, 1)]],
    [3, [xy(3, 2), xy(3, 3), xy(3, 4), xy(2, 4), xy(1, 3), xy(2, 2)]],
  ]) {
    const cell = xy(2, row), c = center(2, row)
    const actual = neighbors(hex, cell)
    assert.equal(actual.length, 6)
    assert.deepEqual(new Set(actual), new Set(adjacent))
    const hit = (dx, dy, k) => cellAt(hex, xy(c.x + dx * k, c.y + dy * radius * k))
    for (const [i, [x, y]] of corners.entries()) {
      const [u, v] = corners[(i + 1) % 6]
      assert.deepEqual(hit(x, y, .99999), cell)
      assert.deepEqual(hit((x + u) / 2, (y + v) / 2, .99999), cell)
      assert.deepEqual(hit((x + u) / 2, (y + v) / 2, 1.00001), adjacent[i])
    }
  }
})

test('Пустое поле 3×3 · срезы по краям остаются за картой, выступ нечётного ряда доступен', () => {
  const tiles = Array.from({ length: 3 }, () => [0, 0, 0])
  const pick = (x, y) => cellAt(hex, xy(x * 32, y * radius * 32), 32)
  for (const [x, y] of [[.05, .1], [1, .2], [2.95, .1], [.2, 2.5], [3.3, 1], [3.3, 4],
    [.05, 4.9], [2, 4.8], [2.95, 4.9], [-.01, 1], [3.51, 2.5]]) {
    const cell = pick(x, y)
    assert.equal(tiles[cell.y]?.[cell.x], undefined, 'За краем поля ' + JSON.stringify({ x, y }))
  }
  assert.deepEqual(pick(3.4, 2.5), xy(2, 1))
  assert.deepEqual(pick(.51, 2.5), xy(0, 1))
  assert.deepEqual(pick(.5, .01), xy(0, 0))
  assert.deepEqual(pick(2.5, 4.99), xy(2, 2))
})

test('Расстояния odd-r совпадают с кратчайшими путями по физически смежным центрам', () => {
  // Строим граф без neighbors и без перевода в осевые координаты.
  const cells = Array.from({ length: 30 }, (_, i) => xy(i % 6, Math.floor(i / 6)))
  const graph = new Map(cells.map(a => [a, cells.filter(b => {
    const p = center(a.x, a.y), q = center(b.x, b.y)
    return Math.abs(Math.hypot(p.x - q.x, p.y - q.y) - 1) < 1e-10
  })]))
  for (const start of cells) {
    const steps = new Map([[start, 0]])
    for (const [cell, n] of steps) {
      for (const next of graph.get(cell)) if (!steps.has(next)) steps.set(next, n + 1)
    }
    assert.equal(steps.size, cells.length)
    for (const end of cells) assert.equal(hexDistance(start, end), steps.get(end), JSON.stringify({ start, end }))
  }
})
