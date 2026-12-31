import test from 'node:test'
import assert from 'node:assert/strict'
import { matchAxis } from '../grid-lines.js'

function drawing(width, pitch, start, strength, omit = 0) {
  const values = Array.from({ length: width }, (_, i) => 5 * Math.sin(i / 17) + Math.cos(i * 156))
  for (let k = 0; start + pitch * k < width; k++) {
    if (omit && k % omit === 0) continue
    const index = Math.floor(start + pitch * k)
    values[index] += strength
  }
  return values
}

test('repeated grid lines compensate for an imprecise sample, in either direction', () => {
  for (const contrast of [42, -45]) {
    const lines = drawing(1130, 51, 13.5, contrast)
    const result = matchAxis(lines, 114, 373, 5)
    assert.ok(Math.abs(result.origin - 13.5) < .15)
    assert.ok(Math.abs(result.step - 51) < .01)
    assert.deepEqual(result, matchAxis(lines, 373, 114, 5))
  }
})

test('incomplete recurring lines can be measured at either of two scales', () => {
  const lines = drawing(1024, 1024 / 48, 0, -40, 3)
  assert.deepEqual(matchAxis(lines, 109, 211, 5), { origin: 0, step: 1024 / 48 })
  const coarse = matchAxis(lines, 106, 427, 5)
  assert.ok(Math.abs(coarse.step - 64) < .05)
  assert.ok(Math.abs(coarse.origin + 21.5) < .5)
})

test('quiet images, noise, a border, incompatible samples and unsupported scales retain manual fit', () => {
  let seed = 41
  for (const size of [320, 1024, 2048]) {
    for (const strength of [0, 5, 12, 24, 55]) {
      const strip = Array.from({ length: size }, () =>
        ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296) * strength)
      strip[20] = strip[size - 21] = -128
      assert.equal(matchAxis(strip, 70, 260, 5), undefined)
    }
  }
  const lines = drawing(950, 48, 21, -64)
  for (const range of [[12, 175, 5], [8, 24, 5], [8, 900, 2], [12, 20, 0], [NaN, 0, 2]])
    assert.equal(matchAxis(lines, ...range), undefined)
})
