import test from 'node:test'
import assert from 'node:assert/strict'
import { Draft, copy, newProject } from '../model.js'
import { configureMap, grid, mapErrors, paint, place } from '../board.js'
import { cameraFrame, panCamera, pointAt, revealCamera, zoomCamera } from '../camera.js'
import {
  checkEntry, checkFog, checkLandscape, deleteMaterial, flood, line, makeLandscape, materialAt, opaqueAt,
  paintLandscape, rectangle, resizeLandscape,
} from '../landscape.js'
import { visibilityMask } from '../../engine/vision.js'

function terrain() {
  const s = newProject('Перевал')
  s.rules.types.Следопыт = { fields: { x: 0, y: 0, обзор: 6 } }
  s.campaign.entities.лиса = { type: 'Следопыт', fields: { x: 3, y: 2 } }
  const scene = s.campaign.scene
  scene.participants = ['лиса']
  scene.map = { x: 'x', y: 'y', terrain: grid(128, 96), pieces: ['лиса'] }
  return s
}

test('true fit, pointer anchored zoom, unconstrained drag and keyboard focus at the last cell', () => {
  for (const [width, height] of [[632, 399], [984, 606]]) {
    const frame = config => cameraFrame(width, height, 128, 96, config)
    const overview = frame()
    assert.equal(overview.x1, 128)
    assert.equal(overview.y1, 96)
    assert.ok(overview.step < 7)
    assert.equal(pointAt(overview, 0, 0), null)
    const px = overview.left + 38.3 * overview.step, py = overview.top + 52.3 * overview.step
    const closer = frame(zoomCamera(overview, 8, px, py))
    assert.deepEqual(pointAt(closer, px, py), { x: 38, y: 52 })
    assert.ok(Math.abs((px - closer.left) / closer.step - 38.3) < 1e-8)
    const pan = frame(panCamera(closer, 3 * closer.step, -4 * closer.step))
    assert.deepEqual(pointAt(pan, px, py), { x: 35, y: 56 })
    const last = frame(revealCamera(pan, 127, 95, true))
    assert.deepEqual(pointAt(last, width / 2, height / 2), { x: 127, y: 95 })
    assert.deepEqual(frame(zoomCamera(last, 0)), overview)
    const first = frame(revealCamera(last, 0, 0))
    assert.equal(first.x0, 0)
    assert.equal(first.y0, 0)
  }
})

test('focusing an edge figure keeps the entire small board visible at fit', () => {
  const fit = cameraFrame(632, 399, 9, 7)
  for (const [x, y] of [[8, 3], [0, 0], [8, 6]]) {
    const focused = cameraFrame(632, 399, 9, 7, revealCamera(fit, x, y, true))
    assert.deepEqual(focused, fit)
  }
})

test('interpolated strokes and large fill are contiguous, clipped and deduplicated', () => {
  const points = new Map()
  line(points, { x: 0, y: 0 }, { x: 127, y: 95 }, 128, 96)
  assert.equal(points.size, 128)
  const fat = new Map()
  line(fat, { x: 0, y: 0 }, { x: 127, y: 0 }, 128, 96, 5)
  assert.equal(fat.size, 3 * 128)
  rectangle(fat, { x: 127, y: 2 }, { x: 0, y: 0 }, 128, 96)
  assert.equal(fat.size, 3 * 128)
  const map = terrain().campaign.scene.map
  assert.equal(flood(map, map.terrain, { x: 0, y: 0 }, 'waves').size, 128 * 96)
  for (const row of map.terrain) row[4] = 0
  assert.equal(flood(map, map.terrain, { x: 3, y: 0 }, 'wall').size, 4 * 96)
  const selected = flood(map, map.terrain, { x: 6, y: 0 }, 'land')
  paintLandscape(map, map.terrain, selected.values(), { tool: 'land', code: 't' })
  assert.equal(map.landscape.rows[95], 'ggggx' + 't'.repeat(123))
})

test('opacity variants do not change navigation, other cells, or the cost matrix', () => {
  const source = terrain(), { map } = source.campaign.scene
  const tiles = map.terrain
  tiles[2][4] = 0
  const before = copy(tiles)
  const origin = { x: 3, y: 2, radius: 6 }
  const canSee = x => visibilityMask({ tiles, landscape: map.landscape }, [origin])[2 * 128 + x]
  const set = (x, brush) => paintLandscape(map, tiles, [{ x, y: 2 }], brush)
  set(4, { tool: 'land', code: 'w' })
  assert.equal(canSee(4), 1)
  assert.equal(canSee(5), 0)
  set(4, { tool: 'sight', opaque: false })
  assert.equal(canSee(5), 1)
  assert.equal(opaqueAt(materialAt(map, 4, 2), 0), false)
  set(5, { tool: 'land', code: 't' })
  set(6, { tool: 'land', code: 't' })
  set(5, { tool: 'sight', opaque: true })
  assert.equal(canSee(6), 0)
  assert.equal(materialAt(map, 6, 2).opaque, undefined)
  const size = Object.keys(map.landscape.legend).length
  set(6, { tool: 'sight', opaque: true })
  assert.equal(Object.keys(map.landscape.legend).length, size)
  assert.equal(map.landscape.rows[2][5], map.landscape.rows[2][6])
  set(5, { tool: 'sight' })
  assert.equal(materialAt(map, 5, 2).opaque, undefined)
  assert.deepEqual(tiles, before)
  assert.throws(() => place(source, null, 'лиса', 4, 2), /закрыта/)
  place(source, null, 'лиса', 6, 2)
  assert.equal(source.campaign.entities.лиса.fields.x, 6)
})

