// Authoring operations. The active document always contains the original layers.
// Never write inspected (computed) values back to the source.
// The manifest is returned by Project only for a valid format-2 composition.
// Keep it out of the draft, its JSON and the data sent back over IPC.
const manifests = new WeakMap()
export function bindPackManifest(source, manifest) {
  if (source.pack_format !== 2 || !Array.isArray(source.packs)) return
  if (Array.isArray(manifest)) manifests.set(source.packs, manifest)
  else manifests.delete(source.packs)
}

// Clone the small JSON containers while reusing immutable strings. Repeated
// structuredClone of a 24 MiB gallery would otherwise bloat the undo history.
export function copy(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const result = value.map(copy)
    if (manifests.has(value)) manifests.set(result, manifests.get(value))
    return result
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copy(v)]))
}
export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
export const own = (obj, key) => obj != null && Object.hasOwn(obj, key)
export const get = (obj, key) => own(obj, key) ? obj[key] : undefined
export const entries = obj => Object.entries(record(obj) ? obj : {})
export const names = obj => Object.keys(record(obj) ? obj : {})
export const list = value => Array.isArray(value) ? value : []
export function same(left, right) {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  if (Array.isArray(left)) return left.length === right.length && left.every((v, i) => same(v, right[i]))
  const keys = Object.keys(left), other = Object.keys(right)
  return keys.length === other.length &&
    keys.every((key, index) => key === other[index] && same(left[key], right[key]))
}

// Mutations run on a private copy. Before keeping a snapshot, share identical
// branches with the preceding immutable version. A single cell edit in a world
// of 33 maps should retain only one new terrain row. Object order is semantic
// in NP Script, so a reordered dictionary must remain a distinct version.
function shareUnchanged(before, after) {
  if (before === after || !before || !after || typeof before !== 'object' || typeof after !== 'object') return after
  const array = Array.isArray(after)
  if (array !== Array.isArray(before)) return after
  const keys = array ? null : Object.keys(after)
  const oldKeys = array ? null : Object.keys(before)
  const length = array ? after.length : keys.length
  let identical = length === (array ? before.length : oldKeys.length)
  let result = after
  for (let i = 0; i < length; i++) {
    const key = array ? i : keys[i]
    if (!array && key !== oldKeys[i]) identical = false
    const old = array ? before[i] : get(before, key)
    const value = after[key]
    if (old === value) continue
    const shared = shareUnchanged(old, value)
    if (shared !== old) identical = false
    if (shared !== value) {
      if (result === after) result = array ? after.slice() : { ...after }
      result[key] = shared
    }
  }
  return identical ? before : result
}

export function check(condition, message) {
  if (!condition) throw new Error(message)
}

export function identifier(value, dotted = false) {
  const valid = part => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(part) &&
    !['true', 'false', 'null', 'constructor', 'prototype', '__proto__'].includes(part)
  check(value && (dotted ? value.split('.') : [value]).every(valid),
    'Введите имя из букв, цифр и знака _. Первым символом должна быть буква или _.')
  return value
}

export function projectKey(value) {
  check(typeof value === 'string' && value.trim() && value.length <= 256 &&
    value !== '__proto__' && !/[\u0000-\u001f]/u.test(value), 'Проверьте ID (от 1 до 256 символов).')
  return value
}

// Dictionary keys come from the author, including IDs such as "toString".
export function set(obj, key, value) {
  projectKey(key)
  if (value === undefined) delete obj[key]
  else Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true })
  return value
}

export function group(obj, ...keys) {
  for (const key of keys) {
    if (!own(obj, key)) set(obj, key, {})
    check(record(obj[key]), 'Проверьте раздел «' + key + '» в исходнике.')
    obj = obj[key]
  }
  return obj
}

export function newProject(name = 'Новая кампания', id = 'campaign') {
  return {
    format: 1, id: projectKey(id), name, version: '1.0.0',
    rules: { name: 'Правила', version: '1.0.0', types: {} }, packs: [],
    campaign: {
      entities: {},
      scene: { id: 'start', mode: 'free', participants: [], turnStart: null, hidden: [], map: null },
      ui: {},
    },
    assets: {},
  }
}

// Each accepted form or brush stroke is one atomic edit. Old snapshots remain
// readable while a save, parse or inspection is in flight.
export class Draft {
  constructor(source, saved = true) {
    this.value = copy(source)
    this.saved = saved ? this.value : null
    this.past = []
    this.future = []
  }

  get dirty() { return this.value !== this.saved && !same(this.value, this.saved) }

