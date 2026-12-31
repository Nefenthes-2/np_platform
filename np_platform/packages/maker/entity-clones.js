// Editor-only copies. Source records, hidden state and the ownership graph
// are frozen at Copy time. The destination reserves IDs again at every paste.
import {
  catalogue, check, copy, entityInfo, entityLabel, entries, fieldsOf, get, group,
  list, own, projectKey, set, setHidden, setMembership, teamAssignments, valuesOf,
} from './model.js'
import { autoIds } from './entity-library.js'
import { word } from './map-words.js'

function trimName(value, limit) {
  return value.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
}

export function freeName(used, name, separator = '-', limit = 256) {
  // A second-generation copy should continue an existing family of
  // suggestions. Preserve numeric suffixes that are part of an authored ID.
  const part = name.lastIndexOf(separator)
  if (part > 0 && /^(?:[2-9]|[1-9]\d+)$/.test(name.slice(part + separator.length)) && used.has(name.slice(0, part)))
    name = name.slice(0, part)
  for (let n = 2; ; n++) {
    const suffix = separator + n
    const key = trimName(name, limit - suffix.length) + suffix
    if (used.has(key)) continue
    used.add(key)
    return key
  }
}

// Only the designated owner field establishes inventory. Ordinary links
// to the same NPC or world controller don't turn them into possessions.
export function captureInstances(source, inspection, map, ids) {
  const people = new Set(ids)
  const rows = new Map(), items = new Map(), byOwner = new Map()
  if (!people.size) return { people, rows, items }
  const all = catalogue(source)
  for (const [id, { entity }] of all) {
    const ownerField = entityInfo(source, id)?.ownerField
    if (!ownerField) continue
    const owner = get(valuesOf(source, inspection, id, entity), ownerField)
    if (typeof owner !== 'string') continue
    items.set(id, owner)
    if (!byOwner.has(owner)) byOwner.set(owner, [])
    byOwner.get(owner).push(id)
  }
  const hidden = new Set(list(source.campaign.scene.hidden))
  const cast = new Set(list(source.campaign.scene.participants))
  const queue = new Set(people)
  for (const id of queue) {
    const record = all.get(id)?.entity
    check(record, word('Не найдена сущность', 'Missing entity') + ' · ' + id)
    const info = copy(entityInfo(source, id) || {})
    const presence = get(map.presence, id)
    const defs = fieldsOf(source, inspection, record.type)
    const partial = Object.create(null)
    for (const [key, spec] of entries(defs)) {
      if (!spec.writable || spec.computed || spec.constant || key === info.ownerField ||
          key === presence || people.has(id) && (key === map.x || key === map.y)) continue
      partial[key] = { required: !!spec.required, relation: !!spec.relation, type: spec.type }
    }
    const label = entityLabel(source, id)
    rows.set(id, { id, label, info, entity: copy(record), hidden: hidden.has(id), member: cast.has(id), presence, partial })
    for (const child of byOwner.get(id) ?? []) queue.add(child)
  }
  return { people, rows, items }
}

export function suggestCopies(source, bundle) {
  const keys = autoIds(source)
  const labels = new Set([...catalogue(source).keys()].map(id => entityLabel(source, id)))
  const result = new Map()
  for (const row of bundle.rows.values()) {
    result.set(row.id, { id: freeName(keys, row.id), label: freeName(labels, row.label, ' ') })
  }
  return result
}

export function copyIssues(source, bundle, { inventory = false, choices }) {
  const reserved = autoIds(source)
  const chosen = new Map(), issues = new Map()
  for (const [key] of bundle.rows) {
    if (!inventory && !bundle.people.has(key)) continue
    const { id, label } = choices.get(key) || {}
    const taken = word('ID уже занят', 'ID is already in use')
    try {
      projectKey(id)
      if (reserved.has(id)) issues.set(key, taken)
      if (chosen.has(id)) {
        issues.set(chosen.get(id), taken)
        issues.set(key, taken)
      }
      chosen.set(id, key)
    } catch { issues.set(key, word('Проверьте ID', 'Check the ID')) }
    if (!issues.has(key) && (!label?.trim() || label.length > 256 || label.includes('\0')))
      issues.set(key, word('Имя от 1 до 256 знаков', 'Name must have 1–256 characters'))
  }
  return issues
}

