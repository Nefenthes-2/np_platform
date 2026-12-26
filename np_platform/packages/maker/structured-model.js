import { get, own, record } from './model.js'

// Ограничения относятся к форме, а не к документу. В остальных случаях
// вызывающий код сохраняет свой редактор исходного значения.
const maxRows = 64
const plain = v => record(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v))
const validKey = key => key !== '__proto__' && key.length <= 1024

function typeOf(spec) {
  if (typeof spec !== 'string') return null
  const type = spec.replace(/\s/g, '')
  return { name: type.replace(/\?$/, ''), optional: type.endsWith('?') }
}

function scalarType(rules, type) {
  if (!type || own(rules.types, type.name)) return null
  const { name } = type
  if (name === 'Number') return { ...type, initial: 0, accepts: Number.isFinite }
  if (name === 'String') return { ...type, initial: '', accepts: v => typeof v === 'string' && v.length <= 4096 }
  if (name === 'Boolean') return { ...type, initial: false, accepts: v => typeof v === 'boolean' }
  const variants = get(rules.enums, name)
  if (Array.isArray(variants) && variants.length && variants.length <= 128 &&
      variants.every(v => typeof v === 'string' && v.length)) {
    return { ...type, initial: variants[0], accepts: v => variants.includes(v) }
  }
  return null
}

const accepts = (type, value) => value === null ? type.optional : type.accepts(value)

// Проверяем весь исходник до создания элементов. Нельзя частично показать
// незнакомую запись и при первом сохранении забыть её остальные поля.
export function structuredPlan(source, spec, value) {
  const rules = source?.rules
  if (!rules) return null
  let size = 0
  function visit(type, value, depth) {
    if (!type || depth > 4 || (value === null && !type.optional)) return null
    const { name } = type
    const scalar = scalarType(rules, type)
    if (scalar) {
      if (value !== undefined && !accepts(scalar, value)) return null
      return { kind: 'scalar', ...scalar, value }
    }
    const match = /^(List<|Set<|Map<String,)(.+)>$/.exec(name)
    if (match) {
      const kind = match[1].split('<')[0]
      // Вложенные коллекции (в том числе настил), ссылки и записи здесь не разворачиваем.
      const item = scalarType(rules, typeOf(match[2]))
      if (!item) return null
      const map = kind === 'Map'
      const data = value ?? (map ? {} : [])
      if (map ? !plain(data) : !Array.isArray(data)) return null
      const count = map ? Object.keys(data).length : data.length
      if ((size += count) > maxRows) return null
      const rows = Object.entries(data)
      if (rows.length !== count || rows.some(([key, v], i) =>
        (map ? !validKey(key) : key !== String(i)) || !accepts(item, v))) return null
      if (kind === 'Set' && new Set(data).size !== count) return null
      return { ...type, kind, value, item, rows }
    }
    const fields = get(rules.structs, name)
    if (!plain(fields) || own(rules.types, name) || own(rules.enums, name)) return null
    if (value != null && !plain(value)) return null
    const keys = Object.keys(fields)
    if ((size += keys.length) > maxRows) return null
    const present = Object.keys(value ?? {})
    if (present.some(key => !own(fields, key))) return null
    const members = []
    // Сначала поля в порядке автора, затем ещё не заданные необязательные поля.
    for (const key of [...present, ...keys.filter(k => !own(value, k))]) {
      const field = typeOf(fields[key])
      if (!validKey(key) || !field || (value != null && !field.optional && !own(value, key))) return null
      const v = get(value, key)
      if (own(value, key) && v === undefined) return null
      const child = visit(field, v, depth + 1)
      if (!child) return null
      members.push([key, child])
    }
    return { ...type, kind: 'struct', value, members }
  }
  const plan = visit(typeOf(spec), value, 0)
  return plan?.kind === 'scalar' ? null : plan
}

// textarea нормализует CRLF и одиночные CR ещё до первого ввода.
export function authorText(original, current) {
  if (typeof original !== 'string' || !original.includes('\r') || current.includes('\r')) return current
  if (original.replace(/\r\n?/g, '\n') === current) return original
  const endings = original.match(/\r\n?|\n/g)
  let i = 0
  return current.replace(/\n/g, () => endings[i++] ?? endings[0])
}

export function collectionValue(kind, rows) {
  const map = kind === 'Map'
  if (kind !== 'List') {
    const seen = new Map()
    for (const [index, row] of rows.entries()) {
      const key = map ? row.key : row.value
      if (map && !validKey(key)) throw Object.assign(new Error('Недопустимый ключ словаря.'), { index })
      if (seen.has(key)) {
        const label = map ? 'Ключ словаря' : 'Значение набора'
        const message = label + ' повторяется в строках ' + seen.get(key) + ' и ' + (index + 1) + '.'
        throw Object.assign(new Error(message), { index })
      }
      seen.set(key, index + 1)
    }
  }
  return map ? Object.fromEntries(rows.map(row => [row.key, row.value])) : rows.map(row => row.value)
}
