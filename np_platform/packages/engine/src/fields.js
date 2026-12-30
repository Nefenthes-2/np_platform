import { permits } from './access.js'

export const GM = 'gm'

export function canControl(state, user, id) {
  return user === GM || (state.assignments[id] === user && !state.pending.includes(id) && !state.hidden.includes(id))
}

export function visible(state, user, id) {
  return user === GM || !state.hidden.includes(id)
}

// В случае вложенной коллекции скрываем всё значение, чтобы размер списка,
// ключи словаря и ссылки внутри записи тоже не раскрыли объект.
export function referencesHidden(value, hidden, mentions) {
  if (!hidden.length) return false
  if (typeof value === 'string') return hidden.includes(value) || !!mentions?.(value)
  if (value && typeof value === 'object')
    return Object.entries(value).some(([key, child]) =>
      hidden.includes(key) || mentions?.(key) || referencesHidden(child, hidden, mentions))
  return false
}

export function fieldMeta(build, type, field) {
  for (let cursor = type; cursor; cursor = build.script.types[cursor].extends) {
    const meta = build.ui?.fields?.[cursor]?.[field]
    if (meta) return meta
  }
}

export function allowedFor(state, user, id, access) {
  return user === GM || permits(access, canControl(state, user, id) || state.owned?.has(id), state.allies?.has(id))
}

function authorized(build, state, user, id, type, field) {
  return allowedFor(state, user, id, fieldMeta(build, type, field)?.visibility)
}

export function fieldAllowed(build, state, user, id, type, field) {
  if (user === GM) return true
  return state.read ? state.read(id, field) !== undefined : authorized(build, state, user, id, type, field)
}

// Имена зависимостей берём из публичного describe NP Script. Не разбираем
// строку по точке, потому что она может быть частью ID.
export function fieldIndex(build, schema) {
  const byName = new Map()
  for (const [id, entity] of Object.entries(build.script.entities)) {
    for (const field of Object.keys(schema.types[entity.type].fields)) {
      const key = id + '.' + field
      byName.set(key, byName.has(key) ? null : { id, field })
    }
  }
  return byName
}

function landscapeRow(map, row, y, width) {
  const actual = map.landscape.rows[y]
  if (row === actual) return true
  if (!map.materialHistory || typeof row !== 'string' || row.length !== width) return false
  for (let x = 0; x < width; x++) {
    if (row[x] === actual[x]) continue
    const history = map.materialHistory.get(y * width + x)
    if (!history?.some(item => item.before === row[x])) return false
  }
  return true
}

function containsMap(value, layers) {
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) {
    // У независимой копии сетки нет зависимостей NP Script. Плоский
    // числовой слой остаётся закрытым и после смены цены за туманом.
    for (const { width, height, scene: { map } } of layers) {
      if (value.length === height && value.every(row => Array.isArray(row) && row.length === width)) return true
      if (value.length === height * width && value.every(cell => typeof cell === 'number')) return true
      if (map.landscape && value.length === height &&
          value.every((row, i) => landscapeRow(map, row, i, width))) return true
    }
  }
  return Object.values(value).some(child => containsMap(child, layers))
}

// Обычное числовое поле тоже получает зависимости, если его меняет статус.
const modified = new WeakMap()
function hasModifier(type, field) {
  let targets = modified.get(type)
  if (!targets) {
    targets = new Set(Object.values(type.statuses).flatMap(status => status.modifiers.map(row => row.field)))
    modified.set(type, targets)
  }
  return targets.has(field)
}

// Убираем и производные сведения, если формула зависит от скрытой
// фигуры, закрытого поля или самой карты. Кэш относится к одному запросу.
export function fieldReader(build, live, state, user) {
  const { world, schema, index, fields } = live
  const layers = build.atlas ? [...build.atlas.areas.values()] : state.sight
    ? [{ width: index.width, height: index.tiles.length, scene: build.scene }] : []
  const hidden = new Set(state.hidden)
  const cache = new Map()
  function read(id, field, coordinate = false) {
    if ((!coordinate && hidden.has(id)) || layers.some(({ scene: { map } }) =>
      map.terrain.id === id && map.terrain.field === field)) return
    const type = build.script.entities[id].type
    if (!authorized(build, state, user, id, type, field)) return
    const def = schema.types[type].fields[field]
    if (!def) return
    const tag = fields.get(id + '.' + field)
    if (!tag || tag.id !== id || tag.field !== field) return
    if (cache.has(tag)) return cache.get(tag)
    cache.set(tag, undefined)
    let value
    if (def.computed || def.paths.min || def.paths.max || hasModifier(schema.types[type], field)) {
      const details = world.describe(id, field)
      for (const dependency of details.inputs) {
        const input = fields.get(dependency)
        if (!input || read(input.id, input.field) === undefined) return
      }
      value = details.value
    } else value = world.get(id, field)
    if (referencesHidden(value, state.hidden, state.mentions) || (layers.length && containsMap(value, layers))) return
    cache.set(tag, value)
    return value
  }
  return read
}
