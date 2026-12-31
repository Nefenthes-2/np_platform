import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../../../desktop/inspect.js'
import { example } from '../../../desktop/examples.js'
import { buildProject, encodeProject, decodeProject } from '../../project/index.js'
import { hexDistance } from '../../engine/grid.js'
import { newProject, copy, Draft } from '../model.js'
import { addBoard } from '../atlas.js'
import { createBlank } from '../entity-library.js'
import { makeLandscape } from '../landscape.js'
import { boxSelection, captureFragment, translatePoint } from '../fragment-selection.js'
import { editFragment } from '../map-fragment.js'
import { previewIssue } from '../fragment-preview.js'

const point = (x, y) => ({ x, y })
const at = (source, id) => source.campaign.entities[id].fields
function check(source) {
  const view = inspect(source)
  assert.deepEqual(view.errors, [])
  return view
}

function room(hex = false) {
  const source = newProject('Зал')
  source.rules.grid = 'both'
  const terrain = Array.from({ length: 10 }, () => Array(14).fill(1))
  const { scene } = source.campaign
  const map = scene.map = { grid: hex ? 'hex' : 'square', terrain, pieces: [], x: 'x', y: 'y' }
  map.pieces.push(createBlank(source, 'Боец', point(2, 2)), createBlank(source, 'Боец', point(2, 3)))
  terrain[2][1] = 0
  terrain[3][3] = 4
  map.landscape = makeLandscape(terrain)
  map.landscape.legend.t.opaque = true
  map.landscape.rows[3] = 'gggt' + 'g'.repeat(10)
  scene.zones = [
    { id: 'mist', label: 'Дымка', cells: [point(0, 3), point(1, 3), point(2, 3)],
      logic: { cost: 2, properties: { сила: 1 } }, visual: { color: '#6633cc', opacity: .4 } },
    { id: 'light', label: 'Свет', hidden: true, logic: { visibility: 'show' }, cells: [point(2, 3)] },
  ]
  check(source)
  return source
}

function take(source, a = point(1, 2), b = point(3, 3), layers, board = null) {
  const view = check(source)
  return captureFragment(source, view, board, boxSelection(source, view, board, a, b, layers))
}

test('Жёсткая группа сохраняет смещения даже у границы координат одного из типов', () => {
  const source = room()
  const type = source.campaign.entities.empty_0.type
  source.rules.types[type].fields.x.max = 6
  const inspection = check(source)
  const clip = take(source, point(2, 2), point(2, 3), ['pieces'])
  const original = copy(source)
  const where = point(7, 5)
  const { terrain } = source.campaign.scene.map
  assert.match(previewIssue(terrain, {}, clip, where, true), /empty_0/)
  for (const mode of ['copy', 'move']) {
    assert.throws(() => editFragment(source, inspection, null, clip, mode, where), /empty_0/)
    assert.deepEqual(source, original)
  }
  const pasted = editFragment(source, inspection, null, clip, 'copy', point(6, 5))
  assert.deepEqual(pasted.placed, [{ id: 'empty_0-2', x: 6, y: 5 }, { id: 'empty_1-2', x: 6, y: 6 }])
  check(source)
})

test('Перенос комнаты с перекрытием берёт исходные значения один раз, сохраняет ID и внешнюю часть зоны', () => {
  const source = room()
  const draft = new Draft(source), view = check(source)
  const clip = take(source)
  draft.edit('Перенос', s => editFragment(s, view, null, clip, 'move', point(2, 2)))
  const moved = draft.value
  const { scene } = moved.campaign
  assert.deepEqual(at(moved, 'empty_0'), point(3, 2))
  assert.deepEqual(at(moved, 'empty_1'), point(3, 3))
  assert.deepEqual(scene.map.terrain[2].slice(1, 4), [1, 0, 1])
  assert.deepEqual(scene.map.terrain[3].slice(3, 5), [1, 4])
  assert.equal(scene.map.landscape.rows[3].slice(3, 5), 'gt')
  assert.deepEqual(scene.zones[0].cells, [point(0, 3), point(2, 3), point(3, 3)])
  assert.deepEqual(scene.zones[1].cells, [point(3, 3)])
  check(moved)
  assert.equal(draft.past.length, 1)
  draft.travel(false)
  assert.deepEqual(draft.value, source)
  draft.travel(true)
  assert.deepEqual(draft.value, moved)
})

