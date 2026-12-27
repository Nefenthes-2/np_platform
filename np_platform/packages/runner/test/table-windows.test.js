import test from 'node:test'
import assert from 'node:assert/strict'
import { boardPieces, tileInfo } from '../ui/camera.js'
import { fitWindow } from '../ui/floating.js'

test('Из большого окна на узкий экран и обратно без потери размера и заголовка', () => {
  const preferred = Object.freeze({ x: 815, y: 170, w: 488, h: 482 })
  const min = { w: 226, h: 92 }
  const desktop = { width: 1366, height: 674 }
  assert.deepEqual(fitWindow({ width: 390, height: 700 }, preferred, min), { x: 0, y: 170, w: 390, h: 482 })
  assert.deepEqual(fitWindow({ width: 720, height: 309 }, preferred, min), { x: 232, y: 0, w: 488, h: 309 })
  assert.deepEqual(fitWindow(desktop, preferred, min), preferred)
  assert.deepEqual(fitWindow(desktop, { x: -18, y: -3, w: 110, h: 50 }, min), { x: 0, y: 0, ...min })
})

test('У общей клетки на карте остаётся выбранный герой, в списке остаётся порядок прибытия', () => {
  const position = { x: 1, y: 0 }
  const ira = { id: 'ira', label: 'Ира', position }
  const lev = { id: 'lev', label: 'Лев', position }
  const view = {
    entities: { ira, lev },
    map: { tiles: [[1, 1]], stacks: [{ ...position, ids: ['lev', 'ira'] }] },
  }
  for (const [chosen, expected] of [['lev', lev], ['ira', ira], [null, ira]]) {
    const { pieces, stacks } = boardPieces(view, chosen)
    assert.equal(pieces.size, 1)
    assert.equal(pieces.get('1,0'), expected)
    const cell = tileInfo(view.map, new Map(), 1, 0, pieces.get('1,0'), stacks.get('1,0'))
    assert.deepEqual(cell.stack, [lev, ira])
    assert.match(cell.label, /Лев, Ира/)
  }
  // Наблюдатель потерял доступ к Ире между выбором и обновлением.
  delete view.entities.ira
  const restricted = boardPieces(view, 'ira')
  assert.equal(restricted.stacks.size, 0)
  assert.equal(restricted.pieces.get('1,0'), lev)
  view.map.fog = { rows: ['21'] }
  const outside = boardPieces(view, 'lev')
  assert.equal(outside.pieces.size, 0)
  assert.equal(outside.stacks.size, 0)
  const memory = tileInfo(view.map, new Map(), 1, 0, ira, [lev, ira])
  assert.equal(memory.stack, undefined)
  assert.doesNotMatch(memory.label, /Ира|Лев/)
})
