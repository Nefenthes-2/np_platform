// Scene references belong to the authoring layer. Engine alone decides which
// transitions and actions a player can actually perform at runtime.
import {
  catalogue, check, entries, fieldsOf, get, group, identifier, list, names, own, projectKey, record, same, sceneBoards, set,
  setMembership,
} from './model.js'
import { terrainOf } from './board.js'
import { isLayer, layerIssue } from '../shared/zone-layers.js'
import { checkUnlinked, layerPreview } from './zone-paint.js'
import { checkInitiative, initiativeFields, initiativeIssue } from './initiative.js'
import { checkTeams, checkTeamZone } from './teams.js'

export const builtins = {
  Travel: { label: 'Путешествие', flow: 'free' },
  Fight: { label: 'Бой', flow: 'turns' },
}
export const afterLimit = 64

export const canonical = id => id === 'free' ? 'Travel' : id === 'turns' ? 'Fight' : id
export const modeIds = scene => [...new Set([...names(builtins), ...names(scene?.modes)])]
export const modeName = (scene, id) => {
  const key = canonical(id)
  const label = get(scene?.modes, key)?.label
  return typeof label === 'string' && label.trim() ? label : get(builtins, key)?.label || String(key ?? '—')
}
export const flowName = flow => flow === 'turns' ? 'По ходам' : flow === 'free' ? 'Свободный' : 'Порядок не задан'
export function modeSummary(scene, id = scene?.mode) {
  const key = canonical(id)
  if (!modeIds(scene).includes(key)) return 'Не найден режим «' + (key ?? '—') + '»'
  const def = get(scene?.modes, key) ?? get(builtins, key)
  return modeName(scene, key) + ' · ' + flowName(def?.flow)
}

export function actionNames(source, inspection) {
  const result = new Set()
  for (const [, type] of entries(inspection?.schema?.types ?? source.rules?.types)) {
    const groups = [type?.actions, type?.grants, ...entries(type?.statuses).map(([, status]) => status?.grants)]
    for (const group of groups) for (const key of names(group)) result.add(key)
  }
  return [...result]
}

export function movementNames(source, inspection) {
  return actionNames(source, inspection).filter(key => get(source.campaign.ui?.actions, key)?.input?.kind === 'cell')
}

export function setStart(scene, id) {
  check(modeIds(scene).includes(canonical(id)), 'Выберите существующий начальный режим.')
  scene.mode = id
}

function checkRoster(scene, ids) {
  if (ids === undefined) return
  const allowed = new Set(list(scene.participants))
  check(Array.isArray(ids) && ids.every(id => allowed.has(id)), 'Проверьте участников. Выбирать можно только из состава сцены.')
  check(new Set(ids).size === ids.length, 'Участник указан дважды.')
}

export function conditionFields(source, inspection) {
  const byType = new Map(), options = new Map()
  for (const [id, { entity }] of catalogue(source)) {
    const type = entity?.type
    if (!byType.has(type)) {
      const fields = entries(fieldsOf(source, inspection, type))
        .filter(([, field]) => field?.type === 'Boolean' || (!inspection?.schema && field?.computed))
        .map(([name]) => name)
      byType.set(type, fields)
    }
    if (byType.get(type).length) options.set(id, byType.get(type))
  }
  return options
}

function checkCondition(rule, conditions, title) {
  check(record(rule) && conditions.get(rule.id)?.includes(rule.field),
    'В условии ' + title + ' выберите существующее логическое поле объекта.')
  check(!own(rule, 'equals') || typeof rule.equals === 'boolean',
    'В условии ' + title + ' выберите «Да» или «Нет».')
}

// Automatic transitions are independent of manual player permissions (to).
// A cell action may be a spell. Only explicit movement is excluded here.
export function afterActions(actions, def) {
  const allowed = Array.isArray(def.actions) ? new Set(def.actions) : null
  const movement = new Set(list(def.movement))
  return [...actions].filter(name => (!allowed || allowed.has(name)) && !movement.has(name))
}

function checkAfter(id, def, allowed, actions, conditions) {
  if (!own(def, 'after')) return
  check(Array.isArray(def.after) && def.after.length <= afterLimit,
    'После действий допускается список из ' + afterLimit + ' переходов или меньше.')
  const available = new Set(afterActions(actions, def))
  def.after.forEach((rule, index) => {
    const prefix = 'После действия № ' + (index + 1) + ' · '
    check(record(rule) && actions.has(rule.action), prefix + 'выберите действие из правил.')
    check(!list(def.movement).includes(rule.action), prefix + 'перемещение не запускает переход.')
    check(available.has(rule.action), prefix + 'включите «' + rule.action + '» в доступные действия режима.')
    const destination = canonical(rule.to)
    check(allowed.has(destination), prefix + 'выберите существующий режим.')
    check(destination !== id, prefix + 'нельзя переходить в тот же режим.')
    if (own(rule, 'when')) checkCondition(rule.when, conditions, 'перехода после действия № ' + (index + 1))
  })
}

