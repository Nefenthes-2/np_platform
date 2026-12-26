import {
  ancestry, check, copy, entries, get, group, identifier, names, own, record, same, set,
} from './model.js'

// Keep the declaration order of the compiler, including an override in its
// parent's slot. A local null is also shown so the author can undo the mask.
export function statusRows(source, type) {
  const rows = new Map()
  for (const owner of ancestry(source, type).reverse()) {
    for (const [name, value] of entries(source.rules.types[owner]?.statuses)) {
      if (value === null && owner !== type) rows.delete(name)
      else {
        const parent = owner === type ? rows.get(name)?.owner : undefined
        rows.set(name, { name, owner, value, parent })
      }
    }
  }
  return rows
}

// Computed numbers can be modified. Constants, nullable fields, collections
// and entity references are not numeric slots supported by NP Script here.
export function modifierFields(fields) {
  return entries(fields).filter(([, f]) => f.type === 'Number' && !f.constant && !f.relation)
    .map(([name]) => name)
}

export function countValue(text, title) {
  const value = text.trim()
  if (!value) return undefined
  const n = Number(value)
  check(Number.isSafeInteger(n) && n > 0, '«' + title + '» — целое число от 1.')
  return n
}

export function priorityValue(text, priorities) {
  const value = text.trim()
  if (!value) return undefined
  if (own(priorities, value)) return value
  const n = Number(value)
  check(Number.isFinite(n), 'Введите число или выберите имя приоритета из правил.')
  return n
}

export const operations = { add: 'Прибавить', mul: 'Умножить на', override: 'Заменить на' }

export function modifierOp(spec) {
  if (!record(spec)) return
  const ops = names(operations).filter(key => own(spec, key))
  if (ops.length === 1) return ops[0]
}

// Changing the operator replaces just that key, in place. Untouched tree
// expressions, extensions and explicit priority values retain their order.
export function editModifier(spec, field, op, value, priority) {
  const before = modifierOp(spec)
  check(before && own(operations, op), 'Выберите одну операцию для модификатора.')
  check(value !== undefined, 'Задайте число или формулу модификатора.')
  const next = Object.fromEntries(entries(spec).map(([key, raw]) =>
    key === before ? [op, copy(value)] : [key, copy(raw)]))
  next.field = field
  set(next, 'priority', priority)
  return next
}

export function writeStatus(source, type, name, value, create = false) {
  const target = get(source.rules.types, type)
  check(record(target), 'Выберите тип для статуса.')
  const existing = statusRows(source, type).get(name)
  if (create) {
    identifier(name)
    check(!existing, 'Такой статус уже есть. Выберите его в списке или введите другое имя.')
  } else {
    check(existing && existing.value !== null, 'Статус изменился. Откройте список заново.')
    // Viewing an inherited declaration must not silently freeze a local copy.
    if (same(existing.value, value)) return
  }
  check(record(value), 'Проверьте описание статуса в исходнике типа.')
  set(group(target, 'statuses'), name, copy(value))
}

// If an inherited definition disappears, a null without an ancestor would
// become invalid. Only remove masks that actually refer to this declaration.
export function dependentMasks(source, type, row) {
  if (row.parent || row.value === null) return []
  return entries(source.rules.types).filter(([child, def]) => {
    if (child === type || get(def?.statuses, row.name) !== null) return false
    for (const owner of ancestry(source, child).slice(1)) {
      if (owner === type) return true
      if (own(source.rules.types[owner]?.statuses, row.name)) break
    }
    return false
  }).map(([child]) => child)
}

export function removeStatus(source, type, name) {
  const row = statusRows(source, type).get(name)
  check(row, 'Такого статуса нет у выбранного типа.')
  const clear = key => {
    const def = source.rules.types[key]
    delete def.statuses[name]
    if (!names(def.statuses).length) delete def.statuses
  }
  for (const child of dependentMasks(source, type, row)) clear(child)
  if (row.owner === type) clear(type)
  else set(group(source.rules.types[type], 'statuses'), name, null)
}