test('У копии свои скрытые и видимые слои. Поля и рисунок оригинала неизменны после .npprj', () => {
  const source = room(), original = copy(source), clip = take(source)
  const { ids, shape } = editFragment(source, check(source), null, clip, 'copy', point(7, 5))
  assert.deepEqual(ids, ['empty_0-2', 'empty_1-2'])
  assert.deepEqual(shape.ids, ids)
  const { scene } = source.campaign
  assert.deepEqual(at(source, ids[1]), point(8, 6))
  assert.equal(scene.map.terrain[5][7], 0)
  assert.equal(scene.map.terrain[6][9], 4)
  assert.equal(scene.map.landscape.rows[6][9], 't')
  assert.deepEqual(scene.zones.slice(0, 2), original.campaign.scene.zones)
  assert.equal(scene.zones[2].id, 'mist-2')
  assert.deepEqual(scene.zones[2].cells, [point(7, 6), point(8, 6)])
  assert.equal(scene.zones[3].hidden, true)
  scene.zones[2].logic.properties.сила = 7
  assert.equal(scene.zones[0].logic.properties.сила, 1)
  check(source)
  assert.equal(buildProject(decodeProject(encodeProject(source))).id, buildProject(source).id)
})

test('Вставка на гексах учитывает смещение при переходе в обе стороны', () => {
  const source = room(true), clip = take(source)
  const { ids } = editFragment(source, check(source), null, clip, 'copy', point(7, 5))
  assert.deepEqual(at(source, ids[0]), point(8, 5))
  assert.deepEqual(at(source, ids[1]), point(9, 6))
  assert.equal(source.campaign.scene.map.terrain[6][10], 4)
  assert.deepEqual(source.campaign.scene.zones[2].cells, [point(8, 6), point(9, 6)])
  check(source)
  for (let dy = -9; dy <= 9; dy++) {
    const target = point(1, 2 + dy)
    for (const a of clip.cells) {
      const b = translatePoint(true, a, clip.anchor, target)
      assert.equal(hexDistance(clip.anchor, a), hexDistance(target, b))
      assert.deepEqual(translatePoint(true, b, target, clip.anchor), a)
    }
  }
})

test('Стены, цены, покрытие и обзор выбираются независимо. Чужие клетки не меняются', () => {
  const source = room(), map = source.campaign.scene.map
  const apply = layers => editFragment(source, check(source), null, take(source, undefined, undefined, layers),
    'copy', point(7, 5))
  apply(['walls'])
  assert.equal(map.terrain[5][7], 0)
  assert.equal(map.terrain[6][9], 1)
  assert.equal(map.landscape.rows[5][7], 'g')
  apply(['landscape'])
  const material = () => map.landscape.legend[map.landscape.rows[6][9]]
  assert.equal(material().kind, 'forest')
  assert.equal(material().opaque, undefined)
  apply(['prices', 'sight'])
  assert.equal(map.terrain[6][9], 4)
  assert.equal(material().kind, 'forest')
  assert.equal(material().opaque, true)
  assert.equal(map.landscape.legend.g.opaque, undefined)
  assert.equal(map.pieces.length, 2)
  assert.equal(source.campaign.scene.zones.length, 2)
  check(source)
})

test('Удаление снимает фигуры с доски и освобождает область. Каталог остаётся целым', () => {
  const source = room(), clip = take(source)
  const entities = copy(source.campaign.entities)
  editFragment(source, check(source), null, clip, 'delete')
  const { scene } = source.campaign
  assert.deepEqual(source.campaign.entities, entities)
  assert.deepEqual(scene.map.pieces, [])
  assert.deepEqual(scene.map.terrain[2].slice(1, 4), [1, 1, 1])
  assert.equal(scene.zones.length, 1)
  assert.deepEqual(scene.zones[0].cells, [point(0, 3)])
  check(source)
})
test('Вставка в дочернюю карту сохраняет исходник и переобозначает чужое покрытие', () => {
  const source = room()
  addBoard(source, check(source), { key: 'top', label: 'Этаж', clone: true })
  const { scene } = source.campaign, upstairs = scene.atlas.boards.top
  const stairs = upstairs.map.landscape
  stairs.legend.t = { kind: 'floor', label: 'Олово' }
  const before = copy(scene.map)
  const clip = take(source)
  editFragment(source, check(source), 'top', clip, 'copy', point(6, 6))
  assert.deepEqual(scene.map, before)
  assert.equal(upstairs.map.pieces.length, 2)
  assert.equal(stairs.legend.t.label, 'Олово')
  const newCode = stairs.rows[7][8]
  assert.notEqual(newCode, 't')
  assert.deepEqual(stairs.legend[newCode], before.landscape.legend.t)
  assert.equal(upstairs.zones.length, 2)
  check(source)
  assert.throws(() => editFragment(source, check(source), 'top', clip, 'move', point(7, 5)), /исходной/)
})

