// Authoring operations. The active document always contains the original layers.
// Never write inspected (computed) values back to the source.
// Clone the small JSON containers while reusing immutable strings. Repeated
// structuredClone of a 24 MiB gallery would otherwise bloat the undo history.
export function copy(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(copy)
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
  const keys = Object.keys(left), other = Object.keys(right)
  return keys.length === other.length &&
    keys.every((key, index) => key === other[index] && same(left[key], right[key]))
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
    const next = copy(this.value)
    mutate(next)
    if (same(next, this.value)) return false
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
  return [
    { key: 'rules', title: 'Правила', data: source.rules },
    ...list(source.packs).map((pack, i) => ({
      key: 'packs[' + i + ']', title: pack?.name || pack?.id || 'Пакет ' + (i + 1), data: pack,
    })),
    { key: 'campaign', title: 'Кампания', data: source.campaign },
  ]
}

// Last definition wins as a whole. Map.set preserves the original iteration order.
export function catalogue(source) {
  const result = new Map()
  for (const layer of layers(source)) {
    for (const [id, entity] of entries(layer.data?.entities)) {
      result.set(id, { entity, layer, below: result.get(id) })
    }
  }
  return result
}

export function inCampaign(source, id) {
  const entities = group(source.campaign, 'entities')
  if (!own(entities, id)) {
    const entity = catalogue(source).get(id)?.entity
    check(record(entity), 'Нет сущности «' + id + '».')
    set(entities, id, copy(entity))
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

export function entityLabel(source, id) {
  return get(source.campaign?.ui?.entities, id)?.label || id
}

export function ancestry(source, type) {
  const chain = []
  while (type && !chain.includes(type) && own(source.rules?.types, type)) {
    chain.push(type)
    type = get(source.rules.types, type)?.extends
  }
  return chain
}

export function fieldUI(source, type, field) {
  const ui = source.campaign?.ui?.fields
  return Object.assign({}, ...ancestry(source, type).reverse().map(t => get(get(ui, t), field)))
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
  for (const [mode, spec] of entries(scene?.modes)) {
    if (list(spec?.participants).includes(id)) result.push('Состав режима · ' + mode)
    if (spec?.enterWhen?.id === id) result.push('Условие входа · ' + mode)
    if (spec?.exitWhen?.id === id) result.push('Условие выхода · ' + mode)
  }
  list(scene?.zones).forEach((zone, i) => {
    if (list(zone?.participants).includes(id)) result.push('Состав зоны № ' + (i + 1))
  })
  if (list(scene?.hidden).includes(id)) result.push('Скрытые объекты')
  if (list(scene?.map?.pieces).includes(id)) result.push('Расстановка на карте')
  if (scene?.map?.terrain?.id === id) result.push('Источник сетки стоимости')
  if (own(source.campaign.ui?.entities, id)) result.push('Подпись и портрет')
  return result
}

export function removeEntity(source, id, layerKey) {
  const layer = layers(source).find(l => l.key === layerKey)
  check(own(layer?.data?.entities, id), 'Сущность отсутствует в слое.')
  delete layer.data.entities[id]
  if (catalogue(source).has(id)) return
  const { scene, ui } = source.campaign
  if (ui?.entities) delete ui.entities[id]
  if (Array.isArray(scene?.participants)) setMembership(scene, id, false)
  if (Array.isArray(scene?.hidden)) scene.hidden = updateList(scene.hidden, id, false)
  if (Array.isArray(scene?.map?.pieces)) scene.map.pieces = updateList(scene.map.pieces, id, false)
  // Incoming rule references are deliberately left in place for manual reassignment.
}

function compositions(scene) {
  return [...entries(scene?.modes).map(([, mode]) => mode), ...list(scene?.zones)]
}

export function hasSpecificMembership(scene, id) {
  return compositions(scene).some(group => list(group?.participants).includes(id))
}

export function setMembership(scene, id, include) {
  const removed = !include && list(scene.participants).includes(id)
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
    for (const [, mode] of entries(source.campaign.scene?.modes)) {
      for (const key of ['actions', 'movement']) {
        if (list(mode?.[key]).includes(before))
          mode[key] = [...new Set(mode[key].map(id => id === before ? name : id))]
      }
    }
  }
  const existing = source.campaign.ui?.actions
  if (!names(ui).length && !own(existing, before) && !own(existing, name)) return
  const settings = group(source.campaign, 'ui', 'actions')
  if (renamed) delete settings[before]
  set(settings, name, ui)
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
