import test from 'node:test'
import assert from 'node:assert/strict'
import { cellBox, cellCenter, gridSize, hexHeight, neighbors, rowStep } from '../../engine/grid.js'
import { cellWindow, containsCell, distance, followScroll, gridOffset, insideArea, pointedCell,
  scaleLimits, scrollFor, viewport } from '../ui/camera.js'
import { directionPath, predictedPath, sameTravel } from '../ui/actions.js'
import { actionKey, assignKey, defaults, directions, hexKeyHint, hexKeys, ownerOf, readKeys, writeKeys } from '../ui/bindings.js'
import { arcLength, boardPoint } from '../ui/brush.js'
import { receivedSketches } from '../src/sketches.js'
import { cellLabel } from '../ui/cell-labels.js'
import { visibleInk } from '../ui/ink.js'
import { backgroundSource, boardOutline } from '../ui/terrain.js'

const xy = (x, y) => ({ x, y })
const hex = (w, h) => ({ grid: 'hex', tiles: Array.from({ length: h }, () => Array(w).fill(1)) })
const near = (a, b, delta = 1e-8) => assert.ok(Math.abs(a - b) <= delta, a + ' ≠ ' + b)
const visible = (x, y) => ({ x, y, light: 2, cost: 1 })

test('Нажатие по обе стороны каждого ребра учитывает чётность, масштаб и вырезы границы', () => {
  for (const [w, h] of [[1, 1], [1, 7], [8, 1], [7, 6], [128, 96]]) {
    const map = hex(w, h)
    for (const unit of [24, 53, 162.5]) {
      const extent = gridSize(map, w, h, unit)
      assert.equal(pointedCell(map, xy(.02 * unit, .02 * unit), unit), undefined)
      assert.equal(pointedCell(map, xy(extent.width - .02 * unit, extent.height - .02 * unit), unit), undefined)
      for (const y of new Set([0, h - 1, Math.floor(h / 2), Math.min(1, h - 1)])) {
        for (const x of new Set([0, w - 1, Math.floor(w / 2)])) {
          const cell = xy(x, y), center = cellCenter(map, cell, unit)
          assert.deepEqual(pointedCell(map, center, unit), cell)
          for (const other of neighbors(map, cell)) {
            const b = cellCenter(map, other, unit)
            const between = k => xy(center.x + (b.x - center.x) * k, center.y + (b.y - center.y) * k)
            const outside = other.x < 0 || other.x >= w || other.y < 0 || other.y >= h
            assert.deepEqual(pointedCell(map, between(.49), unit), cell)
            assert.deepEqual(pointedCell(map, between(.51), unit), outside ? undefined : other)
          }
        }
      }
    }
  }
})

test('Окно отрисовки включает видимую часть каждого гекса без запаса на прокрутку', () => {
  const map = hex(35, 29)
  for (let n = 0; n < 21; n++) {
    const left = n * 1.15, top = n * .92
    const rect = { left, top, right: left + 9.16, bottom: top + 6.75 }
    const { x0, x1, y0, y1 } = cellWindow(rect, 35, 29, 0, map)
    assert.ok(x1 - x0 <= 11 && y1 - y0 <= 10)
    for (let y = 0; y < 29; y++) for (let x = 0; x < 35; x++) {
      const b = cellBox(map, { x, y })
      if (b.x >= rect.right || b.y >= rect.bottom || b.x + b.width <= left || b.y + b.height <= top) continue
      assert.ok(x >= x0 && x < x1 && y >= y0 && y < y1)
    }
  }
})

