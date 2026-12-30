// The save owns only a small overlay, never another project, scripts from
// the renderer, portraits, a second copy of the map, or an executable patch.
import { buildProject } from '../packages/project/index.js'
import { ensure, record, text, key, scriptName } from '../packages/project/src/checks.js'
import { digest, checkJson } from '../packages/project/src/json.js'
import { configurePacks } from '../packages/project/src/packs.js'
import { resolveLayers, emptyReport } from '../packages/project/src/overlays.js'
import { describeProject } from '../script.js'
import { applyAccess } from './workshop-access.js'
import { applyFormula } from './workshop-formulas.js'

const has = Object.hasOwn
const requireValue = (ok, message) => ensure(ok, 'WORKSHOP', 'workshop', message)

export function emptyLayer() {
  return { version: 1, objects: [], types: [], labels: [], formulas: [], templates: [] }
}

export function simpleBlank(name, definition) {
  return !!definition && /^NPBlank(?:_[\p{L}\p{N}_]+)?$/u.test(name) && !definition.extends && !definition.grantTo &&
    [definition.actions, definition.statuses, definition.triggers, definition.grants].every(group => !Object.keys(group).length) &&
    Object.values(definition.fields).every(f => ['Number', 'Boolean', 'String'].includes(f.type) &&
      f.writable && !f.computed && !f.constant && !f.relation)
}

export function firstMap({ width, height, grid }, policy = 'square') {
  requireValue(Number.isInteger(width) && width >= 2 && width <= 128 &&
    Number.isInteger(height) && height >= 2 && height <= 96, 'Выберите ширину 2–128 и высоту 2–96.')
  requireValue(['square','hex'].includes(grid) && (policy === 'both' || grid === policy),
    'Выберите сетку, разрешённую правилами.')
  return { x: 'x', y: 'y', grid, pieces: [], terrain: Array.from({ length: height }, () => Array(width).fill(1)) }
}

function unpack(work) {
  const shape = ['version','objects','types','labels','formulas','templates','map','access']
  record(checkJson(work, 'workshop'), 'workshop', shape)
  requireValue(work.version === 1, 'Нужна поддерживаемая версия правок мастерской.')
  for (const kind of ['objects','types','labels','formulas','templates']) {
    const list = work[kind]
    requireValue(Array.isArray(list), 'Нужен список «' + kind + '».')
    const ids = new Set()
    for (const row of list) {
      key(row?.id, 'workshop.' + kind)
      requireValue(!ids.has(row.id), 'Одинаковые записи мастерской в «' + kind + '».')
      ids.add(row.id)
    }
  }
  if (work.map !== undefined) record(work.map, 'workshop.map', ['grid','width','height'])
}

function addTypes(script, work) {
  for (const row of work.types) {
    record(row, 'workshop.types', ['id','fields'])
    scriptName(row.id, 'workshop.types', 'TYPE', 'Проверьте имя заготовки.')
    requireValue(/^NPBlank(?:_[\p{L}\p{N}_]+)?$/u.test(row.id) &&
      ![script.types, script.structs, script.enums].some(entries => has(entries ?? {}, row.id)),
    'Правила уже используют тип «' + row.id + '».')
    const fields = {}
    for (const [name, type] of Object.entries(record(row.fields, 'workshop.fields'))) {
      scriptName(name, 'workshop.fields', 'FIELD', 'Введите имя поля из букв, цифр и подчёркиваний.')
      requireValue(['Number','Boolean','String'].includes(type), 'Нужен текст, число или флажок.')
      fields[name] = { type }
    }
    script.types[row.id] = { fields }
  }
}

function sceneOf(source, choices) {
  const document = structuredClone(configurePacks(source, choices))
  if (source.pack_format === 2) return resolveLayers(document, emptyReport()).resolved.campaign
  return document.campaign
}

