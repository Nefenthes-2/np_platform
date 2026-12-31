import { isDeepStrictEqual as same } from 'node:util'
import { compileProject } from '../script.js'
import { fieldMeta } from '../packages/engine/src/fields.js'
import { validateGenerators } from '../packages/project/generators.js'
import { key, record, text } from '../packages/project/src/checks.js'
import { checkJson, digest, limits } from '../packages/project/src/json.js'

const path = 'sessionChanges'
const historyLimit = 256
const labelLimit = 180
const libraryLabel = 'Библиотека генераторов'
const parameterKey = (id, field) => JSON.stringify(['parameter', id, field])
const entityKey = id => JSON.stringify(['entity', id])
const own = (obj, id) => obj != null && Object.hasOwn(obj, id)
const publicField = (build, type, field) => (fieldMeta(build, type, field)?.visibility ?? 'public') === 'public'

function requireThat(condition, message) {
  if (!condition) throw Error(message)
}

function name(value, at = path) {
  text(value, at)
  requireThat(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value), 'Нужно имя в одну строку.')
}

// Сохраняем только подпись операции. Значения полей, содержимое образца,
// рецепты и их секреты не нужны даже после удаления последней правки.
function shortLabel(title) {
  const label = title.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, ' ').trim() || 'Параметр'
  const chars = [...label]
  return chars.length <= labelLimit ? label : chars.slice(0, labelLimit - 1).join('').trimEnd() + '…'
}

function readHistory(build, data) {
  const at = 'sessionHistory'
  checkJson(data, at)
  record(data, at, ['version', 'buildId', 'revision', 'events'])
  const { revision, events } = data
  requireThat(data.version === 1 && data.buildId === build.id, 'Версия истории ведущих или сборка не совпадает.')
  requireThat(Number.isSafeInteger(revision) && revision > 0 && revision < Number.MAX_SAFE_INTEGER &&
    Array.isArray(events) && events.length > 0 && events.length <= historyLimit, 'Некорректная история ведущих.')
  let last = 0
  for (const [index, event] of events.entries()) {
    const where = at + '.events[' + index + ']'
    record(event, where, ['revision', 'kind', 'op', 'author', 'label'])
    requireThat(Number.isSafeInteger(event.revision) && event.revision > last && event.revision <= revision,
      'Нарушена последовательность редакций в истории ведущих.')
    requireThat(['parameter', 'library', 'entity'].includes(event.kind) &&
      ['write', 'remove', 'exclude', 'include'].includes(event.op), 'Неизвестная операция в истории ведущих.')
    name(event.author, where + '.author')
    text(event.label, where + '.label', labelLimit * 2)
    requireThat(shortLabel(event.label) === event.label, 'Некорректная подпись в истории ведущих.')
    last = event.revision
  }
  return { revision, events: structuredClone(events) }
}

function budget(value) {
  checkJson(value, path)
  requireThat(Buffer.byteLength(JSON.stringify(value)) <= limits.fileBytes, 'Превышен размер изменений ведущего.')
}

// Нижний слой не зависит от момента, когда ГМ впервые открыл параметры.
// Даже стартовый обработчик хода мог изменить здоровье, цены или запасы.
function context(build) {
  const { scene, script, ui, generators = [] } = build
  const maps = [scene, ...Object.values(scene.atlas?.boards ?? {})].map(b => b.map).filter(Boolean)
  const pieces = new Set(maps.flatMap(m => m.pieces))
  const terrains = new Set(maps.map(m => m.terrain.id).filter(Boolean))
  const params = new Map((ui?.parameters ?? []).map(p => [parameterKey(p.id, p.field), p]))
  const parameterSources = new Map((build.parameterOrigins ?? []).map(
    ({ id, field, source }) => [parameterKey(id, field), source]))
  const winners = new Map()
  for (const { path, winner } of build.packReport?.entries ?? []) {
    if (!winner) continue
    const entity = path[0] === 'entities' && (path[2] === 'type' ||
      (path[2] === 'fields' && params.has(parameterKey(path[1], path[3]))))
    const fallback = path[0] === 'rules' && path[3] === 'fields' && path[5] === 'default'
    if (entity || fallback) winners.set(JSON.stringify(path), winner)
  }
  let base
  function initial() {
    if (!base) {
      const world = compileProject(script)
      base = { rows: world.save().entities, types: world.schema().types }
    }
    return base
  }
  return { build, scene, script, ui, generators, pieces, terrains, params, winners, parameterSources, initial }
}

