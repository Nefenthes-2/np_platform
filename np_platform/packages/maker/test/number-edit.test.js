import assert from 'node:assert/strict'
import test from 'node:test'
import { numberEdit, numberError, numberText } from '../../shared/number-edit.js'

test('one decimal operation, absolute replacement and lossless display', () => {
  for (const [raw, value] of [['+5', 17], ['-7', 5], ['*2', 24], ['/3', 4], ['=-7', -7], ['−7', 5],
    [' = -1,25 ', -1.25], ['1e-2', .01], ['*.5', 6], ['* -2', -24], ['0', 0], [-4, -4]]) {
    assert.equal(numberEdit(raw, 12), value)
  }
  for (const n of [0, -7, 1.234567890123, -1e-8, -Number.MAX_VALUE, Number.MIN_VALUE]) {
    assert.equal(numberEdit(numberText(n), n), n)
  }
  assert.equal(numberEdit('=0', null), 0)
  assert.equal(numberText(undefined), '')
  assert.equal(numberEdit('+3', -4), -1)
})

test('incomplete input, non-numbers, extra operators and limits fail without evaluation', () => {
  for (const input of ['', ' ', '=', '1+2', '--2', '++3', '+-2', '1/3', '+1;throw 1', '0x10', 'a', 'self.сила',
    'true', '[]', true, null, [], {}, '1'.repeat(129), 'Infinity', 'NaN']) {
    assert.throws(() => numberEdit(input, 1), { code: 'NUMBER_FORMAT' })
  }
  for (const value of [undefined, null, false, '1', Infinity]) {
    assert.throws(() => numberEdit('+1', value), { code: 'NUMBER_BASE' })
  }
  assert.throws(() => numberEdit('/0', 1), { code: 'NUMBER_ZERO' })
  assert.throws(() => numberEdit('*2', Number.MAX_VALUE), { code: 'NUMBER_FINITE' })
  assert.throws(() => numberEdit('1e400', 1), { code: 'NUMBER_FINITE' })
  assert.throws(() => numberEdit('/3', 1, { integer: true }), { code: 'NUMBER_INTEGER' })
  assert.throws(() => numberEdit('-1', 0, { min: 0 }), { code: 'NUMBER_MIN', limit: 0 })
  assert.throws(() => numberEdit('*2', 6, { max: 10 }), error => numberError(error, 'en') === 'Maximum 10')
  assert.equal(numberEdit('/2', 9, { min: 4.5, max: 4.5 }), 4.5)
})
