// Read effective values, but modify only explicit choices in the campaign.
// Never copy a computed value or a complete merged definition into a patch.
import {
  catalogue, check, copy, entityInfo, entries, fieldUI, fieldsOf, get, group, list,
  own, same, sceneBoards, set, valuesOf,
} from './model.js'
import { boardSource, editBoard } from './atlas.js'
import { paint, terrainOf } from './board.js'
import { materialAt, paintLandscape, palette } from './landscape.js'

function writeRestrictions(source, ids) {
  const limits = new Map()
  const include = (id, field, reason) => {
    if (!ids.has(id)) return
    if (!limits.has(id)) limits.set(id, new Map())
    limits.get(id).set(field, reason)
  }
  for (const [, board] of sceneBoards(source.campaign.scene)) {
    const map = board?.map
    for (const id of list(map?.pieces)) {
      include(id, map.x, 'Положение')
      include(id, map.y, 'Положение')
    }
    const grid = map?.terrain
    if (grid?.id) include(grid.id, grid.field, 'Сетка карты')
  }
  for (const id of ids) {
    const owner = entityInfo(source, id)?.ownerField
    if (owner) include(id, owner, 'Владелец')
  }
  return limits
}

function origin(source, item, name, key) {
  for (let found = item; found; found = source.pack_format === 2 ? found.below : null) {
    if (own(found.layer?.data?.entities?.[item.id]?.[key], name)) {
      const { layer } = found
      return layer.key.startsWith('packs[') ? { pack: layer.title } : { text: layer.title }
    }
  }
  return { text: 'Из типа' }
}

const uniform = values => values.every(value => same(value, values[0]))

export function inspectorFields(source, inspection, ids) {
  const all = catalogue(source)
  const limits = writeRestrictions(source, new Set(ids))
  const members = ids.map(id => {
    const current = all.get(id)
    const entity = current?.entity
    if (!entity) return null
    return { ...current, id, type: entity.type, fields: fieldsOf(source, inspection, entity.type),
      values: valuesOf(source, inspection, id, entity) }
  })
  if (!members.length || members.some(m => !m)) return []
  const result = []
  for (const [name, def] of entries(members[0].fields)) {
    const definitions = members.map(m => get(m.fields, name))
    if (definitions.some(f => !f || f.type !== def.type || !!f.relation !== !!def.relation)) continue
    const blocked = members.map(m => limits.get(m.id)?.get(name)).find(Boolean) ||
      (definitions.some(f => f.computed) ? 'Формула' :
        definitions.some(f => f.constant || !f.writable) ? 'Только чтение' : '')
    if (blocked && members.length > 1) continue
    const values = members.map(m => get(m.values, name))
    const types = members.map(m => m.type)
    const meta = [...new Set(types)].map(type => fieldUI(source, type, name))
    const labels = meta.map(item => item.label ?? name)
    const groupName = def.relation ? 'relations' : 'fields'
    const origins = members.map(m => origin(source, m, name, groupName))
    result.push({
      name, type: def.type, relation: !!def.relation, required: definitions.some(f => f.required),
      ids, types, label: uniform(labels) ? labels[0] : name, signed: meta.every(item => item.signed),
      values, mixed: !uniform(values), blocked, groupName,
      origin: uniform(origins) ? origins[0] : { text: 'Разные слои' },
    })
  }
  return result
}

export function changeField(source, inspection, previous, next) {
  return changeValues(source, inspection, previous, previous.ids.map(() => next))
}

export function changeValues(source, inspection, previous, values) {
  const { ids, name } = previous
  const row = inspectorFields(source, inspection, ids).find(f => f.name === name)
  check(row && !row.blocked && row.type === previous.type && row.groupName === previous.groupName &&
    same(row.types, previous.types) && same(row.values, previous.values),
  'Свойство изменилось. Проверьте прежний ввод перед новой правкой.')
  check(values.length === ids.length && values.every(next => next !== undefined && (!row.required || next !== null)),
    'Заполните обязательное значение.')
  const changed = ids.flatMap((id, i) => same(row.values[i], values[i]) ? [] : [[id, values[i]]])
  return draft => {
    const all = catalogue(draft)
    for (const [id, next] of changed) {
      const dict = group(draft.campaign, 'entities')
      if (!own(dict, id)) set(dict, id, draft.pack_format === 2 ? {} : copy(all.get(id).entity))
      set(group(dict[id], row.groupName), name, copy(next))
    }
  }
}

export function baseCell(source, inspection, board, { x, y }) {
  const local = boardSource(source, board)
  const map = local.campaign.scene.map
  const cost = terrainOf(local, inspection)[y]?.[x]
  check(Number.isFinite(cost), 'Эта клетка находится за пределами карты.')
  const ref = map.terrain
  const type = ref?.id && catalogue(source).get(ref.id)?.entity?.type
  const definition = type && get(fieldsOf(source, inspection, type), ref.field)
  const writable = Array.isArray(ref) || !!definition?.writable && definition.type === 'List<List<Number>>'
  const code = map.landscape?.rows?.[y]?.[x] ?? ''
  return { x, y, board, cost, writable, code, material: materialAt(map, x, y),
    terrain: Array.isArray(ref) ? undefined : ref, scene: local.campaign.scene.id }
}

// Changing the appearance alone must not rewrite a price matrix (which may
// belong to a read-only type). A sight variant never changes the legend's
// original entry or any other cell using it.
export function changeCell(source, inspection, before, { cost, code, opaque }) {
  const { x, y, board } = before
  const current = baseCell(source, inspection, board, before)
  check(same(current, before), 'Клетка изменилась. Проверьте прежний ввод перед новой правкой.')
  check(Number.isFinite(cost) && cost >= 0, 'Укажите неотрицательную цену.')
  check(current.writable || cost === current.cost, 'Цену задаёт формула сетки.')
  const map = boardSource(source, board).campaign.scene.map
  const definition = get(palette(map), code)
  check(definition || code === current.code, 'Выберите покрытие в палитре.')
  check(opaque === undefined || typeof opaque === 'boolean', 'Выберите действие кисти обзора.')
  const points = [{ x, y }]
  return draft => editBoard(draft, board, local => {
    const target = local.campaign.scene.map
    const tiles = terrainOf(local, inspection)
    if (code !== current.code) paintLandscape(target, tiles, points, { tool: 'land', code })
    if (opaque !== definition?.opaque) paintLandscape(target, tiles, points, { tool: 'sight', opaque })
    if (cost !== current.cost) paint(local, inspection, points, cost)
  })
}
