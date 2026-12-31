import { groupInstances, planEntityGroup } from '../packages/shared/entity-group.js'
import { blankTypeName } from '../packages/project/blank-type.js'
import { record, text, scriptName } from '../packages/project/src/checks.js'
import { emptyLayer, firstMap } from './workshop-layer.js'
import { brushSource, changeAccess } from './workshop-access.js'
import { fillCard } from '../packages/shared/entity-access.js'
import { uniqueId } from './workshop-catalog.js'

const has = Object.hasOwn
const entries = obj => Object.entries(obj ?? {})
function requireValue(ok, message) { if (!ok) throw Error(message) }
function replace(rows, entry) {
  const offset = rows.findIndex(row => row.id === entry.id)
  if (offset >= 0) rows[offset] = entry
  else rows.push(entry)
}
function checkedName(name) {
  text(name, 'Название')
  requireValue(!/[\u0000-\u001f]/u.test(name), 'Уберите переносы из названия.')
  return name.trim()
}

function newBlank(work, build, id, fields = []) {
  requireValue(Array.isArray(fields), 'Добавьте поля по одному.')
  const names = {}, values = {}
  for (const field of fields) {
    record(field, 'Поле', ['name','type','value'])
    const { name, type, value } = field
    scriptName(name, 'Поле', 'FIELD', 'Введите имя из букв, цифр и подчёркиваний.')
    requireValue(!has(names, name), 'Поле «' + name + '» указано два раза.')
    requireValue((type === 'Boolean' && typeof value === 'boolean') ||
      (type === 'Number' && Number.isFinite(value)) || (type === 'String' && typeof value === 'string'),
    'Проверьте значение поля «' + name + '».')
    names[name] = type
    values[name] = value
  }
  let type
  if (fields.length) {
    const taken = new Set([build.script.types, build.script.structs, build.script.enums].flatMap(o => Object.keys(o ?? {})))
    const known = work.types.find(row => JSON.stringify(row.fields) === JSON.stringify(names))
    type = known?.id ?? uniqueId(taken, 'NPBlank_field_')()
  } else type = blankTypeName(build.script)
  if (!has(build.script.types, type) && !work.types.some(row => row.id === type)) work.types.push({ id: type, fields: names })
  return { type, ...(fields.length && { fields: values }) }
}

function placedAt(edit, env) {
  const { map } = env.catalog
  requireValue(map, 'Сначала создайте карту.')
  record(edit.position, 'Клетка', ['x','y'])
  const { x, y } = edit.position
  requireValue(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < map.width && y < map.height,
    'Выберите клетку внутри карты.')
  requireValue(env.view.map.tiles[y][x] > 0, 'Клетка непроходима. Выберите пол или освободите клетку кистью.')
  return { [map.x]: x, [map.y]: y }
}

function blankAt(work, build, id, edit, env) {
  if (!edit.position) return newBlank(work, build, id, edit.custom)
  const coordinates = placedAt(edit, env)
  const fields = edit.custom ?? []
  requireValue(Array.isArray(fields), 'Добавьте поля по одному.')
  for (const field of fields) {
    record(field, 'Поле', ['name','type','value'])
    requireValue(!has(coordinates, field.name), 'Координаты задаёт клетка. Уберите одноимённые поля.')
  }
  const axes = entries(coordinates).map(([name, value]) => ({ name, type: 'Number', value }))
  return newBlank(work, build, id, [...axes, ...fields])
}

