import { describeProject } from '../script.js'
import { ensure, key, record, reference, text } from '../packages/project/src/checks.js'
import { externalLinks } from '../packages/project/src/template.js'
import { writableMap } from './import-maps.js'

const has = Object.hasOwn
const get = (o, k) => has(o ?? {}, k) ? o[k] : undefined
const group = type => /^(List|Set)<([^<>]+)>$/.exec(type)
const base = type => group(type)?.[2] ?? type.replace(/\?$/, '')

export function entityEntry(id, entity, names, assets, hidden = false, section = 'entity') {
  const ui = get(names, id) ?? {}
  const label = typeof ui.label === 'string' ? ui.label : id
  const row = { key: section + ':' + id, kind: 'entity', id, type: entity.type, entity, ui, hidden, label }
  if (ui.label !== undefined && ui.label !== label) row.error = 'У записи в пакете нет текстовой подписи.'
  if (ui.portrait !== undefined) {
    const image = get(assets, ui.portrait)
    if (image) row.portrait = { id: ui.portrait, ...image }
    else row.error = 'В пакете нет портрета «' + ui.portrait + '». Откройте весь проект.'
  }
  return row
}

function freeId(used, id, layer = false) {
  if (layer) {
    for (let i = 0; ; ++i) if (!used.has('empty_' + i)) return 'empty_' + i
  }
  if (!used.has(id)) return id
  const stem = id.length > 240 ? 'entity' : id
  for (let i = 2; ; ++i) if (!used.has(stem + '-' + i)) return stem + '-' + i
}

function candidates(env, type) {
  env.targets ??= new Map()
  if (!env.targets.has(type)) {
    const options = []
    for (const [id, entity] of Object.entries(env.build.script.entities)) {
      for (let t = entity.type; t; t = env.types[t].extends) {
        if (t !== type) continue
        options.push({ id, label: get(env.view?.entities, id)?.label ?? get(env.build.ui.entities, id)?.label ?? id })
        break
      }
    }
    env.targets.set(type, options)
  }
  return env.targets.get(type)
}

function coordinate(field) {
  return field?.type === 'Number' && field.writable && !field.relation && !field.constant && !field.computed
}

// Before the first board, a blank ruleset can retain cell-targeting hints.
// The workshop suspends them while its roster is in use, then restores them
// from stock automatically. Do not remove hints from the author's source.
function memberNeedsLayer(stock) {
  return !stock.scene.map && !stock.scene.participants.length &&
    Object.values(stock.ui.actions).some(action => action.input?.kind === 'cell')
}

function checkValues(row, fields) {
  for (const name of Object.keys(row.entity.fields ?? {})) {
    const def = reference(fields, name, 'fields.' + name)
    const previous = get(row.fieldTypes, name)
    ensure(!def.relation && !def.computed && !def.constant && (!previous || base(previous) === base(def.type) &&
      group(previous)?.[1] === group(def.type)?.[1]), 'TYPE', 'fields.' + name,
    'нужно совместимое записываемое поле «' + name + '»')
  }
  for (const [name, value] of Object.entries(row.entity.relations ?? {})) {
    const def = reference(fields, name, 'relations.' + name)
    const previous = get(row.relationTypes, name)
    ensure(def.relation && !!group(def.type) === Array.isArray(value) &&
      (!previous || group(previous)?.[1] === group(def.type)?.[1]), 'TYPE', 'relations.' + name,
    'несовместимая связь «' + name + '»')
    if (value !== null) for (const id of Array.isArray(value) ? value : [value]) key(id, 'relations.' + name)
  }
}

// A library template can omit a required target until it is placed. Give
// that slot its own stable key, distinct from any literal external ID.
function connectionFields(row, fields) {
  const relations = row.entity.relations ?? {}
  const refs = externalLinks({ id: row.id, relations })
  const slots = new Set()
  for (const [name, def] of Object.entries(fields)) {
    if (!def.relation || !def.required || get(relations, name) != null) continue
    let token = '@' + name
    while (refs.has(token)) token = '@' + token
    refs.set(token, new Set([name]))
    slots.add(token)
  }
  return { refs, slots }
}

// .npent omits ownership metadata. Prefer the target rules' established
// convention. Never silently replace a private item's declared owner field.
function ownerLink(env, row, type) {
  if (row.ui.ownerField !== undefined) return row.ui.ownerField
  if (!row.portable) return
  const names = new Set()
  for (const [id, e] of Object.entries(env.build.script.entities)) {
    const name = get(env.build.ui.entities, id)?.ownerField
    if (e.type === row.type && name) names.add(name)
  }
  for (const t of env.build.templates ?? []) {
    if (t.entity.type === row.type && t.ui?.ownerField) names.add(t.ui.ownerField)
  }
  if (names.size === 1) return [...names][0]
  if (type.grantTo && !group(type.fields[type.grantTo].type)) return type.grantTo
}

