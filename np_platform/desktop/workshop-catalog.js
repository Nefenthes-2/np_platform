import { describeProject } from '../script.js'
import { formulaCatalog } from './workshop-formulas.js'
import { simpleBlank } from './workshop-layer.js'
import { planEntityGroup } from '../packages/shared/entity-group.js'

const has = Object.hasOwn
const entries = obj => Object.entries(obj ?? {})
export function uniqueId(used, prefix = 'empty_') {
  let n = 0
  return () => {
    while (used.has(prefix + n)) n++
    const id = prefix + n++
    used.add(id)
    return id
  }
}

function activeGrid(build, view) {
  if (!view.map) return null
  const scene = build.scene
  const board = view.map.board?.id
  const { x, y } = (board && board !== scene.atlas?.home ? scene.atlas.boards[board].map : scene.map)
  return { x, y, width: view.map.tiles[0].length, height: view.map.tiles.length, grid: view.map.grid ?? 'square' }
}

function fieldSet({ schema, entities, build, self }, entity, origin) {
  const { type } = entity
  const fields = []
  function compatible(candidate, goal) {
    for (let at = candidate; at; at = schema.types[at].extends) if (at === goal) return true
    return false
  }
  for (const [name, def] of entries(schema.types[type].fields)) {
    if (def.computed) continue
    const base = def.type.replace(/\?$/, '')
    const group = /^(?:Set|List)<([^<>]+)>$/.exec(base)
    const target = group ? group[1] : base
    const input = entity[def.relation ? 'relations' : def.constant ? 'constants' : 'fields']
    const label = build.ui.fields?.[type]?.[name]?.label ?? name
    let value = has(input ?? {}, name) ? input[name] : def.default
    let options
    if (def.relation) {
      options = entities.filter(row => row.authored && compatible(row.type, target)).map(({ id, label }) => ({ id, label }))
      if (compatible(type, target)) options.unshift({ id: self, label: 'Этот объект' })
      const resolve = id => id === origin && id !== undefined ? self : options.some(item => item.id === id) ? id : undefined
      if (Array.isArray(value)) value = value.map(resolve).filter(id => id !== undefined)
      else if (value !== null) value = resolve(value)
    } else if (has(schema.enums, base)) {
      options = schema.enums[base].map(id => ({ id, label: id }))
    }
    fields.push({ name, label, type: def.type, required: def.required === true, relation: def.relation,
      ...(base === 'Number' && Number.isFinite(def.min) && { min: def.min }),
      ...(base === 'Number' && Number.isFinite(def.max) && { max: def.max }),
      ...(value !== undefined && { value: structuredClone(value) }), ...(options && { options }) })
  }
  return fields
}

function groupFor(templates, schema) {
  // On an empty table the references of two specimens can form a cycle.
  // Choose a root which actually references another required member.
  for (const row of templates) {
    if (!Object.keys(row.entity.relations ?? {}).length) continue
    const plan = planEntityGroup({ templates, schema, root: row.id })
    if (plan.members.length > 1 && !plan.missing.length) return plan
  }
}

export function workshopCatalog(home, stamp) {
  const { build, stock = build, session } = home
  const schema = describeProject(build.script)
  const view = session.view('gm')
  const map = activeGrid(build, view)
  const personal = home.workshop?.templates ?? []
  const used = new Set([...Object.keys(build.script.entities), ...Object.keys(view.entities),
    ...(build.templates ?? []).map(row => row.id)])
  const next = uniqueId(used)
  const self = uniqueId(used, '@self_')()
  const roster = new Set(build.scene.participants)
  const entities = entries(view.entities).map(([id, live]) => {
    const authored = has(build.script.entities, id)
    const type = schema.types[live.type]
    const blank = authored && simpleBlank(live.type, type)
    const custom = blank && entries(type.fields).filter(([field]) =>
      !live.position || (field !== map?.x && field !== map?.y)).map(([name, field]) =>
      ({ name, type: field.type, value: live.fields[name] }))
    return { id, label: live.label, type: live.type, blank, ...(custom?.length && { custom }),
      authored, hidden: !!live.hidden, participant: roster.has(id), capturable: true,
      ...(live.position && { position: { x: live.position.x, y: live.position.y } }) }
  })
  const originals = new Map(formulaCatalog(stock.script).map(row => [row.id, row.expression]))
  const formulas = formulaCatalog(build.script).filter(row => originals.has(row.id))
    .map(row => ({ ...row, original: originals.get(row.id) }))
  const family = new Set((stock.templates ?? []).map(row => row.id))
  const entriesById = new Map()
  const sources = []
  function add(kind, id, label, entity, ui, hidden = false) {
    const { type } = entity
    const definition = schema.types[type]
    if (definition.abstract) return
    const coordinate = field => {
      const entry = definition.fields[field]
      return entry?.type === 'Number' && entry.writable && !entry.computed && !entry.constant && !entry.relation
    }
    const fields = fieldSet({ schema, entities, self, build }, entity, kind === 'type' ? undefined : id)
    const item = { id: kind + ':' + id, label, kind, type, fields, ...(hidden && { hidden: true }),
      ...(!hidden && (roster.has(id) || Object.keys(definition.actions).length > 0) && { playable: true }),
      blank: simpleBlank(type, definition), canPlace: !!map && coordinate(map.x) && coordinate(map.y) }
    if (kind === 'template' && Object.values(entity.relations ?? {}).flat()
      .some(link => link !== id && family.has(link))) item.linked = true
    entriesById.set(item.id, { item, entity, ui, origin: id })
    sources.push(item)
  }
  for (const [name, def] of entries(schema.types)) {
    if (!simpleBlank(name, def)) add('type', name, name, { type: name })
  }
  for (const [id, entity] of entries(build.script.entities)) {
    const origin = build.origins[id], ui = build.ui.entities[id]
    add(origin === 'rules' ? 'rules' : origin?.startsWith('packs[') ? 'pack' : 'campaign',
      id, ui?.label ?? id, entity, ui, view.entities[id]?.hidden)
  }
  for (const template of stock.templates ?? []) add('template', template.id, template.label, template.entity, template.ui, template.hidden)
  for (const template of personal) add('personal', template.id, template.label, template.entity, template.ui, template.hidden)
  const group = !entities.length && stock.templates?.length ? groupFor(stock.templates, schema) : null
  const catalog = {
    stamp, nextId: next(), name: build.name, map, grids: build.grid === 'both' ? ['square','hex'] : [build.grid ?? 'square'],
    canAddMap: !map && !build.scene.atlas && view.turns.mode === 'free', entities, sources, formulas,
    ...(group && { templateGroup: { labels: group.members.map(member => member.label) } }),
  }
  return { catalog, schema, view, entriesById, next, self, group }
}