function scalar(type, value) {
  if (value === null) return /^(String|Boolean|Number)\?$/.test(type)
  const base = type.replace(/\?$/, '')
  return (base === 'Number' && Number.isFinite(value)) || (base === 'String' && typeof value === 'string') ||
    (base === 'Boolean' && typeof value === 'boolean')
}

function parameter(ctx, id, field) {
  const address = parameterKey(id, field)
  const p = ctx.params.get(address)
  requireThat(p, 'Параметр «' + id + '.' + field + '» не открыт автором.')
  const { rows, types } = ctx.initial()
  const { type, fields } = rows[id]
  const def = types[type].fields[field]
  requireThat(def?.writable && !def.constant && !def.computed && !def.relation &&
    ['Number', 'Boolean', 'String'].includes(def.type) && own(fields, field),
  'Тип параметра «' + id + '.' + field + '» изменился.')
  return { address, type, def, before: fields[field], label: p.label ??
    (ctx.ui.entities?.[id]?.label ?? id) + ' · ' + (fieldMeta(ctx.build, type, field)?.label ?? field) }
}

function accepted(ctx, { user, command, result, away, before }) {
  if (away || user !== 'gm' || command?.kind !== 'set' || result?.ok !== true || result.duplicate) return
  const { actor: id, field, value } = command
  if (!ctx.params.has(parameterKey(id, field))) return
  const view = result.view
  const entry = view?.journal?.at(-1)
  const cmd = entry?.command
  if (view?.role !== 'gm' || view.scene !== ctx.scene.id || entry?.user !== 'gm' || entry.kind !== 'set' ||
      entry.revision !== view.revision || cmd?.kind !== 'set' || cmd.sessionId !== view.sessionId ||
      cmd.revision + 1 !== view.revision || cmd.actor !== id || cmd.field !== field || cmd.value !== value ||
      cmd.expression !== command.expression ||
      ['requestId', 'sessionId', 'revision'].some(k => own(command, k) && command[k] !== cmd[k])) return
  const p = view.parameters?.find(p => p.id === id && p.field === field)
  if (!p || view.entities?.[id]?.type !== ctx.script.entities[id].type) return
  // A relative edit has already been resolved and checked on the host. Export
  // its confirmed result, never the expression or another field in the cascade.
  if (cmd.expression !== undefined) {
    const n = view.entities[id].fields[field]
    return Number.isFinite(n) ? { kind: 'parameter', id, field, value: n } : undefined
  }
  const row = { kind: 'parameter', id, field, value }
  if (typeof value !== 'number') return row
  // Статус меняет видимое число, а реакция может поменять и сам предел.
  // При каскаде без исходного вида доверяем только постоянным границам.
  let bounds = p
  if (before?.role === 'gm' && before.sessionId === cmd.sessionId && before.revision === cmd.revision) {
    bounds = before.parameters?.find(p => p.id === id && p.field === field)
  } else if (entry.receipts?.[0]?.changes?.length > 1) {
    bounds = parameter(ctx, id, field).def
  }
  if (Number.isFinite(bounds?.min)) row.value = Math.max(row.value, bounds.min)
  if (Number.isFinite(bounds?.max)) row.value = Math.min(row.value, bounds.max)
  return row
}