export function entityInfo(env, row, chosenOwnerField) {
  ensure(!row.error, 'MISSING_ASSET', row.id, row.error)
  env.types ??= describeProject(env.build.script).types
  const type = reference(env.types, row.type, 'entity.type')
  ensure(!type.abstract, 'TYPE', 'entity.type', 'выберите конкретный тип сущности')
  const { fields } = type
  checkValues(row, fields)
  const ownerField = ownerLink(env, row, type) ?? chosenOwnerField
  ensure(!chosenOwnerField || chosenOwnerField === ownerField, 'INPUT', 'selection.ownerField',
    'нельзя подменить связь владельца личной вещи')
  const entry = { key: row.key, kind: row.kind, label: row.label, type: row.type, links: [],
    canPlace: !!env.map && !ownerField && coordinate(fields[env.map.x]) && coordinate(fields[env.map.y]),
    ...(row.hidden && { hidden: true }) }
  const participant = new Set(env.build.scene.participants)
  if (ownerField !== undefined) {
    const def = reference(fields, ownerField, 'selection.ownerField')
    ensure(def.relation && !group(def.type), 'TYPE', 'selection.ownerField', 'выберите одиночную связь с владельцем')
    entry.ownerField = ownerField
    if (def.type.endsWith('?')) entry.ownerOptional = true
    entry.owners = candidates(env, base(def.type)).filter(p => participant.has(p.id))
    const old = get(row.entity.relations, ownerField)
    if (entry.owners.some(e => e.id === old)) entry.owner = old
    if (!row.ui.ownerField) entry.warning = chosenOwnerField
      ? 'Личный предмет будет доступен назначенному владельцу и ведущему.'
      : 'Проверьте владельца. Связь определена по правилам текущей кампании.'
  } else if (row.portable && Object.values(fields).some(def => def.relation && !group(def.type))) {
    entry.warning = 'Файл не задаёт личного владельца. Проверьте доступ перед добавлением.'
    entry.ownerFields = Object.entries(fields).filter(([, def]) => def.relation && !group(def.type))
      .map(([name, def]) => ({ name, optional: def.type.endsWith('?'),
        owners: candidates(env, base(def.type)).filter(p => participant.has(p.id)) }))
  }

  const { refs, slots } = connectionFields(row, fields)
  let layer = !has(env.stock.script.types, row.type)
  for (const [id, names] of refs) {
    const wanted = [...new Set([...names].map(name => base(fields[name].type)))]
    let options = candidates(env, wanted[0])
    // All uses of one target (including multiple lists) must be compatible.
    for (const t of wanted.slice(1)) {
      const accepted = new Set(candidates(env, t).map(candidate => candidate.id))
      options = options.filter(candidate => accepted.has(candidate.id))
    }
    if (names.has(ownerField)) options = options.filter(o => participant.has(o.id))
    const link = { id, fields: [...names], type: wanted.join(' · '), options }
    if (link.fields.every(f => fields[f].type.endsWith('?'))) link.optional = true
    if (!slots.has(id) && options.some(item => item.id === id)) link.value = id
    if (options.some(item => isLocal(env, item.id))) layer = true
    entry.links.push(link)
  }
  if (entry.owners?.some(item => isLocal(env, item.id))) layer = true
  if ((env.workshop?.map && entry.canPlace) || (!ownerField && memberNeedsLayer(env.stock))) layer = true
  entry.id = freeId(env.used, row.id, layer)
  return entry
}

function isLocal(env, id) {
  return env.workshop?.objects.some(row => row.id === id)
}

function bind(env, row, info, selection, entity, id) {
  const links = selection.links === undefined ? {} : selection.links
  record(links, 'selection.links', info.links.map(link => link.id))
  const { ownerField } = info
  ensure(ownerField || selection.owner === undefined, 'INPUT', 'selection.owner', 'укажите поле владельца')
  const fields = env.types[row.type].fields
  const { slots } = connectionFields(row, fields)
  const bound = new Map([[row.id, id]])
  let layer = !has(env.stock.script.types, row.type)
  for (const link of info.links) {
    const key = 'selection.links.' + link.id
    const owner = link.fields.includes(ownerField) && selection.owner !== undefined
    const explicit = has(links, link.id)
    const target = owner ? selection.owner : explicit ? links[link.id] : link.value
    if (selection.template && target === undefined) continue
    ensure(target === null ? link.fields.every(f => fields[f].type.endsWith('?')) :
      link.options.some(o => o.id === target), 'MISSING_REF', key,
    'укажите совместимую цель «' + link.id + '» для ' + link.fields.join(', '))
    if (isLocal(env, target)) layer = true
    if (slots.has(link.id)) {
      const name = link.fields[0]
      ensure(!group(fields[name].type), 'MISSING_REF', key, 'для списка нужна заготовка с заполненными связями')
      ;(entity.relations ??= {})[name] = target
    } else bound.set(link.id, target)
  }
  const resolve = value => bound.has(value) ? bound.get(value) : value
  for (const [name, value] of Object.entries(row.entity.relations ?? {})) {
    if (value === null) continue // A previously empty required slot may now be bound.
    entity.relations[name] = Array.isArray(value) ? value.map(resolve) : resolve(value)
  }
  if (ownerField) {
    if (selection.owner !== undefined) (entity.relations ??= {})[ownerField] = selection.owner
    const owner = get(entity.relations, ownerField)
    if (!selection.template || selection.owner !== undefined) {
      ensure(owner == null ? fields[ownerField].type.endsWith('?') : info.owners.some(o => o.id === owner),
        'MISSING_REF', 'selection.owner', 'выберите владельца из участников сцены')
    }
    if (isLocal(env, owner)) layer = true
  }
  return layer
}

