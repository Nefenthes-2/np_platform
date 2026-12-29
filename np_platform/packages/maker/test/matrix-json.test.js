import assert from 'node:assert/strict'
import test from 'node:test'
import { example } from '../../../desktop/examples.js'
import { formatSource } from '../matrix-json.js'
import { readJSON } from '../model.js'

test('PK-33 · expedition rows stay intact and in author order', async () => {
  const project = await example('expedition')
  const text = formatSource(project)
  assert.deepEqual(readJSON(text), project)
  const fields = project.campaign.entities.world.fields
  for (const key of ['земля', 'опасность']) {
    const start = text.indexOf('"' + key + '": [\n')
    assert.ok(start >= 0)
    const rows = text.slice(start).split('\n').slice(1, 97)
    assert.equal(rows.length, 96)
    rows.forEach((row, i) => {
      assert.equal(fields[key][i].length, 128)
      assert.equal(row.trim(), '[' + fields[key][i].join(', ') + ']' + (i < 95 ? ',' : ''))
    })
    assert.match(text.slice(start).split('\n')[97], /^\s*\],?$/)
  }
  assert.equal(formatSource(readJSON(text)), text)
})

test('matrix formatting works at arbitrary depths, does not collapse non-numeric arrays or mutate strings', () => {
  const data = { first: [{ nested: [[-0, 0.125], [1e-8, -9]] }], last: '[[1,2], [3,4]]\n"quoted"' }
  const text = formatSource(data)
  assert.match(text, /"nested": \[\n {8}\[-0, 0\.125\],\n {8}\[1e-8, -9\]\n {6}\]/)
  assert.deepEqual(readJSON(text), data)
  const other = { xs: [1, 2], ragged: [[1], [1, 2]], mixed: [[1, 2], [0, false]], missing: [[null]], empty: [[], []],
    rows: [{ id: 'one' }, { id: 'two' }], names: [['Ира'], ['Лев']], text: data.last }
  assert.equal(formatSource(other), JSON.stringify(other, null, 2))
})