function checkMode(scene, id, def, allowed, actions, movement, conditions) {
  projectKey(id)
  check(canonical(id) === id, 'Имена free и turns зарезервированы. Выберите другой ID режима.')
  check(record(def) && ['turns', 'free'].includes(def.flow), 'Задайте порядок действий в режиме.')
  const base = get(builtins, id)
  check(!base || base.flow === def.flow, 'У встроенного режима нельзя изменить порядок действий.')
  if (own(def, 'blockPieces')) {
    check(def.flow === 'free', 'Проход через фигуры настраивается только в свободном режиме.')
    check(typeof def.blockPieces === 'boolean', 'Преграда из фигур должна быть включена или выключена.')
  }
  if (own(def, 'label')) check(typeof def.label === 'string' && def.label.trim() && def.label.length <= 256 &&
    !def.label.includes('\0'), 'Длина названия режима должна быть от 1 до 256 символов.')
  if (own(def, 'stepEnd')) check(def.flow === 'free',
    'Событие после шага доступно только в свободном режиме. В разделе «События» выберите для «После шага» вариант «По умолчанию».')
  for (const name of ['stepStart', 'turnStart', 'stepEnd']) {
    if (def[name] != null) {
      check(typeof def[name] === 'string' && def[name].length <= 256, 'Проверьте имя события NP Script.')
      identifier(def[name])
    }
  }
  checkRoster(scene, def.participants)
  for (const [key, title] of [['enterWhen', 'входа'], ['exitWhen', 'выхода']]) {
    if (!own(def, key)) continue
    checkCondition(def[key], conditions, title)
  }
  for (const [field, values, subject] of [
    ['to', allowed, 'Режим перехода'], ['actions', actions, 'Действие'], ['movement', movement, 'Действие перемещения'],
  ]) {
    if (!own(def, field)) continue
    check(Array.isArray(def[field]), 'Проверьте список «' + field + '».')
    const seen = new Set()
    for (const raw of def[field]) {
      const key = field === 'to' ? canonical(raw) : raw
      check(field !== 'to' || key !== id, 'Нельзя разрешить переход режима в себя.')
      check(!seen.has(key), 'Повтор в списке «' + subject + '» · ' + key + '.')
      check(values.has(key), subject + ' «' + key + '» отсутствует в проекте.')
      if (field === 'movement' && Array.isArray(def.actions))
        check(def.actions.includes(key), 'Включите «' + key + '» в доступные действия режима или уберите его из перемещений.')
      seen.add(key)
    }
  }
  checkAfter(id, def, allowed, actions, conditions)
}

// Preserve dictionary order on rename and keep aliases untouched. No implicit
// definition is written when opening an unmodified built-in mode.
export function writeMode(source, inspection, previous, id, def, start = false) {
  const scene = group(source.campaign, 'scene')
  const ids = new Set(modeIds(scene))
  check(previous === id || !ids.has(id), 'Такой ID режима уже занят.')
  check(!own(builtins, previous) || previous === id, 'Нельзя переименовать ID встроенного режима.')
  if (previous != null) ids.delete(previous)
  ids.add(id)
  checkMode(scene, id, def, ids, new Set(actionNames(source, inspection)), new Set(movementNames(source, inspection)),
    conditionFields(source, inspection))
  const zones = modeUses(scene, previous ?? id).zones
  checkTeams(scene, def, zones)
  checkInitiative(source, inspection, def, zones)
  const rename = previous != null && previous !== id
  if (rename) {
    check(own(scene.modes, previous), 'Исходный режим не найден.')
    scene.modes = Object.fromEntries(entries(scene.modes).map(([key, spec]) =>
      key === previous ? [id, def] : [key, spec]))
    if (canonical(previous) === previous) {
      if (scene.mode === previous) scene.mode = id
      for (const [, other] of entries(scene.modes)) {
        if (Array.isArray(other?.to)) other.to = other.to.map(target => target === previous ? id : target)
        for (const rule of list(other?.after)) if (rule?.to === previous) rule.to = id
      }
      for (const zone of modeUses(scene, previous).zones) zone.mode = id
      for (const timer of list(scene.timers)) {
        if (Array.isArray(timer?.modes)) timer.modes = timer.modes.map(key => key === previous ? id : key)
      }
    }
  } else if (own(scene.modes, id) || !own(builtins, id) || !same(def, { flow: builtins[id].flow })) {
    set(group(scene, 'modes'), id, def)
  }
  if (start && canonical(scene.mode) !== id) setStart(scene, id)
}