function exportedLibrary(ctx, templates) {
  const generators = [], suggestedIds = [], assetIds = new Set(), warnings = []
  const ids = new Set([...ctx.generators, ...templates].map(t => t.id).filter(Boolean))
  let secrets = false, sources = false
  for (const template of templates) {
    if (ctx.generators.some(t => same(t, template))) continue
    const copy = structuredClone(template)
    for (const item of [...copy.sites, ...copy.entities]) {
      if (own(item, 'secret')) { delete item.secret; secrets = true }
      if (own(item, 'source')) { delete item.source; sources = true }
    }
    if (!copy.id) {
      let id = 'generator_' + digest(copy).slice(0, 16)
      while (ids.has(id)) id += '_'
      ids.add(id)
      copy.id = id
      suggestedIds.push({ name: copy.name, id })
    }
    for (const row of copy.backgrounds) assetIds.add(row.asset)
    for (const row of copy.entities) if (row.portrait) assetIds.add(row.portrait)
    generators.push(copy)
  }
  if (secrets) warnings.push('Секретные заметки генератора остаются в партии.')
  if (sources) warnings.push('Привязки обликов к персонажам сняты. Проверьте значки и портреты.')
  if (suggestedIds.length) warnings.push('Проверьте предложенные ID старых шаблонов перед экспортом.')
  if (ctx.generators.some(t => !templates.some(other => t.id ? t.id === other.id : same(t, other))) ||
      (!generators.length && !same(templates, ctx.generators)))
    warnings.push('Порядок библиотеки и удаление шаблонов не переносятся в пакет.')
  if ([...assetIds].some(id => !own(ctx.build.assets, id)))
    warnings.push('Для экспорта нужны дополнительные изображения из библиотеки стола.')
  return { generators, suggestedIds, assetIds: [...assetIds], warnings }
}

// При выборе живой копии проходим только её цепочку штампов. Изменения
// образца после копирования, реакции, тики и отменённые кисти не участвуют.
function authoredInputs(ctx, id, view) {
  requireThat(view?.role === 'gm' && view.scene === ctx.scene.id && own(view.entities, id),
    'Выберите объект текущей кампании как ведущий.')
  const entity = view.entities[id]
  const onMap = view.worldTools?.coordinates?.pieces.includes(id) ?? ctx.pieces.has(id)
  requireThat(!entity.hidden && (!onMap || entity.position), 'Нужен открытый объект на текущей доске или в запасе.')
  const inputs = new Map()
  let origin = id
  for (let i = view.journal.length - 1; i >= 0; i--) {
    const { user, command: cmd, created, receipts } = view.journal[i]
    if (user !== 'gm') continue
    if (cmd.kind === 'undoBrush') { i--; continue }
    if (cmd.kind === 'stamp' && created.includes(origin)) origin = cmd.source
    if (((cmd.kind === 'set' && cmd.actor === origin) ||
        (cmd.kind === 'batch' && cmd.op === 'set' && cmd.actors.includes(origin))) && !inputs.has(cmd.field)) {
      if (cmd.expression === undefined) inputs.set(cmd.field, cmd.value)
      else {
        // Each member can have a different result. Ignore no-op edits, and
        // never sample subsequent game effects from the current character.
        const change = receipts?.flatMap(r => r.changes ?? []).findLast(c => c.id === origin && c.field === cmd.field)
        if (Number.isFinite(change?.after)) inputs.set(cmd.field, change.after)
      }
    }
  }
  requireThat(own(ctx.script.entities, origin) && ctx.script.entities[origin].type === entity.type,
    'Не найден исходный образец в кампании.')
  return { origin, inputs }
}

function commonSource(ctx, id) {
  return own(ctx.script.entities, id) && !ctx.scene.hidden.includes(id) && !ctx.ui?.entities?.[id]?.ownerField
}

function publicSource(ctx, id) {
  return commonSource(ctx, id) && (ctx.ui?.entities?.[id]?.visibility ?? 'public') === 'public'
}

function shareable(ctx, id) {
  return commonSource(ctx, id) && !ctx.terrains.has(id) && ctx.scene.atlas?.id !== id
}

function safeField(ctx, type, field, def) {
  return def.writable && !def.computed && !def.constant && publicField(ctx.build, type, field) &&
    /^(String|Boolean|Number)\??$/.test(def.type)
}

function coordinate(ctx, type, field) {
  const map = ctx.scene.map
  if (!map || (field !== map.x && field !== map.y)) return false
  const defs = ctx.initial().types[type].fields
  return defs[map.x]?.type === 'Number' && defs[map.y]?.type === 'Number'
}

function privateId(ctx, value, view) {
  return typeof value === 'string' && (view?.entities?.[value]?.hidden ||
    (own(ctx.script.entities, value) && (!shareable(ctx, value) || (view && !publicSource(ctx, value)))))
}

