// File decoding and compatibility validation belong to NP Project. The editor
// only suggests an unused ID, compatible destinations and explicit overrides.
import { ancestry, catalogue, check, entries, fieldsOf, get, list, names, own,
  projectKey, record, referenceType, set } from './model.js'

export function suggestId(source, original) {
  const ids = catalogue(source)
  if (!ids.has(original)) return original
  let n = 2
  for (;;) {
    const suffix = '_' + n++
    // Avoid cutting through a surrogate pair at the 256-character limit.
    const short = original.slice(0, 256 - suffix.length).replace(/[\uD800-\uDBFF]$/, '')
    const candidate = short + suffix
    if (!ids.has(candidate)) return candidate
  }
}

export function previewTemplate(source, inspection, template) {
  check(record(template) && typeof template.type === 'string' && Array.isArray(template.links),
    'Не удалось прочитать описание заготовки .npent.')
  projectKey(template.id)
  const { type } = template
  const spec = get(inspection?.schema?.types, type) ?? get(source.rules.types, type)
  const fields = fieldsOf(source, inspection, type)
  const all = [...catalogue(source)].map(([id, info]) => [id, ancestry(source, info.entity?.type)])
  const links = template.links.map(link => {
    const required = list(link.fields).map(key => {
      const field = get(fields, key)
      return field?.relation ? referenceType(field.type) : null
    })
    const targets = all.filter(([, chain]) => required.length && required.every(key => chain.includes(key)))
      .map(([id]) => id)
    return { ...link, targets }
  })
  const values = names(template.fields).map(key => {
    const originalType = get(template.fieldTypes, key), field = get(fields, key)
    const type = field?.type ?? originalType
    const raw = template.fields[key]
    const replace = type?.replace(/\?$/, '') !== originalType?.replace(/\?$/, '') ||
      raw === null && !type?.endsWith('?')
    return { key, value: replace ? undefined : raw, type, originalType, required: replace,
      writable: !!field?.writable && !field.relation }
  })
  const required = entries(fields).filter(([key, field]) =>
    field.required && !field.relation && !own(template.fields, key))
    .map(([key, field]) => ({ key, type: field.type, writable: true, required: true }))
  return { id: suggestId(source, template.id), links, values, required, unavailable: !spec || spec.abstract }
}

export function importOptions(source, preview, id, bindings, fields) {
  projectKey(id)
  check(!catalogue(source).has(id), 'ID уже используется. Введите новый ID для копии.')
  const links = {}
  for (const link of preview.links) {
    const target = bindings.get(link.id)
    check(link.targets.includes(target), 'Выберите совместимую замену для «' + link.id + '».')
    set(links, link.id, target)
  }
  return { id, ...(preview.links.length && { links }), ...(names(fields).length && { fields }) }
}

export function acceptImport(target, next, id, type) {
  check(record(next) && next.id === target.id && next.format === target.format &&
    get(next.campaign?.entities, id)?.type === type, 'Получен неверный результат импорта.')
  // Keep the entire NP Project result (including any new asset), but use one
  // ordinary Draft operation so undo restores the exact former source.
  for (const key of names(target)) delete target[key]
  for (const [key, value] of entries(next)) set(target, key, value)
}
