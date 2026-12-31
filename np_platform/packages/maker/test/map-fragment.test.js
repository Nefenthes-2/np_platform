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
import { captureTransfer, transferPlan, selectedLayers, rememberLayers } from '../fragment-layers.js'
import { positions } from '../board.js'
import { zoneCells } from '../modes.js'
import { boxSelection, captureFragment, selectedArea, translatePoint } from '../fragment-selection.js'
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

test('Запомнены только отмеченные слои. Остальные можно менять без сброса и автоматического включения', () => {
  const state = {}, part = take(room())
  const plan = transferPlan(state, part)
  assert.equal(plan.remembered, false)
  assert.deepEqual([...plan.checked], ['pieces', 'zone:mist', 'zone:light', 'landscape', 'walls', 'prices', 'sight'])
  const chosen = new Set(['pieces', 'zone:light'])
  rememberLayers(state, plan, { keys: chosen, remember: true })
  chosen.clear()
  const changed = {
    ...part, zones: [part.zones[1]], pieces: part.pieces.slice(1),
    prices: part.prices.map(() => 1), numbers: [{ field: 'height' }],
  }
  for (const clip of [changed, { ...part, zones: [...part.zones].reverse() }, part]) {
    const next = transferPlan(state, clip)
    assert.equal(next.remembered, true)
    assert.deepEqual([...next.checked], ['pieces', 'zone:light'])
    const active = selectedLayers(next)
    assert.deepEqual(active.zones.map(item => item.zone.id), ['light'])
    assert.equal(active.pieces.length, clip.pieces.length)
    assert.deepEqual(active.numbers, [])
    assert.equal(active.palette, null)
    next.checked.delete('pieces')
  }
  rememberLayers(state, plan, { keys: plan.checked, remember: false })
  assert.equal(transferPlan(state, part).remembered, false)
})

test('Исчезновение отмеченного слоя сбрасывает выбор, в том числе при замене именованной зоны или поля', () => {
  const state = {}, part = { ...take(room()), numbers: [{ field: 'height' }] }
  const plan = transferPlan(state, part)
  for (const [missing, other] of [
    ['pieces', { ...part, pieces: [] }],
    ['zone:light', { ...part, zones: [part.zones[0]] }],
    ['zone:light', { ...part, zones: [part.zones[0], { zone: { ...part.zones[1].zone, id: 'sun' } }] }],
    ['walls', { ...part, prices: part.prices.map(() => 1) }],
    ['number:height', { ...part, numbers: [{ field: 'depth' }] }],
    ['sight', { ...part, layers: new Set(['walls', 'prices', 'landscape']) }],
  ]) {
    rememberLayers(state, plan, { keys: new Set(['landscape', missing]), remember: true })
    const reset = transferPlan(state, other)
    assert.equal(reset.remembered, false, missing)
    assert.deepEqual([...reset.checked], reset.entries.map(e => e.key))
    assert.equal(transferPlan(state, part).remembered, true, 'пробная вставка не меняет буфер')
    rememberLayers(state, reset)
    assert.deepEqual([...transferPlan(state, part).checked], [...plan.checked])
  }
})

test('Предпросмотр одиночного слоя не сбрасывает выбор до выполнения команды', () => {
  const part = take(room()), state = {}
  rememberLayers(state, transferPlan(state, part), { keys: new Set(['pieces']), remember: true })
  const single = take(room(), point(2, 2), point(2, 3), ['pieces'])
  const same = transferPlan(state, single)
  assert.equal(same.review, false)
  assert.equal(same.remembered, true)
  rememberLayers(state, same)
  const different = transferPlan(state, take(room(), point(1, 2), point(1, 2), ['walls']))
  assert.equal(different.review, false)
  assert.equal(different.remembered, false)
  assert.deepEqual([...transferPlan(state, part).checked], ['pieces'])
  rememberLayers(state, different)
  assert.equal(transferPlan(state, part).remembered, false)
})

test('Одна и та же клетка может обозначать фигуру, конкретную зону или землю без фигур', () => {
  const source = room(), inspection = check(source)
  const state = { cursor: point(2, 3) }
  const selection = () => selectedArea({ source, inspection, state }, positions(source, inspection))
  const plan = () => transferPlan(state, captureTransfer(source, inspection, null, selection()))
  const base = plan()
  assert.ok(!base.checked.has('pieces'))
  assert.deepEqual(base.clip.pieces, [])
  assert.deepEqual(base.clip.zones.map(z => z.zone.id), ['mist', 'light'])
  state.inspectedZone = 1
  assert.deepEqual([...plan().checked], ['zone:light'])
  state.inspectedZone = null
  state.id = 'empty_1'
  const actor = plan()
  assert.deepEqual([...actor.checked], ['pieces'])
  assert.deepEqual(actor.entries.map(row => row.key), ['pieces', 'zone:mist', 'zone:light', 'landscape', 'prices', 'sight'])
  const drag = captureTransfer(source, inspection, null, selection(), true)
  assert.deepEqual(drag.zones, [])
  assert.equal(drag.palette, null)
  const before = copy(source.campaign.scene)
  const onlyPiece = selectedLayers(actor)
  assert.equal(onlyPiece.kind, 'pieces')
  assert.equal(selectedLayers(actor, new Set()), undefined)
  editFragment(source, inspection, null, onlyPiece, 'move', point(6, 3))
  assert.deepEqual(source.campaign.scene, before)
  assert.deepEqual(at(source, 'empty_1'), point(6, 3))
  check(source)
})

