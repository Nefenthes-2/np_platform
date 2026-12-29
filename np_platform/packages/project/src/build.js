import { compileProject } from '../../../script.js'
import { validateGenerators } from '../generators.js'
import { ensure, key, ProjectError, record, text, version } from './checks.js'
import { checkJson, digest } from './json.js'
import { checkedCampaign } from './scene.js'
import { checkAssets } from './assets.js'

const projectKeys = ['format', 'id', 'name', 'version', 'description', 'cover', 'rules', 'packs', 'campaign', 'assets']
const scriptKeys = ['name', 'version', 'priorities', 'enums', 'structs', 'functions', 'types', 'entities']
const ruleKeys = [...scriptKeys, 'grid']

// Черновик может содержать незаконченные формулы и ссылки. Проверяем внешнюю
// структуру, чтобы не принять за проект посторонний файл или результат сессии.
export function checkDraft(source) {
  checkJson(source, 'source')
  record(source, 'source')
  version(source.format, 'format')
  record(source, 'source', projectKeys)
  key(source.id, 'id')
  record(source.rules, 'rules', ruleKeys)
  record(source.campaign, 'campaign', ['entities', 'scene', 'ui', 'generators'])
  if (source.packs !== undefined) {
    ensure(Array.isArray(source.packs), 'SHAPE', 'packs', 'нужен список пакетов по порядку')
    source.packs.forEach((pack, i) => record(pack, 'packs[' + i + ']', ['id', 'name', 'version', 'entities']))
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
  const data = structuredClone(checkDraft(source))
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
  const { scene, ui } = checkedCampaign(campaign, { entities: script.entities, assets, world, types: schema.types, grid })
  const { generators } = campaign
  if (generators !== undefined) {
    validateGenerators(generators, { policy: grid ?? 'square', assets, entities: script.entities })
  }
  // Порядок свойств в правилах определяет, в частности, порядок триггеров с
  // одинаковым приоритетом. Не сортируем его при вычислении метки сборки.
  const inputs = ['np-build', 1, projectId, name, release, description, cover,
    rules, packs, campaign.entities ?? {}, scene, ui, assets]
  // У прежних проектов не должно появиться даже дополнительного null в метке.
  if (generators !== undefined) inputs.push(generators)
  const build = {
    id: digest(inputs), projectId, name, version: release,
    ...(description !== undefined && { description }),
    ...(cover !== undefined && { cover }),
    ...(grid !== undefined && { grid }),
    ...(generators !== undefined && { generators }),
    script, scene, ui, assets, origins, overrides,
  }
  return { source: data, build, schema }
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
