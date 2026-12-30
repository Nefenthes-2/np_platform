import { ensure, key, ProjectError, record, reference, text } from './checks.js'
import { checkEntityUI } from './scene.js'

// Validate ordinary values using the same scalar, enum, structure and
// collection semantics as NP Script, without inserting a specimen into play.
function checkValue(world, definition, value, path) {
  try {
    world.validateValue(definition.type, value)
  } catch (error) {
    const suffix = error.path?.startsWith('value') ? error.path.slice(5) : ''
    throw new ProjectError(error.code ?? 'TYPE', path + suffix, error.detail ?? error.message, error)
  }
}

function checkLinks(type, value, path, targets, types) {
  // An external ID is a suggestion for the author. A missing target must
  // be rebound when creating a real object, never synthesized at build time.
  function target(id, required, at) {
    key(id, at)
    const actual = targets.get(id)
    if (!actual) return
    for (let name = actual; name; name = types[name].extends) {
      if (name === required) return
    }
    throw new ProjectError('REF_TYPE', at, 'связь требует ' + required + ', у «' + id + '» тип ' + actual)
  }
  const group = /^(?:Set|List)<([^<>]+)>$/.exec(type)
  if (group) {
    ensure(Array.isArray(value), 'TYPE', path, 'нужен список ссылок ' + type)
    value.forEach((id, i) => target(id, group[1], path + '[' + i + ']'))
  } else if (value !== null || !type.endsWith('?')) {
    ensure(value !== null, 'MISSING_REF', path, 'оставьте связь незаполненной до выбора объекта типа ' + type)
    target(value, type.replace(/\?$/, ''), path)
  }
}

function checkStatuses(entries, path, type) {
  for (const [name, status] of Object.entries(record(entries, path))) {
    const at = path + '.' + name
    const def = reference(type.statuses, name, at)
    record(status, at, ['stacks', 'remaining'])
    const stacks = status.stacks ?? 1
    ensure(Number.isSafeInteger(stacks) && stacks > 0 && stacks <= def.maxStacks,
      'STACKS', at + '.stacks', 'нужно целое число уровней от 1 до ' + def.maxStacks)
    const remaining = status.remaining ?? def.duration
    ensure(remaining === null || (Number.isSafeInteger(remaining) && remaining > 0),
      'STATUS', at + '.remaining', 'нужна положительная целая длительность')
  }
}

// Templates are owned by the campaign. They are never additional world
// rows and therefore cannot receive a turn, an event or a player assignment.
export function checkTemplates(templates, { types, world, assets, entities }) {
  const root = 'campaign.templates'
  ensure(Array.isArray(templates), 'SHAPE', root, 'ожидался список образцов')
  if (!templates.length) return
  const targets = new Map(Object.entries(entities).map(([id, entity]) => [id, entity.type]))
  const ids = new Set()
  const required = new Map()
  // Resolve types first so that forward references and self references work.
  templates.forEach((row, i) => {
    const path = root + '[' + i + ']'
    record(row, path, ['id', 'label', 'entity', 'ui', 'hidden'])
    key(row.id, path + '.id')
    ensure(!ids.has(row.id), 'DUPLICATE', path + '.id', 'повтор ID образца «' + row.id + '»')
    ids.add(row.id)
    text(row.label, path + '.label')
    if (row.hidden !== undefined) {
      ensure(typeof row.hidden === 'boolean', 'INPUT', path + '.hidden', 'ожидается true или false')
    }
    const at = path + '.entity'
    record(row.entity, at, ['type', 'fields', 'relations', 'constants', 'statuses'])
    const type = reference(types, row.entity.type, at + '.type')
    ensure(!type.abstract, 'TYPE', at + '.type', 'для образца нужен конкретный тип')
    if (!required.has(type)) {
      required.set(type, Object.entries(type.fields).filter(([, def]) => def.required && !def.relation))
    }
    targets.set(row.id, row.entity.type)
  })

  templates.forEach(({ entity, ui }, i) => {
    const path = root + '[' + i + ']'
    const type = types[entity.type]
    for (const section of ['fields', 'relations', 'constants']) {
      if (entity[section] === undefined) continue
      const group = path + '.entity.' + section
      for (const [name, value] of Object.entries(record(entity[section], group))) {
        const at = group + '.' + name
        const def = reference(type.fields, name, at)
        const valid = section === 'relations' ? def.relation
          : section === 'constants' ? def.constant : !def.relation && !def.computed
        ensure(valid, 'FIELD', at, 'это поле нельзя задать в ' + section)
        if (def.relation) checkLinks(def.type, value, at, targets, types)
        else checkValue(world, def, value, at)
      }
    }
    for (const [field, def] of required.get(type)) {
      ensure(Object.hasOwn(entity.fields ?? {}, field), 'REQUIRED', path + '.entity.fields.' + field,
        'задайте обязательное поле ' + def.type)
    }
    if (entity.statuses !== undefined) checkStatuses(entity.statuses, path + '.entity.statuses', type)
    if (ui !== undefined) checkEntityUI(ui, path + '.ui', type, types, assets)
  })
}
