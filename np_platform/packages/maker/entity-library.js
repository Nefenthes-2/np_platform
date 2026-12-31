// Authoring only. The instances in a scene and the snapshots in its library
// have independent identities. Never use live world values as initial data.
import { blankTypeName } from '../project/blank-type.js'
import { groupInstances, planEntityGroup } from '../shared/entity-group.js'
import { instanceAccess, patchAccess } from './access.js'
import {
  bindPackManifest, catalogue, check, copy, entityInfo, entityLabel, entries, get, group, layers, list,
  names, own, projectKey, record, referenceType, sceneBoards, set, setHidden,
} from './model.js'

// Not a valid project ID. The picker can distinguish "this new instance"
// from a deliberate link back to the original, even while the new ID is edited.
export const selfLink = '\u0001self'

function title(value) {
  const name = String(value ?? '').trim()
  check(name && name.length <= 256 && !name.includes('\0'), 'Укажите имя длиной от 1 до 256 символов.')
  return name
}

function reservedIds(source) {
  // A disabled package may be switched back on after the entity is created.
  const result = new Set()
  for (const layer of [source.rules, ...list(source.packs), source.campaign]) {
    for (const id of names(layer?.entities)) result.add(id)
    for (const id of names(layer?.ui?.entities)) result.add(id)
  }
  return result
}

export function autoIds(source) {
  const taken = reservedIds(source)
  // A dangling template link is a hint, not an invitation to assign an
  // unrelated automatic ID. Reusing it could invalidate an otherwise valid draft.
  for (const row of list(source.campaign.templates)) {
    taken.add(row?.id)
    for (const [, value] of entries(row?.entity?.relations))
      for (const id of Array.isArray(value) ? value : [value]) taken.add(id)
  }
  return taken
}

export function nextEntityId(source, prefix = 'empty_') {
  const taken = autoIds(source)
  let n = 0
  while (taken.has(prefix + n)) n++
  return prefix + n
}

function neutralType(source) {
  const rules = source.rules
  // Reserve names from non-base layers even when their definitions are
  // empty. A placeholder must remain usable after package removal.
  const other = { ...rules.functions }
  for (const layer of [...list(source.packs), source.campaign]) {
    for (const section of ['types', 'enums', 'structs', 'functions'])
      for (const name of names(layer?.rules?.[section])) set(other, name, true)
  }
  return blankTypeName({ ...rules, functions: other })
}

// A blank on the map has exactly its two authored coordinates. Reserve
// names even from disabled packs. No changes to the existing empty NPBlank.
function markerType(source, name) {
  if (!/^NPBlank_field_\d+$/.test(name)) return false
  const type = get(source.rules?.types, name)
  const fields = entries(type?.fields)
  return names(type).length === 1 && fields.length === 2 &&
    fields.every(([, field]) => names(field).length === 1 && field.type === 'Number') &&
    ![...list(source.packs), source.campaign].some(layer => own(layer?.rules?.types, name))
}

function markerName(source, coordinates) {
  const others = [...list(source.packs), source.campaign].map(layer => layer?.rules)
  const reserved = new Set(others.flatMap(rules => ['types', 'enums', 'structs', 'functions'].flatMap(k => names(rules?.[k]))))
  for (const section of ['enums', 'structs', 'functions']) for (const key of names(source.rules[section])) reserved.add(key)
  for (let i = 0; ; i++) {
    const name = 'NPBlank_field_' + i
    if (reserved.has(name)) continue
    const type = get(source.rules.types, name)
    if (!type || markerType(source, name) && names(coordinates).every(k => own(type.fields, k))) return name
  }
}

export function markerCoordinates(source, id) {
  if (id == null) return
  const entity = get(source.campaign.entities, id)
  if (!markerType(source, entity?.type)) return
  const fields = entity?.fields
  if (names(fields).length !== 2 || !names(fields).every(k =>
    own(source.rules.types[entity.type].fields, k) && Number.isSafeInteger(fields[k]))) return
  if (sceneBoards(source.campaign.scene).some(([, board]) => list(board?.map?.pieces).includes(id)))
    return { ...fields }
}

