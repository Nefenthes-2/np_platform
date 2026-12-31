import test from 'node:test'
import assert from 'node:assert/strict'
import { table } from '../qa/table.js'
import { ship } from '../qa/atlas.js'

test('Личные данные принадлежат проекту на устройстве, независимо от редакции и входа', () => {
  const source = ship()
  source.id = 'author-key-stays-off-the-table'
  const first = table(source)
  const { projectId } = first.view()
  assert.match(projectId, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(first.view('gm').projectId, projectId)
  assert.equal(JSON.stringify(first.view()).includes(source.id), false)
  assert.equal(Object.hasOwn(first.save(), 'projectId'), false)
  first.reopen()
  assert.equal(first.view().projectId, projectId)
  const revised = table({ ...source, name: source.name + ' II' })
  assert.notEqual(revised.build.id, first.build.id)
  assert.equal(revised.view().projectId, projectId)
  assert.notEqual(table({ ...source, id: 'another-project' }).view().projectId, projectId)
})