  edit(label, mutate) {
    const working = copy(this.value)
    mutate(working)
    const next = shareUnchanged(this.value, working)
    if (next === this.value) return false
    this.past.push({ label, value: this.value })
    if (this.past.length > 50) this.past.shift()
    this.future.length = 0
    this.value = next
    return true
  }

  travel(redo = false) {
    const last = (redo ? this.future : this.past).pop()
    if (!last) return
    const to = redo ? this.past : this.future
    to.push({ label: last.label, value: this.value })
    this.value = last.value
    return last.label
  }
}

export function layers(source) {
  let packs = list(source.packs).map((pack, i) => ({
    key: 'packs[' + i + ']', title: pack?.name || pack?.id || 'Пакет ' + (i + 1), data: pack,
  }))
  if (source.pack_format === 2) {
    const manifest = manifests.get(source.packs)
    if (manifest && manifest.length === packs.length && manifest.every(row => packs[row.order]?.data?.id === row.id))
      packs = manifest.filter(row => row.enabled && !row.skipped).map(row => packs[row.order])
    else packs = packs.filter(layer => get(source.pack_settings, layer.data?.id)?.enabled !== false)
  }
  return [
    { key: 'rules', title: 'Правила', data: source.rules },
    ...packs,
    { key: 'campaign', title: 'Кампания', data: source.campaign },
  ]
}

// Display the explicit fields in the order already decided by Project. Never
// write this projection back to a source layer when changing a single field.
function visibleEntity(previous, patch) {
  const view = { ...previous, ...patch }
  for (const key of ['fields', 'relations', 'constants'])
    if (record(previous?.[key]) && record(patch?.[key])) view[key] = { ...previous[key], ...patch[key] }
  return view
}

export function catalogue(source) {
  const result = new Map()
  for (const layer of layers(source)) {
    for (const [id, raw] of entries(layer.data?.entities)) {
      const below = result.get(id)
      const entity = source.pack_format === 2 && below ? visibleEntity(below.entity, raw) : raw
      result.set(id, { entity, layer, below })
    }
  }
  return result
}

export function inCampaign(source, id) {
  const entities = group(source.campaign, 'entities')
  if (!own(entities, id)) {
    const entity = catalogue(source).get(id)?.entity
    check(record(entity), 'Нет сущности «' + id + '».')
    set(entities, id, source.pack_format === 2 ? {} : copy(entity))
  }
  return entities[id]
}

export function editableEntity(source, id, key) {
  if (key === 'campaign') return inCampaign(source, id)
  const data = layers(source).find(l => l.key === key)?.data
  const entity = get(data?.entities, id)
  check(record(entity), 'Выберите слой с сущностью «' + id + '».')
  return entity
}

export function visibleAssets(source) {
  if (source.pack_format !== 2) return source.assets ?? {}
  const result = { ...source.assets }
  for (const layer of layers(source)) {
    if (!layer.key.startsWith('packs[')) continue
    for (const [id, file] of entries(layer.data?.assets)) set(result, id, file)
  }
  return result
}

export function assetOf(source, id) {
  if (id == null) return
  let value = get(source.assets, id)
  if (source.pack_format === 2) for (const { key, data } of layers(source))
    if (key.startsWith('packs[') && own(data?.assets, id)) value = data.assets[id]
  return value
}

export function entityInfo(source, id) {
  const local = get(source.campaign?.ui?.entities, id)
  if (source.pack_format !== 2) return local
  let info
  for (const { data } of layers(source)) {
    const meta = get(data?.ui?.entities, id)
    if (meta) info = { ...info, ...meta }
  }
  return info
}

export function entityLabel(source, id) {
  return entityInfo(source, id)?.label || id
}

export function ancestry(source, type) {
  const chain = []
  const definitions = [source.rules?.types]
  if (source.pack_format === 2) {
    for (const { data } of layers(source)) if (data?.rules?.types) definitions.push(data.rules.types)
  }
  while (type && !chain.includes(type) && definitions.some(types => own(types, type))) {
    chain.push(type)
    const declared = definitions.findLast(types => own(get(types, type), 'extends'))
    type = get(declared, type)?.extends
  }
  return chain
}

export function fieldUI(source, type, field) {
  const groups = source.pack_format === 2 ? layers(source).map(layer => layer.data?.ui?.fields) : [source.campaign?.ui?.fields]
  const result = {}
  for (const t of ancestry(source, type).reverse())
    for (const ui of groups) Object.assign(result, get(get(ui, t), field))
  return result
}

