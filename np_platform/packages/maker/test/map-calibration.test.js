import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../../../desktop/inspect.js'
import { example } from '../../../desktop/examples.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { gridSize, cellCenter } from '../../engine/grid.js'
import { fitMatrix } from '../../shared/map-fit.js'
import { newProject, copy } from '../model.js'
import { addBoard } from '../atlas.js'
import { makeLandscape } from '../landscape.js'
import { createBlank } from '../entity-library.js'
import { verifyPositions } from '../board.js'
import { mapBasis, planResize, writeResize } from '../map-resize.js'
import { gridOverImage, gridToImage, imageToGrid, measureGrid, storeFit } from '../map-calibration.js'

const point = (x, y) => ({ x, y })
const image = { width: 1024, height: 1024 }
const equal = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' ≠ ' + b)
const layout = { grid: 'square', width: 24, height: 24 }
const read = source => {
  const view = inspect(source)
  assert.deepEqual(view.errors, [])
  return view
}

test('Образец 5×5 с любой стороны, исходный план и другая размерность', () => {
  const model = gridOverImage(image, { ...layout, width: 16, height: 16 })
  const step = 1024 / 24
  const p = point(2 * step, 7 * step), q = point(7 * step, 12 * step)
  for (const [a, b] of [[p, q], [q, p], [point(q.x, p.y), point(p.x, q.y)]]) {
    const next = measureGrid(image, model, a, b, 5, 5)
    assert.equal(next.width, 24)
    assert.equal(next.height, 24)
    equal(next.x, 0)
    equal(next.y, 0)
    equal(next.sx, step)
    assert.equal(storeFit(image, next), null)
  }
  assert.equal(measureGrid(image, model, p, q, 5, 5, false).width, 16)
  assert.throws(() => measureGrid(image, model, p, p, 5, 5))
  assert.throws(() => measureGrid(image, model, p, q, 5.2, 5))
})

test('У образца есть поля, независимые шаги и угол. Геометрия Maker совпадает с обратным преобразованием Runner', () => {
  const scan = { width: 1800, height: 1210 }
  const model = { width: 36, height: 20, x: 14, y: 7, angle: -1.2, sx: 49, sy: 60, grid: 'square' }
  const result = measureGrid(scan, model, gridToImage(model, point(8, 3)), gridToImage(model, point(13, 9)), 5, 6)
  for (const k of Object.keys(model).filter(k => k !== 'grid')) equal(result[k], model[k])
  const fit = storeFit(scan, model)
  const [a, b, c, d, x, y] = fitMatrix(fit, scan.width, scan.height)
  for (const pt of [point(0, 0), point(36, 20), point(17.5, 18.5)]) {
    const photo = gridToImage(model, pt)
    const grid = imageToGrid(model, photo)
    equal(grid.x, pt.x)
    equal(grid.y, pt.y)
    equal((photo.x / scan.width * a + photo.y / scan.height * c + x) * model.width, pt.x)
    equal((photo.x / scan.width * b + photo.y / scan.height * d + y) * model.height, pt.y)
  }
})

test('Поворот на четверть оборота меняет размерность и сохраняет исходный угол', () => {
  const img = { width: 1200, height: 900 }
  for (const angle of [90, -90]) {
    const model = { width: 18, height: 24, grid: 'square', sx: 50, sy: 50, angle,
      x: angle === 90 ? 1200 : 0, y: angle === 90 ? 0 : 900 }
    const result = measureGrid(img, model, gridToImage(model, point(4, 3)), gridToImage(model, point(9, 8)), 5, 5)
    for (const k of Object.keys(model).filter(k => k !== 'grid')) equal(result[k], model[k])
  }
})

test('Гексы. Замер по центрам даже с разницей в нечётное число рядов', () => {
  const model = { ...layout, grid: 'hex', height: 17, x: 6, y: 3, angle: 0, sx: 50, sy: 56 }
  const size = gridSize(model, model.width, model.height)
  const img = { width: 12 + size.width * 50, height: 6 + size.height * 56 }
  const pointOnScan = (x, y) => gridToImage(model, cellCenter(model, { x, y }))
  for (const row of [0, 1, 6, 9]) for (const n of [4, 5]) {
    const below = pointOnScan(7, row + n)
    const above = pointOnScan(2, row)
    for (const [start, end] of [[above, below], [below, above], [pointOnScan(2, row + n), pointOnScan(7, row)]]) {
      const result = measureGrid(img, model, start, end, 5, n)
      for (const k of Object.keys(model).filter(k => k !== 'grid')) equal(result[k], model[k])
    }
  }
})

