import test from 'node:test'
import assert from 'node:assert/strict'
import { cellLabel, fontSize, labelModes, readLabelMode, writeLabelMode } from '../ui/cell-labels.js'
import { legendOf, tileInfo } from '../ui/camera.js'
import { profileKey } from '../ui/bindings.js'

const map = {
  tiles: [[3, 1, 0]],
  landscape: { rows: ['abc'], legend: {
    a: { kind: 'grass', label: 'Луг' },
    b: { kind: 'forest', label: 'Густой лес', badge: 'Л' },
    c: { kind: 'wall', label: 'Стена' },
  } },
}
const legend = legendOf(map)
const info = (x, figure) => tileInfo(map, legend, x, 0, figure)
const text = (mode, size = 52) => [0, 1, 2].map(x => cellLabel(mode, info(x), size))

test('Подписи карты · базовая цена, автор, местность, координаты и чистая сетка', () => {
  assert.deepEqual(text('auto'), ['3', 'Л', ''])
  assert.deepEqual(text('price'), ['3', '1', ''])
  assert.deepEqual(text('badge'), ['', 'Л', ''])
  assert.deepEqual(text('terrain'), ['Луг', 'ГЛ', 'Стена'])
  assert.deepEqual(text('coords'), ['0,0', '1,0', '2,0'])
  assert.deepEqual(text('off'), ['', '', ''])
  assert.deepEqual(text('constructor'), ['', '', ''])
  assert.match(info(1).label, /Густой лес · Л · ×1/)
  assert.equal(legend.get('a').badge, undefined)
  assert.equal(map.landscape.legend.a.badge, undefined)
})

test('Обычная единица скрыта и в виде значка. Явный выбор автора или цены её возвращает', () => {
  const ordinary = { ...info(1), surface: { ...info(1).surface, badge: '1' } }
  for (const backdrop of [false, true]) {
    assert.equal(cellLabel('auto', ordinary, 52, backdrop), '')
    assert.equal(cellLabel('price', ordinary, 52, backdrop), '1')
    assert.equal(cellLabel('badge', ordinary, 52, backdrop), '1')
    assert.equal(cellLabel('auto', info(1), 52, backdrop), 'Л')
  }
  assert.equal(cellLabel('auto', { ...ordinary, cost: 3 }, 52), '3')
  assert.match(ordinary.label, /×1/)
})

test('Уменьшение скрывает автоматические подписи и не превращает длинную цену в короткую', () => {
  assert.deepEqual(text('auto', 39), ['', '', ''])
  assert.deepEqual(text('auto', 40), ['3', 'Л', ''])
  assert.deepEqual(text('price', 24), ['3', '1', ''])
  assert.equal(cellLabel('price', { ...info(0), cost: 12345 }, 24), '')
  assert.equal(cellLabel('coords', { ...info(1), x: 199, y: 120 }, 24), '')
  assert.equal(cellLabel('coords', { ...info(1), x: 199, y: 120 }, 96), '199,120')
  assert.equal(fontSize(24), 9)
  assert.equal(fontSize(52), 11)
  assert.equal(fontSize(220), 12)
})

test('Подписи не выдают скрытую местность, не перекрывают портрет, остаются в разведанной области', () => {
  const hidden = { ...map, fog: { rows: ['012'] } }
  for (const [mode] of labelModes) {
    assert.equal(cellLabel(mode, tileInfo(hidden, legend, 0, 0), 96), '')
    assert.equal(cellLabel(mode, info(1, { id: 'hero', label: 'Герой' }), 96), '')
  }
  assert.equal(cellLabel('badge', tileInfo(hidden, legend, 1, 0), 52), 'Л')
  assert.doesNotMatch(tileInfo(hidden, legend, 0, 0).label, /Луг|×3/)
})

test('Настройка раздельная для имён и ролей, недоступное хранилище не мешает входу', () => {
  const saved = new Map()
  const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) }
  const guest = profileKey('player', 'Лев')
  assert.equal(writeLabelMode(guest, 'off', storage), true)
  assert.equal(readLabelMode(profileKey('gm', 'Лев'), storage), 'auto')
  assert.equal(readLabelMode(profileKey('player', 'Ира'), storage), 'auto')
  assert.equal(readLabelMode(profileKey('player', ' лев '), storage), 'off')
  assert.equal(writeLabelMode(guest, 'not-a-mode', storage), false)
  assert.equal(saved.size, 1)
  saved.set([...saved.keys()][0], '__proto__')
  assert.equal(readLabelMode(guest, storage), 'auto')
  assert.equal(writeLabelMode(guest, 'off', {}), false)
  assert.equal(readLabelMode(guest, {}), 'auto')
})
