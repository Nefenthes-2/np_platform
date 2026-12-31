// This metadata is global to an action name. Check all concrete and
// inherited definitions, even if a type has no instance in the scene yet.
export function modifierPoint(name, meta, types) {
  const point = meta?.modifier
  if (!point || typeof point !== 'object' || Array.isArray(point) ||
      Object.keys(point).some(key => key !== 'param' && key !== 'field'))
    return { error: 'Укажите только поле и параметр проверки' }
  const valid = value => typeof value === 'string' && value.trim() && value.length <= 256
  if (!valid(point.field)) return { key: 'field', error: 'Выберите числовое поле исполнителя' }
  if (!valid(point.param)) return { key: 'param', error: 'Выберите числовой параметр проверки' }
  if (meta.input && meta.input.kind !== 'entity')
    return { error: 'Для поправки выберите действие без клетки' }
  if (meta.input?.param === point.param)
    return { key: 'param', error: 'Для проверки и цели нужны разные параметры' }

  const matched = new Set()
  for (const [id, type] of Object.entries(types)) {
    if (Object.hasOwn(type.grants ?? {}, name) ||
        Object.values(type.statuses ?? {}).some(status => Object.hasOwn(status.grants ?? {}, name)))
      return { error: 'Одноимённое действие выдаёт предмет или статус. Выберите собственное действие.' }
    if (!Object.hasOwn(type.actions ?? {}, name)) continue
    const params = type.actions[name].params
    if (params?.[point.param] !== 'Number')
      return { key: 'param', error: 'У всех одноимённых действий нужен этот параметр типа Number' }
    if (type.fields?.[point.field]?.type !== 'Number')
      return { key: 'field', error: 'У всех исполнителей нужно это поле типа Number' }
    matched.add(id)
  }
  if (!matched.size) return { error: 'Для поправки нужно собственное действие исполнителя' }
  return { types: matched }
}
