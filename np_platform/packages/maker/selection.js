// The selection is editor state, never part of a project or a map snapshot.
// id is the primary entity. cursor is the selected point, mapFocus is the
// independent keyboard position. A zone is identified on the current board.
import { list, own } from './model.js'
import { isLayer } from '../shared/zone-layers.js'

export const addingToSelection = (state, event) => !!(state.multiple || event?.ctrlKey || event?.metaKey)
export const selected = (state, id) => state.id === id || !!state.selectedIds?.has(id)
export function selectionIds(state) {
  return state.selectedIds ? [...state.selectedIds] : state.id ? [state.id] : []
}

export function selectionKind(state) {
  if (state.selectedIds?.size > 1) return 'group'
  if (state.id) return 'entity'
  if (state.inspectedZone != null) return 'zone'
  return state.cursor ? 'cell' : 'none'
}

export function clearSelection() {
  return { id: null, cursor: null, layer: null, inspectedZone: null, readyToPlace: null }
}

export function pointSelection(point, id = null, inspectedZone = null) {
  return { id, cursor: point, mapFocus: point, inspectedZone, layer: null }
}

export function chooseIds(ids) {
  const unique = new Set(ids)
  const id = [...unique].at(-1) ?? null
  return { ...clearSelection(), id, selectedIds: unique.size > 1 ? unique : undefined }
}

export function toggleId(state, id) {
  if (state.fragment && state.page === 'map') {
    const group = state.fragment
    const ids = new Set(group.layers.has('pieces') ? group.ids : [])
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    const fragment = { ...group, layers: new Set([...group.layers, 'pieces']), ids: [...ids] }
    return { ...chooseIds(ids), fragment, cursor: group.anchor }
  }
  const ids = new Set(selectionIds(state))
  if (ids.has(id)) ids.delete(id)
  else ids.add(id)
  return chooseIds(ids)
}

function sceneOf(source, key) {
  const scene = source.campaign?.scene
  return key == null ? scene : scene?.atlas?.boards?.[key]
}

// All navigation, edits and undo use this transition. In particular switching
// a board restores its camera, never its old menu, object or cell.
export function updateSelection(state, patch = {}, source) {
  const changedBoard = own(patch, 'boardKey') && patch.boardKey !== state.boardKey
  if (changedBoard || own(patch, 'cursor') || own(patch, 'id') || own(patch, 'inspectedZone') ||
      patch.visionId || patch.tool && patch.tool !== 'select' || patch.page && patch.page !== 'map') delete state.fragment
  const wasZone = state.inspectedZone != null
  // A brush can leave its zone in the inspector when returning to View.
  // Distinguish that from explicitly selecting a zone to duplicate it.
  if (state.tool === 'zone' && patch.tool === 'select') state.zoneFromBrush = true
  if (changedBoard || own(patch, 'inspectedZone') || own(patch, 'id')) delete state.zoneFromBrush
  if (patch.page && patch.page !== state.page || patch.tool) delete state.stackCell
  if (changedBoard) {
    Object.assign(state, clearSelection())
    state.multiple = false
    delete state.selectedIds
    delete state.mapTap
    delete state.stamp
    delete state.stackCell
  }
  if (state.selectedIds && patch.tool === 'place' && !own(patch, 'id')) {
    Object.assign(state, clearSelection())
    delete state.selectedIds
  }
  if (own(patch, 'id')) {
    state.cursor = null
    state.selectedIds = undefined
    state.inspectedZone = null
    state.layer = null
    delete state.stackCell
    if (!patch.cursor || patch.id != null || patch.inspectedZone != null) delete state.readyToPlace
  }
  Object.assign(state, patch)
  if (changedBoard && !own(patch, 'id')) {
    state.cursor = null
    state.inspectedZone = null
    state.zoneIndex = null
  }
  const linkingZone = !changedBoard && (state.tool === 'zone' || wasZone && !own(patch, 'id')) &&
    own(patch, 'zoneIndex') && !own(patch, 'inspectedZone')
  if (linkingZone) {
    state.inspectedZone = patch.zoneIndex ?? null
    state.id = null
    state.selectedIds = undefined
    state.layer = null
  }
  if (state.inspectedZone != null) {
    const zones = list(sceneOf(source, state.boardKey)?.zones)
    if (!linkingZone && !own(patch, 'inspectedZone') && state.selectedZoneId != null)
      state.inspectedZone = zones.findIndex(zone => zone?.id === state.selectedZoneId)
    const zone = zones[state.inspectedZone]
    if (!zone) state.inspectedZone = null
    else {
      state.selectedZoneId = zone.id
      state.zoneIndex = state.inspectedZone
      if (!list(zone.cells).some(p => p?.x === state.cursor?.x && p?.y === state.cursor?.y))
        state.cursor = list(zone.cells)[0] || null
    }
  }
  if (state.inspectedZone == null) {
    delete state.selectedZoneId
    delete state.zoneFromBrush
  }
  if (state.tool !== 'spawn') delete state.stamp
  if (patch.tool && patch.tool !== 'select' || patch.page && !['map', 'entities'].includes(patch.page))
    state.multiple = false
}

// Drop removed IDs without silently selecting an unrelated neighbour.
export function reconcileSelection(state, all) {
  if (state.selectedIds) {
    const kept = selectionIds(state).filter(id => all.has(id))
    if (kept.length !== state.selectedIds.size) Object.assign(state, chooseIds(kept))
  }
  if (state.id != null && !all.has(state.id)) Object.assign(state, clearSelection())
  if (state.readyToPlace && !all.has(state.readyToPlace)) delete state.readyToPlace
}

// Resolve contributors independently. The renderer and placement checks use
// the same effective cost in areas.tiles. A cost override alone cannot reopen a wall.
export function cellLayers(scene, areas, point, modeIndex, preview = false, visible = true) {
  const key = point.x + ',' + point.y
  const area = areas.cells.get(key)
  const hits = new Set(area?.layers || [])
  const rows = [], sources = {}
  for (const [index, zone] of list(scene.zones).entries()) {
    if (!hits.has(zone) && index !== modeIndex) continue
    const layer = isLayer(zone)
    if (preview && (!visible || !layer || zone.hidden || !zone.visual)) continue
    const row = { index, zone, layer }
    rows.push(row)
    if (!layer || preview) continue
    for (const name of ['passable', 'cost', 'visibility'])
      if (own(zone.logic, name)) sources[name] = row
  }
  return { rows, sources, area }
}