test('Камера удерживает якорь масштаба, вмещает последнюю фигуру и не перетягивает ручной обзор', () => {
  const w = 128, h = 96, map = hex(w, h)
  for (const [width, height] of [[365, 296], [760, 418], [1920, 900]]) {
    const area = { width, height, left: 0, top: 0 }
    const { min, initial, max } = scaleLimits(w, h, area, map)
    assert.ok(min >= 24 && min <= initial && initial <= max && max * hexHeight < height)
    for (const size of [min, initial, max]) {
      const anchor = cellCenter(map, xy(31, 33)), pixel = xy(width * .32, height * .74)
      const pos = scrollFor(area, w, h, size, anchor, pixel, map)
      const offset = gridOffset(area, w, h, size, map)
      near(offset.x + anchor.x * size - pos.left, pixel.x, .51)
      near(offset.y + anchor.y * size - pos.top, pixel.y, .51)
      const last = xy(w - 1, h - 1)
      const corner = scrollFor(area, w, h, size, cellCenter(map, last), null, map)
      assert.ok(containsCell(map, viewport({ ...area, ...corner }, w, h, size, map), last))
    }
    const parked = { left: 1264, top: 720 }
    assert.deepEqual(followScroll({ ...area, ...parked }, w, h, initial, xy(4, 3), xy(3, 2), true, map), parked)
    const followed = followScroll(area, w, h, initial, xy(2, 2), xy(92, 83), false, map)
    assert.ok(containsCell(map, viewport({ ...area, ...followed }, w, h, initial, map), xy(92, 83)))
  }
})

test('На гексах круг радиуса 1 учитывает шесть соседей, область не выделяет память и туман', () => {
  const map = hex(9, 9)
  for (const y of [2, 3]) {
    const center = visible(4, y)
    const area = { shape: 'circle', radius: 1 }
    const cells = map.tiles.flatMap((row, j) => row.map((_, i) => xy(i, j)))
    const lit = cells.filter(p => insideArea(area, center, { ...p, light: 2 }, map))
    assert.deepEqual(new Set(lit), new Set([xy(4, y), ...neighbors(map, center)]))
    for (const light of [0, 1]) {
      assert.equal(insideArea(area, center, { ...center, light }, map), false)
      assert.equal(insideArea(area, { ...center, light }, center, map), false)
    }
    assert.ok(insideArea({ ...area, shape: 'square' }, center, visible(4, y + 1), map))
    assert.equal(insideArea({ ...area, shape: 'diamond' }, center, visible(4, y + 1), map), false)
    assert.ok(insideArea({ ...area, shape: 'diamond' }, center, visible(5, y), map))
  }
})

test('Стрелки сохраняют столбец, четыре диагонали ведут по прямой odd-r и учитывают преграды', () => {
  const map = hex(16, 16)
  for (const y of [6, 7]) {
    const origin = xy(6, y)
    for (const [name, vector] of Object.entries(directions)) {
      const first = directionPath(origin, vector, visible, false, null, map)
      assert.equal(distance(map, origin, first.target), 1)
      if (name === 'north' || name === 'south') assert.equal(first.target.x, origin.x)
      if (!vector[0] || !vector[1]) continue
      assert.ok(directionPath(origin, vector, visible).message)
      const block = (x, y) => ({ ...visible(x, y), entity: y === first.target.y ? { id: 'B' } : undefined })
      assert.ok(directionPath(origin, vector, block, false, null, map).message)
      const { path } = directionPath(origin, vector, block, true, null, map)
      assert.deepEqual(path[1], xy(origin.x + vector[0], y + vector[1] * 2))
      const [a, b, c] = [origin, ...path].map(cell => cellCenter(map, cell))
      near(b.x - a.x, c.x - b.x)
      near(b.y - a.y, c.y - b.y)
      const hidden = (x, y) => ({ ...block(x, y), light: y === first.target.y ? 2 : 1 })
      assert.ok(directionPath(origin, vector, hidden, true, null, map).message)
      assert.equal(directionPath(origin, vector, block, true, () => true, map).path.length, 1)
    }
  }
})

