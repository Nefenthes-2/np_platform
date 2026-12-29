import { createHash } from 'node:crypto'
import { ensure, record, key, ProjectError } from './checks.js'
import { digest } from './json.js'
import { packageOrder, dependencies, ruleSections } from './packs.js'

// Only these dictionaries are open to property-wise edits. All other
// values, including code blocks, matrices and structured field values, are
// indivisible. A key with dots never gets converted to a dotted path.
const fields = { '*': {} }
const rules = {
  priorities: {}, enums: {}, functions: {}, structs: fields,
  types: { '*': {
    fields: { '*': 'definition' }, relations: {}, constants: {},
    statuses: {}, triggers: {}, actions: {}, grants: {},
  } },
}
const shape = {
  rules, entities: { '*': { fields: {}, relations: {}, constants: {} } },
  modes: fields, maps: { '*': { map: { landscape: { legend: {} }, fog: {} } } },
  ui: { actions: fields, entities: fields, panels: {}, fields: { '*': fields } },
  generators: {}, assets: {},
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const address = path => JSON.stringify(path)
const owns = (object, name) => Object.hasOwn(object, name)
const safeAsset = asset => ({ name: asset.name, mime: asset.mime,
  checksum: createHash('sha256').update(Buffer.from(asset.data, 'base64')).digest('hex') })

function changes(part, origin) {
  const values = [], empty = []
  function add(data, layout, path) {
    if (layout === 'definition') {
      // NP Script treats the compact form as a default value.
      if (!isObject(data)) data = { default: data }
      layout = {}
    }
    if (!layout) {
      const shown = path[0] === 'assets' ? safeAsset(data) : data
      values.push({ path, index: address(path), data, shown, value: JSON.stringify(shown) })
      return
    }
    record(data, origin + '.' + path.join('.'))
    const pairs = Object.entries(data)
    if (!pairs.length && path.length) empty.push(path)
    for (const [name, value] of pairs) {
      const next = owns(layout, name) ? layout[name] : layout['*']
      add(value, next, [...path, name])
    }
  }
  for (const section of Object.keys(shape)) {
    if (part[section] === undefined) continue
    let value = part[section]
    if (section === 'generators') {
      const entries = new Map()
      ensure(Array.isArray(value), 'SHAPE', origin + '.generators', 'нужен список генераторов')
      value.forEach((g, i) => {
        const path = origin + '.generators[' + i + ']'
        record(g, path)
        key(g.id, path + '.id')
        ensure(!entries.has(g.id), 'DUPLICATE', path + '.id', 'повторяется ID генератора «' + g.id + '»')
        entries.set(g.id, g)
      })
      value = Object.fromEntries(entries)
    }
    add(value, shape[section], [section])
  }
  return { values, empty }
}

function put(target, path, value, initialize = false) {
  for (let i = 0; i + 1 < path.length; ++i) {
    const k = path[i]
    if (!owns(target, k)) target[k] = {}
    target = target[k]
  }
  const last = path.at(-1)
  if (!initialize || !owns(target, last)) target[last] = value
}

const matches = (entry, other) => entry.value === other.value
const idFor = (reserved, name) => {
  let result = name
  while (reserved.has(result)) result = '$' + result
  return result
}

// Resolve in descending order before writing anything. A suppressed pack
// never becomes a reason to suppress a weaker one. An equal-value proposal
// cannot break an atomic group. Campaign overrides do not compete here.
function decide(packs) {
  const winners = new Map()
  for (let i = packs.length - 1; i >= 0; i--) {
    const { layer, values } = packs[i]
    if (layer.conflict_policy === 'atomic') {
      const conflict = new Set()
      let strongest
      for (const change of values) {
        const higher = winners.get(change.index)
        if (!higher || matches(change, higher.change)) continue
        // A strictly higher priority removes the whole pack for every
        // possible ordering of its peers. Ties inside it cannot decide play.
        if (strongest === undefined || higher.layer.effective > strongest) {
          strongest = higher.layer.effective
          conflict.clear()
          layer.skipped = { path: change.path, winner: higher.layer.id,
            reason: 'Пакет пропущен целиком. Другое значение у «' + higher.layer.id + '».' }
        }
        if (higher.layer.effective === strongest) conflict.add(change.index)
      }
      if (layer.skipped) {
        packs[i].conflict = conflict
        continue
      }
    }
    for (const change of values) {
      if (!winners.has(change.index)) winners.set(change.index, { layer, change })
    }
  }
}

function summary(path, attempts) {
  const chosen = attempts.findLast(a => !a.layer.skipped)
  const packs = attempts.filter(a => a.layer.kind === 'pack')
  const sources = attempts.map(({ layer, change }) => ({
    id: layer.id, value: change.shown, ...(layer.skipped && { skipped: true }),
  }))
  const overlap = packs.length > 1
  const winner = chosen?.layer.id ?? null
  let reason = 'Единственный источник', warning = false
  if (!chosen) reason = 'Все предложения пропущены'
  else if (chosen.layer.kind === 'campaign') reason = 'Поправка кампании'
  else if (chosen.layer.kind === 'rules') reason = 'Исходное значение'
  else if (overlap) {
    const different = packs.filter(a => (!a.layer.skipped || a.loss) && !matches(a.change, chosen.change))
    warning = different.some(a => a.layer.effective === chosen.layer.effective)
    reason = warning ? 'Равный приоритет, подключён позже'
      : different.length ? 'Более высокий приоритет'
      : packs.some(a => a.layer.skipped) ? 'Пересечение с пропущенным пакетом' : 'Значения совпадают'
  } else if (attempts.length > 1) reason = 'Поправка пакета'
  return { path, sources, winner, reason, warning, overlap }
}

// A field on an entity can be inherited. Include the effective type
// default before the explicit contributions in the report without
// materializing an override or entering it in the package competition.
function inheritedSource(data, all, path) {
  if (path[0] !== 'entities' || path[2] !== 'fields' || path.length !== 4) return
  const types = data.rules?.types
  let type = data.entities?.[path[1]]?.type
  const visited = new Set()
  while (types && typeof type === 'string' && owns(types, type) && !visited.has(type)) {
    visited.add(type)
    const key = address(['rules', 'types', type, 'fields', path[3], 'default'])
    const fallback = all.get(key)?.findLast(a => !a.layer.skipped)
    if (fallback) return { id: fallback.layer.id, value: fallback.change.shown }
    type = types[type].extends
  }
}

function combine(layers, report, list) {
  const data = {}, origins = new Map(), applied = new Map(), tracked = new Map(), types = new Map()
  const overrides = [], all = new Map()
  for (const { layer, values, empty, conflict, origin } of layers) {
    if (!layer.skipped) for (const path of empty) put(data, path, {}, true)
    const entities = new Set()
    for (const change of values) {
      const { path, index } = change
      if (!all.has(index)) all.set(index, [])
      const attempts = all.get(index)
      attempts.push({ layer, change, loss: !!conflict?.has(index) })
      if (layer.kind === 'pack') tracked.set(index, attempts)
      if (path[0] === 'entities') {
        const id = path[1]
        if (!layer.skipped) entities.add(id)
        if (path[2] === 'type') {
          const prior = types.get(id)
          if (prior) ensure(prior.type === change.data, 'TYPE', origin + '.entities.' + id + '.type',
            'нельзя сменить тип объекта «' + id + '» с «' + prior.type + '» (' + prior.layer + ') на «' +
            change.data + '» (' + layer.id + ')')
          if (!prior) types.set(id, { type: change.data, layer: layer.id })
        }
      }
      if (layer.skipped) continue
      put(data, path, change.data)
      applied.set(index, { origin, path, layer: layer.id })
    }
    for (const id of entities) {
      if (origins.has(id)) overrides.push({ id, from: origins.get(id), to: origin })
      origins.set(id, origin)
    }
  }
  for (const attempts of tracked.values()) {
    const entry = summary(attempts[0].change.path, attempts)
    if (attempts[0].layer.kind !== 'rules') {
      const fallback = inheritedSource(data, all, entry.path)
      if (fallback) {
        entry.sources.unshift(fallback)
        if (entry.winner === null) {
          entry.winner = fallback.id
          entry.reason = 'Значение поля по умолчанию'
        }
      }
    }
    if (entry.warning) report.warnings++
    if (entry.overlap) report.overlaps++
    report.entries.push(entry)
  }
  // Keep the conflict chain, but point at the skipped supplier before
  // diagnosing missing members of objects it would have provided.
  dependencies(list)
  for (const [id, body] of Object.entries(data.entities ?? {})) {
    ensure(body.type !== undefined, 'MISSING_REF', (origins.get(id) ?? 'entities') + '.entities.' + id,
      'поправка требует существующего объекта. Для нового объекта «' + id + '» укажите тип')
  }
  return { data, origins: Object.fromEntries(origins), overrides, applied }
}

function configureBoards(scene, catalog, bindings) {
  if (bindings === undefined) return
  for (const [id, name] of Object.entries(record(bindings, 'campaign.map_bindings'))) {
    const path = 'campaign.map_bindings.' + id
    key(name, path)
    ensure(owns(catalog, name), 'MISSING_REF', path, 'в каталоге нет карты «' + name + '»')
    const boards = scene.atlas?.boards ?? {}
    const board = scene.id === id ? scene : owns(boards, id) ? boards[id] : undefined
    ensure(isObject(board), 'MISSING_REF', path, 'в сцене нет доски «' + id + '»')
    const { map, zones } = catalog[name]
    board.map = structuredClone(map)
    if (zones !== undefined) board.zones = structuredClone(zones)
  }
}

export function emptyReport() {
  return { buildId: '', layers: [], entries: [], overlaps: 0, warnings: 0, errors: [] }
}

export function reportError(report, error) {
  const { code = 'PROJECT', path = 'source', detail, message } = error
  report.errors.push({ code, path, message: detail ?? message })
  error.report = report
  throw error
}

// Preserve user input separately. Only the resolved copy goes to the ordinary
// project compiler; a failure never writes back into any layer.
export function resolveLayers(source, report) {
  const list = packageOrder(source, report)
  const { entities, name, version, ...rules } = source.rules
  const { scene: original, ...campaign } = source.campaign
  if (campaign.rules !== undefined) record(campaign.rules, 'campaign.rules', ruleSections)
  const scene = structuredClone(record(original, 'campaign.scene'))
  if (scene.modes !== undefined) campaign.modes = scene.modes
  const reserved = new Set(list.map(item => item.id))
  const baseLayer = { kind: 'rules', id: idFor(reserved, 'rules'), name: name ?? 'Правила',
    version: version ?? source.version, checksum: digest([source.rules, source.assets]) }
  const last = { kind: 'campaign', id: idFor(reserved, 'campaign'), name: source.name,
    version: source.version, checksum: digest(source.campaign) }
  report.layers = [baseLayer, ...list, last]
  const packs = list.filter(row => row.enabled).map(layer => {
    const origin = 'packs[' + layer.order + ']'
    return { layer, origin, ...changes(source.packs[layer.order], origin) }
  })
  decide(packs)
  const layers = [
    { layer: baseLayer, origin: 'rules', ...changes({ rules, entities, assets: source.assets }, 'rules') },
    ...packs,
    { layer: last, origin: 'campaign', ...changes(campaign, 'campaign') },
  ]
  const { data, origins, overrides, applied } = combine(layers, report, list)
  const maps = data.maps ?? {}
  configureBoards(scene, maps, source.campaign.map_bindings)
  if (data.modes !== undefined) scene.modes = data.modes
  const script = { ...data.rules, entities: data.entities ?? {} }
  if (name !== undefined) script.name = name
  if (version !== undefined) script.version = version
  const resolved = {
    ...source, packs: [], rules: script, assets: data.assets ?? {},
    campaign: { scene, ui: data.ui ?? {},
      ...(campaign.templates !== undefined && { templates: campaign.templates }),
      ...(data.generators && { generators: Object.values(data.generators) }) },
  }
  return { resolved, origins, overrides, maps, applied }
}

// Match diagnostics from the compiler against literal addresses, including
// names containing dots. Do not guess if two addresses have the same spelling.
export function withOrigin(error, applied) {
  if (!error.path || !applied) return error
  const name = error.path.replace(/^rules\.entities\./u, 'entities.')
    .replace(/^campaign\.scene\.modes\./u, 'modes.').replace(/^campaign\.ui\./u, 'ui.')
  let found, size = 0, children
  for (const row of applied.values()) {
    const path = row.path.join('.')
    // UI validation can reject an unknown action or entity before reaching
    // its properties. Point at their author only when it is unambiguous.
    if (path.startsWith(name + '.')) {
      if (children === undefined) children = row
      else if (children?.origin !== row.origin) children = null
    }
    if (path.length < size || !(name === path || name.startsWith(path + '.') || name.startsWith(path + '['))) continue
    found = path.length === size ? null : row
    size = path.length
  }
  if (found === undefined) found = children
  if (!found?.origin.startsWith('packs[')) return error
  return new ProjectError(error.code ?? 'PROJECT', found.origin + '.' + name,
    '«' + found.layer + '» · ' + (error.detail ?? error.message), error)
}

// Compact editor comparisons are generated from the same semantic addresses.
// Raw resource bytes, game state and the list of declared layers stay outside.
function addressesOf(build) {
  const { entities, name, version, ...rules } = build.script
  const { modes, map, atlas, ...scene } = build.scene
  const generators = build.generators?.map(g => g.id === undefined
    ? { ...g, id: 'generator-' + digest(g).slice(0, 12) } : g)
  const part = { rules, entities, ui: build.ui, maps: build.maps, modes, generators, assets: build.assets }
  const { values } = changes(part, 'project')
  const rows = new Map(values.map(v => [v.index, v]))
  for (const [k, item] of Object.entries({ ...scene, map, atlas, grid: build.grid })) {
    if (item === undefined) continue
    const path = ['scene', k]
    rows.set(address(path), { path, shown: item, value: JSON.stringify(item) })
  }
  return rows
}

export function comparePackBuilds(before, after) {
  const original = addressesOf(before), next = addressesOf(after)
  const edits = []
  for (const index of new Set([...original.keys(), ...next.keys()])) {
    const a = original.get(index), b = next.get(index)
    if (a?.value === b?.value) continue
    edits.push({ path: (b ?? a).path, ...(a && { before: a.shown }), ...(b && { after: b.shown }) })
  }
  return edits
}