export function modeUses(scene, id) {
  return {
    initial: canonical(scene.mode) === id,
    incoming: entries(scene.modes).filter(([, spec]) => list(spec?.to).some(v => canonical(v) === id)).map(([key]) => key),
    automatic: entries(scene.modes).filter(([, spec]) => list(spec?.after)
      .some(rule => canonical(rule?.to) === id)).map(([key]) => key),
    zones: sceneBoards(scene).flatMap(([, board]) => list(board?.zones)).filter(zone => canonical(zone?.mode) === id),
    timers: list(scene.timers).filter(timer => list(timer?.modes).some(key => canonical(key) === id)),
  }
}

// A new participant automatically enters inherited rosters. Explicit rosters
// and zone selections are independent, including those on the other boards.
export function membershipConflicts(source, inspection, type, id) {
  const scene = source.campaign.scene
  const conflicts = []
  let available
  for (const [key, mode] of entries(scene?.modes)) {
    const field = mode?.initiative?.field
    if (!field) continue
    available ??= fieldsOf(source, inspection, type)
    if (get(available, field)?.type === 'Number') continue
    const { zones } = modeUses(scene, key)
    if (mode.participants !== undefined && !list(mode.participants).includes(id) &&
      !zones.some(zone => list(zone.participants).includes(id))) continue
    conflicts.push({ key, field, label: modeName(scene, key),
      fallback: mode.teams ? 'По порядку команд' : 'По приоритету типа',
      fields: initiativeFields(source, inspection, mode.participants, zones, type) })
  }
  return conflicts
}

// Check every decision before changing the roster. A null replacement is an
// explicit choice to use the normal order, never the default for an empty form.
export function includeParticipant(source, inspection, id, assignments, replacements = new Map()) {
  const scene = group(source.campaign, 'scene')
  if (list(scene.participants).includes(id)) return
  const type = catalogue(source).get(id)?.entity?.type
  const conflicts = membershipConflicts(source, inspection, type, id)
  for (const { key, label, field, fields } of conflicts) {
    const chosen = replacements.get(key)
    check(chosen === null || fields.includes(chosen),
      'В режиме «' + label + '» выберите замену для инициативы «' + field + '» или отмените добавление.')
  }
  setMembership(scene, id, true, assignments)
  for (const { key } of conflicts) {
    const mode = scene.modes[key], chosen = replacements.get(key)
    if (chosen === null) delete mode.initiative
    else mode.initiative.field = chosen
  }
}

export function zoneInitiativeIssue(source, inspection, modeId, participants) {
  if (!participants?.length) return ''
  const scene = source.campaign.scene
  const mode = get(scene.modes, canonical(modeId))
  const issue = initiativeIssue(source, inspection, mode?.initiative?.field, participants)
  return issue && issue + ' Измените состав зоны или инициативу в режиме «' + modeName(scene, modeId) + '» → «Состав».'
}

export function removeMode(scene, id, replacement) {
  check(own(scene.modes, id), 'Режим не найден.')
  if (!own(builtins, id)) {
    const { initial, incoming, automatic, zones, timers } = modeUses(scene, id)
    if (initial || zones.length || timers.length) {
      check(replacement && replacement !== id && modeIds(scene).includes(replacement), 'Выберите режим на замену.')
      for (const zone of zones) checkTeamZone(get(scene.modes, replacement), replacement, zone?.participants)
      if (initial) setStart(scene, replacement)
      for (const zone of zones) zone.mode = replacement
      for (const timer of timers) {
        const already = timer.modes.some(key => canonical(key) === canonical(replacement))
        timer.modes = already ? timer.modes.filter(key => key !== id) :
          timer.modes.map(key => key === id ? replacement : key)
      }
    }
    // Never redirect a player's permissions to an unrelated mode.
    for (const key of incoming) scene.modes[key].to = scene.modes[key].to.filter(v => v !== id)
    for (const key of automatic) {
      const def = scene.modes[key]
      const after = def.after.filter(rule => rule?.to !== id)
      set(def, 'after', after.length ? after : undefined)
    }
  }
  delete scene.modes[id]
  if (!names(scene.modes).length) delete scene.modes
}

export const cellKey = ({ x, y }) => x + ',' + y
export function zoneCells(scene, skip) {
  const cells = new Map()
  list(scene?.zones).forEach((zone, i) => {
    if (i !== skip && !isLayer(zone)) for (const cell of list(zone?.cells)) if (record(cell)) cells.set(cellKey(cell), i)
  })
  return cells
}

export function checkZone(scene, mode, participants) {
  check(modeIds(scene).includes(canonical(mode)), 'Укажите существующий режим для зоны.')
  checkRoster(scene, participants)
  checkTeamZone(get(scene.modes, canonical(mode)), canonical(mode), participants)
}

function cellProblem(tiles, point, occupied) {
  const { x, y } = point ?? {}
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || tiles[y]?.[x] == null) return 'Клетка вне карты'
  if (!(tiles[y][x] > 0)) return 'Клетка закрыта'
  if (occupied.has(cellKey(point))) return 'Зона уже занимает клетку'
}

