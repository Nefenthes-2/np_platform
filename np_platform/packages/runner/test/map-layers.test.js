import test from 'node:test'
import assert from 'node:assert/strict'
import { readLayers, saveLayers } from '../ui/map-layers.js'

test('Карта. Слои по умолчанию видимы, у каждой роли свой вид, возврат к исходному очищает запись', () => {
  const values = new Map()
  const storage = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  assert.equal(readLayers('gm', storage).size, 0)
  assert.ok(saveLayers('gm', new Set(['image', 'fog', 'logic', 'ink', 'actors']), storage))
  assert.deepEqual([...readLayers('gm', storage)], ['image', 'fog', 'ink'])
  assert.equal(readLayers('player', storage).size, 0)
  values.set([...values.keys()][0], '{"image":true}')
  assert.equal(readLayers('gm', storage).size, 0)
  assert.ok(saveLayers('gm', new Set(), storage))
  assert.equal(values.size, 0)
})

test('Карта. При недоступном хранилище все слои видны и вызывающий узнаёт об отказе записи', () => {
  const denied = () => { throw Error('unavailable') }
  const storage = { getItem: denied, setItem: denied, removeItem: denied }
  assert.equal(readLayers('player', storage).size, 0)
  assert.equal(saveLayers('player', new Set(['labels']), storage), false)
  assert.equal(saveLayers('player', new Set(), storage), false)
})