function mappedLink(bundle, mapping, id) {
  if (mapping.has(id)) return mapping.get(id)
  if (bundle.rows.has(id) && bundle.items.has(id)) return null
  return id
}

function copyValues(bundle, row, mapping, state, prepared) {
  const instance = copy(prepared ?? row.entity)
  const linkTo = id => prepared && id === row.id ? id : mappedLink(bundle, mapping, id)
  const { fields, relations } = instance
  if (!state && !prepared) {
    for (const [name, def] of entries(row.partial)) {
      if (!def.required && !def.relation && own(fields, name)) delete fields[name]
    }
  }
  for (const [key, link] of entries(relations)) {
    const spec = get(row.partial, key)
    const required = spec?.required
    const skip = spec && !state && !prepared && !required && key !== row.info.ownerField
    if (Array.isArray(link)) {
      const ids = link.filter(id => !skip || mapping.has(id))
      set(relations, key, ids.map(linkTo).filter(id => id != null))
    } else {
      const next = skip && !mapping.has(link) ? null : linkTo(link)
      check(!required || next != null, row.label + ' · ' + key + ' · ' +
        word('Для обязательной связи включите копирование инвентаря.',
          'Copy inventory to keep this required link.'))
      if (skip && !mapping.has(link)) delete relations[key]
      else set(relations, key, next)
    }
  }
  if (row.info.ownerField && !bundle.people.has(row.id)) {
    const owner = mapping.get(bundle.items.get(row.id))
    check(owner, word('У предмета нет нового владельца.', 'The item needs a new owner.'))
    set(group(instance, 'relations'), row.info.ownerField, owner)
  }
  return instance
}

// Make the full ID map before writing anything so cycles, self references
// and multiple heroes with their own bags are independent of input order.
export function cloneInstances(source, bundle, options = {}) {
  const choices = options.choices ?? suggestCopies(source, bundle)
  const issues = copyIssues(source, bundle, { ...options, choices })
  if (issues.size) {
    const [key, error] = issues.entries().next().value
    throw new Error(error + ' · ' + key)
  }
  const mapping = new Map()
  for (const key of bundle.rows.keys())
    if (options.inventory || bundle.people.has(key)) mapping.set(key, choices.get(key).id)
  const prepared = []
  for (const [key, id] of mapping) {
    const row = bundle.rows.get(key)
    const custom = options.edited?.get(key)
    const entity = copyValues(bundle, row, mapping, options.state, custom?.entity)
    const ui = { ...copy(custom?.ui ?? row.info), label: choices.get(key).label.trim() }
    prepared.push({ id, ui, entity, hidden: row.hidden })
  }
  for (const { id, ui, entity, hidden } of prepared) {
    set(group(source.campaign, 'entities'), id, entity)
    set(group(source.campaign, 'ui', 'entities'), id, ui)
    if (hidden) setHidden(source.campaign.scene, id, true)
  }
  // Owned entities require a participant as their owner. Carry the original
  // team for inherited rosters, never grant control in training automatically.
  const scene = source.campaign.scene
  const owners = new Set([...mapping.keys()].map(id => bundle.items.get(id)))
  for (const id of bundle.people) {
    if (!owners.has(id) && !(options.members && bundle.rows.get(id).member)) continue
    const next = mapping.get(id)
    if (options.include) { options.include(source, next); continue }
    const assignments = new Map(teamAssignments(scene, next).map(([name, mode]) =>
      [name, mode.teams.findIndex(team => list(team?.members).includes(id))]))
    setMembership(scene, next, true, assignments)
  }
  return mapping
}