function place(env, info, position, entity) {
  record(position, 'selection.position', ['x', 'y'])
  const { x, y } = position
  ensure(info.canPlace && Number.isSafeInteger(x) && Number.isSafeInteger(y) && x >= 0 && y >= 0,
    'MAP', 'selection.position', 'проверьте координаты и выберите объект для карты')
  if (env.view) {
    ensure(env.view.map?.tiles[y]?.[x] > 0, 'MAP', 'selection.position', 'клетка занята стеной или вне карты')
    ensure(!Object.values(env.view.entities).some(obj => obj.position?.x === x && obj.position.y === y),
      'MAP', 'selection.position', 'выберите свободную клетку')
  }
  entity.fields = { ...entity.fields, [env.map.x]: x, [env.map.y]: y }
  env.lines.push('Клетка (' + x + ', ' + y + ')')
}

export function insertEntity(env, row, selection) {
  record(selection, 'selection', ['key', 'id', 'label', 'position', 'participant', 'hidden', 'template',
    'links', 'owner', 'ownerField'])
  for (const flag of ['hidden', 'participant', 'template']) {
    ensure(selection[flag] === undefined || typeof selection[flag] === 'boolean',
      'INPUT', 'selection.' + flag, 'ожидается true или false')
  }
  if (selection.ownerField !== undefined) key(selection.ownerField, 'selection.ownerField')
  const info = entityInfo(env, row, selection.ownerField)
  const { id = info.id, label = info.label, hidden = !!info.hidden, participant = false, template = false } = selection
  key(id, 'selection.id')
  text(label, 'selection.label')
  ensure(!env.used.has(id), 'CONFLICT', 'selection.id', 'ID «' + id + '» уже занят. Выберите другой.')
  ensure(!(template || info.ownerField) || !(selection.position !== undefined || participant),
    'INPUT', 'selection', 'шаблоны и личные вещи остаются вне карты и состава')
  const entity = structuredClone(row.entity)
  const ui = { ...structuredClone(row.ui), label }
  if (info.ownerField) ui.ownerField = info.ownerField
  if (row.portrait) ui.portrait = env.addAsset(row.portrait)
  const layer = bind(env, row, info, selection, entity, id)
  const { campaign } = env.next
  env.lines.push(label + ' · ' + id + ' · ' + entity.type)
  if (info.warning) env.lines.push(info.warning)
  if (template) {
    const slot = layer ? env.layer() : campaign
    ;(slot.templates ??= []).push({ id, label, entity, ui, ...(hidden && { hidden }) })
    env.lines.push('Образец доступен ведущему, на столе не появится.')
    return { title: 'Добавить в шаблоны', id }
  }

  const placed = selection.position !== undefined
  if (placed) place(env, info, selection.position, entity)
  if (layer || (placed && env.workshop?.map) || (participant && memberNeedsLayer(env.stock))) {
    ensure(/^empty_(0|[1-9]\d*)$/.test(id), 'CONFLICT', 'selection.id',
      'для объекта Мастерской выберите предложенный ID «' + info.id + '»')
    env.layer().objects.push({ id, entity, ui, participant, concealed: hidden, ...(placed && { board: env.board }) })
  } else {
    campaign.entities = { ...campaign.entities, [id]: entity }
    const names = campaign.ui ??= {}
    names.entities = { ...names.entities, [id]: ui }
    if (participant) campaign.scene.participants = [...campaign.scene.participants, id]
    if (hidden) campaign.scene.hidden = [...(campaign.scene.hidden ?? []), id]
    if (placed) {
      const { map } = writableMap(env)
      map.pieces = [...map.pieces, id]
    }
  }
  if (info.ownerField) env.lines.push('Владелец · ' + (entity.relations?.[info.ownerField] ?? 'не назначен'))
  if (participant) env.lines.push('Добавится в состав сцены. Управление выдаётся отдельно.')
  if (hidden) env.lines.push('Скрыто от игроков.')
  if (row.hidden && !hidden) env.lines.push('Скрытие исходного объекта будет снято.')
  return { title: info.ownerField ? 'Добавить предмет' : 'Добавить сущность', id }
}