test('У портала переносится связанная точка появления. Отдельная связь только по выбору', () => {
  const source = room()
  addBoard(source, check(source), { key: 'top', label: 'Этаж', clone: true })
  const { scene } = source.campaign
  const door = { id: 'exit', label: 'Дверь', logic: { portal: true }, cells: [point(3, 3)] }
  scene.zones.push(door)
  scene.atlas.boards.top.zones = [copy(door)]
  scene.portals = [{ id: 'stair', label: 'Подъём', twoWay: true,
    from: { board: 'start', zone: 'exit', spawn: point(3, 3) },
    to: { board: 'top', zone: 'exit', spawn: point(3, 3) } }]
  const current = () => take(source, point(3, 3), point(3, 3), ['zones'])
  const draft = new Draft(source)
  assert.throws(() => draft.edit('Удаление', s => editFragment(s, check(source), null, current(), 'delete')), /отсоедините/)
  assert.deepEqual(draft.value, source)
  editFragment(source, check(source), null, current(), 'copy', point(6, 4))
  assert.equal(scene.portals.length, 1)
  editFragment(source, check(source), null, current(), 'copy', point(8, 3), { links: true })
  assert.equal(scene.portals[1].id, 'stair-2')
  assert.equal(scene.portals[1].from.zone, 'exit-3')
  assert.deepEqual(scene.portals[1].from.spawn, point(8, 3))
  assert.deepEqual(scene.portals[0].from.spawn, point(3, 3))
  editFragment(source, check(source), null, current(), 'move', point(7, 1))
  assert.deepEqual(scene.portals[0].from.spawn, point(7, 1))
  assert.deepEqual(door.cells, [point(7, 1)])
  check(source)
})

test('Стоимость и две числовые кисти в правилах сохраняют независимость', () => {
  const source = room()
  const map = source.campaign.scene.map
  const cells = map.terrain
  const heights = cells.map(row => row.map(() => 0))
  heights[2][1] = -3
  const type = 'List<List<Number>>'
  source.rules.types.Board = { fields: { prices: { type }, depth: { type }, level: { type } } }
  source.campaign.entities.board = { type: 'Board', fields: { prices: cells, depth: heights, level: copy(heights) } }
  map.terrain = { id: 'board', field: 'prices' }
  const clip = take(source, undefined, undefined, ['number:level', 'walls'])
  editFragment(source, check(source), null, clip, 'move', point(8, 7))
  const fields = at(source, 'board')
  assert.equal(fields.prices[7][8], 0)
  assert.equal(fields.prices[2][1], 1)
  assert.equal(fields.depth[7][8], 0)
  assert.equal(fields.depth[2][1], -3)
  assert.equal(fields.level[7][8], -3)
  assert.equal(fields.level[2][1], 0)
  check(source)
})

test('Если цель занята или фрагмент выходит за край, исходник и история неизменны', () => {
  const source = room(true), view = check(source)
  const clip = take(source)
  const draft = new Draft(source)
  assert.throws(() => draft.edit('Край', candidate =>
    editFragment(candidate, view, null, clip, 'copy', point(11, 5))), /край/)
  assert.throws(() => draft.edit('Стопка', candidate => {
    editFragment(candidate, view, null, clip, 'copy', point(1, 2))
    buildProject(candidate)
  }), /клетке/)
  assert.equal(draft.past.length, 0)
  assert.deepEqual(draft.value, source)
})

test('Северный тракт сохраняет экипировку и выдаёт новые ключи при каждой вставке', async () => {
  const source = await example('expedition')
  const sample = take(source, point(12, 47), point(12, 48), ['pieces', 'prices', 'landscape'])
  for (const [x, n] of [[15, 2], [17, 3]]) {
    const { ids } = editFragment(source, check(source), null, sample, 'copy', point(x, 47), { state: true, inventory: true })
    const actor = 'ira-' + n, item = 'sabre-' + n
    assert.ok(ids.includes(actor))
    const { entities } = check(source)
    assert.equal(entities[actor].fields.надето, item)
    assert.equal(entities[item].fields.хозяин, actor)
    assert.equal(entities.ira.fields.надето, 'sabre')
  }
})
