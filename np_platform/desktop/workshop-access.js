// Access is part of the GM's saved overlay. The original UI, role and
// ownership relations are never accepted as replacements from a client.
import { record, key, ensure } from '../packages/project/src/checks.js'
import { checkAccess, entityAccessKeys } from '../packages/project/src/access.js'
import { describeProject } from '../script.js'

const has = Object.hasOwn
const path = 'workshop.access'
const level = (value = 'public') => value === 'gm' ? 'private' : value
const assert = (ok, message) => ensure(ok, 'WORKSHOP', path, message)
const cardOf = ui => Object.fromEntries(entityAccessKeys.filter(k => ui?.[k] !== undefined).map(k => [k, ui[k]]))
const group = (rows, name) => has(rows, name) ? rows[name] : (rows[name] = {})
const names = { public: 'Всем', protected: 'Команде и владельцу', owner: 'Владельцу персонажа', private: 'Только ГМу' }

// A stamped copy follows its original even if some intermediate copies have
// been erased. The journal includes earlier IDs, which cannot be reissued.
export function brushSource(view, id) {
  for (let i = view.journal.length - 1; i >= 0; i--) {
    const row = view.journal[i]
    if (row.kind === 'stamp' && row.created?.includes(id)) id = row.command.source
  }
  return id
}

function originalCard(home, id) {
  const ui = home.workshop?.objects.find(row => row.id === id)?.ui ?? (home.stock ?? home.build).ui.entities[id]
  return cardOf(ui)
}

function policies(keys, meta, before, changes) {
  return [...keys].map(name => ({
    name, label: meta?.[name]?.label ?? name, visibility: level(meta?.[name]?.visibility),
    original: level(before?.[name]?.visibility), ...(changes && has(changes, name) && { changed: true }),
  }))
}

// Only the selected row is requested. Thousands of descriptions need not
// travel every time someone opens the creation or formula tab.
export function workshopAccess(home, view, id, schema = describeProject(home.build.script)) {
  const { build, stock = build, workshop } = home
  key(id, path)
  assert(has(build.script.entities, id) && has(view.entities, id), 'Выберите исходный объект в мастерской.')
  const { type } = build.script.entities[id]
  const author = build.ui.entities[id]
  const definition = schema.types[type]
  const actions = new Set([...Object.keys(definition.actions), ...view.entities[id].actions.map(a => a.name)])
  const family = new Set([id])
  for (const entry of view.journal) {
    if (entry.kind === 'stamp' && family.has(entry.command.source))
      for (const copy of entry.created) family.add(copy)
  }
  const copies = view.worldTools?.created?.filter(item => family.has(item)).length ?? 0
  return {
    id, type, copies, item: !!author?.ownerField, card: cardOf(author), original: originalCard(home, id),
    fields: policies(Object.keys(definition.fields), build.ui.fields[type], stock.ui.fields[type], workshop?.access?.fields[type]),
    actions: policies(actions, build.ui.actions, stock.ui.actions, workshop?.access?.actions),
  }
}

function applyVisibility(target, changes) {
  for (const [name, value] of Object.entries(record(changes, path))) {
    key(name, path)
    assert(typeof value === 'string', 'Нужно указать уровень доступа.')
    checkAccess({ visibility: value }, path)
    group(target, name).visibility = value
  }
}

// On load validate the shape separately from the project validator. The
// latter checks that each referenced object, field and action still exists.
export function applyAccess(ui, access) {
  if (access === undefined) return
  const { entities, fields, actions } = record(access, path, ['entities','fields','actions'])
  for (const [id, info] of Object.entries(record(entities, path))) {
    key(id, path)
    checkAccess(record(info, path, entityAccessKeys), path, true)
    const target = group(ui.entities, id)
    for (const k of entityAccessKeys) {
      if (has(info, k)) target[k] = info[k]
      else delete target[k]
    }
  }
  for (const [type, rules] of Object.entries(record(fields, path))) {
    key(type, path)
    applyVisibility(group(ui.fields ??= {}, type), rules)
  }
  applyVisibility(ui.actions ??= {}, actions)
}

function cardEqual(a, b) {
  // A reset from the form sends the effective levels. Reuse the author's
  // precise representation, including omitted defaults and the old gm alias.
  return entityAccessKeys.every(k => {
    if (k === 'visibility') return level(a[k]) === level(b[k])
    if (k === 'inventoryVisibility') return level(a[k] ?? 'owner') === level(b[k] ?? 'owner')
    return a[k] === b[k]
  })
}

export function changeAccess(work, home, edit, env) {
  record(edit, 'Доступ', ['kind','id','card','fields','actions'])
  const { id, type, copies, card, original, fields, actions } = workshopAccess(home, env.view, edit.id, env.schema)
  const target = env.view.entities[id]
  const access = (work.access ??= { entities: {}, fields: {}, actions: {} })
  const lines = [id + ' · ' + target.label + ' · ' + type]
  if (edit.card !== undefined) {
    const next = { ...card }
    for (const [k,v] of Object.entries(record(edit.card, path, entityAccessKeys))) {
      if (v === null) delete next[k]
      else next[k] = v
    }
    checkAccess(next, path, true)
    if (cardEqual(next, original)) delete access.entities[id]
    else access.entities[id] = next
    for (const [k, caption, initial] of [['visibility','Карточка','public'], ['inventoryVisibility','Инвентарь','owner']]) {
      const was = level(card[k] ?? initial), now = level(next[k] ?? initial)
      if (was !== now) lines.push(caption + ' · ' + names[was] + ' → ' + names[now])
    }
    if (next.team !== card.team) lines.push('Команда · ' + (card.team ?? 'по правилам') + ' → ' + (next.team ?? 'по правилам'))
    if (next.description !== card.description) lines.push(next.description ? 'Описание · ' + next.description : 'Описание будет удалено.')
    if (copies) lines.push('Эти же настройки получат копии кисти · ' + copies)
  }
  function change(rows, input, overrides, header) {
    if (input === undefined) return
    const available = new Map(rows.map(row => [row.name, row]))
    let applied = false
    for (const [name, next] of Object.entries(record(input, path))) {
      const row = available.get(name)
      assert(row && (next === null || typeof next === 'string'), 'Проверьте выбранное поле или действие.')
      if (next !== null) checkAccess({ visibility: next }, path)
      if (!applied) lines.push(header)
      applied = true
      if (next === null) delete overrides[name]
      else overrides[name] = next
      lines.push(row.label + ' · ' + names[row.visibility] + ' → ' + (next === null ? 'исходное правило' : names[level(next)]))
    }
  }
  if (edit.fields !== undefined) {
    const rules = group(access.fields, type)
    change(fields, edit.fields, rules, 'Поля типа «' + type + '» и наследников без собственных настроек')
    if (!Object.keys(rules).length) delete access.fields[type]
  }
  change(actions, edit.actions, access.actions, 'Одноимённые действия во всей партии')
  if (Object.values(access).every(rows => !Object.keys(rows).length)) delete work.access
  return { id, title: 'Карточка и доступ', lines }
}