export function fieldSpec(raw) {
  return record(raw) ? raw : { default: raw }
}

function inferType(value) {
  return ({ string: 'String', boolean: 'Boolean' })[typeof value] || 'Number'
}

// A broken rule may make schema unavailable. Expose declarations for repair,
// without claiming that the calculation or the inheritance chain was validated.
export function fieldsOf(source, inspection, type) {
  const schema = get(inspection?.schema?.types, type)?.fields
  if (schema) return schema
  const fields = Object.create(null)
  for (const name of ancestry(source, type).reverse()) {
    const raw = source.rules.types[name]
    for (const [field, spec] of entries(raw?.fields)) {
      const options = { ...fields[field], ...fieldSpec(spec) }
      const computed = own(options, 'calc')
      const dataType = options.type ?? inferType(options.default)
      fields[field] = {
        ...options, type: dataType, declaredIn: name, computed, writable: !computed, relation: false,
        required: !computed && !own(options, 'default') && !own(options, 'max') &&
          !/[?<]/.test(dataType),
      }
    }
    for (const [field, dataType] of entries(raw?.relations)) {
      fields[field] = { type: dataType, declaredIn: name, relation: true, writable: true,
        required: !/[?<]/.test(dataType) }
    }
  }
  return fields
}

export function valuesOf(source, inspection, id, entity) {
  const values = get(inspection?.entities, id)?.fields
  if (values) return values
  const fields = fieldsOf(source, inspection, entity?.type)
  const defaults = entries(fields).filter(([, f]) => own(f, 'default')).map(([name, f]) => [name, f.default])
  return { ...Object.fromEntries(defaults), ...entity?.fields, ...entity?.relations }
}

export function referenceType(type) {
  return String(type).replace(/\?$/, '').replace(/^(?:Set|List)<(.+)>$/, '$1')
    .replace(/^EntityRef<(.+)>$/, '$1')
}

export function compatible(source, type) {
  const target = referenceType(type)
  return [...catalogue(source)].filter(([, { entity }]) =>
    ancestry(source, entity?.type).includes(target)).map(([id]) => id)
}

export function updateList(values, id, include) {
  const items = list(values)
  if (!include) return items.filter(item => item !== id)
  return items.includes(id) ? items : [...items, id]
}

// null always means the home board. Do not copy the boards here, since
// membership and mode changes must update the original zone records.
export function sceneBoards(scene) {
  return [[null, scene], ...entries(scene?.atlas?.boards)]
}

export function onMap(scene, id) {
  return sceneBoards(scene).some(([, board]) => list(board?.map?.pieces).includes(id) ||
    board?.map?.terrain?.id === id)
}

export function referencesTo(source, id) {
  const result = []
  const scene = source.campaign.scene
  for (const layer of layers(source)) {
    for (const [other, entity] of entries(layer.data?.entities)) {
      for (const [name, value] of entries(entity?.relations)) {
        if (value === id || list(value).includes(id))
          result.push(layer.title + ' · ' + other + ' → ' + name)
      }
    }
  }
  if (list(scene?.participants).includes(id)) result.push('Состав участников')
  if (list(scene?.practice).includes(id)) result.push('Состав тренировки')
  for (const template of list(source.campaign.generators)) {
    if (list(template?.entities).some(entry => entry?.source === id))
      result.push('Облик в вылазке · ' + template.name)
  }
  list(source.campaign.ui?.parameters).forEach((parameter, index) => {
    if (parameter?.id === id) result.push('Параметр партии № ' + (index + 1) + ' · ' + parameter.field)
  })
  list(scene?.timers).forEach((timer, index) => {
    if (timer?.id === id) result.push('Получатель таймера № ' + (index + 1) + ' · ' + timer.event)
  })
  for (const [mode, spec] of entries(scene?.modes)) {
    if (list(spec?.participants).includes(id)) result.push('Состав режима · ' + mode)
    for (const team of list(spec?.teams)) {
      if (list(team?.members).includes(id)) result.push('Команда «' + team.label + '» · ' + mode)
    }
    if (spec?.enterWhen?.id === id) result.push('Условие входа · ' + mode)
    if (spec?.exitWhen?.id === id) result.push('Условие выхода · ' + mode)
    list(spec?.after).forEach((rule, index) => {
      if (rule?.when?.id === id) result.push('После действия · ' + mode + ' · № ' + (index + 1))
    })
  }
  for (const [key, board] of sceneBoards(scene)) {
    const suffix = scene?.atlas ? ' · ' + (key ?? scene.id) : ''
    list(board?.zones).forEach((zone, i) => {
      if (list(zone?.participants).includes(id)) result.push('Состав зоны № ' + (i + 1) + suffix)
    })
    if (list(board?.map?.pieces).includes(id)) result.push('Расстановка на карте' + suffix)
    if (own(board?.map?.presence, id)) result.push('Условие появления на карте' + suffix)
    if (board?.map?.terrain?.id === id) result.push('Источник сетки стоимости' + suffix)
  }
  if (scene?.atlas?.id === id) result.push('Переключатель карт · ' + scene.atlas.field)
  if (list(scene?.hidden).includes(id)) result.push('Скрытые объекты')
  if (own(source.campaign.ui?.entities, id)) result.push('Подпись и портрет')
  return result
}