test('Прогноз отбрасывает ложную диагональ, невидимый участок, смену сетки и бой', () => {
  const map = hex(6, 6)
  const action = { name: 'Шаг', input: { kind: 'cell', movement: true, x: 'x', y: 'y' } }
  const actor = { controlled: true, position: xy(2, 2), actions: [action] }
  const view = { sessionId: 's', revision: 3, role: 'player', mode: { id: 'Travel', flow: 'free' },
    turns: { mode: 'free' }, map, entities: { a: actor } }
  const cmd = { sessionId: 's', revision: 3, kind: 'action', actor: 'a', action: 'Шаг', args: xy(3, 3) }
  const path = [xy(2, 3), xy(3, 3)]
  const route = { ...cmd, kind: 'route' }
  assert.equal(predictedPath(view, cmd), undefined)
  assert.deepEqual(predictedPath(view, route, path), path)
  assert.deepEqual(predictedPath({ ...view, map: { tiles: map.tiles } }, cmd), [cmd.args])
  assert.equal(sameTravel(view, { ...view, map: { tiles: map.tiles } }, 'a', 'Шаг'), false)
  assert.equal(predictedPath({ ...view, turns: { mode: 'turns' } }, route, path), undefined)
  map.fog = { rows: ['222222', '222222', '222222', '221222', '222222', '222222'] }
  assert.equal(predictedPath(view, route, path), undefined)
})

test('У обрезанной подложки нет прямоугольных полей, вырезы совпадают с выбором клеток', () => {
  for (const [w, h] of [[1, 1], [1, 4], [4, 1], [5, 6], [7, 5]]) {
    const map = hex(w, h)
    const extent = gridSize(map, w, h)
    const vertices = boardOutline(map).slice(8, -1).split(',').map(p => {
      const [x, y] = p.split(' ').map(parseFloat)
      return xy(x * extent.width / 100, y * extent.height / 100)
    })
    assert.equal(vertices.length, 4 * (w + h) - 2)
    function inside(p) {
      let odd = false, a = vertices.at(-1)
      for (const b of vertices) {
        if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)) odd = !odd
        a = b
      }
      return odd
    }
    for (let x = .037; x < extent.width; x += .071) for (let y = .041; y < extent.height; y += .083) {
      assert.equal(inside({ x, y }), !!pointedCell(map, { x, y }))
    }
  }
  assert.equal(boardOutline({ tiles: [[1]] }), '')
})

test('Одинаковый ID портрета не обходит скрытие фона. Разрешены только локальные данные изображения', () => {
  const map = { ...hex(2, 1), background: 'm' }
  const status = { view: { role: 'player', map }, portraits: { m: 'data:image/png;base64,eA==' } }
  assert.equal(backgroundSource(status), status.portraits.m)
  map.fog = { rows: ['22'] }
  assert.equal(backgroundSource(status), undefined)
  status.view.role = 'gm'
  assert.equal(backgroundSource(status), status.portraits.m)
  map.fog.rows[0] = '20'
  assert.equal(backgroundSource(status), undefined)
  delete map.fog
  map.tiles[0][1] = null
  assert.equal(backgroundSource(status), undefined)
  map.tiles[0][1] = 1
  for (const m of ['file:///tmp/map.png', 'data:image/svg+xml;base64,eA==', 'https://example.invalid/map.png']) {
    assert.equal(backgroundSource({ ...status, portraits: { m } }), undefined)
  }
  assert.equal(backgroundSource({ ...status, portraits: Object.create(status.portraits) }), undefined)
  delete map.background
  assert.equal(backgroundSource(status), undefined)
})

test('На иллюстрации по умолчанию видны только авторские пометки, ручной выбор сохраняется', () => {
  const tile = { ...visible(3, 5), cost: 4, surface: { label: 'Мост' } }
  assert.equal(cellLabel('auto', tile, 60), '4')
  assert.equal(cellLabel('auto', tile, 60, true), '')
  assert.equal(cellLabel('price', tile, 60, true), '4')
  assert.equal(cellLabel('coords', tile, 60, true), '3,5')
  assert.equal(cellLabel('terrain', tile, 60, true), 'Мост')
  tile.surface.badge = 'Вход'
  assert.equal(cellLabel('auto', tile, 60, true), 'Вход')
  assert.equal(cellLabel('off', tile, 60, true), '')
  assert.equal(cellLabel('auto', { ...tile, light: 0 }, 60, true), '')
})

