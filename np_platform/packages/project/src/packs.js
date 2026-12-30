import { ensure, key, record, text } from './checks.js'
import { checkJson, digest } from './json.js'
import { checkPackAccess } from './access.js'
import { checkAssets } from './assets.js'
import { checkLayers } from './portals.js'
import { validateGenerators } from '../generators.js'

export const packKeys = ['format', 'id', 'name', 'version', 'priority', 'conflict_policy', 'requires',
  'rules', 'entities', 'ui', 'maps', 'modes', 'generators', 'assets']
export const ruleSections = ['grid', 'types', 'functions', 'priorities', 'enums', 'structs']
const versionError = 'для объединения по свойствам требуется format 2'
const at = index => 'packs[' + index + ']'

function checkPriority(value, path) {
  ensure(Number.isInteger(value) && value >= -2147483648 && value <= 2147483647,
    'PRIORITY', path, 'приоритет должен быть целым числом от −2147483648 до 2147483647')
}

export function header(pack, path) {
  record(pack, path, packKeys)
  ensure(pack.format === 2, 'VERSION', path + '.format', versionError)
  key(pack.id, path + '.id')
  text(pack.version, path + '.version')
  if (pack.name !== undefined) text(pack.name, path + '.name')
  if (pack.priority !== undefined) checkPriority(pack.priority, path + '.priority')
  if (pack.conflict_policy !== undefined) ensure(['fluid', 'atomic'].includes(pack.conflict_policy),
    'POLICY', path + '.conflict_policy', 'выберите fluid или atomic')
  if (pack.requires !== undefined) {
    ensure(Array.isArray(pack.requires), 'SHAPE', path + '.requires', 'нужен список обязательных пакетов')
    const seen = new Set()
    pack.requires.forEach((entry, i) => {
      const field = path + '.requires[' + i + ']'
      record(entry, field, ['id', 'version'])
      key(entry.id, field + '.id')
      if (entry.version !== undefined) text(entry.version, field + '.version')
      ensure(!seen.has(entry.id), 'DUPLICATE', field + '.id', 'зависимость «' + entry.id + '» указана дважды')
      seen.add(entry.id)
    })
  }
}

// A patch can refer to types and objects supplied by another layer. Check its
// vocabulary here, then run NP Script and the normal map checks on the result.
export function validatePack(pack, path = 'pack') {
  checkJson(pack, path)
  header(pack, path)
  if (pack.rules !== undefined) record(pack.rules, path + '.rules', ruleSections)
  if (pack.ui !== undefined) {
    record(pack.ui, path + '.ui', ['actions', 'fields', 'entities', 'panels', 'parameters'])
    checkPackAccess(pack.ui, path + '.ui')
  }
  for (const section of ['entities', 'maps', 'modes']) {
    if (pack[section] === undefined) continue
    for (const [id, body] of Object.entries(record(pack[section], path + '.' + section))) {
      const target = path + '.' + section + '.' + id
      key(id, target)
      if (section === 'entities') {
        record(body, target, ['type', 'fields', 'relations', 'constants', 'statuses'])
        if (body.type !== undefined) key(body.type, target + '.type')
        for (const name of ['fields', 'relations', 'constants']) {
          if (body[name] !== undefined) record(body[name], target + '.' + name)
        }
      } else if (section === 'maps') {
        record(body, target, ['label', 'map', 'zones'])
        if (body.label !== undefined) text(body.label, target + '.label', 120)
        if (body.map !== undefined) record(body.map, target + '.map')
        checkLayers(body.zones, target + '.zones', Array.isArray(body.map?.terrain) ? body.map.terrain : undefined)
      } else record(body, target)
    }
  }
  if (pack.rules) for (const [name, entries] of Object.entries(pack.rules)) {
    if (name === 'grid') {
      ensure(['square', 'hex', 'both'].includes(entries), 'MAP', path + '.rules.grid', 'выберите square, hex или both')
    } else record(entries, path + '.rules.' + name)
  }
  if (pack.generators !== undefined) {
    validateGenerators(pack.generators, {}, path + '.generators')
    pack.generators.forEach((g, i) => key(g.id, path + '.generators[' + i + '].id'))
  }
  if (pack.assets !== undefined) checkAssets(pack.assets, undefined, path + '.assets', pack)
  return pack
}

function settings(value, path, ids, local = false) {
  for (const [id, row] of Object.entries(record(value, path))) {
    const field = path + '.' + id
    ensure(ids.has(id), 'MISSING_REF', field, 'пакет «' + id + '» не подключён')
    record(row, field, local ? ['priority'] : ['enabled', 'priority'])
    if (row.enabled !== undefined) ensure(typeof row.enabled === 'boolean', 'INPUT', field + '.enabled', 'нужно true или false')
    if (row.priority !== undefined && !(local && row.priority === null)) checkPriority(row.priority, field + '.priority')
  }
}

