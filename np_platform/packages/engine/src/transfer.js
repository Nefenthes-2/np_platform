import { isDeepStrictEqual as same } from 'node:util'
import { compileProject, describeProject } from '../../../script.js'
import { fieldMeta } from './fields.js'
import { level } from './access.js'
import { describeCommand } from './actions.js'
import { deltas } from './journal.js'
import { copyMeta } from './brush-objects.js'
import { isBrush } from './brushes.js'
import { open, refreshSight, sessionBuild, snapshot as saveLive } from './state.js'
import { preserveBoard } from './board-edits.js'
import { requireThat } from './protocol.js'
import { gridKind } from '../grid.js'
import { checkPlacements, workshopConflict, workshopPlan, workshopState } from './workshop.js'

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

function checkAccess(before, after, label) {
  const rank = { public: 0, protected: 1, owner: 2, private: 3 }
  compatible(rank[level(before)] <= rank[level(after)], 'Расширен доступ к ' + label + '.')
}

function checkScene(from, to, liveEdit = false) {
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
  if (!liveEdit) for (const [key, detail] of Object.entries(from.ui?.actions ?? {}))
    checkAccess(detail.visibility, to.ui?.actions?.[key]?.visibility, 'прежнему действию «' + key + '»')
}

function sameFields(before, after, type, oldFields, newFields, liveEdit) {
  for (const [name, old] of Object.entries(oldFields)) {
    const def = newFields[name]
    const path = type + '.' + name
    compatible(def && ['type', 'computed', 'constant', 'relation'].every(k => def[k] === old[k]),
      'Поле «' + path + '» удалено или изменило тип хранения.')
    if (!liveEdit) checkAccess(fieldMeta(before, type, name)?.visibility,
      fieldMeta(after, type, name)?.visibility, 'полю «' + path + '»')
  }
}

