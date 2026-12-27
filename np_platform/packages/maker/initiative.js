import { catalogue, check, entityLabel, entries, fieldsOf, get, identifier, list, own, record, valuesOf } from './model.js'

// A team may also contain reserves. Only the mode's active participants and
// the explicit rosters of its zones have to supply initiative scores.
function initiativeActors(source, roster, zones) {
  return [...list(roster ?? source.campaign.scene?.participants), ...zones.flatMap(z => list(z?.participants))]
}

export function initiativeFields(source, inspection, roster, zones = [], extraType) {
  const all = catalogue(source)
  let common
  const participants = initiativeActors(source, roster, zones)
  const types = new Set(participants.map(id => all.get(id)?.entity?.type))
  if (extraType !== undefined) types.add(extraType)
  for (const type of types) {
    const fields = fieldsOf(source, inspection, type)
    if (!common) common = new Set(entries(fields).filter(([, def]) => def.type === 'Number').map(([key]) => key))
    else for (const key of common) if (get(fields, key)?.type !== 'Number') common.delete(key)
  }
  return [...(common ?? [])]
}

export function initiativeIssue(source, inspection, field, roster, zones = []) {
  if (!field) return ''
  const all = catalogue(source), checked = new Set()
  for (const id of initiativeActors(source, roster, zones)) {
    const type = all.get(id)?.entity?.type
    if (checked.has(type)) continue
    checked.add(type)
    if (get(fieldsOf(source, inspection, type), field)?.type !== 'Number') {
      const label = entityLabel(source, id)
      const actor = label === id ? id : label + ' · ' + id
      return 'У сущности «' + actor + '» нет числового поля «' + field + '» для инициативы.'
    }
  }
  return ''
}

export function checkInitiative(source, inspection, mode, zones = []) {
  if (!own(mode, 'initiative')) return
  check(mode.flow === 'turns', 'Инициатива применяется только в режиме по ходам.')
  const { initiative } = mode
  check(record(initiative) && typeof initiative.field === 'string', 'Выберите числовое поле инициативы.')
  identifier(initiative.field)
  const problem = initiativeIssue(source, inspection, initiative.field, mode.participants, zones)
  check(!problem, problem + ' Выберите общее поле или измените состав режима и его зон.')
  check(!own(initiative, 'descending') || typeof initiative.descending === 'boolean', 'Выберите направление инициативы.')
}

export function initiativeOrder(source, inspection, participants, field, descending = true) {
  const all = catalogue(source)
  return list(participants).map(id => {
    const values = valuesOf(source, inspection, id, all.get(id)?.entity)
    return { id, value: get(values, field) }
  }).sort((a, b) => {
    if (!Number.isFinite(a.value) || !Number.isFinite(b.value))
      return Number(Number.isFinite(b.value)) - Number(Number.isFinite(a.value))
    return descending ? b.value - a.value : a.value - b.value
  })
}
