import { isDeepStrictEqual as same } from 'node:util'
import { compileProject, describeProject } from '../../../script.js'
import { fieldMeta } from './fields.js'
import { describeCommand } from './actions.js'
import { requireThat } from './protocol.js'
import { gridKind } from '../grid.js'

function compatible(ok, why) {
  requireThat(ok, 'INCOMPATIBLE', why)
}

function sceneShape(scene) {
  const shape = structuredClone(scene)
  delete shape.practice
  // Состав и история переходов остаются прежними. Список доступных
  // действий можно расширить, сохранив выбор участников и карту.
  for (const mode of Object.values(shape.modes ?? {})) delete mode.actions
  return shape
}

function checkScene(from, to) {
  compatible(from.projectId === to.projectId, 'Другой проект. Нужна редакция «' + from.projectId + '».')
  const history = sceneShape(from.scene)
  const next = sceneShape(to.scene)
  // Даже при одинаковом scene смена политики правил может изменить
  // соседство клеток, путь из журнала и геометрию памяти разведки.
  for (const { map } of [history, ...Object.values(history.atlas?.boards ?? {})]) {
    if (map) compatible(gridKind(from.grid, map) === gridKind(to.grid, map),
      'Изменилась сетка карты. Для другой геометрии начните отдельную партию.')
  }
  for (const key of new Set([...Object.keys(history), ...Object.keys(next)]))
    compatible(same(history[key], next[key]),
      'Изменилось scene.' + key + '. Сохраните прежнюю структуру сцены для переноса партии.')
  for (const [id, mode] of Object.entries(from.scene.modes ?? {})) {
    const allowed = to.scene.modes[id].actions
    compatible(!allowed || mode.actions?.every(a => allowed.includes(a)),
      'Режим «' + id + '» ограничивает прежние действия.')
  }
  for (const [key, detail] of Object.entries(from.ui?.actions ?? {})) {
    const rank = { public: 0, owner: 1, gm: 2 }
    const before = detail.visibility ?? 'public', after = to.ui?.actions?.[key]?.visibility ?? 'public'
    compatible(rank[before] <= rank[after], 'Расширен доступ к прежнему действию «' + key + '».')
  }
}

function sameFields(before, after, type, oldFields, newFields) {
  for (const [name, old] of Object.entries(oldFields)) {
    const def = newFields[name]
    const path = type + '.' + name
    compatible(def && ['type', 'computed', 'constant', 'relation'].every(k => def[k] === old[k]),
      'Поле «' + path + '» удалено или изменило тип хранения.')
    const access = project => fieldMeta(project, type, name)?.visibility ?? 'public'
    const was = access(before), now = access(after)
    compatible(was === now || was === 'public' || now === 'gm', 'Расширен доступ к полю «' + path + '».')
  }
}

function checkRows(from, to, rows, left, right) {
  const checked = new Set()
  for (const [id, { type }] of Object.entries(rows)) {
    compatible(Object.hasOwn(to.script.entities, id) && to.script.entities[id].type === type,
      'Объект «' + id + '» удалён или изменил тип «' + type + '».')
    compatible(from.ui?.entities?.[id]?.ownerField === to.ui?.entities?.[id]?.ownerField,
      'Изменилось поле владельца у «' + id + '».')
    if (checked.has(type)) continue
    checked.add(type)
    sameFields(from, to, type, left.types[type].fields, right.types[type].fields)
  }
}

function newInputs(row, start) {
  // Новые обязательные поля разрешается заполнить в Maker. Изменённые
  // стартовые значения для старых полей не заменяют результаты партии.
  const result = { ...row }
  for (const part of ['fields', 'relations', 'constants']) {
    if (start[part]) result[part] = { ...start[part], ...row[part] }
  }
  return result
}

function compareInputs(rows, updated) {
  for (const [id, row] of Object.entries(rows)) {
    for (const part of ['fields', 'relations', 'constants', 'statuses']) {
      for (const [name, value] of Object.entries(row[part] ?? {})) {
        compatible(same(updated[id][part]?.[name], value),
          'Новые правила изменяют сохранённое значение «' + id + '.' + name + '». Проверьте границы и состояния.')
      }
    }
  }
}

