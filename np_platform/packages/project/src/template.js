import { checkIcon, ensure, key, record, scriptName, text } from './checks.js'
import { checkAssets } from './assets.js'
import { checkAccess, entityAccessKeys } from './access.js'

const scalars = new Set(['String', 'Number', 'Boolean', 'Null'])

function entityType(name, path) {
  scriptName(name, path, 'TYPE', 'нужно имя типа сущности')
  ensure(!scalars.has(name), 'TYPE', path, 'нужен тип сущности')
}

// До выбора проекта известны форма значения и имя типа. Состав структуры
// или допустимые варианты перечисления окончательно проверит NP Script.
function fieldCheck(type, path, depth = 0) {
  ensure(depth <= 96, 'LIMIT', path, 'слишком много уровней типа')
  const optional = type.endsWith('?')
  const base = optional ? type.slice(0, -1) : type
  let check
  if (base === 'Null') {
    ensure(!optional, 'TYPE', path, 'лишний ? в типе Null')
    check = (v, at) => ensure(v === null, 'TYPE', at, 'нужно значение null')
  } else if (scalars.has(base)) {
    check = (v, at) => ensure(typeof v === base.toLowerCase(), 'TYPE', at, 'нужен тип ' + base)
  } else if (base.startsWith('Map<String,') && base.endsWith('>')) {
    const item = fieldCheck(base.slice(11, -1), path, depth + 1)
    check = (v, at) => {
      for (const [k, child] of Object.entries(record(v, at))) item(child, at + '.' + k)
    }
  } else if (/^(List|Set)</.test(base) && base.endsWith('>')) {
    const inner = base.slice(base.indexOf('<') + 1, -1)
    ensure(!base.startsWith('Set<') || !inner.includes('<'), 'TYPE', path, 'для Set нужны простые значения')
    const item = fieldCheck(inner, path, depth + 1)
    check = (v, at) => {
      ensure(Array.isArray(v), 'TYPE', at, 'нужен массив для ' + base)
      v.forEach((value, i) => item(value, at + '[' + i + ']'))
    }
  } else {
    scriptName(base, path, 'TYPE', 'нужно имя структуры или перечисления')
    check = (v, at) => {
      if (typeof v === 'string') scriptName(v, at, 'TYPE', 'нужен вариант перечисления')
      else record(v, at)
    }
  }
  return (value, at) => {
    if (!optional || value !== null) check(value, at)
  }
}

function checkRelation(type, value, path, at) {
  const multiple = /^(List|Set)<([^<>]+)>$/.exec(type)
  if (multiple) {
    entityType(multiple[2], path)
    ensure(Array.isArray(value), 'TYPE', at, 'нужен список ID')
    value.forEach((id, i) => key(id, at + '[' + i + ']'))
  } else {
    entityType(type.replace(/\?$/, ''), path)
    if (value !== null || !type.endsWith('?')) key(value, at)
  }
}

function checkValues(template, section, annotations) {
  const values = record(template[section], 'template.' + section)
  const types = record(template[annotations], 'template.' + annotations)
  for (const [name, value] of Object.entries(values)) {
    const at = 'template.' + section + '.' + name
    const path = 'template.' + annotations + '.' + name
    scriptName(name, at, 'NAME', 'нужно имя поля NP Script')
    ensure(name !== 'id', 'NAME', at, 'id принадлежит экземпляру')
    ensure(Object.hasOwn(types, name), 'MISSING_REF', path, 'укажите тип поля')
    const type = types[name]
    text(type, path, 16384)
    if (section === 'relations') {
      ensure(!Object.hasOwn(template.fields, name), 'DUPLICATE', at, 'имя уже занято полем')
      checkRelation(type, value, path, at)
    } else {
      fieldCheck(type, path)(value, at)
    }
  }
  for (const name of Object.keys(types)) {
    ensure(Object.hasOwn(values, name), 'MISSING_REF', 'template.' + annotations + '.' + name,
      'тип указан для отсутствующего поля')
  }
}

// Одна цель может встречаться в нескольких связях, в том числе в списке
// с повторами. В окне сопоставления её выбирают ровно один раз.
export function externalLinks({ id, relations }) {
  const result = new Map()
  for (const [name, value] of Object.entries(relations)) {
    for (const target of Array.isArray(value) ? value : [value]) {
      if (target === null || target === id) continue
      if (!result.has(target)) result.set(target, new Set())
      result.get(target).add(name)
    }
  }
  return result
}

function checkLinks(template) {
  const expected = externalLinks(template)
  ensure(Array.isArray(template.links), 'SHAPE', 'template.links', 'нужен список внешних ссылок')
  template.links.forEach((link, i) => {
    const at = 'template.links[' + i + ']'
    record(link, at, ['id', 'type', 'fields'])
    key(link.id, at + '.id')
    entityType(link.type, at + '.type')
    const fields = expected.get(link.id)
    ensure(fields, 'MISSING_REF', at + '.id', 'ссылка повторяется или не используется')
    ensure(Array.isArray(link.fields) && link.fields.length === fields.size,
      'SHAPE', at + '.fields', 'перечислите связи с этой целью')
    link.fields.forEach((name, j) => {
      ensure(fields.delete(name), 'MISSING_REF', at + '.fields[' + j + ']', 'проверьте имя связи')
    })
    expected.delete(link.id)
  })
  if (expected.size) {
    const [id] = expected.keys()
    ensure(false, 'MISSING_REF', 'template.links', 'нет описания цели «' + id + '»')
  }
}

export function checkTemplate(template) {
  record(template, 'template', [
    'id', 'type', 'fields', 'relations', 'fieldTypes', 'relationTypes', 'links', 'label', 'portrait', 'icon',
    ...entityAccessKeys,
  ])
  key(template.id, 'template.id')
  entityType(template.type, 'template.type')
  checkValues(template, 'fields', 'fieldTypes')
  checkValues(template, 'relations', 'relationTypes')
  checkLinks(template)
  if (template.label !== undefined) text(template.label, 'template.label')
  checkAccess(template, 'template', true)
  checkIcon(template.icon, 'template.icon')
  if (template.portrait !== undefined) {
    record(template.portrait, 'template.portrait', ['id', 'name', 'mime', 'data'])
    const { id, ...image } = template.portrait
    key(id, 'template.portrait.id')
    checkAssets({ portrait: image }, undefined, 'template')
  }
  return template
}
