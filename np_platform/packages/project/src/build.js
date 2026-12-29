import { compileProject } from '../../../script.js'
import { validateGenerators } from '../generators.js'
import { ensure, key, ProjectError, record, text, version } from './checks.js'
import { checkJson, digest } from './json.js'
import { checkPackInputs } from './pack-inputs.js'
import { checkedCampaign } from './scene.js'
import { checkTemplates } from './template-catalog.js'
import { checkAssets } from './assets.js'
import { packKeys, ruleSections, configurePacks } from './packs.js'
import { emptyReport, resolveLayers, reportError, withOrigin } from './overlays.js'

const projectKeys = ['format', 'id', 'name', 'version', 'description', 'cover', 'rules', 'packs', 'campaign', 'assets']
const scriptKeys = ['name', 'version', 'priorities', 'enums', 'structs', 'functions', 'types', 'entities']
const ruleKeys = [...scriptKeys, 'grid']

// Черновик может содержать незаконченные формулы и ссылки. Проверяем внешнюю
// структуру, чтобы не принять за проект посторонний файл или результат сессии.
export function checkDraft(source) {
  checkJson(source, 'source')
  record(source, 'source')
  version(source.format, 'format')
  const modern = source.pack_format === 2
  ensure(source.pack_format === undefined || modern, 'VERSION', 'pack_format', 'допускается версия пакетов 2')
  record(source, 'source', modern ? [...projectKeys, 'pack_format', 'pack_settings'] : projectKeys)
  key(source.id, 'id')
  record(source.rules, 'rules', ruleKeys)
  const campaignKeys = ['entities', 'scene', 'ui', 'generators', 'templates']
  record(source.campaign, 'campaign', modern ? [...campaignKeys, 'rules', 'maps', 'map_bindings'] : campaignKeys)
  if (modern && source.campaign.rules !== undefined) record(source.campaign.rules, 'campaign.rules', ruleSections)
  if (source.pack_settings !== undefined) record(source.pack_settings, 'pack_settings')
  if (source.packs !== undefined) {
    ensure(Array.isArray(source.packs), 'SHAPE', 'packs', 'нужен список пакетов по порядку')
    source.packs.forEach((pack, i) => {
      const field = 'packs[' + i + ']'
      record(pack, field, modern ? packKeys : ['id', 'name', 'version', 'entities'])
      if (modern) ensure(pack.format === 2, 'VERSION', field + '.format', 'нельзя смешивать прежние и новые пакеты')
    })
  }
  if (source.assets !== undefined) record(source.assets, 'assets')
  return source
}

function compose({ rules, packs = [], campaign }) {
  const values = new Map(), owners = new Map(), overrides = []
  function apply(entries = {}, layer) {
    const path = layer + '.entities'
    for (const [id, data] of Object.entries(record(entries, path))) {
      const at = path + '.' + id
      key(id, at)
      record(data, at, ['type', 'fields', 'relations', 'constants', 'statuses'])
      key(data.type, at + '.type')
      if (owners.has(id)) overrides.push({ id, from: owners.get(id), to: layer })
      values.set(id, data)
      owners.set(id, layer)
    }
  }
  apply(rules.entities, 'rules')
  const seen = new Set()
  packs.forEach((pack, i) => {
    const at = 'packs[' + i + ']'
    key(pack.id, at + '.id')
    ensure(!seen.has(pack.id), 'DUPLICATE', at + '.id', 'пакет «' + pack.id + '» уже подключён')
    seen.add(pack.id)
    text(pack.version, at + '.version')
    if (pack.name !== undefined) text(pack.name, at + '.name')
    apply(pack.entities, at)
  })
  apply(campaign.entities, 'campaign')
  const script = { ...rules, entities: Object.fromEntries(values) }
  return { script, origins: Object.fromEntries(owners), overrides }
}

function atSource(path, origins) {
  if (!path || path === '$') return 'rules'
  if (path.startsWith('entities.')) {
    // ID разрешено содержать точку.
    let match = ''
    for (const id of Object.keys(origins)) {
      if (id.length > match.length && (path === 'entities.' + id || path.startsWith('entities.' + id + '.'))) {
        match = id
      }
    }
    if (match) return origins[match] + '.' + path
  }
  return 'rules.' + path
}

export function buildProject(source) {
  return inspectProject(source).build
}