function board() {
  const source = newProject('Этаж')
  const { scene } = source.campaign
  const terrain = [[1, 1, 1, 1], [1, 1, 0, 1], [1, 2, 3, 1], [1, 1, 1, 1]]
  const pieces = [createBlank(source, 'А', point(1, 2)), createBlank(source, 'Б', point(1, 3))]
  scene.map = { x: 'x', y: 'y', terrain, pieces, landscape: makeLandscape(terrain) }
  scene.zones = [{ id: 'exit', label: 'Дверь', logic: { portal: true }, cells: [point(0, 3)] },
    { id: 'blue', label: 'Дымка', cells: [point(0, 3), point(1, 3)], visual: { color: '#7788ff', opacity: .5 } }]
  return source
}

function resize(source, width, height, options = {}, key = null) {
  const inspection = read(source), basis = mapBasis(source, inspection, key)
  const before = copy(source)
  const plan = planResize(basis, { width, height, grid: basis.grid, ...options })
  assert.deepEqual(source, before)
  const target = copy(source)
  writeResize(target, inspection, key, plan, { x: 'x', y: 'y', ...options })
  read(target)
  assert.equal(buildProject(target).id, buildProject(decodeProject(encodeProject(target))).id)
  return { target, plan }
}

test('Удвоение плана переносит фигурки и цены, растягивает зоны, сохраняет перекрытия и подложку', () => {
  const s = board()
  const { target, plan } = resize(s, 8, 8)
  const { map, zones } = target.campaign.scene
  assert.equal(plan.altered, 2)
  assert.deepEqual(target.campaign.entities.empty_0.fields, point(3, 5))
  assert.deepEqual(target.campaign.entities.empty_1.fields, point(3, 7))
  assert.deepEqual(map.terrain[3].slice(4, 6), [0, 0])
  assert.deepEqual(map.terrain[5].slice(2, 6), [2, 2, 3, 3])
  assert.ok(map.landscape.rows.every(r => r.length === 8))
  assert.equal(zones[0].cells.length, 4)
  assert.equal(zones[1].cells.length, 8)
  assert.deepEqual(resize(s, 5, 4, { reposition: false }).target.campaign.scene.zones, s.campaign.scene.zones)
})

test('У края гекса ближайшая допустимая клетка может лежать в сдвинутом ряду', () => {
  const source = newProject('Берег')
  const { scene } = source.campaign
  source.rules.grid = 'both'
  scene.map = { grid: 'hex', x: 'x', y: 'y', terrain: [[1,1,0],[1,1,4],[1,1,1]], pieces: [] }
  scene.zones = [{ id: 'shore', label: 'Берег', cells: [point(2, 1)], logic: { cost: 5 } }]
  for (const grid of ['hex', 'square']) {
    const { map, zones } = resize(source, 7, 5, { grid }).target.campaign.scene
    assert.equal(map.terrain[1][6], 4)
    assert.ok(zones[0].cells.some(p => p.x === 6 && p.y === 1))
    assert.equal(map.terrain[0][6], 0)
  }
})

test('Предпросмотр учитывает границы осей типа и сверяет итог с рассчитанными координатами', async () => {
  const original = await example('arena')
  const { map } = original.campaign.scene
  const { target, plan } = resize(original, 22, 15, { ref: Array.isArray(map.terrain) ? undefined : map.terrain })
  const lev = plan.pieces.find(item => item.id === 'lev')
  assert.equal(lev.x, 14)
  assert.ok(lev.limited && lev.adjusted)
  const checked = read(target)
  verifyPositions(checked, map, plan.pieces)
  assert.throws(() => verifyPositions(checked, map, [{ ...lev, x: 15 }]), /\(15, 7\).*\(14, 7\)/u)
  assert.deepEqual(original.rules, target.rules)
})

test('Сжатие оставляет единственную допустимую клетку неподвижной фигуре в любом порядке', () => {
  const source = newProject('Двор')
  const { entities, scene } = source.campaign
  source.rules.types.Walker = { fields: { x: 1, y: 0 } }
  source.rules.types.Door = { fields: { x: { default: 0, min: 0, max: 0 }, y: 0 } }
  entities.walker = { type: 'Walker' }
  entities.door = { type: 'Door' }
  for (const pieces of [['walker', 'door'], ['door', 'walker']]) {
    scene.map = { x: 'x', y: 'y', terrain: [[1,1,1,1]], pieces }
    const { plan, target } = resize(source, 2, 1)
    assert.deepEqual(plan.pieces.map(p => p.id), pieces)
    assert.deepEqual(target.campaign.scene.map.pieces, pieces)
    const result = read(target).entities
    assert.equal(result.walker.fields.x, 1)
    assert.equal(result.door.fields.x, 0)
  }
})