export function removeZone(scene, index) {
  check(Number.isInteger(index) && index >= 0 && index < list(scene.zones).length, 'Зона не найдена.')
  checkUnlinked(scene, scene.zones[index])
  scene.zones.splice(index, 1)
  if (scene.zones.length === 0) delete scene.zones
}

export function paintZone(scene, tiles, points, index, mode, erase = false) {
  check(scene.zones === undefined || Array.isArray(scene.zones), 'Проверьте список зон в исходнике.')
  const zone = index == null ? null : list(scene.zones)[index]
  check(index == null || record(zone) && !isLayer(zone) && Array.isArray(zone.cells), 'Выберите существующую зону.')
  check(zone || !erase, 'Чтобы стереть клетки, сначала выберите зону.')
  const stroke = new Map([...points].map(p => [cellKey(p), p]))
  if (erase) {
    const remaining = zone.cells.filter(cell => !record(cell) || !stroke.has(cellKey(cell)))
    check(remaining.length !== zone.cells.length, 'Укажите клетку выбранной зоны.')
    if (remaining.length) zone.cells = remaining
    else { removeZone(scene, index); return null }
    return index
  }
  checkZone(scene, zone ? zone.mode : mode, zone?.participants)
  check(stroke.size, 'Укажите хотя бы одну клетку.')
  const others = zoneCells(scene, index)
  const effective = layerPreview(scene, tiles).tiles
  for (const [key, point] of stroke) {
    const reason = cellProblem(effective, point, others)
    check(!reason, reason + ' (' + key + ').')
  }
  if (!zone) {
    const zones = (scene.zones ??= [])
    zones.push({ mode, cells: [...stroke.values()] })
    return zones.length - 1
  }
  const existing = new Set(zone.cells.filter(record).map(cellKey))
  for (const [key, point] of stroke) if (!existing.has(key)) zone.cells.push(point)
  return index
}

// Local diagnostics remain available while NP Project reports an earlier error.
// A single bad brush stroke or a resized map should not flood the journal.
export function modeErrors(source, inspection) {
  const scene = source.campaign?.scene
  if (!record(scene)) return []
  const errors = []
  function verify(path, fn, info = {}) {
    try { fn() }
    catch (e) { errors.push({ code: 'MODE', path: 'campaign.scene.' + path, message: e.message, ...info }) }
  }
  const ids = new Set(modeIds(scene))
  verify('mode', () => check(ids.has(canonical(scene.mode)), 'Укажите начальный режим. ' + modeSummary(scene)))
  if (own(scene, 'modes')) {
    verify('modes', () => check(record(scene.modes), 'Ожидается словарь режимов.'))
    const actions = new Set(actionNames(source, inspection)), movement = new Set(movementNames(source, inspection))
    const conditions = conditionFields(source, inspection)
    for (const [id, def] of entries(scene.modes)) {
      verify('modes.' + id, () => {
        checkMode(scene, id, def, ids, actions, movement, conditions)
        const zones = modeUses(scene, id).zones
        checkTeams(scene, def, zones)
        checkInitiative(source, inspection, def, zones)
      }, { modeId: id })
    }
  }
  return errors.concat(zoneErrors(source, inspection))
}

export function zoneErrors(source, inspection) {
  const scene = source.campaign?.scene
  const errors = []
  if (own(scene, 'zones')) {
    if (!Array.isArray(scene.zones))
      return [{ code: 'MODE', path: 'campaign.scene.zones', message: 'Ожидается список зон.' }]
    const tiles = terrainOf(source, inspection), occupied = new Set(), ids = new Set()
    const effective = layerPreview(scene, tiles).tiles
    list(scene.zones).forEach((zone, i) => {
      try {
        check(record(zone), 'Ожидается описание зоны.')
        if (isLayer(zone)) {
          const issue = layerIssue(zone, { rows: scene.map ? tiles : null })
          check(!issue, [issue?.path, issue?.message].filter(Boolean).join(' · '))
          check(!ids.has(zone.id), 'Этот ID зоны уже занят на карте.')
          ids.add(zone.id)
          return
        }
        checkZone(scene, zone.mode, zone.participants)
        check(scene.map, 'Для зоны перехода нужна карта.')
        check(list(zone.cells).length, 'Выберите клетки зоны на карте.')
        for (const point of zone.cells) {
          const reason = cellProblem(effective, point, occupied)
          check(!reason, reason + ' (' + point?.x + ', ' + point?.y + ').')
          occupied.add(cellKey(point))
        }
      } catch (e) {
        errors.push({ code: 'MODE', path: 'campaign.scene.zones[' + i + ']', message: e.message, zoneIndex: i })
      }
    })
  }
  return errors
}