test('Копирование одной из перекрывающихся зон не забирает фигуру, соседнюю зону и фон', () => {
  const source = room(), { scene } = source.campaign
  const p = point(2, 3), target = point(7, 3)
  scene.zones[0].cells.push(target)
  const base = copy(source)
  const part = take(source, p, p), plan = transferPlan({}, part)
  const chosen = selectedLayers(plan, new Set(['zone:light']))
  assert.equal(chosen.instances.rows.size, 0)
  assert.deepEqual(chosen.numbers, [])
  assert.equal(chosen.palette, null)
  const result = editFragment(source, check(source), null, chosen, 'copy', target,
    { inventory: true, state: true, members: true, links: true })
  assert.deepEqual(source.campaign.entities, base.campaign.entities)
  assert.deepEqual(scene.map, base.campaign.scene.map)
  assert.deepEqual(scene.zones.slice(0, 2), base.campaign.scene.zones)
  assert.deepEqual(scene.zones[2].cells, [target])
  assert.equal(scene.zones[2].id, 'light-2')
  const recaptured = captureFragment(source, check(source), null, result.shape)
  assert.deepEqual(recaptured.zones.map(z => z.zone.id), ['light-2'])
  assert.equal(part.zones.length, 2)
  assert.equal(part.pieces.length, 1)
  assert.equal(buildProject(decodeProject(encodeProject(source))).id, buildProject(source).id)
})

test('Выключенные слои не мешают на краю и не копируют чужие связи порталов', () => {
  const source = room()
  addBoard(source, check(source), { key: 'top', label: 'Этаж', clone: true })
  const { scene } = source.campaign
  const door = { id: 'exit', label: 'Дверь', logic: { portal: true }, cells: [point(3, 3)] }
  scene.zones.push(door)
  scene.atlas.boards.top.zones = [copy(door)]
  scene.portals = [{ id: 'stair', label: 'Подъём', twoWay: true,
    from: { board: 'start', zone: 'exit', spawn: point(3, 3) },
    to: { board: 'top', zone: 'exit', spawn: point(3, 3) } }]
  const plan = transferPlan({}, take(source))
  const plain = selectedLayers(plan, new Set(['pieces']))
  const linked = selectedLayers(plan, new Set(['zone:exit']))
  assert.equal(plain.links.length, 0)
  assert.equal(linked.links.length, 1)
  assert.equal(selectedLayers(plan, new Set(['zone:mist'])).links.length, 0)
  editFragment(source, check(source), null, plain, 'copy', point(12, 4), { links: true })
  assert.equal(scene.portals.length, 1)
  assert.deepEqual(at(source, 'empty_0-2'), point(13, 4))
  assert.deepEqual(at(source, 'empty_1-2'), point(13, 5))
  check(source)
})

test('Конфликт переходов показан до записи и снимается отключением слоя', () => {
  const source = room(), scene = source.campaign.scene
  scene.zones.push({ mode: 'turns', cells: [point(3, 3), point(4, 3)] })
  const view = check(source)
  const plan = transferPlan({}, take(source, point(3, 3), point(3, 3)))
  const map = { ...positions(source, view), modeZones: zoneCells(scene) }
  const issue = (p, move, clip = selectedLayers(plan)) => previewIssue(scene.map.terrain, map, clip, p, move)
  assert.match(issue(point(4, 3), false), /переход/)
  assert.equal(issue(point(4, 3), true), undefined)
  assert.equal(issue(point(4, 3), false, selectedLayers(plan, new Set(['prices']))), undefined)
})

test('Снятые цены и стены не растягивают фрагмент за край карты', () => {
  for (const hex of [false, true]) {
    const source = room(hex), { map } = source.campaign.scene
    map.terrain[2][0] = 3
    const target = point(13, 9)
    const walls = selectedLayers(transferPlan({}, take(source)), new Set(['walls']))
    assert.deepEqual(walls.cells, [point(1, 2)])
    assert.deepEqual(walls.prices, [0])
    assert.equal(previewIssue(map.terrain, {}, walls, target, false), undefined)
    editFragment(source, check(source), null, walls, 'copy', target)
    assert.equal(map.terrain[9][13], 0)
    const sourceCell = point(0, 2)
    const plan = transferPlan({}, take(source, sourceCell, point(1, 2)))
    const prices = selectedLayers(plan, new Set(['prices']))
    assert.deepEqual(prices.cells, [sourceCell])
    assert.deepEqual(prices.prices, [3])
    editFragment(source, check(source), null, prices, 'copy', point(13, 8))
    assert.equal(map.terrain[8][13], 3)
    const both = selectedLayers(plan, new Set(['prices', 'walls']))
    assert.match(previewIssue(map.terrain, {}, both, target, false), /край/)
    const mixed = selectedLayers(transferPlan({}, take(source)), new Set(['walls', 'zone:light']))
    assert.deepEqual(mixed.cells, [point(1, 2), point(2, 3)])
    assert.deepEqual(mixed.prices, [0, 1])
    assert.match(previewIssue(map.terrain, {}, mixed, target, false), /край/)
    assert.equal(map.terrain[2][0], 3)
    assert.equal(map.terrain[2][1], 0)
    check(source)
  }
})
