import { ensure, key, ProjectError } from './checks.js'

// The normal compiler checks the winning definitions together. A value that
// loses today can become active by changing the order, so check the other
// inputs against the same schema without running further builds or actions.
export function checkPackInputs({ source, report, applied }, data, world, schema) {
  const { entities } = data.rules
  const types = schema.types
  const has = (table, name) => !!table && Object.hasOwn(table, name)
  const each = table => Object.entries(table ?? {})
  for (const layer of report.layers) {
    if (layer.kind !== 'pack' || !layer.enabled) continue
    const pack = source.packs[layer.order]
    const root = 'packs[' + layer.order + ']'
    const lost = path => layer.skipped || applied.get(JSON.stringify(path))?.layer !== layer.id
    const localType = name => has(pack.rules?.types, name)
    const sourceType = id => entities[id]?.type ?? pack.entities?.[id]?.type
    function fieldOf(type, field, section, path) {
      const visited = new Set()
      const group = section === 'relations' ? section : 'fields'
      for (let name = type; name && !visited.has(name); name = types[name]?.extends ?? pack.rules?.types?.[name]?.extends) {
        visited.add(name)
        const def = types[name]?.fields[field]
        if (def) {
          const writable = section === 'relations' ? def.relation
            : section === 'constants' ? def.constant : !def.relation && !def.computed
          if (writable) return def
          break
        }
        // A skipped extension can define its own field, including on an
        // ancestor. Compile that new declaration only when it is selected.
        if (layer.skipped && has(pack.rules?.types?.[name]?.[group], field)) return
      }
      throw new ProjectError('FIELD', path, '«' + layer.id + '» · у типа «' + type + '» нет такого входного поля')
    }
    function link(table, local, id, path) {
      key(id, path)
      ensure(has(table, id) || has(local, id), 'MISSING_REF', path, '«' + layer.id + '» · не найдено «' + id + '»')
    }
    function asset(id, path) {
      if (id !== undefined) link(data.assets, pack.assets, id, path)
    }
    function valueOf(type, value, path) {
      try {
        world.validateValue(type, value)
      } catch (error) {
        const suffix = error.path?.startsWith('value') ? error.path.slice(5) : ''
        throw new ProjectError(error.code ?? 'TYPE', path + suffix,
          '«' + layer.id + '» · ' + (error.detail ?? error.message), error)
      }
    }
    function relation(type, value, path) {
      // A reference can point to another member of the same excluded pack.
      // Such a member must not be inserted into the running world to check it.
      if (value === null && type.endsWith('?')) return
      const group = /^(List|Set)<(.+)>$/.exec(type)
      if (group) {
        ensure(Array.isArray(value), 'TYPE', path, 'ожидался список ссылок ' + type)
        value.forEach((v, i) => relation(group[2], v, path + '[' + i + ']'))
        return
      }
      if (typeof value !== 'string' || has(entities, value)) return valueOf(type, value, path)
      link(entities, pack.entities, value, path)
      const target = type.replace(/\?$/, '')
      const seen = new Set()
      let current = sourceType(value)
      while (current && !seen.has(current)) {
        if (current === target) return
        seen.add(current)
        current = types[current]?.extends ?? pack.rules?.types?.[current]?.extends
      }
      throw new ProjectError('REF_TYPE', path, '«' + layer.id + '» · нужна ссылка на ' + target)
    }

    for (const [id, body] of each(pack.entities)) {
      const type = sourceType(id)
      const path = root + '.entities.' + id
      ensure(type, 'MISSING_REF', path, 'поправка требует существующего объекта «' + id + '»')
      ensure(has(types, type) || localType(type), 'TYPE', path + '.type', 'не найден тип «' + type + '»')
      for (const section of ['fields', 'constants', 'relations']) {
        for (const [field, value] of each(body[section])) {
          if (!lost(['entities', id, section, field])) continue
          const at = path + '.' + section + '.' + field
          const def = fieldOf(type, field, section, at)
          if (!def) continue
          if (def.relation) relation(def.type, value, at)
          else valueOf(def.type, value, at)
        }
      }
    }
    for (const [name, type] of each(pack.rules?.types)) {
      for (const [field, spec] of each(type.fields)) {
        const explicit = typeof spec === 'object' && spec !== null
        const value = explicit ? spec.default : spec
        const path = ['rules', 'types', name, 'fields', field, 'default']
        const def = types[name]?.fields[field]
        if (value !== undefined && def && lost(path))
          valueOf(def.type, value, root + '.' + path.slice(0, explicit ? 6 : 5).join('.'))
      }
    }
    for (const [id, meta] of each(pack.ui?.entities)) {
      const path = root + '.ui.entities.' + id
      link(entities, pack.entities, id, path)
      asset(meta.portrait, path + '.portrait')
    }
    for (const [id, board] of each(pack.maps)) {
      const path = root + '.maps.' + id
      asset(board.map?.background, path + '.map.background')
      board.zones?.forEach((zone, i) => asset(zone?.visual?.texture, path + '.zones[' + i + '].visual.texture'))
    }
    pack.generators?.forEach((template, i) => {
      const at = root + '.generators[' + i + ']'
      template.backgrounds.forEach((b, j) => asset(b.asset, at + '.backgrounds[' + j + '].asset'))
      template.entities.forEach((row, j) => {
        const path = at + '.entities[' + j + ']'
        asset(row.portrait, path + '.portrait')
        if (row.source !== undefined) link(entities, pack.entities, row.source, path + '.source')
      })
    })
  }
}
