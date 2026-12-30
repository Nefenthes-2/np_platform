import test from 'node:test'
import assert from 'node:assert/strict'
import { blankProject, buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { zoneIndex } from '../ui/terrain.js'
import { brushCommand } from '../ui/world-tools.js'

const cell = (x, y) => ({ x, y })
const floor = { color: '#338899', opacity: .8 }
const cells = [cell(0, 0), cell(1, 0), cell(2, 0), cell(3, 0)]
const zone = (id, rest) => ({ id, label: id, cells, ...rest })

test('Zones · fog, memory, hidden and zero-opacity layers never resolve a texture', () => {
  const view = { role: 'player', map: {
    tiles: [[1, 1, null, 0]], fog: { rows: ['2102'] }, zones: [
      zone('trigger', { logic: { properties: { secret: 5 } } }),
      zone('empty', { visual: { ...floor, opacity: 0, texture: 'transparent' } }),
      zone('hidden', { visual: { ...floor, texture: 'private' }, hidden: true }),
      zone('water', { visual: { ...floor, texture: 'waves' } }),
      zone('inMemory', { visual: { ...floor, texture: 'earlier' }, cells: [cell(1, 0)] }),
      zone('clouds', { visual: { ...floor, opacity: .2 }, cells: [cell(0, 0)] }),
      zone('exit', { portal: true }),
    ],
  } }
  const before = structuredClone(view)
  const requested = []
  const index = zoneIndex(view, id => { requested.push(id); return { serial: 1 } })
  assert.deepEqual(requested, ['waves'])
  assert.deepEqual([...index.keys()], [0, 3])
  assert.deepEqual(index.get(0).zones.map(z => z.id), ['water', 'clouds', 'exit'])
  assert.deepEqual(index.get(0).layers.map(fill => fill.opacity), [.8, .2])
  assert.equal(index.get(3).layers.length, 1)
  assert.notEqual(index.get(0).signature, index.get(3).signature)
  const gm = zoneIndex({ ...view, role: 'gm' })
  assert.ok(gm.get(0).zones.some(z => z.id === 'hidden' && z.hidden))
  assert.equal(gm.get(0).layers.length, 2)
  assert.ok(!JSON.stringify(gm.get(0)).includes('secret'))
  assert.deepEqual(view, before)
  assert.equal(zoneIndex({ role: 'gm', map: null }).size, 0)
})

for (const grid of ['square', 'hex']) test('Zones · blank ' + grid + ' table, brush, visibility, undo and rights', () => {
  const source = blankProject(undefined, { width: 10, height: 6, grid })
  source.campaign.scene.zones = [
    { id: 'moss', label: 'Мох', cells: [cell(2, 2)], visual: floor, logic: { cost: 5 } },
    { id: 'water', label: 'Вода', cells: [cell(3, 2)], visual: { ...floor, opacity: .5 } },
  ]
  const original = structuredClone(source)
  const session = createSession(buildProject(source), { seed: 33 })
  const gm = () => session.view('gm')
  let number = 0
  const send = (body, actor = 'gm') => {
    const { sessionId, revision } = gm()
    return session.dispatch(actor, { ...body, sessionId, revision, requestId: 'zones-' + ++number })
  }
  const command = (points, erase = false) => brushCommand(gm(), { mode: 'zone', id: 'moss', erase }, points)
  const added = command([cell(2, 2), cell(3, 2), cell(3, 2)])
  assert.deepEqual(added, { kind: 'zonePaint', id: 'moss', cells: [cell(3, 2)], erase: false })
  assert.throws(() => command([cell(2, 2)], true), /одну клетку/)
  assert.throws(() => command([cell(10, 0)]), /границ/)
  assert.throws(() => command([cell(4, 2)], true), /форму/)
  assert.throws(() => brushCommand(gm(), { mode: 'zone', id: 'missing', erase: false }, cells), /выберите/)
  assert.throws(() => brushCommand(session.view('observer'), { mode: 'zone', id: 'moss', erase: false }, cells))
  assert.equal(send(added, 'observer').ok, false)
  assert.ok(send(added).ok)
  assert.equal(gm().map.tiles[2][3], 5)
  assert.deepEqual(zoneIndex(gm()).get(23).zones.map(z => z.id), ['moss', 'water'])
  assert.ok(send({ kind: 'undoBrush' }).ok)
  assert.deepEqual(zoneIndex(gm()).get(23).zones.map(z => z.id), ['water'])
  const hide = { kind: 'zoneVisibility', id: 'moss', hidden: true }
  assert.equal(send(hide, 'observer').ok, false)
  assert.ok(send(hide).ok)
  assert.equal(gm().map.tiles[2][2], 5)
  assert.equal(zoneIndex(gm()).get(22).layers.length, 0)
  assert.equal(zoneIndex(session.view('observer')).has(22), false)
  assert.ok(send({ ...hide, hidden: false }).ok)
  assert.equal(zoneIndex(session.view('observer')).get(22).layers.length, 1)
  assert.deepEqual(source, original)
})
