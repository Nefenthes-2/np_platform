import { check, entries, group, identifier, list, names, own, record, set } from './model.js'
import { priorityValue } from './status-model.js'

const numberText = text => text.trim().replace(/^−/, '-').replace(',', '.')

// Keep references as names. Two named priorities with equal values are
// independent, and a numeric literal is never a reference to either of them.
export function readPriority(text, priorities) {
  const raw = text.trim()
  return priorityValue(own(priorities, raw) ? raw : numberText(raw), priorities)
}

export function priorityUses(source) {
  const uses = new Map()
  function add(value, label, path) {
    if (typeof value !== 'string') return
    if (!uses.has(value)) uses.set(value, [])
    uses.get(value).push({ label, path })
  }
  // Inspect the declaration, not the compiled schema. Inheritance and an
  // omitted modifier priority must lead back to the single editable source.
  for (const [type, spec] of entries(source.rules.types)) {
    const root = 'rules.types.' + type
    add(spec?.turnPriority, type + ' · порядок хода', root + '.turnPriority')
    for (const [key, trigger] of entries(spec?.triggers))
      add(trigger?.priority, type + ' · триггер «' + key + '»', root + '.triggers.' + key + '.priority')
    for (const [key, status] of entries(spec?.statuses)) {
      const path = root + '.statuses.' + key
      const label = type + ' · статус «' + key + '»'
      add(status?.priority, label, path + '.priority')
      for (const [index, mod] of list(status?.modifiers).entries()) {
        const field = typeof mod?.field === 'string' ? ' · ' + mod.field : ''
        add(mod?.priority, label + ' · модификатор № ' + (index + 1) + field,
          path + '.modifiers[' + index + '].priority')
      }
      for (const [name, trigger] of entries(status?.triggers))
        add(trigger?.priority, label + ' · триггер «' + name + '» · исходник типа',
          path + '.triggers.' + name + '.priority')
    }
  }
  return uses
}

export function priorityEntries(source) {
  return entries(source.rules.priorities).sort(([, a], [, b]) =>
    (Number.isFinite(a) ? a : Infinity) - (Number.isFinite(b) ? b : Infinity))
}

export function writePriority(source, before, name, text) {
  const key = identifier(name.trim())
  const values = source.rules.priorities
  if (before === undefined) check(!own(values, key), 'Приоритет «' + key + '» уже существует.')
  else check(before === key && own(values, key), 'Измените значение, сохранив имя приоритета.')
  const value = Number(numberText(text))
  check(text.trim() && Number.isFinite(value), 'Укажите число, например −1,5 или 0.')
  set(group(source.rules, 'priorities'), key, value)
}

export function removePriority(source, name) {
  const values = source.rules.priorities
  check(record(values) && own(values, name), 'Такого приоритета уже нет.')
  const first = priorityUses(source).get(name)?.[0]
  check(!first, 'Сначала смените приоритет в правиле «' + first?.label + '».')
  delete values[name]
  if (!names(values).length) delete source.rules.priorities
}