function terrain(scene, before, after) {
  for (const { map } of [scene, ...Object.values(scene.atlas?.boards ?? {})]) {
    const t = map?.terrain
    if (!t || Array.isArray(t)) continue
    // cost:null в памяти разведки относится к настилу самого снимка.
    compatible(same(before.get(t.id, t.field), after.get(t.id, t.field)),
      'Изменилась поверхность карты «' + t.id + '.' + t.field + '». Для другой карты начните отдельную партию.')
  }
}

function brief(value) {
  if (value === null) return '—'
  if (typeof value === 'boolean') return value ? 'да' : 'нет'
  if (Array.isArray(value)) return 'список (' + value.length + ')'
  if (typeof value === 'object') return 'запись'
  const text = String(value)
  return text.length > 48 ? text.slice(0, 47) + '…' : text
}

// Подписи хранятся и в журнале, и в его публичной части. Обычная
// загрузка проверяет их по текущему проекту. Меняем только представление
// проверенной команды, без повторного исполнения и выдачи новых прав.
function relabelHistory(from, to, history) {
  return history.map(entry => {
    const cmd = entry.command
    // Режимы и их названия уже сверены в checkScene.
    if (!cmd.actor || cmd.kind === 'mode') return entry
    const text = describeCommand(to, cmd)
    const privateAction = entry.public && (cmd.kind === 'action' || cmd.kind === 'route') &&
      to.ui?.actions?.[cmd.action]?.visibility === 'gm'
    if (text === entry.text && !privateAction) return entry
    compatible(entry.text === describeCommand(from, cmd) && (!entry.public || entry.public.text === entry.text),
      'Не удалось проверить подпись записи ' + entry.revision + ' в исходном журнале.')
    const copy = { ...entry, text }
    if (privateAction) {
      delete copy.public
      delete copy.witnesses
      delete copy.disclosed
    } else if (entry.public) copy.public = { ...entry.public, text }
    return copy
  })
}

function describeChanges(before, after, next, schema) {
  const values = []
  let affected = 0, added = 0
  for (const id of after.ids) {
    const type = next.script.entities[id].type
    const label = next.ui?.entities?.[id]?.label ?? id
    if (!Object.hasOwn(before.rows, id)) {
      if (values.length < 24) values.push(label + ' · новый объект «' + type + '»')
      added++
      continue
    }
    const old = before.schema.types[type].fields
    for (const name of Object.keys(schema.types[type].fields)) {
      const known = Object.hasOwn(old, name)
      const was = known ? before.engine.get(id, name) : null
      const now = after.get(id, name)
      if (known && same(was, now)) continue
      affected++
      const field = fieldMeta(next, type, name)?.label ?? name
      if (values.length < 24) values.push(label + ' · ' + field + '   ' +
        (known ? brief(was) + ' → ' + brief(now) : 'новое поле · ' + brief(now)))
    }
  }
  return { values, affected, added }
}

// Оба проекта уже собраны NP Project. Нужен свежий снимок самой сессии.
// Обновлённое состояние можно принять только обычной проверкой createSession.
export function transferState(from, to, saved) {
  compatible(saved.buildId === from.id && from.projectId && to.id && from.id !== to.id,
    'Для переноса нужна другая сборка текущей кампании.')
  checkScene(from, to)
  const { entities: rows, seed, entityOrder } = saved.world
  const old = compileProject(from.script, { state: saved.world })
  const left = old.schema(), right = describeProject(to.script)
  checkRows(from, to, rows, left, right)
  const ids = [...(entityOrder ?? Object.keys(rows)), ...Object.keys(to.script.entities).filter(id => !Object.hasOwn(rows, id))]
  const entities = Object.fromEntries(ids.map(id => [id, Object.hasOwn(rows, id)
    ? newInputs(rows[id], to.script.entities[id]) : to.script.entities[id]]))
  const next = compileProject({ ...to.script, entities }, { seed })
  const world = next.save()
  if (!same(ids, next.ids)) world.entityOrder = ids
  compareInputs(rows, world.entities)
  terrain(from.scene, old, next)
  const changes = describeChanges({ engine: old, schema: left, rows }, next, to, right)
  const state = { ...saved, buildId: to.id, world, journal: relabelHistory(from, to, saved.journal) }
  return { state, changes }
}