function templateOf(ctx, origin, id, inputs, view) {
  requireThat(shareable(ctx, origin) && (!view || publicSource(ctx, origin)),
    'Скрытый объект, личную вещь или основу карты нельзя сохранить как образец.')
  const base = ctx.initial()
  const row = base.rows[origin], { type } = row
  const fields = {}, relations = {}
  for (const [field, def] of Object.entries(base.types[type].fields)) {
    if (def.relation) {
      // Только обязательная исходная связь на себя или общий объект.
      // Инвентарь, передача вещей и замены целей в партии не копируются.
      if (!def.required) continue
      const target = row.relations?.[field]
      const common = typeof target === 'string' && shareable(ctx, target) &&
        !ctx.pieces.has(target) && !ctx.scene.participants.includes(target) &&
        (!view || (publicSource(ctx, target) && own(view.entities, target) && !view.entities[target].hidden))
      requireThat(publicField(ctx.build, type, field) && (target === origin || common),
        'Для обязательной связи «' + field + '» выберите безопасную привязку в Maker.')
      relations[field] = target === origin ? id : target
      continue
    }
    // При загрузке и переносе не дописываем в сделанный ранее снимок
    // новые необязательные поля из другой редакции.
    if (!view && !def.required && !inputs.has(field)) continue
    if (coordinate(ctx, type, field)) {
      if (def.required) {
        fields[field] = 0
      }
      continue
    }
    const value = inputs.has(field) ? inputs.get(field) : row.fields?.[field]
    if (safeField(ctx, type, field, def) && scalar(def.type, value) && !privateId(ctx, value, view)) {
      fields[field] = value
    } else requireThat(!def.required, 'Обязательное поле «' + field + '» нужно настроить в Maker.')
  }
  return { type, fields, ...(Object.keys(relations).length && { relations }) }
}

function verifyEntity(ctx, row) {
  const { id, origin, template, label } = row
  key(id, path + '.id')
  key(origin, path + '.origin')
  name(label)
  requireThat(!own(ctx.script.entities, id), 'ID образца «' + id + '» уже занят в проекте.')
  record(template, path + '.template', ['type', 'fields', 'relations'])
  const fields = record(template.fields, path + '.template.fields')
  const expected = templateOf(ctx, origin, id, new Map(Object.entries(fields)))
  requireThat(same(expected, template), 'Образец содержит лишнее, закрытое или несовместимое поле либо связь.')
}

// Образцы остаются данными. Даже при проверке совместимости не помещаем
// их в живую сессию и не запускаем старт хода.
function verifyTemplates(ctx, changes) {
  const copies = [...changes.values()].filter(r => r.kind === 'entity')
  if (!copies.length) return
  const entities = { ...ctx.script.entities }
  for (const { id, template } of copies) entities[id] = template
  const rows = compileProject({ ...ctx.script, entities }).save().entities
  for (const { id, template } of copies) {
    for (const [field, value] of Object.entries(template.fields))
      requireThat(same(rows[id].fields[field], value), 'Правила меняют поле образца «' + field + '». Проверьте границы в Maker.')
  }
}

function appearance(ctx, item) {
  const meta = ctx.ui?.entities?.[item.origin]
  const ui = { label: item.label }
  if (meta?.icon) ui.icon = meta.icon
  if (meta?.portrait) ui.portrait = meta.portrait
  return ui
}