// Библиотеке сущностей нужны исходные слои и типы после наследования.
// Не публикуем их в сборке и не компилируем одни и те же правила дважды.
export function inspectProject(source) {
  // Read the marker without invoking a getter before checkJson has run.
  if (source === null || typeof source !== 'object' || !Object.hasOwn(source, 'pack_format'))
    return compile(structuredClone(checkDraft(source)))
  const report = emptyReport()
  let composition
  try {
    const data = structuredClone(checkDraft(source))
    if (data.assets !== undefined) checkAssets(data.assets, undefined, 'assets', data)
    composition = resolveLayers(data, report)
    const { resolved, origins, overrides, maps } = composition
    const { build, schema } = compile(resolved, maps, { source: data, report, applied: composition.applied })
    // An entity can come from the campaign while its exposed parameters
    // inherit defaults from several other layers. Keep only the selected IDs.
    if (build.ui.parameters?.length) {
      build.parameterOrigins = build.ui.parameters.map(({ id, field }) => {
        const { type } = build.script.entities[id]
        const base = schema.types[type].fields[field].declaredIn
        const direct = ['entities', id, 'fields', field]
        const inherited = ['rules', 'types', base, 'fields', field, 'default']
        const origin = composition.applied.get(JSON.stringify(direct)) ?? composition.applied.get(JSON.stringify(inherited))
        return { id, field, source: origin?.layer ?? report.layers[0].id }
      })
    }
    // Keep source checksums even for disabled and skipped layers. An edit that
    // happened to lose today's conflict must not silently change a saved build.
    const manifest = report.layers.filter(layer => layer.kind === 'pack')
      .map(({ id, version, checksum, order, enabled, effective, conflict_policy, skipped }) =>
        ({ id, version, checksum, order, enabled, effective, conflict_policy, skipped: !!skipped }))
    report.buildId = digest(['np-build', 2, build.id, report.layers[0].checksum, manifest, report.layers.at(-1).checksum])
    Object.assign(build, { id: report.buildId, origins, overrides, maps, packReport: report, packManifest: manifest })
    return { source: data, build, schema, authoredUI: resolved.campaign.ui }
  } catch (error) {
    return reportError(report, withOrigin(error, composition?.applied))
  }
}

export function buildForParty(source, choices) {
  return buildProject(choices === undefined ? source : configurePacks(checkDraft(source), choices))
}

function compile(data, maps, layers) {
  const { id: projectId, name, version: release, description, cover, rules, packs = [], campaign, assets = {} } = data
  text(name, 'name')
  text(release, 'version')
  if (rules.name !== undefined) text(rules.name, 'rules.name')
  if (rules.version !== undefined) text(rules.version, 'rules.version')
  // Политику сетки хранит проект. NP Script получает только собственные ключи.
  const { grid, ...scriptRules } = rules
  if (grid !== undefined) {
    ensure(['square', 'hex', 'both'].includes(grid), 'MAP', 'rules.grid', 'выберите square, hex или both')
  }
  if (description !== undefined) {
    ensure(typeof description === 'string' && description.length <= 16384, 'TEXT', 'description',
      'описание должно быть строкой до 16384 символов')
  }
  checkAssets(assets, cover, 'assets', data)
  const { script, origins, overrides } = compose({ rules: scriptRules, packs, campaign })
  let world, schema
  try {
    world = compileProject(script)
    schema = world.schema()
  } catch (error) {
    throw new ProjectError(error.code ?? 'SCRIPT', atSource(error.path, origins),
      error.detail ?? error.message, error)
  }
  const context = { entities: script.entities, assets, world, types: schema.types, grid, maps }
  const { scene, ui } = checkedCampaign(campaign, context)
  if (layers) checkPackInputs(layers, data, world, schema)
  const { generators, templates } = campaign
  if (templates !== undefined) checkTemplates(templates, context)
  if (generators !== undefined) {
    validateGenerators(generators, { policy: grid ?? 'square', assets, entities: script.entities })
  }
  // Порядок свойств в правилах определяет, в частности, порядок триггеров с
  // одинаковым приоритетом. Не сортируем его при вычислении метки сборки.
  const inputs = ['np-build', 1, projectId, name, release, description, cover,
    rules, packs, campaign.entities ?? {}, scene, ui, assets]
  // У прежних проектов не должно появиться даже дополнительного null в метке.
  if (generators !== undefined) inputs.push(generators)
  if (templates !== undefined) inputs.push(['templates', templates])
  const build = {
    id: digest(inputs), projectId, name, version: release,
    ...(description !== undefined && { description }),
    ...(cover !== undefined && { cover }),
    ...(grid !== undefined && { grid }),
    ...(generators !== undefined && { generators }),
    ...(templates !== undefined && { templates }),
    script, scene, ui, assets, origins, overrides,
  }
  // Keep the author's overrides separate from expanded inherited fields.
  // A new campaign must still inherit later edits to its parent types.
  return { source: data, build, schema, authoredUI: campaign.ui }
}

export function fromScript(script) {
  checkJson(script, 'rules')
  record(script, 'rules', scriptKeys)
  record(script.types, 'rules.types')
  const name = script.name ?? 'Новая кампания'
  text(name, 'rules.name')
  const id = name.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'project'
  const participants = Object.keys(record(script.entities === undefined ? {} : script.entities, 'rules.entities'))
  return {
    format: 1, id, name, version: script.version ?? '1.0.0', rules: structuredClone(script), packs: [],
    campaign: {
      entities: {},
      scene: { id: 'start', mode: 'free', participants, turnStart: null, hidden: [], map: null },
      ui: {},
    },
    assets: {},
  }
}