function typed(specimen, edit, env, id) {
  const { item } = specimen
  const fields = edit.fields ?? {}
  record(fields, 'Значения', item.fields.map(field => field.name))
  const { map } = env.catalog
  const result = { type: item.type }
  const definition = env.schema.types[item.type]
  const target = ref => ref === env.self ? id : ref
  for (const row of item.fields) {
    const { name } = row
    if (edit.position && (name === map?.x || name === map?.y)) continue
    const def = definition.fields[name]
    let value = has(fields, name) ? fields[name] : row.value
    if (value === undefined) {
      requireValue(!row.required, 'Заполните поле «' + row.label + '».')
      continue
    }
    const group = def.relation ? 'relations' : def.constant ? 'constants' : 'fields'
    if (def.relation) {
      const known = new Set(row.options.map(option => option.id))
      const list = Array.isArray(value) ? value : value === null ? [] : [value]
      requireValue(list.every(ref => known.has(ref)), 'Проверьте связь «' + row.label + '».')
      value = Array.isArray(value) ? value.map(target) : target(value)
    }
    ;(result[group] ??= {})[name] = value
  }
  if (specimen.entity.statuses) result.statuses = structuredClone(specimen.entity.statuses)
  if (edit.position) {
    requireValue(map && item.canPlace, 'Образцу нужны числовые координаты активной карты.')
    Object.assign(result.fields ??= {}, placedAt(edit, env))
  }
  return result
}

function member(work, home, edit, env, allocated = env.catalog.nextId) {
  const replacing = edit.kind === 'convert'
  record(edit, 'Объект', ['kind','source','fields','custom','label','participant','hidden','position', ...(replacing ? ['id'] : [])])
  const id = replacing ? edit.id : allocated
  const old = replacing && env.catalog.entities.find(row => row.id === id)
  requireValue(!replacing || old?.blank, 'Преобразовать можно только заготовку.')
  for (const flag of ['hidden','participant']) {
    requireValue(edit[flag] === undefined || typeof edit[flag] === 'boolean', 'Проверьте параметры доступа.')
  }
  const specimen = env.entriesById.get(edit.source)
  requireValue(edit.source === null || specimen, 'Выберите тип или шаблон из текущей партии.')
  requireValue(specimen ? edit.custom === undefined : edit.fields === undefined,
    'Для пустого объекта задайте свои поля. Для образца выберите его значения.')
  const entity = specimen ? typed(specimen, edit, env, id) : blankAt(work, home.build, id, edit, env)
  const label = checkedName(edit.label ?? (old && old.label !== id ? old.label : specimen?.item.label ?? id))
  const ui = { ...fillCard(replacing && home.build.ui.entities[id], specimen?.ui), label }
  const stock = home.stock ?? home.build
  const hidden = edit.hidden ?? !!(old?.hidden || specimen?.item.hidden)
  // Сцена хранит исходное скрытие. Показ и скрытие за столом уже есть в журнале.
  const initiallyHidden = replacing && home.build.scene.hidden.includes(id)
  const row = { id, entity, ui, participant: edit.participant ?? old?.participant ?? false,
    concealed: replacing && hidden === old.hidden ? initiallyHidden : hidden }
  if (edit.position) row.board = env.view.map.board?.id ?? null
  const prior = work.objects.find(value => value.id === id)
  if (has(stock.script.entities, id)) row.replaces = stock.script.entities[id].type
  if (replacing) {
    requireValue(!old.participant || row.participant, 'Сначала освободите место в составе. При замене участника оставьте его в составе.')
    requireValue(!old.hidden || hidden, 'Снимите скрытие заготовки на столе отдельно.')
    requireValue(!initiallyHidden || old.hidden || !hidden, 'Сначала скройте заготовку на столе.')
    requireValue(!old.position || edit.position, 'При замене фигуры сохраните размещение на карте.')
    if (prior?.board !== undefined) requireValue(prior.board === row.board, 'Выберите прежнюю доску заготовки.')
    work.labels = work.labels.filter(r => r.id !== id)
    if (work.access) delete work.access.entities[id]
  }
  replace(work.objects, row)
  const lines = [id + ' · ' + label + ' · ' + entity.type,
    edit.position ? 'Клетка (' + edit.position.x + ', ' + edit.position.y + ')' : 'Вне карты',
    row.participant ? 'В составе. Управление выдаётся отдельно.' : 'В списке объектов, вне очереди.',
    hidden ? 'Скрыт от игроков.' : 'Видимость определяется правилами стола.']
  if (replacing) lines.push('Прежние поля заготовки заменятся. ID сохранится.')
  return { title: replacing ? 'Преобразовать объект' : 'Создать объект', id, lines, replace: replacing ? [id] : [] }
}