function details(ctx, address, item) {
  const { kind, author, excluded, id } = item
  const info = { key: address, kind, author, excluded, assetIds: [], warnings: [] }
  if (kind === 'library') {
    const { assetIds, warnings } = exportedLibrary(ctx, item.templates)
    return { ...info, label: libraryLabel, source: 'campaign', assetIds, warnings,
      before: ctx.generators, after: item.templates }
  }
  const origin = kind === 'parameter' ? id : item.origin
  const fallback = ctx.build.origins?.[origin] ?? 'campaign'
  if (kind === 'parameter') {
    const { field } = item
    const { before, label, type, def } = parameter(ctx, id, field)
    // У слоя координат и у слоя урона может быть один и тот же ID героя.
    const path = own(ctx.script.entities[id].fields, field) ? ['entities', id, 'fields', field]
      : ['rules', 'types', def.declaredIn, 'fields', field, 'default']
    const source = ctx.parameterSources.get(parameterKey(id, field)) ?? ctx.winners.get(JSON.stringify(path)) ?? fallback
    const layer = ctx.build.packReport?.layers.find(row => row.id === source)
    if (layer) info.sourceKind = layer.kind
    if (!publicSource(ctx, id) || !publicField(ctx.build, type, field) || privateId(ctx, item.value) ||
        (typeof item.value === 'string' && own(ctx.script.entities, item.value) && !publicSource(ctx, item.value)))
      info.warnings.push('Параметр «' + label + '» закрыт от части игроков. Проверьте значение перед выдачей.')
    return { ...info, label, id, field, source, before, after: item.value }
  }
  if (!publicTemplate(ctx, item))
    info.warnings.push('Доступ к образцу «' + item.label + '» изменился. Для экспорта выберите другие правки.')
  const { portrait } = appearance(ctx, item)
  if (portrait) info.assetIds.push(portrait)
  if (Object.keys(item.template.fields).some(field => coordinate(ctx, item.template.type, field)))
    info.warnings.push('Образец «' + item.label + '» не размещён. Обязательные координаты заполнены нулями.')
  if (Object.values(item.template.relations ?? {}).some(target => target !== id))
    info.warnings.push('Проверьте обязательные связи образца «' + item.label + '» в целевой кампании.')
  const source = ctx.winners.get(JSON.stringify(['entities', origin, 'type'])) ?? fallback
  return { ...info, id, label: item.label, source, before: null, after: item.template }
}

// A template captured before a visibility change can stay in a private save.
// Recheck the original and the referenced objects before handing out a copy.
function publicTemplate(ctx, item) {
  const links = [...Object.values(item.template.relations ?? {}), ...Object.values(item.template.fields)]
  return publicSource(ctx, item.origin) && links.every(value =>
    typeof value !== 'string' || !own(ctx.script.entities, value) || publicSource(ctx, value))
}

function exportParts(ctx, changes, keys) {
  const selected = keys ?? [...changes.keys()]
  requireThat(Array.isArray(selected) && selected.every(k => changes.has(k)), 'Обновите список изменений для экспорта.')
  const entities = {}, ui = { entities: {} }, assets = new Set(), warnings = []
  let generators = [], suggestedIds = []
  for (const address of new Set(selected)) {
    const row = changes.get(address)
    if (row.excluded) continue
    const { id, kind } = row
    if (kind === 'library') {
      const library = exportedLibrary(ctx, row.templates)
      generators = library.generators
      suggestedIds = library.suggestedIds
      for (const id of library.assetIds) assets.add(id)
      warnings.push(...library.warnings)
      continue
    }
    if (kind === 'parameter') {
      if (!own(entities, id)) entities[id] = { fields: {} }
      entities[id].fields[row.field] = row.value
    } else {
      requireThat(publicTemplate(ctx, row), 'Доступ к образцу «' + row.label + '» изменился. Исключите его из экспорта.')
      entities[id] = row.template
      ui.entities[id] = appearance(ctx, row)
    }
    const info = details(ctx, address, row)
    for (const asset of info.assetIds) assets.add(asset)
    warnings.push(...info.warnings)
  }
  return structuredClone({ entities, ui, generators, assetIds: [...assets], warnings, suggestedIds })
}

const commonKeys = ['kind', 'author', 'excluded']
function checkEntry(ctx, row) {
  record(row, path)
  name(row.author)
  requireThat(typeof row.excluded === 'boolean', 'Проверьте исключение правки из экспорта.')
  if (row.kind === 'parameter') {
    record(row, path, [...commonKeys, 'id', 'field', 'value'])
    key(row.id, path + '.id')
    key(row.field, path + '.field')
    const { def, address, before } = parameter(ctx, row.id, row.field)
    requireThat(scalar(def.type, row.value), 'Неверный тип значения параметра «' + row.field + '».')
    if (def.type === 'Number')
      requireThat((!Number.isFinite(def.min) || row.value >= def.min) &&
        (!Number.isFinite(def.max) || row.value <= def.max), 'Значение вне границ параметра «' + row.field + '».')
    return { address, original: row.value === before }
  }
  if (row.kind === 'library') {
    record(row, path, [...commonKeys, 'templates'])
    // Дополнительные картинки проверяет и хранит библиотека хоста.
    validateGenerators(row.templates, { policy: ctx.build.grid ?? 'square', entities: ctx.script.entities })
    return { address: 'library', original: same(row.templates, ctx.generators) }
  }
  requireThat(row.kind === 'entity', 'Неизвестный вид изменения ведущего.')
  record(row, path, [...commonKeys, 'origin', 'id', 'label', 'template'])
  verifyEntity(ctx, row)
  return { address: entityKey(row.id), original: false }
}