export function removeEntity(source, id, layerKey) {
  const layer = layers(source).find(l => l.key === layerKey)
  check(own(layer?.data?.entities, id), 'Сущность отсутствует в слое.')
  const last = !layers(source).some(l => l.key !== layerKey && own(l.data?.entities, id))
  const { scene, ui } = source.campaign
  if (last && Array.isArray(scene?.participants)) setMembership(scene, id, false)
  delete layer.data.entities[id]
  if (!last) return
  if (ui?.entities) delete ui.entities[id]
  if (Array.isArray(scene?.hidden)) scene.hidden = updateList(scene.hidden, id, false)
  for (const [, board] of sceneBoards(scene)) {
    if (board?.map) detachPiece(board.map, id)
  }
  // Incoming rule references are deliberately left in place for manual reassignment.
}

export function clearPresence(map, id) {
  if (!record(map?.presence) || !own(map.presence, id)) return
  delete map.presence[id]
  if (!names(map.presence).length) delete map.presence
}

export function detachPiece(map, id) {
  if (Array.isArray(map?.pieces)) map.pieces = updateList(map.pieces, id, false)
  clearPresence(map, id)
}

function compositions(scene) {
  return [...entries(scene?.modes).map(([, mode]) => mode), ...sceneBoards(scene).flatMap(([, b]) => list(b?.zones))]
}

export function hasSpecificMembership(scene, id) {
  return list(scene?.practice).includes(id) || compositions(scene).some(group =>
    list(group?.participants).includes(id) || list(group?.teams).some(team => list(team?.members).includes(id)))
}

function excludeFromPractice(scene, id) {
  if (!list(scene.practice).includes(id)) return
  const remaining = updateList(scene.practice, id, false)
  // Deleting the property would implicitly give the player every other hero.
  check(remaining.length, 'Это последний герой тренировки. Сначала измените её состав в «Кампания → Участники».')
  scene.practice = remaining
}

export function setHidden(scene, id, hidden) {
  if (hidden) excludeFromPractice(scene, id)
  if (hidden || scene.hidden) scene.hidden = updateList(scene.hidden, id, hidden)
}

// Modes that inherit the scene roster must also get an explicit team choice
// at the time of insertion. A mode with its own roster keeps it unchanged.
export function teamAssignments(scene, id) {
  return entries(scene?.modes).filter(([, mode]) => mode?.participants === undefined &&
    Array.isArray(mode?.teams) && !mode.teams.some(team => list(team?.members).includes(id)))
}

export function setMembership(scene, id, include, assignments = new Map()) {
  if (include && !list(scene.participants).includes(id)) {
    const board = sceneBoards(scene).find(([, b]) => own(b?.map?.presence, id))
    if (board) throw new Error('Сначала отключите условие появления на карте «' +
      (board[1].label || board[0] || scene.id) + '». Участники должны быть в игре постоянно.')
    const targets = teamAssignments(scene, id).map(([key, mode]) => {
      const index = assignments.get(key)
      const team = Number.isInteger(index) && mode.teams[index]
      check(Array.isArray(team?.members), 'Выберите команду нового участника в режиме «' + key + '».')
      return team
    })
    for (const team of targets) team.members.push(id)
  }
  const removed = !include && list(scene.participants).includes(id)
  if (removed) {
    const teams = []
    for (const [key, mode] of entries(scene.modes)) for (const team of list(mode?.teams)) {
      if (!list(team?.members).includes(id)) continue
      check(team.members.some(actor => actor !== id), 'В режиме «' + key + '» опустеет команда «' +
        team.label + '». Сначала добавьте ей другого участника или отключите команды.')
      teams.push(team)
    }
    excludeFromPractice(scene, id)
    for (const team of teams) team.members = updateList(team.members, id, false)
  }
  scene.participants = updateList(scene.participants, id, include)
  if (!removed) return
  for (const group of compositions(scene)) {
    if (Array.isArray(group?.participants)) group.participants = updateList(group.participants, id, false)
  }
}