export function isBlankType(source, type) {
  if (markerType(source, type)) return true
  if (!/^NPBlank(?:_[1-9]\d*)?$/.test(type)) return false
  const base = get(source.rules?.types, type)
  return record(base) && names(base).every(k => k === 'fields') &&
    (!own(base, 'fields') || record(base.fields) && !names(base.fields).length) &&
    !layers(source).some(layer => own(layer.data?.rules?.types, type))
}

export function isBlankEntity(source, id) {
  const entity = get(source.campaign.entities, id)
  return isBlankType(source, entity?.type) &&
    !layers(source).some(layer => layer.key !== 'campaign' && own(layer.data?.entities, id)) &&
    entries(entity).every(([key, value]) => key === 'type' || record(value) && (!names(value).length ||
      key === 'fields' && markerType(source, entity.type) && names(value).every(k => own(source.rules.types[entity.type].fields, k))))
}

function blankInstance(source, coordinates) {
  if (coordinates) check(names(coordinates).length === 2 && names(coordinates).every(k => Number.isSafeInteger(coordinates[k])),
    'Для фигуры нужны две целые координаты.')
  const type = coordinates ? markerName(source, coordinates) : neutralType(source)
  const types = group(source.rules, 'types')
  if (!own(types, type)) set(types, type, { fields: Object.fromEntries(names(coordinates).map(k => [k, { type: 'Number' }])) })
  return coordinates ? { type, fields: { ...coordinates } } : { type }
}

export function positionBlank(source, id, coordinates) {
  check(isBlankEntity(source, id) && !markerCoordinates(source, id), 'Выберите пустую сущность вне карты.')
  set(source.campaign.entities, id, blankInstance(source, coordinates))
}

export function createBlank(source, label, coordinates) {
  const id = nextEntityId(source)
  const name = title(label ?? id)
  set(group(source.campaign, 'entities'), id, blankInstance(source, coordinates))
  set(group(source.campaign, 'ui', 'entities'), id, { label: name })
  return id
}

export function renameBlank(source, id, label) {
  check(isBlankEntity(source, id), 'Выберите пустую сущность в кампании.')
  const name = title(label)
  group(source.campaign, 'ui', 'entities', id).label = name
}

function ready(source, inspection) {
  if (!inspection?.schema?.types || inspection.errors?.length) return false
  if (source.pack_format !== 2 || !list(source.packs).length) return true
  const manifest = inspection.packManifest
  if (!Array.isArray(manifest) || manifest.length !== source.packs.length ||
    !manifest.every(row => source.packs[row.order]?.id === row.id)) return false
  bindPackManifest(source, manifest)
  return true
}

function snapshots(source) {
  return list(source.campaign.templates).filter(record).map(row => ({
    ...row, kind: 'templates', origin: 'Шаблон кампании',
  }))
}

// A failed inspection only has the base schema. In particular, "enabled" does
// not mean an atomic package survived conflicts. Keep local templates available
// for rename/removal, but never offer an unresolved instance as a source.
export function entityChoices(source, inspection) {
  const templates = snapshots(source)
  if (!ready(source, inspection)) return { templates, types: [], entities: [], ready: false }
  const origins = new Map()
  for (const layer of layers(source)) {
    const rules = layer.key === 'rules' ? layer.data : layer.data?.rules
    for (const name of names(rules?.types)) origins.set(name, layer.title)
  }
  const types = entries(inspection.schema.types)
    .filter(([id, type]) => !type.abstract && !isBlankType(source, id))
    .map(([id]) => ({ id, kind: 'types', label: id, entity: { type: id }, origin: origins.get(id) || 'Тип' }))
  const entities = []
  const hidden = new Set(list(source.campaign.scene?.hidden))
  for (const [id, { entity, layer }] of catalogue(source)) {
    if (!own(inspection.entities, id) || isBlankType(source, entity.type)) continue
    entities.push({ id, kind: 'entities', label: entityLabel(source, id), entity,
      ui: entityInfo(source, id), origin: layer.title, ...(hidden.has(id) && { hidden: true }) })
  }
  return { templates, types, entities, ready: true }
}

function choice(source, inspection, { kind, id }) {
  const all = entityChoices(source, inspection)
  check(all.ready, 'Дождитесь успешной проверки проекта.')
  const selected = all[kind]?.find(row => row.id === id)
  check(selected, 'Образец недоступен. Проверьте состав пакетов и шаблоны проекта.')
  return selected
}