// Reserve IDs from the same catalog as a single edit. The private layer is
// validated, installed and journalled once, even for a full set of copies.
function createObjects(work, home, edit, env) {
  const { count = 1, labels, ...spec } = edit
  requireValue(Number.isInteger(count) && count >= 1 && count <= 64,
    'Укажите целое количество от 1 до 64.')
  requireValue(count === 1 || !has(spec, 'position'), 'Несколько экземпляров можно создать только вне карты.')
  if (has(edit, 'labels')) {
    requireValue(count > 1 && Array.isArray(labels) && labels.length === count && !has(spec, 'label'),
      'Проверьте имена всех экземпляров.')
    for (let n = 0; n < count; n++) checkedName(labels[n])
  }
  const named = n => labels ? { ...spec, label: labels[n] } : spec
  const first = member(work, home, named(0), env)
  if (count === 1) return first
  const ids = [first.id]
  for (let n = 1; n < count; n++) ids.push(member(work, home, named(n), env, env.next()).id)
  if (labels) first.lines.splice(1, 0, ...ids.slice(1).map((id, i) => id + ' · ' + labels[i + 1].trim()))
  else first.lines.splice(1, 0, '× ' + count + ' · ' + ids.join(', '))
  return first
}

function capture(work, home, id, label, view) {
  const saved = home.session.save().world.entities
  requireValue(has(saved, id), 'На столе нет этого объекта.')
  const { type, fields, relations, constants } = saved[id]
  const used = new Set([...Object.keys(saved), ...(home.build.templates ?? []).map(row => row.id)])
  const template = uniqueId(used, 'sample_')()
  const entity = { type, ...(fields && { fields }), ...(constants && { constants }) }
  const resolve = value => value === id ? template : value
  if (relations) entity.relations = Object.fromEntries(entries(relations)
    .map(([name,value]) => [name, Array.isArray(value) ? value.map(resolve) : resolve(value)]))
  const ui = { ...home.build.ui.entities[brushSource(view, id)], label }
  work.templates.push({ id: template, label, entity, ui, ...(view.entities[id].hidden && { hidden: true }) })
  return { title: 'Добавить в шаблоны', id, lines: [label + ' · ' + type,
    'Сохранятся исходные значения полей без временных статусов и прав управления.',
    'Шаблон будет доступен ведущему в этой партии и её сохранении.'] }
}