test('one history entry covers a combined layer and price edit, resize keeps fog, removal needs a replacement', () => {
  const source = terrain(), draft = new Draft(source)
  draft.edit('Мост', s => {
    const { map } = s.campaign.scene
    const point = [{ x: 7, y: 8 }]
    paintLandscape(map, map.terrain, point, { tool: 'land', code: 'b' })
    paint(s, null, point, 4)
    map.fog = { radius: 7, field: 'обзор', memory: false }
  })
  assert.equal(draft.past.length, 1)
  assert.deepEqual(mapErrors(draft.value), [])
  assert.throws(() => draft.edit('Без замены', s => deleteMaterial(s.campaign.scene.map, 'b')), /замену/)
  assert.equal(draft.past.length, 1)
  draft.edit('Размер', s => configureMap(s, null, { x: 'x', y: 'y', width: 130, height: 97 }))
  const map = draft.value.campaign.scene.map
  assert.equal(map.landscape.rows.length, 97)
  assert.equal(map.landscape.rows[96], 'g'.repeat(130))
  assert.equal(map.landscape.rows[8][7], 'b')
  assert.equal(map.terrain[8][7], 4)
  assert.deepEqual(map.fog, { radius: 7, field: 'обзор', memory: false })
  deleteMaterial(map, 'b', 'd')
  assert.equal(map.landscape.rows[8][7], 'd')
  draft.travel()
  draft.travel()
  assert.deepEqual(draft.value, source)
  assert.equal(draft.dirty, false)
  assert.ok(!Object.hasOwn(draft.value.campaign.scene.map, 'landscape'))
})

test('Подпись покрытия измеряется кодовыми точками Unicode, пробелы и управляющие символы проверяются отдельно', () => {
  const map = terrain().campaign.scene.map
  map.landscape = makeLandscape(map.terrain)
  const entry = map.landscape.legend.g
  const letter = String.fromCodePoint(0x10437)
  assert.equal(Object.hasOwn(entry, 'badge'), false)
  for (const badge of ['Л', 'Тр. 07', '№ 2', letter.repeat(6), 'е\u0301'.repeat(3)]) {
    checkEntry({ ...entry, badge })
  }
  const controls = [...Array.from({ length: 32 }, (_, i) => i),
    ...Array.from({ length: 33 }, (_, i) => i + 127), 0x2028, 0x2029]
  for (const badge of ['', null, 2, false, {}, [], ' ', ' Л', 'Л ', 'Л\u00a0', 'абвгдеж',
    letter.repeat(7), 'е\u0301'.repeat(4), ...controls.map(n => 'а' + String.fromCodePoint(n) + 'б')]) {
    assert.throws(() => checkEntry({ ...entry, badge }), /подпис/iu)
  }
  assert.equal(Object.hasOwn(entry, 'badge'), false)
})

test('Кисть зрения не подменяет подпись похожим покрытием при создании и повторном использовании вариантов', () => {
  const source = terrain(), { map } = source.campaign.scene
  map.landscape = makeLandscape(map.terrain)
  const { legend } = map.landscape
  legend.g.badge = 'Луг 1'
  legend.q = { ...legend.g, opaque: true, badge: 'Луг 2' }
  legend.j = { ...legend.g }
  delete legend.j.badge
  const sight = (x, opaque) => paintLandscape(map, map.terrain, [{ x, y: 1 }], { tool: 'sight', opaque })
  sight(0, true)
  sight(1, true)
  assert.notEqual(materialAt(map, 0, 1), legend.q)
  assert.equal(materialAt(map, 0, 1), materialAt(map, 1, 1))
  assert.deepEqual(materialAt(map, 0, 1), { ...legend.g, opaque: true })
  sight(0, undefined)
  assert.equal(materialAt(map, 0, 1), legend.g)
  paintLandscape(map, map.terrain, [{ x: 2, y: 1 }], { tool: 'land', code: 'j' })
  sight(2, true)
  assert.equal(Object.hasOwn(materialAt(map, 2, 1), 'badge'), false)
  assert.equal(legend.q.badge, 'Луг 2')
  assert.deepEqual(mapErrors(source), [])
})

test('invalid legends, incomplete rows, exhausted palettes and fog settings fail safely', () => {
  const source = terrain(), map = source.campaign.scene.map
  for (const radius of [0, -1, 65, 1.5, '2', NaN]) assert.throws(() => checkFog({ radius }), /Радиус/)
  checkFog({ radius: 64, field: 'обзор', memory: true })
  assert.throws(() => checkFog({ radius: 1, field: 'self.x' }))
  assert.throws(() => checkFog({ radius: 1, memory: 1 }))
  map.landscape = makeLandscape(map.terrain)
  map.landscape.rows[1] = 'tt?'
  map.fog = { radius: 0 }
  assert.equal(mapErrors(source).length, 2)
  resizeLandscape(map, map.terrain, true)
  assert.equal(map.landscape.rows[1], 'tt' + 'g'.repeat(126))
  for (const wrong of [{ color: 'url(#)' }, { opaque: '1' }, { kind: 'lava' }, { label: ' ' }, { label: 'я'.repeat(121) }]) {
    const invalid = copy(map.landscape)
    Object.assign(invalid.legend.g, wrong)
    assert.throws(() => checkLandscape(invalid, map.terrain))
  }
  for (const code of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') {
    map.landscape.legend[code] ??= { kind: 'floor', label: code }
  }
  const draft = new Draft(source)
  assert.throws(() => draft.edit('Обзор', s => paintLandscape(s.campaign.scene.map, map.terrain,
    [{ x: 0, y: 0 }], { tool: 'sight', opaque: true })), /62/)
  assert.equal(draft.dirty, false)
})
