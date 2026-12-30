import test from 'node:test'
import assert from 'node:assert/strict'
import { cameraFrame, panCamera, pointAt, terrainFrame } from '../camera.js'
import { intervals } from '../checks/camera-input.mjs'
import { cellCenter } from '../../engine/grid.js'

for (const grid of ['square', 'hex']) {
  const map = { grid }
  test(grid + ' · весь настил сохраняется при сдвиге, отпускании и открытии со смещением', () => {
    for (const [w, h] of [[1450, 794], [693, 380], [2150, 1196], [932.4, 500], [932, 500.6]]) {
      const frame = options => cameraFrame(w, h, 128, 96, options, map)
      const fit = frame()
      const shifted = frame(panCamera(fit, w, -h))
      const area = terrainFrame(shifted, false)
      assert.deepEqual(area, fit)
      for (const dx of [-w, -222.5, 0, 222.5, w]) for (const dy of [-h, -303, 0, 303, h]) {
        const moved = frame(panCamera(fit, dx, dy))
        for (const pan of [true, false]) assert.equal(terrainFrame(moved, pan, area), area)
        for (const cell of [{ x: 0, y: 0 }, { x: 127, y: 95 }, { x: 12, y: 47 }, { x: 42, y: 20 }]) {
          const point = cellCenter(map, cell, fit.step)
          const x = area.left + point.x, y = area.top + point.y
          assert.ok(x > 0 && x < area.width && y > 0 && y < area.height)
          assert.deepEqual(pointAt(moved, x + moved.left - area.left, y + moved.top - area.top), cell)
        }
      }
      assert.notEqual(terrainFrame(cameraFrame(w + 20, h, 128, 96, {}, map), true, area), area)
      assert.notEqual(terrainFrame(cameraFrame(w, h, 128, 96, {}, { grid }), true, area), area)
    }
  })

  test(grid + ' · вблизи запас ограничен экраном и полями, при выходе и смене масштаба он обновляется', () => {
    const frame = options => cameraFrame(971, 437, 128, 96, options, map)
    const fit = frame()
    const close = frame({ zoom: 42 })
    const area = terrainFrame(close, true, terrainFrame(fit, false))
    assert.ok(area.width < close.extent.width * close.step && area.height < close.extent.height * close.step)
    const short = frame(panCamera(close, 115, -90))
    assert.equal(terrainFrame(short, true, area), area)
    assert.equal(terrainFrame(short, false, area), short)
    const far = frame(panCamera(close, 318, 237))
    const next = terrainFrame(far, true, area)
    assert.notEqual(next, area)
    assert.ok(next.x0 <= far.x0 && next.y0 <= far.y0 && next.x1 >= far.x1 && next.y1 >= far.y1)
    assert.notEqual(terrainFrame(frame({ zoom: 47 }), true, area), area)
    assert.deepEqual(terrainFrame(fit, false, next), fit)
  })
}

test('измеритель учитывает паузу в начале и конце, точную границу 50 мс и отсутствие кадров', () => {
  const measured = intervals([4, 61, 111, 121, 201], 10, 172)
  assert.deepEqual(measured, { frames: 3, p95: 51, max: 51, over50: 2,
    pauses: [{ at: 0, ms: 51 }, { at: 111, ms: 51 }] })
  assert.equal(intervals([50.001], 0, 51).over50, 1)
  assert.equal(intervals([], 0, 800).max, 800)
})
