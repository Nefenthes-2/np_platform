import test from 'node:test'
import assert from 'node:assert/strict'
import { layerPreview } from '../zone-paint.js'
import {
  cellLayers, chooseIds, clearSelection, pointSelection, reconcileSelection,
  selected, selectionIds, selectionKind, toggleId, updateSelection,
} from '../selection.js'

const point = { x: 1, y: 0 }
const at = (id, logic, extra) => ({ id, logic, cells: [point], ...extra })
const zones = [
  at('ford', { passable: true, cost: 3, visibility: 'show' }),
  { cells: [point], mode: 'Fight' },
  at('murk', { cost: 2, visibility: 'hide' }, { hidden: true }),
  at('gate', { portal: true }, { visual: { color: '#b79363', opacity: 0.6 } }),
]
const scene = { zones, atlas: { boards: { island: { zones: [] } } } }
const doc = { campaign: { scene } }

test('a free cell ends entity selection without clearing the keyboard cursor', () => {
  const state = { tool: 'select', id: 'hero', layer: 'rules', selectedIds: new Set(['hero', 'other']) }
  updateSelection(state, pointSelection(point), doc)
  assert.equal(selectionKind(state), 'cell')
  assert.equal(state.mapFocus, point)
  assert.equal(state.layer, null)
  assert.deepEqual(selectionIds(state), [])
  updateSelection(state, { id: 'hero', layer: 'campaign' }, doc)
  assert.equal(state.cursor, null)
  assert.equal(selectionKind(state), 'entity')
  updateSelection(state, clearSelection(), doc)
  assert.equal(selectionKind(state), 'none')
  assert.equal(state.mapFocus, point)
})

test('camera moves and typing elsewhere do not replace the target, switching boards does', () => {
  const state = { boardKey: null, tool: 'select' }
  updateSelection(state, pointSelection(point, null, 2), doc)
  updateSelection(state, { camera: { x: 40 }, fieldFilter: 'к' }, doc)
  assert.equal(selectionKind(state), 'zone')
  assert.equal(state.selectedZoneId, 'murk')
  const reordered = { campaign: { scene: { zones: [...zones].reverse() } } }
  updateSelection(state, {}, reordered)
  assert.equal(state.inspectedZone, 1)
  updateSelection(state, { boardKey: 'island', zoneIndex: 1, cursor: point }, doc)
  assert.equal(selectionKind(state), 'none')
  assert.equal(state.zoneIndex, null)
  assert.equal(state.selectedZoneId, undefined)
  updateSelection(state, { id: 'hero', readyToPlace: 'hero' }, doc)
  updateSelection(state, { boardKey: null }, doc)
  assert.equal(state.readyToPlace, null)
  assert.equal(selectionKind(state), 'none')
})

test('group toggle deduplicates members and never targets a replacement after deletion', () => {
  const state = chooseIds(['hero', 'other', 'hero'])
  assert.deepEqual(selectionIds(state), ['hero', 'other'])
  assert.equal(selectionKind(state), 'group')
  assert.equal(selected(state, 'other'), true)
  updateSelection(state, toggleId(state, 'hero'), doc)
  assert.equal(state.id, 'other')
  assert.equal(selectionKind(state), 'entity')
  updateSelection(state, toggleId(state, 'new'), doc)
  reconcileSelection(state, new Map([['other', {}]]))
  assert.equal(state.id, 'other')
  reconcileSelection(state, new Map([['stranger', {}]]))
  assert.equal(selectionKind(state), 'none')
})

test('stack keeps legacy zones and resolves each property separately in drawing order', () => {
  const base = [[1, 0]]
  const areas = layerPreview(scene, base)
  const { rows, sources, area } = cellLayers(scene, areas, point, 1)
  assert.deepEqual(rows.map(row => row.index), [0, 1, 2, 3])
  assert.equal(rows[1].layer, false)
  assert.equal(sources.passable.zone.id, 'ford')
  assert.equal(sources.cost.zone.id, 'murk')
  assert.equal(sources.visibility.zone.id, 'murk')
  assert.equal(areas.tiles[0][1], 2)
  assert.equal(area.visibility, 'hide')
  assert.equal(base[0][1], 0)
  const preview = cellLayers(scene, areas, point, 1, true)
  assert.deepEqual(preview.rows.map(row => row.index), [3])
  assert.deepEqual(preview.sources, {})
  assert.deepEqual(cellLayers(scene, areas, point, 1, true, false).rows, [])
})
