// A private item follows a single direct relation. This metadata affects the
// projection to players. It is not a substitute for the rules of a transfer.
import {
  catalogue, check, compatible, entityInfo, entries, fieldsOf, get, group, inCampaign, list, onMap, own, set, valuesOf,
} from './model.js'

export function ownerFields(source, inspection, id) {
  const entity = catalogue(source).get(id)?.entity
  const fields = fieldsOf(source, inspection, entity?.type)
  const values = valuesOf(source, inspection, id, entity)
  const result = new Map()
  for (const [key, spec] of entries(fields)) {
    if (!spec.relation || typeof spec.type !== 'string' ||
        !own(inspection?.schema?.types ?? source.rules.types, spec.type.replace(/\?$/, ''))) continue
    const compatibleIds = new Set(compatible(source, spec.type))
    const owners = list(source.campaign.scene?.participants).filter(candidate =>
      candidate !== id && compatibleIds.has(candidate) &&
      entityInfo(source, candidate)?.ownerField === undefined)
    result.set(key, { owners, optional: spec.type.endsWith('?'), current: get(values, key) ?? null })
  }
  return result
}

// A project's inventory can use a separate List/Set on the owners. Only
// offer matching writable relations which actually contain this item.
export function ownerLists(source, inspection, id, field, owner) {
  const result = new Map()
  const current = ownerFields(source, inspection, id).get(field)?.current
  if (!owner || !current || owner === current) return result
  const all = catalogue(source)
  const from = all.get(current)?.entity, to = all.get(owner)?.entity
  if (!from || !to) return result
  const fromFields = fieldsOf(source, inspection, from.type)
  const toFields = fieldsOf(source, inspection, to.type)
  function canHold(spec) {
    return spec?.relation && spec.writable && /^(?:List|Set)<[^<>]+>$/.test(spec.type) &&
      compatible(source, spec.type).includes(id)
  }
  const old = valuesOf(source, inspection, current, from), next = valuesOf(source, inspection, owner, to)
  for (const [key, spec] of entries(fromFields)) {
    if (!canHold(spec) || !canHold(get(toFields, key))) continue
    const before = get(from.relations, key) ?? get(old, key)
    const after = get(to.relations, key) ?? get(next, key) ?? []
    if (list(before).includes(id) && Array.isArray(after)) result.set(key, { before, after })
  }
  return result
}

export function writeOwnership(source, inspection, id, meta, field, owner, collections = []) {
  if (!field) {
    delete meta.ownerField
    return
  }
  const scene = source.campaign.scene
  check(!list(scene?.participants).includes(id), 'Участник сцены не может быть личным предметом.')
  check(!onMap(scene, id),
    'Предмет должен быть вне карты и не может задавать сетку цен.')
  const relation = ownerFields(source, inspection, id).get(field)
  check(relation, 'Выберите одиночную связь предмета с участником.')
  check(owner === null ? relation.optional : relation.owners.includes(owner),
    'Выберите совместимого участника напрямую. Цепочки предметов недопустимы.')
  if (collections.length) {
    const links = ownerLists(source, inspection, id, field, owner)
    check(collections.every(key => links.has(key)), 'Проверьте списки прежнего и нового владельцев.')
    for (const key of collections) {
      const { before, after } = links.get(key)
      set(group(inCampaign(source, relation.current), 'relations'), key, before.filter(value => value !== id))
      if (!after.includes(id)) set(group(inCampaign(source, owner), 'relations'), key, [...after, id])
    }
  }
  meta.ownerField = field
  // Only an explicit change of owner overrides an imported entity in campaign.
  if (owner !== relation.current) set(group(inCampaign(source, id), 'relations'), field, owner)
}
