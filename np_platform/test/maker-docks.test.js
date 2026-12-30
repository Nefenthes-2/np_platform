import test from 'node:test'
import assert from 'node:assert/strict'
import { slots, fitFloating, measureLayout, readLayout, saveLayout } from '../desktop/maker-docks.js'

function storage(text) {
  return { getItem: () => text, setItem(_, value) { text = value } }
}

test('Рабочее место Maker · отдельные позиции инструментов карты и списков проекта', () => {
  const local = storage()
  const map = readLayout('map', local)
  Object.assign(map.left, { x: 200, y: 120, floating: true })
  map.log.hidden = true
  const draft = readLayout('edit', local)
  draft.inspector.size = 415
  assert.ok(saveLayout('map', map, local))
  assert.ok(saveLayout('edit', draft, local))
  assert.deepEqual(readLayout('map', local), map)
  assert.deepEqual(readLayout('edit', local), draft)
  assert.equal(measureLayout(map, true, 1366, 720, 44).left, 0)
  assert.equal(measureLayout(map, true, 1366, 720, 44).log, 0)
  assert.equal(measureLayout(draft, false, 1366, 720, 44).right, 415)
  map.inspector.floating = true
  assert.equal(measureLayout(map, true, 1366, 720, 44).right, 0)
  map.log.hidden = false
  assert.equal(measureLayout(map, true, 1366, 720, 44).log, 676)
})

test('Окна с большого экрана остаются доступны на меньшем, исходный размер сохраняется', () => {
  const row = { x: 1700, y: 960, w: 940, h: 780 }
  for (const id of slots) for (const width of [320, 800, 1024, 1920]) {
    const { x, y, w, h } = fitFloating(row, id, true, width, 560, 44)
    assert.ok(x >= 4 && y >= 48 && x + w <= width - 4 && y + h <= 556)
  }
  assert.deepEqual(row, { x: 1700, y: 960, w: 940, h: 780 })
})

test('Повреждённая или недоступная локальная настройка не закрывает редактор', () => {
  const model = readLayout('map', storage('{"map":{"left":{"hidden":"false","size":"146px","w":999999}}}'))
  assert.deepEqual(model, readLayout('map', storage('bad')))
  assert.equal(saveLayout('map', model, { setItem() { throw Error('quota') } }), false)
})
