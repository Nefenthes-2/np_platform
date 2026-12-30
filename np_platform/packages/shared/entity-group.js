// Plan a connected set of templates without inserting any of them into a
// world. Only authored relations are edges. In particular, IDs in ordinary
// String fields, statuses or UI do not request additional entities.
export function planEntityGroup({
  templates = [], schema, root, existing = [], participants = [], target, requiredOnly = false,
}) {
  const byId = new Map(templates.map(row => [row.id, row]))
  if (!byId.has(root)) throw new Error('В проекте нет выбранного шаблона.')
  if (byId.size !== templates.length) throw new Error('Проверьте повторяющиеся ID шаблонов.')
  const live = new Set(existing)
  if (target !== undefined) live.delete(target)
  const roster = new Set(participants)
  const members = [byId.get(root)]
  const selected = new Set([root])
  const edges = []
  const missing = []

  function unavailableItem(row) {
    const field = row?.ui?.ownerField
    if (!field) return false
    const owner = row.entity.relations?.[field]
    if (owner == null) return false
    // A fresh instance is never a participant. Only a pre-existing actor
    // (possibly the placeholder being filled) can already own a private item.
    const actor = owner === root ? target : owner
    return !roster.has(actor) || actor !== target && !live.has(actor)
  }

  for (let i = 0; i < members.length; i++) {
    const row = members[i]
    const type = schema.types[row.entity.type]
    if (!type?.fields || type.abstract) throw new Error('Нужен доступный тип для шаблона «' + row.label + '».')
    for (const [field, def] of Object.entries(type.fields)) {
      if (!def.relation) continue
      const values = row.entity.relations
      const value = values && Object.hasOwn(values, field) ? values[field] : null
      if (value == null) {
        if (def.required) missing.push({ id: row.id, field, target: null })
        continue
      }
      if (field === row.ui?.ownerField && unavailableItem(row)) {
        missing.push({ id: row.id, field, target: value })
        continue
      }
      for (const id of Array.isArray(value) ? value : [value]) {
        if (selected.has(id)) continue
        edges.push({ id: row.id, field, target: id, required: def.required })
        const linked = byId.get(id)
        if (live.has(id) || !linked || requiredOnly && !def.required || unavailableItem(linked)) continue
        members.push(linked)
        selected.add(id)
      }
    }
  }

  // A soft edge encountered first can become necessary via a later hard edge.
  const used = new Set(), omitted = new Set(), privateItems = new Set()
  for (const { id, field, target: link, required } of edges) {
    if (selected.has(link)) continue
    if (live.has(link)) used.add(link)
    else if (required) missing.push({ id, field, target: link })
    else {
      omitted.add(link)
      if (unavailableItem(byId.get(link))) privateItems.add(link)
    }
  }
  return { members, existing: [...used], omitted: [...omitted], privateItems: [...privateItems], missing }
}

// Allocate the complete ID map before materializing even the first instance.
// The caller validates final types, live ID collisions and permissions, then
// applies the whole set in one transaction. This helper never changes a scene.
export function groupInstances(plan, ids) {
  if (plan.missing.length) throw new Error('Сначала назначьте обязательные связи.')
  const live = new Set(plan.existing)
  const taken = new Set(live)
  const targets = new Map()
  for (const { id } of plan.members) {
    const next = ids.get(id)
    if (typeof next !== 'string' || !next.trim() || taken.has(next))
      throw new Error('Назначьте отдельный ID каждому образцу.')
    taken.add(next)
    targets.set(id, next)
  }
  const link = id => targets.get(id) ?? (live.has(id) ? id : null)
  return plan.members.map(row => {
    const entity = structuredClone(row.entity)
    for (const [field, value] of Object.entries(entity.relations ?? {})) {
      entity.relations[field] = Array.isArray(value) ? value.map(link).filter(id => id !== null) : link(value)
    }
    const result = { id: targets.get(row.id), templateId: row.id, label: row.label, entity }
    if (row.ui !== undefined) result.ui = structuredClone(row.ui)
    if (row.hidden === true) result.hidden = true
    return result
  })
}