function compatible(previous, ctx, row, accessEdit) {
  if (row.kind === 'library') return
  const id = row.kind === 'parameter' ? row.id : row.origin
  requireThat(own(ctx.script.entities, id) && previous.script.entities[id].type === ctx.script.entities[id].type &&
    previous.ui?.entities?.[id]?.ownerField === ctx.ui?.entities?.[id]?.ownerField,
  'Изменился исходный объект «' + id + '».')
  if (row.kind === 'parameter') {
    const old = parameter(previous, id, row.field)
    const next = parameter(ctx, id, row.field)
    requireThat(old.def.type === next.def.type, 'Изменился тип параметра «' + row.field + '».')
    const visibility = source => source.scene.hidden.includes(id) ? 'gm'
      : fieldMeta(source.build, old.type, row.field)?.visibility ?? 'public'
    requireThat(accessEdit || visibility(previous) === visibility(ctx) || visibility(previous) === 'public' ||
      ['gm','private'].includes(visibility(ctx)),
      'Расширен доступ к параметру «' + row.field + '».')
  }
}

function model(ctx, saved, { previous, revision = 0, events = [], accessEdit = false } = {}) {
  const { build } = ctx
  let changes = new Map()
  if (saved !== undefined) {
    budget(saved)
    record(saved, path, ['version', 'buildId', 'revision', 'changes'])
    requireThat(saved.version === 1 && saved.buildId === (previous ?? ctx).build.id,
      'Версия изменений ведущего или сборка не совпадает.')
    requireThat(Array.isArray(saved.changes) && saved.changes.length &&
      Number.isSafeInteger(saved.revision) && saved.revision >= saved.changes.length,
    'Некорректная редакция изменений ведущего.')
    requireThat(!revision || revision === saved.revision, 'Редакции правок и истории ведущих не совпадают.')
    revision = saved.revision
    const seen = new Set()
    for (const row of structuredClone(saved.changes)) {
      if (previous) compatible(previous, ctx, row, accessEdit)
      const { address, original } = checkEntry(ctx, row)
      requireThat(!seen.has(address), 'Повтор адреса изменения ведущего.')
      seen.add(address)
      if (original && previous) continue
      requireThat(!original, 'Сохранена лишняя правка без изменения значения.')
      changes.set(address, row)
    }
    verifyTemplates(ctx, changes)
  } else if (events.length && events.at(-1).revision === revision) {
    requireThat(events.at(-1).op === 'remove', 'В сохранении отсутствуют правки ведущего.')
  }
  // Новый нижний слой меняет номер редакции, но не создаёт авторской правки.
  if (previous && revision && previous.build.id !== build.id) revision++
  requireThat(Number.isSafeInteger(revision) && revision < Number.MAX_SAFE_INTEGER, 'Превышен номер редакции.')

  function state(rows, number) {
    return { version: 1, buildId: build.id, revision: number, changes: [...rows.values()] }
  }

  function get(address) {
    requireThat(changes.has(address), 'Правка больше не существует. Обновите список.')
    return changes.get(address)
  }

  function commit(address, row, op, author) {
    name(author)
    const current = changes.get(address)
    if (!current && !row) return false
    if (current && row) {
      // Для параметров сравнение то же, что с нижним слоем, включая 0 и −0.
      const unchanged = row.kind === 'parameter'
        ? current.value === row.value && current.excluded === row.excluded
        : same({ ...current, author: row.author }, row)
      if (unchanged) return false
    }
    const next = new Map(changes)
    if (row) next.set(address, row)
    else next.delete(address)
    requireThat(revision + 1 < Number.MAX_SAFE_INTEGER, 'Превышен номер редакции.')
    budget(state(next, revision + 1))
    if (row?.kind === 'entity' && !changes.has(address)) verifyTemplates(ctx, next)
    const item = row ?? current
    const title = item.kind === 'parameter' ? parameter(ctx, item.id, item.field).label
      : item.kind === 'library' ? libraryLabel : item.label
    const event = { revision: revision + 1, kind: item.kind, op, author, label: shortLabel(title) }
    events = [...events, event].slice(-historyLimit)
    changes = next
    revision++
    return true
  }

  function put(input, author) {
    const row = { ...input, author, excluded: false }
    const { address, original } = checkEntry(ctx, row)
    if (original) return commit(address, undefined, 'remove', author)
    row.excluded = changes.get(address)?.excluded ?? false
    return commit(address, row, 'write', author)
  }

  function capture({ id, view, author, label, away = false }) {
    requireThat(!away, 'Для сохранения образца вернитесь к кампании.')
    key(id, path + '.id')
    const { origin, inputs } = authoredInputs(ctx, id, view)
    let target = 'gm_template_' + (revision + 1)
    while (own(ctx.script.entities, target) || changes.has(entityKey(target))) target += '_'
    const template = templateOf(ctx, origin, target, inputs, view)
    const title = label ?? ctx.ui?.entities?.[origin]?.label ?? template.type
    put({ kind: 'entity', id: target, origin, label: title, template }, author)
    return entityKey(target)
  }

  function undo(address) {
    const row = get(address)
    const plan = { key: address, kind: row.kind, revision }
    if (row.kind === 'parameter') {
      const { id, field, value } = row
      plan.expected = value
      plan.command = { kind: 'set', actor: id, field, value: parameter(ctx, id, field).before }
    }
    if (row.kind === 'library') {
      plan.op = 'reset'
      plan.templates = structuredClone(ctx.generators)
    }
    return plan
  }

  function save() {
    return changes.size ? structuredClone(state(changes, revision)) : undefined
  }

  return {
    get revision() { return revision },
    get count() { return changes.size },
    history: () => events.length ? { version: 1, buildId: build.id, revision, events: structuredClone(events) } : undefined,
    // Ветви делят неизменяемые записи до первой собственной операции.
    fork: () => model(ctx, save(), { revision, events }),
    record(event) {
      const row = accepted(ctx, event)
      return row ? put(row, event.author) : false
    },
    library({ templates, author }) {
      checkJson(templates, path + '.templates')
      return put({ kind: 'library', templates: structuredClone(templates) }, author)
    },
    capture,
    templates(view) {
      const origins = new Map()
      for (const entry of view.journal) {
        if (entry.kind !== 'stamp') continue
        const base = origins.get(entry.command.source) ?? entry.command.source
        for (const item of entry.created) origins.set(item, base)
      }
      return Object.values(view.entities).filter(item => {
        const id = origins.get(item.id) ?? item.id
        return !item.hidden && publicSource(ctx, id) && shareable(ctx, id)
      }).map(({ id, label }) => ({ id, label: label ?? id }))
    },
    list: () => structuredClone([...changes].map(([address, row]) => details(ctx, address, row))),
    preview: keys => exportParts(ctx, changes, keys),
    exclude(address, excluded, author = 'Ведущий') {
      requireThat(typeof excluded === 'boolean', 'Укажите, исключать ли правку из экспорта.')
      return commit(address, { ...get(address), excluded }, excluded ? 'exclude' : 'include', author)
    },
    undo,
    remove(address, expectedRevision = revision, author = 'Ведущий') {
      requireThat(expectedRevision === revision, 'Список изменился. Проверьте отмену ещё раз.')
      get(address)
      return commit(address, undefined, 'remove', author)
    },
    save,
    rebase(next, { accessEdit = false } = {}) {
      requireThat(next.projectId && next.projectId === build.projectId, 'Нужна редакция той же кампании.')
      return model(context(next), save(), { previous: ctx, revision, events, accessEdit })
    },
  }
}

// Только процесс хоста. Имена авторов, результаты Engine и выбор активной
// партии передаёт доверенный контроллер. Модель не исполняет команд стола.
export function createSessionChanges(build, saved, history) {
  return model(context(build), saved, history === undefined ? undefined : readHistory(build, history))
}
