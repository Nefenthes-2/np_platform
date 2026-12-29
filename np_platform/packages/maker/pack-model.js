// Authoring only. Project decides the effective order, winners, skipped
// packages, validity and build ID. Never derive them from the order on screen.
import { check, copy, entries, get, group, list, names, own, projectKey, record, set } from './model.js'

export const sections = [
  ['entities', 'Сущности'], ['types', 'Типы'], ['maps', 'Карты'],
  ['modes', 'Режимы'], ['generators', 'Вылазки'], ['assets', 'Изображения'],
]

export function uniqueId(used, prefix) {
  let n = 1
  const ids = new Set(used)
  while (ids.has(prefix + n)) n++
  return prefix + n
}

export function priorityOf(value) {
  if (value === '') return undefined
  const number = Number(value)
  check((typeof value === 'number' || typeof value === 'string' && /^[-+]?\d+$/.test(value)) &&
    Number.isInteger(number) && number >= -2147483648 && number <= 2147483647,
  'Приоритет должен быть целым числом от −2147483648 до 2147483647.')
  return number
}

function clearSetting(project, id) {
  if (!record(project.pack_settings)) return
  delete project.pack_settings[id]
  if (!names(project.pack_settings).length) delete project.pack_settings
}

// The default is enabled. Undefined means that a local priority is removed,
// including when the published priority is itself zero.
export function configure(project, id, key, value) {
  check(['enabled', 'priority'].includes(key) && project.packs.some(p => p?.id === id), 'Выберите пакет.')
  const setting = group(project, 'pack_settings', id)
  set(setting, key, key === 'enabled' ? value === false ? false : undefined : priorityOf(value))
  if (!names(setting).length) clearSetting(project, id)
}

export function removePack(project, index) {
  const [pack] = project.packs.splice(index, 1)
  if (typeof pack?.id === 'string' && !project.packs.some(p => p?.id === pack.id)) clearSetting(project, pack.id)
}

export function putPack(project, pack, index = -1) {
  check(record(pack) && pack.format === 2, 'Пакет должен иметь format 2.')
  const packs = project.packs ??= []
  projectKey(pack.id)
  check(typeof pack.version === 'string' && pack.version.trim(), 'Укажите версию пакета.')
  check(!packs.some((p, i) => i !== index && p?.id === pack.id), 'Этот ID уже занят. Измените ID нового пакета.')
  check(index < 0 || packs[index]?.id === pack.id, 'ID подключённого пакета нельзя изменить. Создайте новый пакет.')
  check(!own(pack.rules, 'entities'), 'Используйте раздел entities самого пакета.')
  if (index < 0) packs.push(copy(pack))
  else packs[index] = copy(pack)
}

export function packRows(source, report) {
  const layers = new Map()
  for (const layer of list(report?.layers)) if (layer.kind === 'pack') layers.set(layer.id, layer)
  const counts = new Map()
  for (const entry of list(report?.entries)) if (entry.overlap) {
    for (const { id } of entry.sources) counts.set(id, (counts.get(id) || 0) + 1)
  }
  return list(source.packs).map((pack, index) => {
    const id = pack?.id
    const layer = layers.get(id)
    const setting = get(source.pack_settings, id)
    return {
      index, id, pack, layer, enabled: setting?.enabled !== false,
      original: pack?.priority ?? 0, overridden: own(setting, 'priority'),
      priority: layer?.effective ?? setting?.priority ?? pack?.priority ?? 0,
      policy: pack?.conflict_policy ?? 'fluid', count: counts.get(id) || 0,
    }
  })
}

