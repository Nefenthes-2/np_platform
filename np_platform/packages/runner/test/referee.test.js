import test from 'node:test'
import assert from 'node:assert/strict'
import { compareRoll } from '../ui/dialogs.js'
import { actionIcon } from '../ui/widgets.js'

test('Разовая проверка учитывает знак, поправку и границу и не публикует поле, значение или порог', () => {
  const roll = { total: 7, formula: '1d8' }
  const ends = new Map([['≥',true],['≤',true],['=',true],['<',false],['>',false]])
  for (const [operator, passed] of ends) {
    const check = compareRoll({ value: 1743, sign: '-', offset: 2, threshold: 1738, operator }, roll)
    assert.equal(check.passed, passed)
    assert.equal(check.math, '1743 − 7 (1d8) + 2 = 1738')
    assert.match(check.result, /1738/)
    assert.doesNotMatch(check.publication, /1743|1738|секрет|[+−]/)
  }
  const result = compareRoll({ value: 1743, sign: '+', offset: -3, threshold: 30, operator: '>' }, roll)
  assert.equal(result.math,'1743 + 7 (1d8) − 3 = 1747')
  assert.equal(result.passed,true)
  assert.throws(() => compareRoll({ value: 3, sign: '+', offset: NaN, threshold: 30, operator: '>' },roll))
  assert.throws(() => compareRoll({ value: 3, sign: '+', offset: 1, threshold: 30, operator: 'constructor' },roll))
})

test('У знака автора приоритет над автоматической подсказкой, неизвестные имена игнорируются', () => {
  const action = { input:{kind:'cell',movement:true} }
  for (const icon of ['route','aim','chest','star','compass','crown','book','chat','group','link','eye','map',
    'time','dice','plus','waves','sword','shield','bow','flask','fire','flag','coin','bag','hammer','leaf','stairs'])
    assert.equal(actionIcon({...action,icon},0),icon)
  for (const icon of [null,'','__proto__','land-road','discard','<svg>']) assert.equal(actionIcon({...action,icon},0),'route')
  assert.equal(actionIcon({input:{kind:'cell'}},0),'aim')
})
