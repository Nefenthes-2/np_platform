import test from 'node:test'
import assert from 'node:assert/strict'
import { eraseTarget, inkSegments, visibleInk } from '../ui/ink.js'

const p = (x, y) => ({ x, y })
const line = Object.freeze({ id: 'a', owner: 'ira', shape: 'line', color: '#FFD166', from: p(.5, .5), to: p(4.5, .5) })

test('Рисование · видна вся линия или ничего, стена и разведанная местность допустимы', () => {
  const tiles = [[1, 0, 3, 1, 1], [1, 1, 1, 1, 1]]
  const lower = { ...line, id: 'b', from: p(.1, 1.5), to: p(4.9, 1.5) }
  const drawings = [line, lower]
  assert.deepEqual(visibleInk(tiles), [])
  assert.deepEqual(visibleInk(tiles, drawings), drawings)
  tiles[0][2] = null
  for (const shape of ['line', 'arrow', 'inward']) {
    const reverse = { ...line, id: 'c', shape, from: line.to, to: line.from }
    assert.deepEqual(visibleInk(tiles, [{ ...line, shape }, lower, reverse]), [lower])
  }
  tiles[0][2] = 0
  assert.deepEqual(visibleInk(tiles, drawings), drawings)
})

test('Рисование · неизвестная клетка на углу или общей границе закрывает и стрелку', () => {
  const tiles = [[1, null], [1, 1]]
  const diagonal = { ...line, shape: 'arrow', to: p(1.5, 1.5) }
  const edge = { ...line, shape: 'inward', from: p(.5, 1), to: p(1.5, 1) }
  assert.deepEqual(visibleInk(tiles, [edge, diagonal]), [])
  tiles[0][1] = 1
  assert.deepEqual(visibleInk(tiles, [edge, diagonal]), [edge, diagonal])
})

test('Рисование · дробные координаты, порог длины и допустимые данные SVG', () => {
  const first = { ...line, from: p(0, 0), to: p(.12, 0) }
  const last = { ...line, id: 'z', from: p(1.999, .999), to: p(.5, .5), color: '#aABBcc' }
  const invalid = [null, {}, { ...first, to: p(.11999, 0) }, { ...line, from: p(-.001, 0), to: p(.5, .5) },
    ...[p(2, 0), p(0, 1), p(NaN, 0), p(1, Infinity)].map(to => ({ ...line, to })),
    ...['', 'red', '#ffe', 'url(#ink)', '#fedcbaff'].map(color => ({ ...first, color })),
    ...['triangle', 'constructor', '__proto__'].map(shape => ({ ...last, shape }))]
  assert.deepEqual(visibleInk([[1, 1]], [first, ...invalid, last]), [first, last])
})

test('Рисование · у стрелки вершина в конце, у встречных обе вершины направлены к центру', () => {
  const from = p(.5, 3), to = p(.5, 1)
  const shape = name => inkSegments({ shape: name, from, to }, 50)
  assert.deepEqual(shape('line'), [[from, to]])
  const arrow = shape('arrow')
  assert.equal(arrow.length, 3)
  assert.deepEqual(arrow[0], [from, to])
  assert.deepEqual(arrow[1][1], to)
  assert.deepEqual(arrow[2][0], to)
  assert.ok(arrow[1][0].y > to.y && arrow[2][1].y > to.y)
  const inward = shape('inward')
  assert.equal(inward.length, 5)
  const [[a, b], [left, tip1], [tip2, right], [otherLeft, tip3], [tip4, otherRight]] = inward
  assert.deepEqual([tip1, tip2, tip3, tip4], [a, a, b, b])
  assert.ok(from.y > a.y && a.y > b.y && b.y > to.y)
  assert.equal(left.y, from.y)
  assert.equal(right.y, from.y)
  assert.equal(otherLeft.y, to.y)
  assert.equal(otherRight.y, to.y)
  assert.ok(left.x < from.x && right.x > from.x && otherLeft.x < to.x && otherRight.x > to.x)
})

test('Рисование · короткий штрих и смена масштаба сохраняют направление обеих стрелок', () => {
  for (const unit of [24, 52, 190, 262]) {
    for (const d of [.12, 1, 20]) {
      const [[a, b]] = inkSegments({ shape: 'inward', from: p(d, d), to: p(0, 0) }, unit)
      assert.ok(d > a.x && a.x > b.x && b.x > 0)
      assert.equal(a.x, a.y)
      assert.equal(b.x, b.y)
    }
  }
})

test('Ластик · при совпадении выбирает верхний разрешённый штрих, рядом выбирает ближайший', () => {
  const mine = { ...line, id: 'b' }
  const other = { ...line, id: 'c', owner: 'lev' }
  const near = { ...line, id: 'd', from: p(0, .6), to: p(4, .6) }
  const lines = [line, mine, other, near]
  assert.equal(eraseTarget(lines, p(2, .5), 50, 'ira', false), mine)
  assert.equal(eraseTarget(lines, p(2, .5), 50, 'lev', false), other)
  assert.equal(eraseTarget(lines, p(2, .5), 50, 'guest', false), undefined)
  assert.equal(eraseTarget(lines, p(2, .5), 50, 'gm', true), other)
  assert.equal(eraseTarget(lines, p(2, .59), 50, 'gm', true), near)
  assert.equal(eraseTarget(lines, p(0, 0), 50, 'gm', true), undefined)
})

test('Ластик · попадает по крылу стрелки и держит одинаковый допуск в пикселях при зуме', () => {
  for (const shape of ['arrow', 'inward']) {
    const item = { ...line, shape }
    const wing = inkSegments(item, 180).at(-1)[1]
    assert.ok(Math.abs(wing.y - .5) * 180 > 8)
    assert.equal(eraseTarget([item], wing, 180, 'ira', false), item)
  }
  for (const unit of [24, 50, 180]) {
    const at = pixels => eraseTarget([line], p(2, .5 + pixels / unit), unit, 'ira', false)
    assert.equal(at(7), line)
    assert.equal(at(9), undefined)
  }
})
