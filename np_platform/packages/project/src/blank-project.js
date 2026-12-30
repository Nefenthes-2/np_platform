import { blankTypeName } from '../blank-type.js'
import { buildProject, inspectProject } from './build.js'
import { ensure, key, record, text } from './checks.js'
import { checkJson, digest, limits } from './json.js'

function basis(input) {
  if (input === undefined) return { script: { name: 'Новые правила', version: '1.0.0', types: {} } }
  if (input && Object.hasOwn(input, 'types')) {
    record(checkJson(input, 'rules'), 'rules')
    record(input.types, 'rules.types')
    if (input.entities !== undefined) record(input.entities, 'rules.entities')
    // A rules file may contain standalone specimens which still need a
    // target. Check those as templates, without starting their old world.
    return { script: structuredClone(input) }
  }
  // Apply the original project exactly once. Reattaching its packages would
  // put their objects and campaign settings back onto the new table.
  const { build, authoredUI } = inspectProject(input)
  return { ...build, ui: authoredUI }
}

function sceneOf(options, rules) {
  const { width = 24, height = 16, grid, map = options.width !== undefined || options.height !== undefined } = options
  ensure(typeof map === 'boolean', 'INPUT', 'options.map', 'ожидается true или false')
  if (grid !== undefined) {
    ensure(grid === 'square' || grid === 'hex', 'MAP', 'options.grid', 'выберите square или hex')
    if (rules.grid !== 'both') rules.grid = grid
  }
  for (const [field, size] of Object.entries({ width, height })) {
    ensure(Number.isSafeInteger(size) && size > 0, 'MAP', 'options.' + field, 'нужно положительное целое число')
  }
  const scene = { id: 'start', mode: 'free', participants: [], hidden: [], turnStart: null, map: null }
  if (!map) return scene
  // Same cell budget as Maker. Reject oversized requests before allocating rows.
  ensure(width * height <= 490000 && (width + 1) * height < limits.nodes, 'LIMIT', 'options.map',
    'слишком большая карта. Уменьшите ширину или высоту')
  scene.map = {
    x: 'x', y: 'y', grid: grid ?? (rules.grid === 'hex' ? 'hex' : 'square'), pieces: [],
    terrain: Array.from({ length: height }, () => Array(width).fill(1)),
  }
  return scene
}

// A campaign may already contain a user template and a live object under
// the same ID. Preserve both, reserving existing names before adding suffixes.
// Only actual relationship values follow the renamed specimen.
function collectTemplates(existing, entities, display, hidden) {
  const ids = new Set(existing.map(row => row.id))
  const reserved = new Set([...ids, ...Object.keys(entities)])
  const renamed = new Map()
  const suffix = new Map()
  for (const id of Object.keys(entities)) {
    if (!ids.has(id)) continue
    const base = id.length > 240 ? 'template' : id
    let i = suffix.get(base) ?? 1
    while (reserved.has(base + '_' + i)) i++
    suffix.set(base, i + 1)
    const next = base + '_' + i
    reserved.add(next)
    renamed.set(id, next)
  }
  const target = id => renamed.get(id) ?? id
  const result = [...existing]
  for (const [id, input] of Object.entries(entities)) {
    const entity = structuredClone(input)
    if (renamed.size && entity?.relations) {
      for (const [name, value] of Object.entries(entity.relations)) {
        entity.relations[name] = Array.isArray(value) ? value.map(target) : target(value)
      }
    }
    const ui = Object.hasOwn(display, id) ? display[id] : undefined
    // The old scene names the original object, even when its new template
    // must use a suffix. Existing templates keep their own placement flags.
    result.push({ id: target(id), label: ui?.label ?? id, entity, ...(ui && { ui }),
      ...(hidden.has(id) && { hidden: true }) })
  }
  return result
}

export function blankProject(input, options = {}) {
  record(checkJson(options, 'options'), 'options', ['id', 'name', 'grid', 'map', 'width', 'height'])
  const { name = 'Новая кампания' } = options
  text(name, 'options.name')
  if (options.id !== undefined) key(options.id, 'options.id')
  const base = basis(input)
  const { entities = {}, ...rules } = base.script
  if (base.grid !== undefined) rules.grid = base.grid
  if (!Object.keys(rules.types).length) rules.types[blankTypeName(rules)] = { fields: {} }
  const scene = sceneOf(options, rules)
  const { entities: display = {}, fields = {}, actions = {}, panels } = base.ui ?? {}
  const templates = collectTemplates(base.templates ?? [], entities, display, new Set(base.scene?.hidden))
  const ui = { entities: {}, fields, actions, ...(panels !== undefined && { panels }) }
  const portraits = new Set(templates.map(row => row.ui?.portrait))
  const assets = Object.fromEntries(Object.entries(base.assets ?? {}).filter(([id]) => portraits.has(id)))
  const id = options.id ?? 'blank-' + digest([name, rules, scene, templates, ui, assets]).slice(0, 24)
  const next = {
    format: 1, ...(base.packManifest && { pack_format: 2 }), id, name, version: '1.0.0',
    rules, packs: [], campaign: { entities: {}, scene, ui, templates }, assets,
  }
  buildProject(next)
  return next
}