test('Штрих на крайнем нечётном ряду использует ширину клетки и скрывается целиком за туманом', () => {
  const map = hex(3, 4), { width, height } = gridSize(map, 3, 4)
  const point = cell => {
    const { x, y } = cellCenter(map, cell)
    return boardPoint(x, y, width, height)
  }
  const line = { id: 'm', owner: 'p', shape: 'arrow', color: '#62D9FF',
    from: point(xy(2, 3)), via: [point(xy(1, 3))], to: point(xy(0, 3)) }
  near(line.from.x, 3)
  near(line.from.y, 3 * rowStep + hexHeight / 2, .0005)
  assert.ok(boardPoint(width - .0001, height - .0001, width, height).y < height)
  assert.equal(boardPoint(width, 1, width, height), undefined)
  assert.deepEqual(visibleInk(map.tiles, [line], map), [line])
  assert.deepEqual(visibleInk(map.tiles, [line]), [])
  map.tiles[3][1] = null
  assert.deepEqual(visibleInk(map.tiles, [line], map), [])
})

test('Короткая петля на гексе · клиент и стол одинаково проверяют минимум 0,12', () => {
  const map = hex(1, 1)
  const from = xy(.56, .5)
  for (const [x, accepted] of [[.62, true], [.619999, false], [.621, true]]) {
    const line = { id: 'm', owner: 'p', shape: 'line', color: '#62D9FF', from, via: [xy(x, .5)], to: from }
    const expected = accepted ? [line] : []
    assert.deepEqual(receivedSketches({ map }, [line]), expected)
    assert.deepEqual(visibleInk(map.tiles, [line], map), expected)
    assert.equal(arcLength([from, ...line.via, from]) >= .12, accepted)
  }
})

test('Старое назначение на Q/E/Z/C важнее подсказки гекса, даже после сохранения и смены доски', () => {
  const map = hex(1, 1), square = { tiles: [[1]] }
  const id = actionKey({ name: 'Порт' }, { id: 'ship', type: 'Корабль' }, { name: 'Ремонт' })
  const data = new Map()
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
  writeKeys('player', { west: 'KeyQ', slot1: 'KeyE', [id]: 'KeyC' }, storage, 'Игрок')
  const keys = readKeys('player', storage, 'Игрок')
  assert.deepEqual(hexKeys(keys), { northwest: '', northeast: '', southwest: 'KeyZ', southeast: '' })
  assert.equal(hexKeyHint(keys), '↙ Z')
  assert.equal(ownerOf(keys, 'KeyC', map), id)
  assert.equal(ownerOf(keys, 'KeyE', square), 'slot1')
  assert.equal(ownerOf(keys, 'KeyQ', map), 'west')
  assert.equal(ownerOf(keys, 'KeyZ', map), 'southwest')
  assert.equal(ownerOf(keys, 'KeyZ', square), undefined)
  const draft = { ...keys, ...hexKeys(keys) }
  assert.equal(assignKey(draft, 'southwest', 'KeyQ'), 'west')
  assert.equal(assignKey(draft, 'southwest', 'KeyQ', true), null)
  assert.equal(ownerOf(draft, 'KeyZ', square), 'west')
  assert.equal(assignKey(draft, 'northwest', 'KeyX'), null)
  writeKeys('player', draft, storage, 'Игрок')
  const restored = readKeys('player', storage, 'Игрок')
  assert.equal(ownerOf(restored, 'KeyX', map), 'northwest')
  assert.equal(ownerOf(restored, 'KeyX', square), undefined)
  assert.equal(ownerOf(restored, 'KeyQ', map), 'southwest')
  assert.equal(ownerOf(restored, 'KeyC', map), id)
  assert.equal(ownerOf(restored, 'KeyE', map), 'slot1')
  assert.deepEqual(readKeys('gm', storage, 'Игрок'), defaults('gm'))
  assert.equal(hexKeyHint(defaults('gm')), '↖ Q  ↗ E  ↙ Z  ↘ C')
})