function checkRows(from, to, rows, left, right, replaced, liveEdit) {
  const checked = new Set()
  for (const [id, { type }] of Object.entries(rows)) {
    compatible(Object.hasOwn(from.script.entities, id) && from.script.entities[id].type === type,
      'Объект «' + id + '» не подтверждён исходной сборкой и журналом.')
    if (replaced?.has(id)) continue
    compatible(Object.hasOwn(to.script.entities, id) && to.script.entities[id].type === type,
      'Объект «' + id + '» удалён или изменил тип «' + type + '».')
    compatible(from.ui?.entities?.[id]?.ownerField === to.ui?.entities?.[id]?.ownerField,
      'Изменилось поле владельца у «' + id + '».')
    if (!liveEdit) {
      const before = from.ui?.entities?.[id], after = to.ui?.entities?.[id]
      checkAccess(before?.visibility, after?.visibility, 'объекту «' + id + '»')
      checkAccess(before?.inventoryVisibility ?? 'owner', after?.inventoryVisibility ?? 'owner', 'вещам «' + id + '»')
      compatible(before?.team === after?.team, 'Изменилась команда «' + id + '».')
    }
    if (checked.has(type)) continue
    checked.add(type)
    sameFields(from, to, type, left.types[type].fields, right.types[type].fields, liveEdit)
  }
  compatible(Object.keys(from.script.entities).length === Object.keys(rows).length,
    'В исходном снимке отсутствуют объекты сборки.')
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

function compareInputs(rows, updated, replaced) {
  for (const [id, row] of Object.entries(rows)) {
    if (replaced?.has(id)) continue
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

// В проверенном журнале остаются и снятые экземпляры, и отменённые
// штампы. Их ID заняты историей. Копия могла пережить свой образец.
function origins(journal) {
  const issued = new Map()
  for (const { kind, command, created } of journal) {
    if (kind !== 'stamp') continue
    const root = issued.get(command.source) ?? command.source
    for (const id of created) issued.set(id, root)
  }
  return issued
}

function withCopies(build, issued, live) {
  if (!issued.size) return build
  const entities = { ...build.script.entities }
  const labels = { ...build.ui?.entities }
  for (const [id, root] of issued) {
    compatible(!Object.hasOwn(entities, id), 'ID «' + id + '» уже использован для копии в этой партии.')
    compatible(Object.hasOwn(entities, root), 'Удалён образец «' + root + '» копии «' + id + '».')
    labels[id] = copyMeta(build, root)
    // У живой копии собственные значения. Новые поля получает из
    // умолчаний типа, не из стартовой позиции или связей образца.
    if (live?.has(id)) entities[id] = { type: entities[root].type }
  }
  return { ...build, script: { ...build.script, entities }, ui: { ...build.ui, entities: labels } }
}

function placements(build, before, after, replaced) {
  // Общая фигура может сейчас находиться за границами другой доски.
  // Сверяем её действительные координаты и условия появления, включая
  // эффекты статусов и вычисления на временно неактивных досках.
  for (const { scene: { map } } of build.atlas?.areas.values() ?? [build]) {
    if (!map) continue
    for (const id of map.pieces) {
      if (replaced?.has(id)) continue
      const gate = map.presence && Object.hasOwn(map.presence, id) && map.presence[id]
      compatible(before.get(id, map.x) === after.get(id, map.x) && before.get(id, map.y) === after.get(id, map.y) &&
        (!gate || before.get(id, gate) === after.get(id, gate)),
      'Новые правила изменяют положение или появление фигуры «' + id + '».')
    }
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
function relabelHistory(from, to, history, plan) {
  // Возврат полей заготовки в той же сборке сохраняет и публичные записи.
  if (from.id === to.id) return history
  const changedFields = plan?.liveEdit && !same(from.ui?.fields, to.ui?.fields)
  return history.map(entry => {
    const cmd = entry.command
    // Режимы и их названия уже сверены в checkScene.
    if (!cmd.actor || cmd.kind === 'mode') return entry
    const text = describeCommand(to, cmd)
    const now = level(to.ui?.actions?.[cmd.action]?.visibility)
    const was = level(from.ui?.actions?.[cmd.action]?.visibility)
    // У старого личного действия могло не быть списка свидетелей.
    // Подмена доступа на общий не делает эту запись публичной.
    const privateAction = entry.public && (cmd.kind === 'action' || cmd.kind === 'route') &&
      (now === 'private' || (!entry.witnesses && was === 'owner' && now !== 'owner'))
    // В исходном журнале закрытые числа хранятся только в receipts.
    // Если прежде не было ни одной публичной дельты, списка тоже нет.
    const closedValues = changedFields && entry.public && !entry.disclosed &&
      deltas(to, entry).some(({ id, field }) =>
        level(fieldMeta(from, from.script.entities[id].type, field)?.visibility) !== 'public')
    // После замены листа одинаковое имя поля может означать другой
    // ресурс. Не публикуем старые значения под новыми правами.
    const privateTarget = plan && entry.public && entry.refs.some(id => plan.replaced.has(id))
    const noSight = plan?.firstMap && to.scene.map.fog && entry.public && !entry.witnesses
    if (text === entry.text && !privateAction && !privateTarget && !noSight && !closedValues) return entry
    compatible(entry.text === describeCommand(from, cmd) && (!entry.public || entry.public.text === entry.text),
      'Не удалось проверить подпись записи ' + entry.revision + ' в исходном журнале.')
    const copy = { ...entry, text }
    if (privateAction || privateTarget) {
      delete copy.public
      delete copy.witnesses
      delete copy.modifierReaders
      delete copy.disclosed
    } else if (entry.public) {
      copy.public = { ...entry.public, text }
      if (closedValues) copy.disclosed = []
      if (noSight) {
        copy.witnesses = []
        delete copy.modifierReaders
        delete copy.disclosed
      }
    }
    return copy
  })
}

function describeChanges(before, after, next, schema, replaced) {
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
    if (replaced?.has(id)) {
      if (values.length < 24) values.push(label + ' · заготовка заменена на «' + type + '»')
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
  return { values, affected, added, ...(replaced && { replaced: replaced.size }) }
}

function migrate(from, to, saved, previous, plan) {
  const replaced = plan?.replaced
  for (const { kind, command } of saved.journal) {
    if (kind !== 'modifier') continue
    const action = command.action
    compatible(same(from.ui?.actions?.[action]?.modifier, to.ui?.actions?.[action]?.modifier),
      'Изменилась привязка ситуационной поправки «' + action + '».')
  }
  const { entities: rows, seed, entityOrder } = saved.world
  const old = previous?.world ?? compileProject(from.script, { state: saved.world })
  const left = old.schema(), right = describeProject(to.script)
  if (previous) {
    const issued = origins(saved.journal)
    from = withCopies(from, issued, previous.build.created)
    to = withCopies(to, issued, previous.build.created)
  }
  checkRows(from, to, rows, left, right, replaced, plan?.liveEdit)
  const ids = [...(entityOrder ?? Object.keys(rows)), ...Object.keys(to.script.entities).filter(id => !Object.hasOwn(rows, id))]
  const entities = Object.fromEntries(ids.map(id => [id, Object.hasOwn(rows, id) && !replaced?.has(id)
    ? newInputs(rows[id], to.script.entities[id]) : to.script.entities[id]]))
  const next = compileProject({ ...to.script, entities }, { seed })
  const world = next.save()
  if (!same(ids, next.ids)) world.entityOrder = ids
  compareInputs(rows, world.entities, replaced)
  if (plan) {
    compatible(world.seed === seed, 'Перестройка не должна требовать нового броска.')
    for (const id of plan.fresh) {
      for (const [name, value] of Object.entries(to.script.entities[id].fields ?? {})) {
        if (typeof value === 'number') compatible(world.entities[id].fields?.[name] === value,
          'Правила ограничивают начальное значение «' + id + '.' + name + '».')
      }
    }
  }
  terrain(from.scene, old, next)
  if (previous) placements(previous.build, old, next, replaced)
  const changes = describeChanges({ engine: old, schema: left, rows }, next, to, right, replaced)
  const state = { ...saved, buildId: to.id, world, journal: relabelHistory(from, to, saved.journal, plan) }
  return { state, changes }
}

// Оба проекта уже собраны NP Project. Нужен свежий снимок самой сессии.
export function transferState(from, to, saved) {
  compatible(saved.buildId === from.id && from.projectId && to.id && from.id !== to.id,
    'Для переноса нужна другая сборка текущей кампании.')
  checkScene(from, to)
  if (!saved.journal.some(entry => isBrush(entry.kind))) return migrate(from, to, saved)
  try {
    // Состав и размещение копий подтверждает штатная загрузка журнала.
    // Новая сборка обязана восстановить их без добавления в проект.
    const previous = open(sessionBuild(from), saved)
    const result = migrate(from, to, saved, previous)
    open(sessionBuild(to), result.state)
    return result
  } catch (error) {
    if (error.code === 'INCOMPATIBLE') throw error
    compatible(false, 'Не удалось перенести изменения кистей. ' + error.message)
  }
}

// Только доверенное приложение после сборки обеих редакций. Ни история,
// ни параметры из файла не приобретают этим путём полномочий ведущего.
export function transferWorkshop(from, to, saved, options = {}) {
  const { state, changes } = prepareWorkshop(from, to, saved, options)
  return { state, changes }
}

// Живую ветвь передаёт только метод сессии. Берём уже проверенный мир
// и его свежий снимок. Новый мир проверяем один раз и передаём напрямую
// следующей сессии, не восстанавливая заново обе стороны.
export function prepareWorkshop(from, to, saved, options, current, limits) {
  let plan
  try {
    // Только живой стол может вернуть одну заготовку к значениям своей сборки.
    const reset = current && from === to
    compatible(saved?.buildId === from.id && from.projectId && to.id && (from.id !== to.id || reset),
      'Для мастерской нужна другая сборка текущей кампании.')
    const previous = current ?? open(sessionBuild(from), saved)
    plan = workshopPlan(from, to, previous, options)
    plan.liveEdit = !!current
    if (reset) compatible(plan.replaced.size === 1, 'Для возврата значений выберите одну заготовку.')
    checkScene(from, { ...to, scene: plan.scene }, plan.liveEdit)
    // Берём нормализованный состав и режим также для ранних снимков.
    // Исходные pending не подменяем служебной блокировкой после open.
    const snapshot = current ? saved : { ...structuredClone(saved), mode: previous.state.mode, roster: previous.state.roster }
    const result = migrate(from, to, snapshot, previous, plan)
    if (reset) {
      const [id] = plan.replaced
      compatible(!same(saved.world.entities[id].fields, result.state.world.entities[id].fields),
        'Правка не меняет партию.')
    }
    const build = sessionBuild(to)
    workshopState(from, to, build, result.state, plan)
    const live = open(build, result.state, undefined, limits)
    checkPlacements(live, plan.fresh)
    if (plan.replaceMap) preserveBoard(previous, live)
    if (current) {
      // Ни опции createSession, ни снимок не могут подтвердить места.
      live.state.pending = [...current.state.pending]
      refreshSight(live, live.fog, plan.replaceMap ? undefined : { retained: current.fog?.sources })
    }
    // После импорта кодируем стоимость относительно нового настила.
    // Состояние из файла не получает подтверждённых мест живого стола.
    if (plan.replaceMap) result.state = { ...saveLive(live), pending: result.state.pending }
    return { ...result, build, live }
  } catch (error) {
    if (error.code === 'INCOMPATIBLE') throw error
    compatible(false, 'Не удалось применить правки мастерской. ' + workshopConflict(error, plan))
  }
}
