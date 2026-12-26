import { catalogue, check, entries, fieldsOf, get, identifier, list, own, record, valuesOf } from './model.js'

export function initiativeFields(source, inspection, roster, zones = []) {
  const all = catalogue(source)
  let common
  const participants = [...list(roster ?? source.campaign.scene?.participants), ...zones.flatMap(z => list(z?.participants))]
  const types = new Set(participants.map(id => all.get(id)?.entity?.type))
  for (const type of types) {
    const fields = fieldsOf(source, inspection, type)
    if (!common) common = new Set(entries(fields).filter(([, def]) => def.type === 'Number').map(([key]) => key))
    else for (const key of common) if (get(fields, key)?.type !== 'Number') common.delete(key)
  }
  return [...(common ?? [])]
}

export function checkInitiative(source, inspection, mode, zones = []) {
  if (!own(mode, 'initiative')) return
  check(mode.flow === 'turns', 'Инициатива применяется только в режиме по ходам.')
  const { initiative } = mode
  check(record(initiative) && typeof initiative.field === 'string', 'Выберите числовое поле инициативы.')
  identifier(initiative.field)
  const roster = list(mode.participants ?? source.campaign.scene?.participants)
  const hasActors = roster.length || zones.some(z => list(z?.participants).length)
  check(!hasActors || initiativeFields(source, inspection, roster, zones).includes(initiative.field),
    'Поле инициативы «' + initiative.field + '» должно иметь тип Number у всех участников режима и его зон.')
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
