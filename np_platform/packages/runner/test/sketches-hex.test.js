import test from 'node:test'
import assert from 'node:assert/strict'
import { createSketches, knownLine, knownStroke, receivedSketches } from '../src/sketches.js'

const hex = { grid: 'hex' }
const xy = (x, y) => ({ x, y })
const radius = 1 / Math.sqrt(3)
const fog = () => [[1, 0, 7, 1], [1, null, 1, 1], [1, 1, 1, 1]]
// Верхняя вершина гекса (1, 1) находится в (2, √3/2) в единицах ширины клетки.
const top = Math.sqrt(3) / 2
const across = y => ({ shape: 'line', color: '#58af27', from: xy(1.5, y), to: xy(2.5, y) })

function stroke(tiles, a, b, allowed) {
  const hint = JSON.stringify({ a, b })
  assert.equal(knownStroke(tiles, a, b, hex), allowed, hint)
  assert.equal(knownStroke(tiles, b, a, hex), allowed, hint)
}

test('Гексы · даже единственная общая вершина с туманом закрывает прямую', () => {
  const tiles = fog()
  for (const [y, allowed] of [[.866, true], [top, false], [.867, false], [.9, false]]) {
    const line = across(y)
    // На квадратной сетке всё ещё известен весь первый ряд, включая стену.
    assert.equal(knownStroke(tiles, line.from, line.to), true)
    stroke(tiles, line.from, line.to, allowed)
    assert.equal(knownLine(tiles, line, hex), allowed)
  }
  const { from, to } = across(top)
  tiles[1][1] = 0
  stroke(tiles, from, to, true)
  delete tiles[1][1]
  stroke(tiles, from, to, false)
})

test('Гексы · касательные ко всем шести сторонам и вершинам на обоих типах рядов', () => {
  const corners = [[0, -radius], [.5, -radius / 2], [.5, radius / 2],
    [0, radius], [-.5, radius / 2], [-.5, -radius / 2]]
  for (const [row, center] of [[1, xy(3, 2.5 * radius)], [2, xy(2.5, 4 * radius)]]) {
    const tiles = Array.from({ length: 4 }, () => Array(5).fill(1))
    tiles[row][2] = null
    for (const [i, [x, y]] of corners.entries()) {
      const [u, v] = corners[(i + 1) % 6]
      for (const k of [.999999, 1, 1.000001]) {
        // Оба конца в разведанных клетках. Сдвигаем прямую к центру или от него.
        const side = t => xy(center.x + k * (x + (u - x) * t), center.y + k * (y + (v - y) * t))
        const tip = t => xy(center.x + k * x - t * y, center.y + k * y + t * x)
        stroke(tiles, side(-.2), side(1.2), k > 1)
        stroke(tiles, tip(-.4), tip(.4), k > 1)
      }
    }
  }
})

test('Гексы · вырезы между клетками, край нечётного ряда и пустая карта', () => {
  const tiles = [[0, 1], [1, 1], [1, 1]]
  const a = xy(.5, radius / 4), b = xy(1.5, radius / 4)
  // Концы внутри верхних треугольников, прямая выходит с карты между ними.
  stroke(tiles, a, b, false)
  assert.ok(knownLine(tiles, { from: a, via: [xy(1, radius)], to: b }, hex))
  for (const x of [.49, .5, .51]) stroke(tiles, xy(x, radius), xy(x, 4 * radius), x > .5)
  // Правая половина последней клетки лежит за x = tiles[0].length.
  stroke(tiles, xy(2.1, 2.5 * radius), xy(2.4, 2.5 * radius), true)
  stroke(tiles, xy(2.1, 2.5 * radius), xy(2.51, 2.5 * radius), false)
  for (const p of [xy(.01, .01), xy(.1, 2.5 * radius), xy(2.4, radius), xy(NaN, 0), xy(0, Infinity), null])
    stroke(tiles, a, p, false)
  for (const empty of [[], [[]], [[null, null]]]) stroke(empty, xy(.5, radius), xy(1.5, radius), false)
})

test('Гексы · для длинной диагонали достаточно разведать один гекс в каждом ряду', () => {
  // Соседние центры вдоль прямой смещены на полклетки. Индекс столбца
  // меняется только через ряд, причём в разные моменты для двух наклонов.
  for (const [columns, start, end] of [
    [[0, 0, 1, 1, 2, 2, 3], .5, 3.5],
    [[3, 2, 2, 1, 1, 0, 0], 3.5, .5],
  ]) {
    const tiles = columns.map(col => Array(4).fill(null).with(col, 1))
    const a = xy(start, radius), b = xy(end, 10 * radius)
    stroke(tiles, a, b, true)
    for (const [y, x] of columns.entries()) {
      tiles[y][x] = null
      stroke(tiles, a, b, false)
      tiles[y][x] = 1
    }
  }
})

test('Гексы · видимость по via в обе стороны, включая касание только в узле', () => {
  const tiles = fog()
  const touch = across(top), clear = across(radius)
  const tip = xy(2, top)
  for (const [line, allowed] of [
    [{ ...touch, via: [clear.from, clear.to] }, true],
    [{ ...clear, via: [touch.from, touch.to] }, false],
    [{ ...clear, via: [tip] }, false],
    [{ ...clear, via: [tip, tip] }, false],
    [{ ...clear, via: [xy(2, 2.5 * radius)] }, false],
  ]) {
    assert.equal(knownLine(tiles, line, hex), allowed)
    const reverse = { ...line, from: line.to, to: line.from, via: [...line.via].reverse() }
    assert.equal(knownLine(tiles, reverse, hex), allowed)
  }
})

test('Гексы · хост и получатель согласны при обходе тумана, разведке и потере обзора', () => {
  let index = 0
  const board = createSketches(() => 's' + ++index)
  const view = tiles => ({ sessionId: 'партия', revision: 3, scene: 'старт', map: { ...hex, tiles } })
  const guest = view(fog()), gm = view(fog())
  gm.map.tiles[1][1] = 7
  const add = (line, requestId = 1) => ({
    kind: 'sketch', op: 'add', board: 'старт', sessionId: 'партия', revision: 3, requestId, line,
  })
  const direct = across(top)
  const detour = { ...direct, shape: 'arrow', via: [xy(2, radius)] }
  assert.equal(board.dispatch('ира', guest, add(direct, 0)).code, 'INVALID')
  assert.deepEqual(board.visible(gm), [])
  assert.ok(board.dispatch('gm', gm, add(direct)).ok)
  assert.deepEqual(board.visible(guest), [])
  assert.ok(board.dispatch('ира', guest, add(detour)).ok)
  assert.ok(board.dispatch('ира', guest, add(detour)).duplicate)

  const all = [{ id: 's1', owner: 'gm', ...direct }, { id: 's2', owner: 'ира', ...detour }]
  function check(expected) {
    assert.deepEqual(board.visible(gm), all)
    assert.deepEqual(board.visible(guest), expected)
    assert.deepEqual(receivedSketches(guest, all), expected)
  }
  check([all[1]])
  guest.map.tiles[1][1] = 0
  check(all)
  guest.map.tiles[1][1] = null
  check([all[1]])
  guest.map.tiles[0][2] = null
  check([])
})
