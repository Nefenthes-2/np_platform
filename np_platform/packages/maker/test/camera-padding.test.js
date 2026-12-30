import test from 'node:test'
import assert from 'node:assert/strict'
import { cameraFrame, paddedFrame, panCamera, pointAt } from '../camera.js'

for (const grid of ['square', 'hex']) test('Panning preserves cells at the clipped edges · ' + grid, () => {
  for (const zoom of [null, 8, 24.7, 148]) {
    const frame = cameraFrame(793, 362, 128, 96, { zoom, cx: 28.5, cy: 71.9 }, { grid })
    const padded = paddedFrame(frame, 144)
    for (const dx of [-144, -1.5, 0, 144]) for (const dy of [-144, 0, 89.2, 144]) {
      const now = cameraFrame(793, 362, 128, 96, panCamera(frame, dx, dy), { grid })
      assert.ok(now.x0 >= padded.x0 && now.x1 <= padded.x1)
      assert.ok(now.y0 >= padded.y0 && now.y1 <= padded.y1)
      for (const [x, y] of [[1, 1], [169, 178], [791, 361]])
        assert.deepEqual(pointAt(now, x, y), pointAt(padded, x + padded.left - now.left, y + padded.top - now.top))
    }
  }
})