test('Сжатие освобождает доступную клетку при одинаковом размере двух ограничений и стене', () => {
  const source = newProject('Двор')
  const { entities, scene } = source.campaign
  source.rules.types.Walker = { fields: { x: { default: 1, min: 0, max: 1 }, y: 0 } }
  source.rules.types.Door = { fields: { x: { default: 2, min: 1, max: 2 }, y: 0 } }
  entities.walker = { type: 'Walker' }
  entities.door = { type: 'Door' }
  for (const pieces of [['walker', 'door'], ['door', 'walker']]) {
    scene.map = { x: 'x', y: 'y', terrain: [[1,1,1,0]], pieces }
    const { plan, target } = resize(source, 3, 1)
    assert.equal(plan.adjusted, 1)
    assert.deepEqual(plan.tiles, [[1,1,0]])
    assert.deepEqual(target.campaign.scene.map.pieces, pieces)
    const result = read(target).entities
    assert.equal(result.walker.fields.x, 0)
    assert.equal(result.door.fields.x, 1)
  }
})

test('Сжатие разрешает наложение фигур до ближайшего свободного места или явно отказывает', () => {
  const source = board()
  const { plan } = resize(source, 2, 2)
  assert.equal(plan.adjusted, 1)
  assert.equal(plan.zones[0].cells.length, 1)
  assert.throws(() => resize(source, 1, 1), /проходимых/)
  assert.throws(() => resize(source, 3, 2, { reposition: false }), /край|краем/)
  assert.throws(() => planResize(mapBasis(source, read(source), null), { ...layout, height: 30000 }))
  assert.equal(source.campaign.scene.map.terrain.length, 4)
})

test('Переносим только конец портала на изменённой доске, предупреждаем об общей фигуре', () => {
  const s = board()
  addBoard(s, read(s), { key: 'top', label: 'Выше', clone: true, pieces: 'all', zones: true })
  const scene = s.campaign.scene
  scene.portals = [{ id: 'stair', label: 'Подъём', twoWay: true,
    from: { board: 'start', zone: 'exit', spawn: point(0, 3) },
    to: { board: 'top', zone: 'exit', spawn: point(0, 3) } }]
  const { plan, target } = resize(s, 3, 3, {}, 'top')
  assert.equal(plan.pieces[0].shared.length, 1)
  const reference = target.campaign.scene.portals[0]
  assert.deepEqual(reference.from, scene.portals[0].from)
  assert.equal(reference.to.board, 'top')
  assert.deepEqual(reference.to.spawn, point(0, 2))
  assert.equal(target.campaign.scene.map.terrain.length, 4)
  assert.equal(target.campaign.scene.atlas.boards.top.map.terrain[0].length, 3)
})

test('Обе сетки по согласию и сохранение вычисляемых цен при одном изменении картинки', async () => {
  const source = board()
  assert.throws(() => resize(source, 4, 4, { grid: 'hex' }), /сетк/)
  const { target } = resize(source, 6, 5, { grid: 'hex', expandPolicy: true })
  assert.equal(target.rules.grid, 'both')
  assert.equal(target.campaign.scene.map.grid, 'hex')
  const src = await example('expedition')
  const seen = read(src), basis = mapBasis(src, seen, null)
  const { width, height, grid } = basis
  const plan = planResize(basis, { width, height, grid })
  const next = copy(src)
  const { x, y, terrain: ref } = src.campaign.scene.map
  writeResize(next, seen, null, plan, { x, y, ref })
  assert.deepEqual(src, next)
})

test('Связанные цены и дополнительные числовые поля пересчитываются независимо', () => {
  const source = board()
  const map = source.campaign.scene.map
  const type = 'List<List<Number>>'
  const cost = map.terrain
  source.rules.types.Board = { fields: { price: { type }, depth: { type } } }
  source.campaign.entities.world = { type: 'Board', fields: { price: cost, depth: copy(cost) } }
  const ref = map.terrain = { id: 'world', field: 'price' }
  const { target } = resize(source, 8, 8, { ref })
  const { depth, price } = target.campaign.entities.world.fields
  assert.deepEqual(price, depth)
  assert.equal(depth.length, 8)
  const off = resize(source, 8, 8, { ref, numbers: false })
  assert.deepEqual(off.target.campaign.entities.world.fields.depth, cost)
})