export function issuesOf(answer) {
  const seen = new Set()
  return [...list(answer?.errors), ...list(answer?.report?.errors)].map(error => {
    // The desktop diagnostic includes its path, the Project report separates it.
    const prefix = error.path + ': '
    return error.message.startsWith(prefix) ? { ...error, message: error.message.slice(prefix.length) } : error
  }).filter(error => {
    const key = JSON.stringify([error.path, error.code, error.message])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function chooseBoard(project, boardId, mapId, catalog, operation) {
  const { campaign } = project
  const { scene } = campaign
  const board = scene.id === boardId ? scene : get(scene.atlas?.boards, boardId)
  if (operation !== 'unbind') {
    check(record(board), 'Выберите доску сцены.')
    const entry = get(catalog, mapId)
    check(record(entry?.map), 'Выберите карту в каталоге.')
    if (operation === 'bind') return set(group(campaign, 'map_bindings'), boardId, mapId)
    check(operation === 'copy', 'Выберите действие с картой.')
    board.map = copy(entry.map)
    if (own(entry, 'zones')) board.zones = copy(entry.zones)
  }
  if (record(campaign.map_bindings)) {
    delete campaign.map_bindings[boardId]
    if (!names(campaign.map_bindings).length) delete campaign.map_bindings
  }
}

// Addresses are arrays even when an ID looks like a dotted path. Only write
// explicit campaign patches. Built-in rules and the contributing packs stay intact.
export function campaignAddress(path) {
  if (!Array.isArray(path) || path.length < 2 || !path.every(s => typeof s === 'string' && s && s !== '__proto__')) return
  if (path[0] === 'modes') return ['scene', ...path]
  if (['rules', 'entities', 'maps', 'ui'].includes(path[0])) return path
}

function compactField(campaign, parts) {
  if (parts.length !== 6 || parts[0] !== 'rules' || parts[1] !== 'types' || parts[3] !== 'fields') return
  const raw = parts.slice(0, -1).reduce((value, key) => get(value, key), campaign)
  if (!record(raw)) return raw
}

export function currentPatch(project, path) {
  const parts = campaignAddress(path)
  if (!parts) return
  const raw = compactField(project.campaign, parts)
  if (raw !== undefined && parts.at(-1) === 'default') return raw
  return parts.reduce((value, key) => get(value, key), project.campaign)
}

export function writePatch(project, path, value) {
  let parts = campaignAddress(path)
  check(parts, 'У этого свойства нет отдельного слоя кампании.')
  const raw = compactField(project.campaign, parts)
  if (raw !== undefined) {
    // A short field definition is a default, not a nested dictionary.
    if (parts.at(-1) === 'default' && !record(value)) parts = parts.slice(0, -1)
    else if (value !== undefined) set(group(project.campaign, ...parts.slice(0, -2)), parts.at(-2), { default: raw })
  }
  if (value !== undefined) {
    set(group(project.campaign, ...parts.slice(0, -1)), parts.at(-1), copy(value))
    return
  }
  // Remove just this override. Preserve siblings, unrelated campaign fields
  // and empty scene or UI dictionaries that the original document may use.
  let current = project.campaign
  const parents = []
  for (const part of parts.slice(0, -1)) {
    if (!record(get(current, part))) return
    parents.push([current, part])
    current = current[part]
  }
  if (!own(current, parts.at(-1))) return
  delete current[parts.at(-1)]
  while (parents.length && !names(current).length) {
    const [parent, key] = parents.pop()
    if (parent === project.campaign && ['ui', 'entities', 'scene'].includes(key)) break
    delete parent[key]
    current = parent
  }
}

export function validateSourceTransition(previous, next) {
  check(next.pack_format === previous.pack_format,
    'Для перехода на объединение по свойствам откройте «Кампания → Правила и пакеты» и сохраните копию.')
  if (previous.pack_format !== 2) {
    const ids = source => list(source.packs).map(pack => pack?.id)
    check(JSON.stringify(ids(previous)) === JSON.stringify(ids(next)) && !own(next, 'pack_settings'),
      'Меняйте состав пакетов в копии через «Кампания → Правила и пакеты».')
  }
}

export function summaryOf(pack) {
  const counts = [
    ['сущностей', names(pack.entities).length], ['разделов правил', names(pack.rules).length],
    ['карт', names(pack.maps).length], ['режимов', names(pack.modes).length],
    ['вылазок', list(pack.generators).length], ['изображений', names(pack.assets).length],
    ['групп интерфейса', entries(pack.ui).length],
  ]
  return counts.filter(([, count]) => count).map(([label, count]) => label + ' · ' + count).join('    ') ||
    'Пустой пакет. Добавьте правку поля или откройте JSON.'
}