export function editLayer(home, edit, env) {
  const work = home.workshop ? structuredClone(home.workshop) : emptyLayer()
  const { catalog } = env
  const { kind, id } = record(edit, 'Правка')
  let result
  switch (kind) {
    case 'create':
      result = createObjects(work, home, edit, env)
      break
    case 'convert':
      result = member(work, home, edit, env)
      break
    case 'access':
      result = changeAccess(work, home, edit, env)
      break
    case 'capture':
    case 'rename': {
      record(edit, 'Правка', ['kind','id','label'])
      const label = checkedName(edit.label)
      const live = catalog.entities.find(item => item.id === id)
      requireValue(live, 'Объект больше не доступен.')
      if (kind === 'capture') result = capture(work, home, id, label, env.view)
      else {
        requireValue(live.authored, 'Сохраните копию кисти как шаблон, чтобы дать ей новое имя.')
        requireValue(live.label !== label, 'Введите новое название.')
        replace(work.labels, { id, label })
        result = { title: 'Переименовать объект', id, lines: [id, live.label + ' → ' + label] }
      }
      break
    }
    case 'forget': {
      record(edit, 'Шаблон', ['kind','source'])
      const row = env.entriesById.get(edit.source)
      requireValue(row?.item.kind === 'personal', 'Удалить можно только шаблон этой партии.')
      work.templates = work.templates.filter(r => r.id !== row.origin)
      result = { title: 'Удалить шаблон', lines: [row.item.label, 'Созданные объекты сохранятся.'] }
      break
    }
    case 'map': {
      record(edit, 'Карта', ['kind','width','height','grid'])
      requireValue(catalog.canAddMap, 'Для первой карты нужен пустой стол в свободном режиме.')
      work.map = { width: edit.width, height: edit.height, grid: edit.grid }
      firstMap(work.map, home.build.grid)
      result = { title: 'Добавить карту', lines: [(edit.grid === 'hex' ? 'Гексы' : 'Квадраты') +
        ' · ' + edit.width + ' × ' + edit.height, 'Измените проходимость клеток кистью.'] }
      break
    }
    case 'group': {
      record(edit, 'Образцы', ['kind','source','id'])
      let group = env.group
      const old = id === undefined ? null : catalog.entities.find(row => row.id === id)
      if (edit.source !== undefined) {
        const root = env.entriesById.get(edit.source)
        requireValue(root?.item.linked, 'Выберите связанный шаблон из этой кампании.')
        if (id !== undefined) requireValue(old?.blank && !old.position,
          'Для группы выберите заготовку вне карты.')
        group = planEntityGroup({
          templates: home.stock.templates, schema: env.schema, root: root.origin,
          existing: Object.keys(home.build.script.entities), participants: home.build.scene.participants,
          target: id,
        })
      } else requireValue(id === undefined, 'Для замены заготовки выберите образец.')
      requireValue(group && group.members.length > 1, 'В этом проекте сейчас нет доступной группы.')
      requireValue(!group.missing.length, 'Сначала заполните обязательные связи образца или назначьте владельца.')
      const ids = new Map(group.members.map(({ id: source }, index) =>
        [source, index ? env.next() : id ?? catalog.nextId]))
      const rows = groupInstances(group, ids)
      for (const row of rows) {
        const target = old && row.id === id
        const base = target && home.stock.script.entities[id]
        const ui = { ...fillCard(target && home.build.ui.entities[id], row.ui), label: row.label }
        if (target && work.access) delete work.access.entities[id]
        replace(work.objects, { id: row.id, entity: row.entity, ui,
          concealed: !!row.hidden || !!(target && home.build.scene.hidden.includes(id)), participant: target ? old.participant : false,
          ...(base && { replaces: base.type }) })
      }
      if (old) work.labels = work.labels.filter(row => row.id !== id)
      result = { title: 'Добавить связанные образцы', id: rows[0].id, replace: old ? [id] : [],
        group: { labels: rows.map(row => row.label) },
        lines: [old ? 'Поля и название заготовки заменятся. Её ID, участие и видимость сохранятся.'
          : 'Вне карты, без управления и очереди. Видимость определяется правилами стола.',
          ...rows.map(row => row.id + ' · ' + row.label + (row.hidden ? ' · Скрыт от игроков' : '')),
          ...(group.omitted.length ? ['Без необязательных ссылок на ' + group.omitted.join(', ')] : [])] }
      break
    }
    case 'formula': {
      record(edit, 'Формула', ['kind','id','expression'])
      const formula = catalog.formulas.find(row => row.id === id)
      requireValue(formula, 'Выберите формулу действующих правил.')
      text(edit.expression, 'Выражение', 65536)
      const expression = edit.expression.trim()
      requireValue(formula.expression !== expression, 'Введите новое выражение.')
      if (formula.original === expression) work.formulas = work.formulas.filter(row => row.id !== id)
      else replace(work.formulas, { id, expression })
      result = { title: 'Изменить формулу', lines: [formula.group + ' · ' + formula.label,
        'Правила изменятся для всех подходящих объектов. Уже выполненные действия не переигрываются.'] }
      break
    }
    default: throw Error('Выберите действие мастерской.')
  }
  return { ...result, work }
}
