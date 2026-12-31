// The catalogue is a projection of the validated project, never the source
// layers in file order. A move and an instance of a sample are distinct.
import {
  catalogue, check, entityInfo, entityLabel, entries, get, list, own,
} from './model.js'
import { boardSource, checkOtherPositions, editBoard } from './atlas.js'
import { place, placeable } from './board.js'
import { instanceName } from './names.js'
import {
  applySample, createBlank, entityChoices, initialLink, isBlankEntity, linkTargets,
  markerCoordinates, nextEntityId, positionBlank,
} from './entity-library.js'

export const blankFigure = { kind: 'blank', id: '', label: 'Пустая фигура' }

export function mapChoices(source, inspection, key) {
  const local = boardSource(source, key)
  const map = local.campaign.scene?.map
  const data = entityChoices(source, inspection)
  if (!map || !data.ready) return []
  const fits = sample => !sample.ui?.ownerField && placeable(local, inspection, sample.entity?.type)
  const existing = []
  const members = new Set(list(map.pieces))
  for (const [id, { entity }] of catalogue(source)) {
    if (!own(inspection.entities, id) || entityInfo(source, id)?.ownerField) continue
    if (!placeable(local, inspection, entity.type) &&
      (!isBlankEntity(source, id) || markerCoordinates(source, id))) continue
    existing.push({ kind: 'move', id, entity, label: entityLabel(source, id), placed: members.has(id) })
  }
  return [blankFigure, ...data.templates.filter(fits), ...data.types.filter(fits), ...existing,
    ...data.entities.filter(fits)]
}

export function mapDestination(source, key, { x, y }) {
  const map = boardSource(source, key).campaign.scene?.map
  check(map && map.x && map.y && map.x !== map.y, 'Укажите разные поля координат в настройках сетки.')
  return { key, x, y, fields: { [map.x]: x, [map.y]: y } }
}

// A complete template can be dropped directly. A required field without
// a value or a dangling relation needs a deliberate choice from the author.
export function needsValues(source, inspection, sample, destination) {
  const type = get(inspection.schema.types, sample.entity.type)
  check(type && !type.abstract, 'Укажите доступный неабстрактный тип.')
  for (const [name, def] of entries(type.fields)) {
    if (def.computed || own(destination.fields, name)) continue
    const value = def.relation ? initialLink(sample, name) : get(sample.entity.fields, name)
    if (def.required && value == null) return true
    if (def.relation && value != null) {
      const targets = new Set(linkTargets(source, inspection, sample, name))
      if ((Array.isArray(value) ? value : [value]).some(id => !targets.has(id))) return true
    }
  }
  return false
}

export function placeInstance(source, inspection, id, { key, x, y }) {
  check(!entityInfo(source, id)?.ownerField, 'Личные предметы нельзя размещать на карте.')
  checkOtherPositions(source, inspection, key, id, x, y)
  editBoard(source, key, draft => place(draft, inspection, id, x, y))
}

export function placeChoice(source, inspection, sample, destination) {
  const { fields } = destination
  let id
  if (sample.kind === 'move') {
    id = sample.id
    if (isBlankEntity(source, id) && !markerCoordinates(source, id)) positionBlank(source, id, fields)
  } else if (sample.kind === 'blank') {
    id = createBlank(source, undefined, fields)
  } else {
    check(!sample.ui?.ownerField, 'Личные предметы нельзя размещать на карте.')
    const label = instanceName(source, sample.label || sample.id)
    id = applySample(source, inspection, sample, { id: nextEntityId(source, 'entity_'), label, fields })
  }
  placeInstance(source, inspection, id, destination)
  return id
}

export function placedSelection(id, { x, y }) {
  return { page: 'map', tool: 'select', id, layer: null, mapFocus: { x, y }, cursor: { x, y }, stamp: null }
}
