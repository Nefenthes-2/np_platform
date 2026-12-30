import assert from 'node:assert/strict'
import test from 'node:test'
import { mapDisplay, readMapLayers, saveMapLayers } from '../map-layers.js'

const key = 'np.maker.mapLayers.v1'
const initial = { image: true, terrain: true, zones: true, grid: true, labels: true, fog: true }

test('Автор скрывает любое сочетание слоёв независимо от проекта и цены единицы', () => {
  const values = new Map([['np.runner.mapLayers.v1.gm', '["terrain"]'], ['np.maker.showUnitCost', '1']])
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  assert.deepEqual(mapDisplay(readMapLayers(storage)), initial)
  const keys = Object.keys(initial)
  for (let mask = 0; mask < 2 ** keys.length; mask++) {
    const hidden = new Set(keys.filter((name, i) => mask & (1 << i)))
    assert.equal(saveMapLayers(hidden, storage), true)
    const actual = readMapLayers(storage)
    assert.deepEqual(actual, hidden)
    const displayed = mapDisplay(actual)
    for (const name of keys) assert.equal(displayed[name], !hidden.has(name))
  }
  saveMapLayers(new Set(['ink', 'unknown']), storage)
  assert.equal(values.has(key), false)
  assert.equal(values.get('np.maker.showUnitCost'), '1')
  assert.equal(values.get('np.runner.mapLayers.v1.gm'), '["terrain"]')
})

test('Устаревшие имена и испорченные настройки не скрывают новые слои', () => {
  for (const raw of [null, '{}', '[[', 'false', '"zones"', '[["fog"],3,"unknown"]'])
    assert.deepEqual(mapDisplay(readMapLayers({ getItem: () => raw })), initial)
  const storage = { getItem: () => '["grid","grid",null,"__proto__","image"]' }
  assert.deepEqual(mapDisplay(readMapLayers(storage)), { ...initial, grid: false, image: false })
})

test('При недоступном хранилище локальный выбор автора остаётся в памяти', () => {
  const fail = () => { throw Error('Storage disabled') }
  const storage = { getItem: fail, setItem: fail, removeItem: fail }
  const hidden = readMapLayers(storage)
  assert.deepEqual(mapDisplay(hidden), initial)
  hidden.add('labels')
  assert.equal(saveMapLayers(hidden, storage), false)
  assert.equal(mapDisplay(hidden).labels, false)
  hidden.clear()
  assert.equal(saveMapLayers(hidden, storage), false)
  assert.deepEqual(mapDisplay(hidden), initial)
})