// Session preferences are a separate layer. Never mutate the author's document
// and never activate, suppress or replace an add-on from a player command.
export function configurePacks(source, choices) {
  if (choices === undefined) return source
  ensure(source.pack_format === 2, 'VERSION', 'pack_format', 'сначала преобразуйте копию проекта в Maker')
  const rows = new Map((source.packs ?? []).map(pack => [pack.id, pack]))
  ensure(rows.size === (source.packs ?? []).length, 'DUPLICATE', 'packs', 'повторяется ID пакета')
  record(checkJson(choices, 'choices'), 'choices', ['order', 'settings'])
  const order = choices.order === undefined ? [...rows.keys()] : choices.order
  ensure(Array.isArray(order) && order.length === rows.size && new Set(order).size === rows.size &&
    order.every(id => rows.has(id)), 'ORDER', 'choices.order', 'включите каждый подключённый пакет ровно один раз')
  const result = structuredClone(source.pack_settings ?? {})
  if (choices.settings !== undefined) {
    settings(choices.settings, 'choices.settings', rows, true)
    for (const [id, { priority }] of Object.entries(choices.settings)) {
      if (priority === undefined) continue
      const next = Object.hasOwn(result, id) ? result[id] : {}
      if (priority === null) delete next.priority
      else next.priority = priority
      if (Object.keys(next).length) result[id] = next
      else delete result[id]
    }
  }
  return { ...source, packs: order.map(id => rows.get(id)), pack_settings: result }
}

export function packageOrder(source, report) {
  const values = source.packs ?? []
  const byId = new Map()
  const list = values.map((pack, order) => {
    const target = at(order)
    header(pack, target)
    ensure(!byId.has(pack.id), 'DUPLICATE', target + '.id', 'повторяется ID пакета «' + pack.id + '»')
    const row = { kind: 'pack', id: pack.id, name: pack.name ?? pack.id, version: pack.version,
      order, priority: pack.priority ?? 0, conflict_policy: pack.conflict_policy ?? 'fluid',
      enabled: true, requires: pack.requires ?? [], checksum: digest(pack) }
    report.layers.push(row)
    byId.set(pack.id, row)
    return row
  })
  if (source.pack_settings !== undefined) {
    settings(source.pack_settings, 'pack_settings', byId)
    for (const [id, config] of Object.entries(source.pack_settings)) {
      const item = byId.get(id)
      item.enabled = config.enabled ?? true
      if (config.priority !== undefined) item.override = config.priority
    }
  }
  for (const item of list) item.effective = item.override ?? item.priority
  list.sort((a, b) => a.effective - b.effective || a.order - b.order)
  report.layers = list
  for (const item of list) validatePack(values[item.order], at(item.order))
  dependencies(list)
  return list
}

export function dependencies(list) {
  const active = list.filter(row => row.enabled && !row.skipped)
  const ranks = new Map(active.map((row, i) => [row.id, i]))
  const lookup = new Map(list.map(row => [row.id, row]))
  const edges = new Map()
  for (const item of active) {
    const needs = item.requires.map(({ id, version }, index) => {
      const other = lookup.get(id)
      const path = at(item.order) + '.requires[' + index + ']'
      const names = '«' + item.id + '» требует «' + id + '»'
      ensure(other, 'DEPENDENCY', path, names + '. Подключите пакет')
      ensure(other.enabled, 'DEPENDENCY', path, names + '. Зависимость отключена')
      ensure(!other.skipped, 'DEPENDENCY', path, names + '. Зависимость пропущена целиком из-за конфликта')
      ensure(version === undefined || other.version === version, 'DEPENDENCY', path + '.version',
        names + ' версии ' + version + ', подключена ' + other.version)
      return { id, path, names }
    })
    edges.set(item.id, needs)
  }
  // Iterative graph traversal also handles a very deep dependency chain.
  const closed = new Set(), visiting = new Set()
  for (const start of edges.keys()) {
    if (closed.has(start)) continue
    const stack = [{ id: start, offset: 0 }]
    visiting.add(start)
    while (stack.length) {
      const top = stack.at(-1), next = edges.get(top.id)[top.offset++]
      if (!next) {
        visiting.delete(top.id)
        closed.add(top.id)
        stack.pop()
      } else if (!closed.has(next.id)) {
        ensure(!visiting.has(next.id), 'CYCLE', next.path, 'цикл зависимостей «' + top.id + '» → «' + next.id + '»')
        visiting.add(next.id)
        stack.push({ id: next.id, offset: 0 })
      }
    }
  }
  for (const [id, needs] of edges) for (const dep of needs) {
    ensure(ranks.get(dep.id) < ranks.get(id), 'ORDER', dep.path,
      dep.names + ' раньше себя. Измените порядок или приоритеты')
  }
}

// Conversion is an explicit authoring operation. It retains the original
// order and does not silently choose property semantics for any legacy file.
export function upgradePacks(source) {
  const out = structuredClone(checkJson(source, 'source'))
  const suggestedIds = []
  if (out.pack_format === 2) return { upgraded: out, suggestedIds }
  ensure(out.pack_format === undefined, 'VERSION', 'pack_format', versionError)
  out.pack_format = 2
  out.packs = (out.packs ?? []).map((old, i) => {
    record(old, at(i), ['id', 'name', 'version', 'entities'])
    return { format: 2, ...old }
  })
  const generators = out.campaign.generators ?? []
  const ids = new Set(generators.map(g => g.id))
  for (const g of generators) if (g.id === undefined) {
    const stem = 'generator-' + digest(g).slice(0, 12)
    let id = stem, index = 1
    while (ids.has(id)) id = stem + '-' + ++index
    ids.add(id)
    g.id = id
    suggestedIds.push({ id, name: g.name })
  }
  return { upgraded: out, suggestedIds }
}
