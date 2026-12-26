import { ancestry, fieldsOf, get, identifier, own, record } from './model.js'

// Ограничиваем список подсказок в окне. Полный текст формулы автор может ввести сам.
const maxChoices = 1024
const maxLinks = 2
const maxStructures = 3
const maxScanned = 4 * maxChoices // В том числе строки черновика и ссылки за пределом глубины

function validName(name) {
  try { return !!identifier(name) } catch { return false } // Незаконченная строка формы
}

function typeName(type) {
  if (typeof type !== 'string') return ''
  return type.replace(/\s/g, '').replace(/EntityRef<([\p{L}\p{N}_]+)>/gu, '$1')
}

function brief(text) {
  if (text.length <= 36) return text
  const letters = Array.from(text)
  return letters.slice(0, 25).join('') + '…' + letters.slice(-8).join('')
}

// guards перечисляет ссылки, которые должны существовать для доступа к полю.
// У параметра цель типа Герой? путь цель.здоровье сохраняет тип поля Number.
export function fieldChoices(ctx, options = {}) {
  const { source = {}, inspection } = ctx
  const types = inspection?.schema?.types
  const declared = source.rules?.types
  const structs = inspection?.schema?.structs ?? source.rules?.structs
  const fieldsByType = new Map()
  const labels = source.campaign?.ui?.fields
  const labelLayers = new Map()
  const choices = [], queue = []
  let scanned = 0
  const isEntity = type => own(types, type) || own(declared, type) || fieldsByType.has(type)

  // Собираем цепочку подписей один раз на тип, в том числе в черновике с циклом.
  function titleOf(type, key) {
    if (!labels) return key
    if (!labelLayers.has(type))
      labelLayers.set(type, ancestry(source, type).map(owner => get(labels, owner)).filter(Boolean))
    for (const fields of labelLayers.get(type)) {
      const label = get(fields, key)?.label
      if (typeof label === 'string') return label.trim() || key
    }
    return key
  }

  function add(path, title, type, group, { parent, field, supplied } = {}) {
    const base = type.replace(/\?$/, '')
    const entityType = isEntity(base) ? base : null
    const structure = !entityType && get(structs, base)
    const depth = (parent?.depth ?? 0) + (parent && entityType ? 1 : 0)
    const nested = (parent?.nested ?? 0) + (structure ? 1 : 0)
    if (depth > maxLinks || nested > maxStructures || (parent?.structure && entityType)) return
    const nullable = type.endsWith('?')
    const guards = parent ? [...parent.guards] : []
    const relation = !!entityType || field?.relation === true || !!supplied
    const writable = field?.writable === true && !field.computed && !field.constant && !own(field, 'calc')
    const name = brief(title)
    const label = name + (nullable ? ' · может отсутствовать' : guards.length ? ' · нужна связь' : '')
    choices.push({ path, label, group, type, writable, relation, entityType, nullable, guards })

    if (entityType || supplied || record(structure)) {
      queue.push({
        path, type: base, supplied, depth, nested, structure,
        group: parent ? group + ' · ' + name : name,
        guards: nullable ? [...guards, path] : guards,
      })
    }
  }

  function root(path, label, name, fields) {
    const type = typeName(name).replace(/\?$/, '')
    if (!type && !record(fields)) return
    if (type && record(fields) && (!own(declared, type) || Object.keys(fields).length))
      fieldsByType.set(type, get(types, type)?.fields ?? fields)
    add(path, label, type || 'Any', 'Объекты', { supplied: fields })
  }

  const granted = record(options.grantedBy) || (options.grantedBy === undefined && options.sourceType)
  const from = options.sourceType ?? ctx.state?.type
  const owner = get(types, from)?.grantTo ?? get(declared, from)?.grantTo
  const ownerFields = options.grantedBy ?? get(types, from)?.fields
  const actor = granted ? get(ownerFields, owner)?.type : ctx.state?.type
  root('self', 'Исполнитель', options.selfType ?? actor, options.fields)
  if (granted) root('source', 'Источник', from, options.grantedBy)
  const hasSelf = choices.some(choice => choice.path === 'self')
  for (const key in options.params) {
    if (choices.length >= maxChoices || ++scanned > maxScanned) return choices
    if (!own(options.params, key) || (key === 'self' && hasSelf) || key === 'source' || !validName(key)) continue
    if (own(inspection?.schema?.enums, key) || own(source.rules?.enums, key)) continue
    const type = typeName(options.params[key])
    if (type) add(key, key, type, 'Параметры')
  }

  // Обход в ширину сохраняет прямые поля в начале даже при разветвлённых циклах.
  for (const parent of queue) {
    if (choices.length >= maxChoices || scanned >= maxScanned) break
    const { type, supplied, structure } = parent
    if (!structure && type !== 'Any' && !fieldsByType.has(type))
      fieldsByType.set(type, fieldsOf(source, inspection, type))
    const fields = structure || fieldsByType.get(type) || supplied
    for (const key in fields) {
      if (choices.length >= maxChoices || ++scanned > maxScanned) return choices
      // Компонент структуры читается через точку. Записать можно только структуру целиком.
      const member = get(fields, key)
      const field = structure ? undefined : member
      const next = typeName(structure ? member : field?.type)
      if (!next || (!structure && key === 'id') || !validName(key)) continue
      add(parent.path + '.' + key, structure ? key : titleOf(type, key), next, parent.group, { parent, field })
    }
  }
  return choices
}