function putMembers(campaign, script, stock, work) {
  const scene = campaign.scene
  if (work.map !== undefined) {
    requireValue(!scene.map && !scene.atlas, 'У этой кампании уже есть карта.')
    scene.map = firstMap(work.map, stock.grid)
  }
  const ui = (campaign.ui ??= {})
  const names = (ui.entities ??= {})
  const participants = (scene.participants ??= [...stock.scene.participants])
  const hidden = (scene.hidden ??= [...stock.scene.hidden])
  let types
  for (const row of work.objects) {
    const { id, entity, ui: display, board, participant, concealed, replaces } = row
    record(row, 'workshop.objects', ['id','entity','ui','board','participant','concealed','replaces'])
    requireValue(typeof participant === 'boolean' && typeof concealed === 'boolean', 'Проверьте доступ добавленного объекта.')
    if (replaces !== undefined) {
      const current = stock.script.entities[id]
      types ??= describeProject(stock.script).types
      requireValue(has(stock.script.entities, id) && current.type === replaces && simpleBlank(replaces, types[replaces]),
        'В исходной кампании больше нет заготовки «' + id + '».')
    } else {
      requireValue(!has(stock.script.entities, id) && /^empty_(0|[1-9]\d*)$/.test(id),
        'Идентификатор «' + id + '» уже занят или не подходит для нового объекта.')
    }
    script.entities[id] = structuredClone(entity)
    names[id] = structuredClone(display)
    if (participant && !participants.includes(id)) {
      participants.push(id)
      // Modes with explicitly selected parties remain an author's choice.
    }
    if (concealed && !hidden.includes(id)) hidden.push(id)
    if (board !== undefined) {
      const main = scene.atlas?.home ?? null
      const map = board === main ? scene.map : has(scene.atlas?.boards ?? {}, board) ? scene.atlas.boards[board].map : null
      requireValue(map && (board === null || typeof board === 'string'), 'В партии нет выбранной доски.')
      if (!map.pieces.includes(id)) map.pieces.push(id)
    }
  }
  for (const row of work.labels) {
    record(row, 'workshop.labels', ['id','label'])
    requireValue(has(script.entities, row.id), 'Объект для переименования больше не существует.')
    text(row.label, 'workshop.labels')
    names[row.id] = { ...names[row.id], label: row.label }
  }
}

// A second edit replaces the expression in its original slot. An earlier slot
// can therefore depend on a later edit that removes a dependency from stock.
// Retry only cycles, on the validated copy, without reordering the saved layer.
function applyFormulas(script, pending) {
  while (pending.length) {
    const deferred = []
    let cycle
    for (const formula of pending) {
      try {
        script = applyFormula(script, formula)
      } catch (error) {
        if (error.code !== 'CYCLE') throw error
        cycle ??= error
        deferred.push(formula)
      }
    }
    if (deferred.length === pending.length) throw cycle
    pending = deferred
  }
  return script
}

// Recompile only the effective authoring data. The original source, report,
// priorities and media stay bound to the exact stock build in the outer save.
export function workshopBuild(stock, source, choices, layer) {
  if (layer === undefined) return stock
  unpack(layer)
  const campaign = sceneOf(source, choices)
  let script = structuredClone(stock.script)
  addTypes(script, layer)
  putMembers(campaign, script, stock, layer)
  applyAccess(campaign.ui, layer.access)
  // An empty ruleset can retain click-to-target hints before its first board.
  // Until then use its numeric arguments just like an ordinary unmapped game.
  // Rebuilding from stock restores every hint once the GM adds the board.
  if (!stock.scene.participants.length && !campaign.scene.map && campaign.scene.participants?.length) {
    for (const action of Object.values(campaign.ui.actions ?? {})) {
      if (action.input?.kind === 'cell') {
        delete action.input
        delete action.hint
      }
    }
  }
  script = applyFormulas(script, layer.formulas)
  if (stock.grid !== undefined) script.grid = stock.grid
  delete campaign.entities
  if (layer.templates.length) campaign.templates = [...(stock.templates ?? []), ...structuredClone(layer.templates)]
  const project = {
    format: 1, id: stock.projectId, name: stock.name, version: stock.version, rules: script, campaign,
    ...(stock.description !== undefined && { description: stock.description }),
    ...(stock.cover !== undefined && { cover: stock.cover }), assets: stock.assets,
  }
  const build = buildProject(project)
  // Separate an edited session from an ordinary project with the same
  // flattened data. Include unused pack layers when resolving the stock ID.
  build.id = digest(['workshop', 1, stock.id, build.id])
  build.origins = { ...stock.origins, ...Object.fromEntries(layer.objects.map(row => [row.id, 'workshop'])) }
  for (const prop of ['maps','overrides','packManifest','packReport','parameterOrigins']) {
    if (stock[prop] !== undefined) build[prop] = stock[prop]
  }
  return build
}

export function applySavedWorkshop(stock, source, choices, saved) {
  if (saved === undefined) return { build: stock, stock }
  record(saved, 'workshop', ['layer', 'stockId', 'buildId'])
  requireValue(saved.stockId === stock.id && saved.layer, 'Мастерская сохранена с другой сборкой.')
  const layer = structuredClone(saved.layer)
  const build = workshopBuild(stock, source, choices, layer)
  requireValue(build.id === saved.buildId, 'Состав мастерской повреждён или изменился.')
  return { build, stock, workshop: layer }
}
