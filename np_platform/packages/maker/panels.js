// UI layouts are definitions on types, independent of particular entity IDs.
// An absent override inherits the closest ancestor. An empty array opts out.
import { ancestry, catalogue, check, copy, entries, fieldsOf, get, group, list,
  names, own, projectKey, record, set } from './model.js'
import { actionNames } from './modes.js'

export const tabLimit = 12
export const rowLimit = 32

export function panelSet(source, type) {
  const layouts = source.campaign.ui?.panels
  const owner = ancestry(source, type).find(key => own(layouts, key))
  const tabs = owner ? get(layouts, owner) : undefined
  return { owner, local: owner === type && !!owner, tabs: list(tabs), malformed: owner && !Array.isArray(tabs) }
}

export function assignPanels(source, type, tabs) {
  check(own(source.rules.types, type), 'Выберите тип из правил.')
  if (tabs === undefined) {
    const ui = source.campaign.ui
    if (!own(ui?.panels, type)) return
    delete ui.panels[type]
    if (!names(ui.panels).length) delete ui.panels
    return
  }
  check(Array.isArray(tabs) && tabs.length <= tabLimit, 'Для типа допустимо до 12 вкладок.')
  set(group(source.campaign, 'ui', 'panels'), type, copy(tabs))
}

export function panelBindings(source, inspection, type) {
  const hero = fieldsOf(source, inspection, type)
  const when = [], each = new Map()
  for (const [name, field] of entries(hero)) {
    if (field.type === 'Boolean') when.push(name)
    if (!field.relation) continue
    const target = /^(?:List|Set)<([^<>]+)>$/.exec(field.type)?.[1]
    if (target && own(source.rules.types, target)) each.set(name, target)
  }
  return { when, each, actions: actionNames(source, inspection) }
}

export function nextTabId(tabs) {
  const keys = new Set(tabs.map(tab => tab?.id))
  let n = 1
  while (keys.has('tab' + n)) n++
  return 'tab' + n
}

function checkText(text, max, label) {
  check(typeof text === 'string' && text.trim() && text.length <= max && !text.includes('\0'),
    label + ' содержит от 1 до ' + max + ' символов.')
}

function checkWhen(allowed, when) {
  check(when === undefined || allowed.includes(when), 'Для условия выберите поле героя типа Boolean.')
}

function editableTabs(source, type) {
  const { owner, local, tabs, malformed } = panelSet(source, type)
  check(!malformed, 'Проверьте список вкладок типа «' + owner + '».')
  check(local || !owner, 'Сначала скопируйте вкладки родителя в этот тип.')
  if (!owner) assignPanels(source, type, tabs)
  return source.campaign.ui.panels[type]
}

export function writeTab(source, inspection, type, index, value) {
  const { tabs } = panelSet(source, type)
  const add = index === undefined
  check(add || own(tabs, index), 'Вкладка не найдена.')
  check(!add || tabs.length < tabLimit, 'У типа уже 12 вкладок.')
  projectKey(value.id)
  check(!tabs.some((tab, i) => tab?.id === value.id && index !== i), 'Вкладка с таким ID уже есть у этого типа.')
  checkText(value.label, 120, 'Название вкладки')
  checkWhen(panelBindings(source, inspection, type).when, value.when)
  const target = editableTabs(source, type)
  // Only header properties come from the form. Never overwrite another row.
  const next = add ? { id: value.id, label: value.label, rows: [] } : target[index]
  check(record(next), 'Проверьте вкладку в исходнике.')
  next.id = value.id
  next.label = value.label
  set(next, 'when', value.when)
  if (add) target.push(next)
}

export function writeRow(source, inspection, type, tab, index, value) {
  const bindings = panelBindings(source, inspection, type)
  const target = value.each === undefined ? type : bindings.each.get(value.each)
  check(target, 'Укажите связь героя со списком или множеством сущностей.')
  checkWhen(bindings.when, value.when)
  if (value.title !== undefined) checkText(value.title, 120, 'Заголовок')
  if (value.text !== undefined) checkText(value.text, 2048, 'Текст')
  const fields = fieldsOf(source, inspection, target)
  if (value.fields !== undefined) check(Array.isArray(value.fields) && value.fields.every(name => own(fields, name)),
    'Проверьте поля у типа «' + target + '».')
  if (value.actions !== undefined) check(Array.isArray(value.actions) && value.actions.every(name => bindings.actions.includes(name)),
    'Проверьте действия в правилах.')
  check(value.title || value.text || value.fields?.length || value.actions?.length,
    'Добавьте заголовок, текст, поле или действие.')
  const rows = editableTabs(source, type)[tab]?.rows
  check(Array.isArray(rows), 'Проверьте список строк вкладки.')
  if (index === undefined) {
    check(rows.length < rowLimit, 'На вкладке уже 32 строки.')
    rows.push(copy(value))
  } else {
    check(own(rows, index), 'Строка не найдена.')
    rows[index] = copy(value)
  }
}

export function practiceChoices(source) {
  const { participants, hidden } = source.campaign.scene ?? {}
  const all = catalogue(source)
  return list(participants).filter(id => all.has(id) && !list(hidden).includes(id))
}

export function writePractice(source, ids) {
  const allowed = practiceChoices(source)
  if (ids !== undefined) {
    check(Array.isArray(ids) && ids.length, 'Выберите хотя бы одного участника тренировки.')
    check(ids.every(id => allowed.includes(id)), 'Подходят только существующие участники, не скрытые от игроков.')
    check(new Set(ids).size === ids.length, 'Участник указан дважды.')
  }
  set(group(source.campaign, 'scene'), 'practice', ids && [...ids])
}
