import { buildProject } from './build.js'
import { ensure, key, ProjectError, record } from './checks.js'
import { checkJson } from './json.js'
import { validatePack } from './packs.js'

const sections = ['entities', 'types', 'maps', 'modes', 'generators', 'assets']

function boardsOf({ scene, name, maps }) {
  const boards = new Map()
  if (scene.map) {
    // An atlas label is shorter than a project title. Keep the ID unchanged.
    const label = name.trim().slice(0, 120).replace(/[\uD800-\uDBFF]$/, '')
    const board = { label, map: scene.map }
    if (scene.zones !== undefined) board.zones = scene.zones
    boards.set(scene.id, board)
    for (const [id, entry] of Object.entries(scene.atlas?.boards ?? {})) boards.set(id, entry)
  }
  // With the same ID the active board includes the actual binding and zones.
  for (const [id, entry] of Object.entries(maps ?? {})) if (!boards.has(id)) boards.set(id, entry)
  return boards
}

// Both the picker and the exporter read the resolved build. No layer scan,
// generated IDs, file paths or live game state are involved.
function candidates(build) {
  const generators = new Map()
  for (const template of build.generators ?? []) {
    if (template.id !== undefined) generators.set(template.id, template)
  }
  return {
    entities: new Map(Object.entries(build.script.entities)),
    types: new Map(Object.entries(build.script.types ?? {})),
    maps: boardsOf(build),
    modes: new Map(Object.entries(build.scene.modes ?? {})),
    generators,
    assets: new Map(Object.entries(build.assets)),
  }
}

export function packSelection(build) {
  const entries = candidates(build)
  return Object.fromEntries(sections.map(name => [name, [...entries[name].keys()]]))
}

function selectedIds(selection, entries, generators) {
  record(selection, 'selection', sections)
  const chosen = {}
  for (const section of sections) {
    const path = 'selection.' + section
    const list = selection[section] === undefined ? [] : selection[section]
    ensure(Array.isArray(list), 'SHAPE', path, 'нужен список ID')
    const ids = new Set()
    list.forEach((id, i) => {
      const at = path + '[' + i + ']'
      if (section === 'generators' && !entries.generators.has(id) && generators?.some(g => g.id === undefined)) {
        throw new ProjectError('MISSING_REF', at,
          'для генератора нужен стабильный ID. Преобразуйте копию проекта в Maker и выберите шаблон заново')
      }
      key(id, at)
      ensure(!ids.has(id), 'DUPLICATE', at, 'повтор ID «' + id + '»')
      ensure(entries[section].has(id), 'MISSING_REF', at, 'в итоговой сборке нет «' + id + '»')
      ids.add(id)
    })
    chosen[section] = ids
  }
  ensure(sections.some(name => chosen[name].size), 'INPUT', 'selection', 'выберите содержимое пакета')
  return chosen
}

// Preserve definition order even if the author clicked the checkboxes in a
// different order. Dotted names and numeric-looking IDs are literal keys.
function pick(entries, ids) {
  return Object.fromEntries([...entries].filter(([id]) => ids.has(id)))
}

// Field presentation is resolved in build.ui. Panels instead use the nearest
// explicit definition (including []). Actions can also come from grants.
function typeUI({ script, ui }, types, actions) {
  const panels = new Set()
  for (const type of types) {
    let foundPanel = false
    for (let name = type; name; name = script.types[name].extends) {
      const definition = script.types[name]
      if (!foundPanel && Object.hasOwn(ui.panels ?? {}, name)) {
        panels.add(name)
        foundPanel = true
      }
      const groups = [definition.actions, definition.grants]
      for (const status of Object.values(definition.statuses ?? {})) groups.push(status.grants)
      for (const group of groups) for (const action of Object.keys(group ?? {})) actions.add(action)
    }
  }
  for (const name of panels) {
    for (const tab of ui.panels[name]) {
      for (const row of tab.rows) for (const action of row.actions ?? []) actions.add(action)
    }
  }
  return panels
}

function collectUI(build, pack, chosen) {
  const { ui, script } = build
  const entities = new Set(chosen.entities)
  const types = new Set(chosen.types)
  const actions = new Set()
  const assets = chosen.assets

  // Board pieces and spawn sources need their portraits and labels even
  // when their definitions stay external. Their unrelated controls (e.g.
  // cell targeting) must not force a map on the receiving project's scene.
  for (const id of chosen.entities) types.add(script.entities[id].type)
  for (const { map, zones } of Object.values(pack.maps ?? {})) {
    if (map.background !== undefined) assets.add(map.background)
    for (const zone of zones ?? []) if (zone.visual?.texture !== undefined) assets.add(zone.visual.texture)
    for (const id of map.pieces) entities.add(id)
    if (!Array.isArray(map.terrain)) entities.add(map.terrain.id)
  }
  for (const generator of pack.generators ?? []) {
    for (const row of generator.backgrounds) assets.add(row.asset)
    for (const row of generator.entities) {
      if (row.portrait !== undefined) assets.add(row.portrait)
      if (row.source !== undefined) entities.add(row.source)
    }
  }
  for (const mode of Object.values(pack.modes ?? {})) {
    for (const name of mode.actions ?? []) actions.add(name)
    for (const name of mode.movement ?? []) actions.add(name)
    for (const row of mode.after ?? []) actions.add(row.action)
  }
  for (const id of entities) {
    const image = ui.entities[id]?.portrait
    if (image !== undefined) assets.add(image)
  }
  const panels = typeUI(build, types, actions)
  const result = {}
  for (const [name, ids] of Object.entries({ entities, fields: types, actions, panels })) {
    const subset = pick(Object.entries(ui[name] ?? {}), ids)
    if (Object.keys(subset).length) result[name] = subset
  }
  const parameters = ui.parameters?.filter(row => chosen.entities.has(row.id))
  if (parameters?.length) result.parameters = parameters
  if (Object.keys(result).length) pack.ui = result
}

export function makePack(source, options) {
  const { selection, ...header } = record(checkJson(options, 'options'), 'options',
    ['id', 'name', 'version', 'priority', 'conflict_policy', 'selection'])
  let build
  try {
    build = buildProject(source)
  } catch (error) {
    if (error.code === 'TEXT' && /\.generators\[\d+\]\.id$/.test(error.path)) {
      throw new ProjectError('ID', error.path, 'укажите стабильный ID генератора перед переносом', error)
    }
    throw error
  }
  const entries = candidates(build)
  const chosen = selectedIds(selection, entries, build.generators)
  const pack = { format: 2, ...header }
  for (const section of ['entities', 'maps', 'modes']) {
    if (chosen[section].size) pack[section] = pick(entries[section], chosen[section])
  }
  if (chosen.types.size) pack.rules = { types: pick(entries.types, chosen.types) }
  if (chosen.generators.size) pack.generators = build.generators.filter(g => chosen.generators.has(g.id))
  collectUI(build, pack, chosen)
  if (chosen.assets.size) pack.assets = pick(entries.assets, chosen.assets)
  return validatePack(pack)
}