const remap = (value, from, to) => Array.isArray(value) ? value.map(id => id === from ? to : id) :
  value === from ? to : value

function copyEntity(entity, from, to) {
  const result = copy(entity)
  for (const [name, value] of entries(result.relations))
    set(result.relations, name, remap(value, from, to))
  return result
}

export function saveTemplate(source, inspection, sourceId, label) {
  const original = choice(source, inspection, { kind: 'entities', id: sourceId })
  const id = nextEntityId(source, 'template_')
  const template = { id, label: title(label), entity: copyEntity(original.entity, sourceId, id) }
  if (original.ui) template.ui = copy(original.ui)
  if (original.hidden === true) template.hidden = true
  const campaign = source.campaign
  if (!own(campaign, 'templates')) campaign.templates = []
  check(Array.isArray(campaign.templates), 'Проверьте список шаблонов в исходнике кампании.')
  campaign.templates.push(template)
  return id
}

function templateIndex(source, id) {
  const index = list(source.campaign.templates).findIndex(row => row?.id === id)
  check(index !== -1, 'Шаблона больше нет в кампании.')
  return index
}

export function renameTemplate(source, id, label) {
  source.campaign.templates[templateIndex(source, id)].label = title(label)
}

export function removeTemplate(source, id) {
  const index = templateIndex(source, id)
  source.campaign.templates.splice(index, 1)
  if (!source.campaign.templates.length) delete source.campaign.templates
}

export function initialLabel(source, sample, target) {
  const current = target && entityLabel(source, target)
  if (current && current !== target) return current
  return sample.kind === 'types' ? target || sample.id : sample.label
}

// Preserve choice order and repeated occurrences in List. Only relations can
// point to the template. An ordinary String containing the same ID is text.
export function initialLink(sample, name) {
  return remap(get(sample.entity.relations, name), sample.id, selfLink)
}

export function linkTargets(source, inspection, sample, name, target) {
  const types = inspection.schema.types
  const type = sample.entity.type
  const field = get(get(types, type)?.fields, name)
  const expected = referenceType(field?.type)
  const owner = sample.ui?.ownerField === name
  const participants = owner && new Set(list(source.campaign.scene?.participants))
  const accepts = candidate => {
    const seen = new Set()
    while (candidate && !seen.has(candidate)) {
      if (candidate === expected) return true
      seen.add(candidate)
      candidate = get(types, candidate)?.extends
    }
    return false
  }
  const ids = []
  if (!owner && accepts(type)) ids.push(selfLink)
  for (const [id, entity] of entries(inspection.entities)) {
    if (id !== target && (!owner || participants.has(id)) && accepts(entity.type)) ids.push(id)
  }
  return ids
}

function validateLink(name, type, value, allowed) {
  if (value === null && type.endsWith('?')) return
  const many = /^(List|Set)</.test(type)
  const ids = many ? list(value) : [value]
  check(!many || Array.isArray(value), 'Нужен список связей «' + name + '».')
  const choices = new Set(allowed)
  for (const id of ids)
    check(choices.has(id), 'Связь «' + name + '» · выберите замену для «' + id + '».')
  check(!type.startsWith('Set<') || ids.length === new Set(ids).size,
    'Связь «' + name + '» не допускает повторов.')
}

// Keep IDs for free slots, so later templates can still offer their natural
// targets. Never overwrite an entity, even when its package is disabled.
export function linkedSamples(source, inspection, sample, target, requiredOnly = false) {
  const plan = planEntityGroup({
    templates: source.campaign.templates, schema: inspection.schema, root: sample.id, target, requiredOnly,
    existing: names(inspection.entities), participants: list(source.campaign.scene?.participants),
  })
  const taken = reservedIds(source)
  const reserved = autoIds(source)
  const ids = new Map()
  let next = 0
  for (const row of plan.members) {
    let id = row.id
    if (row.id === sample.id && target !== undefined) id = target
    else if (taken.has(id)) {
      do { id = 'entity_' + next++ } while (reserved.has(id))
    }
    ids.set(row.id, id)
    taken.add(id)
    reserved.add(id)
  }
  return { ...plan, ids, target, root: sample.id }
}