export function actionUsed(source, name) {
  return entries(source.rules.types).some(([, type]) =>
    type?.actions?.[name] != null && own(type.actions, name) ||
    type?.grants?.[name] != null && own(type.grants, name) ||
    entries(type?.statuses).some(([, status]) => own(status?.grants, name)))
}

export function writeAction(source, type, section, before, name, spec, ui) {
  identifier(name, true)
  const actions = group(source.rules.types[type], section)
  check(name === before || !own(actions, name), 'Действие с таким именем уже есть.')
  if (before && before !== name) {
    // Renaming does not change order, even for equal-priority triggers.
    source.rules.types[type][section] = Object.fromEntries(entries(actions).map(([k, v]) =>
      k === before ? [name, spec] : [k, v]))
  } else set(actions, name, spec)
  if (section === 'triggers') return
  const renamed = before && before !== name && !actionUsed(source, before)
  if (renamed) {
    for (const [, tabs] of entries(source.campaign.ui?.panels)) {
      for (const tab of list(tabs)) for (const row of list(tab?.rows)) {
        if (list(row?.actions).includes(before))
          row.actions = row.actions.map(id => id === before ? name : id)
      }
    }
    for (const [, mode] of entries(source.campaign.scene?.modes)) {
      for (const key of ['actions', 'movement']) {
        if (list(mode?.[key]).includes(before))
          mode[key] = [...new Set(mode[key].map(id => id === before ? name : id))]
      }
      for (const rule of list(mode?.after)) if (rule?.action === before) rule.action = name
    }
  }
  const existing = source.campaign.ui?.actions
  if (!names(ui).length && !own(existing, before) && !own(existing, name)) return
  const settings = group(source.campaign, 'ui', 'actions')
  if (renamed) delete settings[before]
  // Metadata is shared by all implementations of a named action. Creating
  // another one must not drop the existing icon, hint or access policy.
  if (name !== before && own(settings, name)) {
    const shared = settings[name]
    const combined = { ...shared, ...ui }
    if (ui.input?.kind && shared?.input?.kind === ui.input.kind)
      combined.input = { ...shared.input, ...ui.input }
    set(settings, name, combined)
  } else set(settings, name, ui)
}

export function numeric(value, title = 'Значение') {
  const n = Number(value)
  check(String(value).trim() && Number.isFinite(n), title + ' должно быть числом.')
  return n
}

export function readJSON(text) {
  check(typeof text === 'string', 'Ожидался текст JSON.')
  const parsed = JSON.parse(text, (key, value) => {
    check(key !== '__proto__', 'Недопустимый ключ __proto__.')
    check(typeof value !== 'number' || Number.isFinite(value), 'Число выходит за допустимые пределы.')
    return value
  })
  // The parser already checked syntax. Visit only container boundaries and
  // quoted keys to catch duplicates (including differently escaped spellings)
  // before a pasted script can silently replace a rule.
  const scopes = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{' || c === '[') {
      scopes.push(c === '{' ? new Set() : null)
      check(scopes.length <= 128, 'Слишком много уровней вложенности JSON.')
    } else if (c === '}' || c === ']') scopes.pop()
    else if (c === '"') {
      const start = i
      while (++i < text.length && text[i] !== '"') if (text[i] === '\\') i++
      let end = i + 1
      while (end < text.length && /\s/.test(text[end])) end++
      if (text[end] === ':') {
        const key = JSON.parse(text.slice(start, i + 1))
        const scope = scopes.at(-1)
        check(!scope.has(key), 'Ошибка JSON, символ ' + (start + 1) + '. Ключ «' + key + '» задан дважды.')
        scope.add(key)
      }
    }
  }
  return parsed
}

export function typedValue(type, text) {
  if (type === 'String') return text
  if (type === 'Number') return numeric(text)
  if (type === 'Boolean') {
    check(text === 'true' || text === 'false', 'Выберите «Да» или «Нет».')
    return text === 'true'
  }
  return readJSON(text)
}

export function move(items, index, offset) {
  const next = index + offset
  if (index >= 0 && index < items.length && next >= 0 && next < items.length)
    [items[index], items[next]] = [items[next], items[index]]
}