export function applyGroup(source, plan, keepArt = false, access) {
  const rows = groupInstances(plan, plan.ids)
  const taken = reservedIds(source)
  for (const row of rows) {
    if (row.id === plan.target) check(isBlankEntity(source, row.id), 'Выберите пустую сущность в кампании.')
    else check(!taken.has(row.id), 'ID «' + row.id + '» уже занят.')
  }
  for (const row of rows) {
    const target = row.id === plan.target ? row.id : undefined
    const label = initialLabel(source, row, target)
    writeInstance(source, row.id, row.entity, row, label, target, keepArt,
      row.templateId === plan.root ? access : undefined)
  }
}

function writeInstance(source, id, entity, sample, label, target, keepArt, access) {
  const { ui } = sample
  const coordinates = markerCoordinates(source, target)
  if (coordinates) {
    check(!ui?.ownerField, 'Личные предметы нельзя размещать на карте.')
    Object.assign(group(entity, 'fields'), coordinates)
  }
  const previous = target === undefined ? undefined : get(source.campaign.ui?.entities, target) ?? {}
  // Never unhide a target as a side effect of filling it. Do this before
  // writing the entity so the last practice hero can safely reject hiding.
  if (sample.hidden === true) setHidden(source.campaign.scene, id, true)
  const info = { ...previous, ...copy(ui || {}), label }
  patchAccess(info, instanceAccess(previous, ui))
  patchAccess(info, access)
  // Portrait and icon are a pair. An old portrait must not silently cover a
  // new icon. Choosing previous artwork never discards owner or greeting data.
  if (previous && (ui?.portrait || ui?.icon)) {
    const art = keepArt ? previous : ui
    for (const key of ['portrait', 'icon']) set(info, key, get(art, key))
  }
  set(group(source.campaign, 'entities'), id, entity)
  set(group(source.campaign, 'ui', 'entities'), id, info)
}

// Only change the candidate campaign. The editor commits it in one Draft edit
// after Project validation. Membership and incoming links stay put.
export function applySample(source, inspection, selection, options) {
  const sample = choice(source, inspection, selection)
  const { target, label, fields = {}, relations = {} } = options
  const id = projectKey(target ?? options.id)
  if (target !== undefined) check(isBlankEntity(source, target), 'Выберите пустую сущность в кампании.')
  else check(!reservedIds(source).has(id), 'ID уже используется в проекте или пакете.')
  const name = title(label ?? initialLabel(source, sample, target))
  if (sample.ui?.ownerField && target !== undefined)
    check(!list(source.campaign.scene?.participants).includes(target),
      'Личный предмет не может быть участником. Снимите отметку «В составе участников» в карточке пустой сущности.')
  const type = get(inspection.schema.types, sample.entity.type)
  check(type && !type.abstract, 'Укажите доступный неабстрактный тип.')
  const entity = copyEntity(sample.entity, sample.id, selfLink)
  const coordinates = markerCoordinates(source, target)
  for (const axis of names(coordinates)) {
    const field = get(type.fields, axis)
    check(field?.type === 'Number' && field.writable, 'Для фигуры нужно изменяемое числовое поле «' + axis + '».')
  }
  for (const [key, values] of [['fields', coordinates ? { ...fields, ...coordinates } : fields], ['relations', relations]]) {
    for (const [field, value] of entries(values)) {
      const def = get(type.fields, field)
      check(def && !def.computed && def.relation === (key === 'relations'), 'Проверьте поле «' + field + '».')
      if (value === undefined) {
        if (own(entity[key], field)) delete entity[key][field]
      } else set(group(entity, key), field, copy(value))
    }
  }
  for (const [key, def] of entries(type.fields)) {
    const value = get(def.relation ? entity.relations : entity.fields, key)
    if (def.required) check(value != null, (def.relation ? 'Выберите связь' : 'Заполните поле') + ' «' + key + '».')
    if (!def.relation || value === undefined) continue
    validateLink(key, def.type, value, linkTargets(source, inspection, sample, key, target))
    set(entity.relations, key, remap(value, selfLink, id))
  }
  writeInstance(source, id, entity, sample, name, target, options.keepArt, options.access)
  return id
}
