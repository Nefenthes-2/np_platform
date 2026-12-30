import { fillCard } from '../shared/entity-access.js'
import {
  ancestry, check, entries, get, group, layers, list, names, own, set,
} from './model.js'
import { area, badge, box, dialog, el, hint, input, labeled, pair, row, select, stack } from './ui.js'

export const visibilityOptions = [
  ['public', 'Всем'], ['protected', 'Команде и владельцу'],
  ['owner', 'Владельцу персонажа'], ['private', 'Только ГМу'],
]
const labels = new Map(visibilityOptions)
const cardKeys = ['visibility', 'inventoryVisibility', 'team', 'description']
const canonical = value => value === 'gm' ? 'private' : value
export const accessName = value => labels.get(canonical(value ?? 'public')) ?? 'Проверьте доступ'
export const restricted = value => value != null && value !== 'public'
export const gmOnly = value => canonical(value) === 'private'
export const accessSuffix = value => restricted(value) ? ' · ' + accessName(value) : ''

// Do not write an inherited value into the campaign as a side effect of
// opening a form. Project has already decided the enabled layers and order.
function lowerUI(source, group, id, type) {
  const result = {}
  const packs = source.pack_format === 2 ? layers(source).filter(l => l.key.startsWith('packs[')) : []
  const types = type ? ancestry(source, type).reverse() : [null]
  for (const name of types) {
    for (const { data } of packs) {
      const table = data?.ui?.[group]
      Object.assign(result, get(name ? get(table, name) : table, id))
    }
    if (name && name !== type)
      Object.assign(result, get(get(source.campaign.ui?.fields, name), id))
  }
  return result
}

export function actionInfo(source, name) {
  return { ...lowerUI(source, 'actions', name), ...get(source.campaign.ui?.actions, name) }
}

export function writeVisibility(source, name, value, type) {
  const table = type ? get(source.campaign.ui?.fields, type) : source.campaign.ui?.actions
  const current = get(table, name)
  if (current?.visibility === value) return
  const next = { ...current }
  set(next, 'visibility', value)
  const target = type ? group(source.campaign, 'ui', 'fields', type) : group(source.campaign, 'ui', 'actions')
  set(target, name, names(next).length ? next : undefined)
}

const explanations = {
  public: 'Видят все, кому доступна сущность. Скрытие и туман сохраняются.',
  protected: 'Достаточно управления этой фигурой или одной фигурой её команды. Без команды доступ есть у владельца.',
  owner: 'Видят ведущий и игрок, которому подтверждено управление персонажем.',
  private: 'Видит только действующий ведущий, даже если игрок управляет персонажем.',
}
const inventoryHelp = {
  public: 'Вещи доступны всем, кто видит владельца. Ограничения самих вещей сохраняются.',
  protected: 'Вещи доступны владельцу и его команде, если им видны и владелец, и сами вещи.',
  owner: 'По умолчанию вещи видят ведущий и игрок, управляющий владельцем.',
  private: 'Содержимое инвентаря доступно только ведущему.',
}

let serial = 0
function choice(kind, label, initial, lower) {
  const control = select([['', 'По умолчанию'], ...visibilityOptions], canonical(initial) ?? '')
  control.dataset.access = kind
  const node = labeled(label, control)
  const note = el('small', 'mk-access-note')
  note.id = 'mk-access-note-' + ++serial
  note.setAttribute('aria-live', 'polite')
  control.setAttribute('aria-describedby', note.id)
  node.append(note)
  const update = () => {
    const inherited = !control.value && lower !== undefined
    const active = control.value || canonical(lower) || (kind === 'inventory' ? 'owner' : 'public')
    const messages = kind === 'inventory' ? inventoryHelp : explanations
    const prefix = inherited ? 'Из нижнего слоя · ' + accessName(active) + '. ' : ''
    note.textContent = prefix + (get(messages, active) || 'Проверьте доступ')
  }
  control.onchange = update
  update()
  return { node, control, read() {
    // gm remains byte-for-byte unchanged if the author keeps the setting.
    if (control.value === canonical(initial)) return initial
    check(!control.value || labels.has(control.value), 'Проверьте доступ')
    return control.value || undefined
  } }
}

export function fieldAccess(source, type, field) {
  const meta = get(get(source.campaign.ui?.fields, type), field)
  return choice('field', 'Кто видит', meta?.visibility, lowerUI(source, 'fields', field, type).visibility)
}

export function actionAccess(source, name) {
  return choice('action', 'Кто видит', get(source.campaign.ui?.actions, name)?.visibility,
    lowerUI(source, 'actions', name).visibility)
}

export const actionAccessHint = () => hint('Доступ общий для всех действий с этим именем. Управление и право хода проверяются отдельно.')

export function actionAccessDialog(ctx, name) {
  const picker = actionAccess(ctx.source, name)
  dialog(ctx, 'Видимость действия · ' + name, stack(picker.node, actionAccessHint()), () => {
    const value = picker.read()
    ctx.edit('Видимость действия · ' + name, source => writeVisibility(source, name, value))
  })
}

// Use the workshop's policy for both the form and the committed instance.
// Keep an explicit deletion when the inherited default is stricter than the
// blank's old value. Otherwise spreading the old metadata could reopen a bag.
export function instanceAccess(previous, sample) {
  const merged = fillCard(previous, sample)
  const result = {}
  for (const key of cardKeys) {
    if (!own(merged, key) && !own(previous, key)) continue
    const policy = key === 'visibility' || key === 'inventoryVisibility'
    result[key] = policy && previous?.[key] === 'gm' && merged[key] === 'private' ? 'gm' : merged[key]
  }
  return result
}

export function patchAccess(meta, patch) {
  for (const key of cardKeys) if (own(patch, key)) set(meta, key, patch[key])
  return meta
}

function teamNames(source) {
  const choices = new Set()
  for (const layer of layers(source)) {
    for (const [, info] of entries(layer.data?.ui?.entities)) if (info?.team) choices.add(info.team)
  }
  for (const sample of list(source.campaign.templates)) if (sample?.ui?.team) choices.add(sample.ui.team)
  return [...choices]
}

export function cardAccess(source, meta = {}, id) {
  const local = id === undefined ? meta : get(source.campaign.ui?.entities, id) || {}
  const base = id === undefined ? {} : lowerUI(source, 'entities', id)
  const visibility = choice('entity', 'Кто видит карточку', local.visibility, base.visibility)
  const inventory = choice('inventory', 'Кто видит инвентарь', local.inventoryVisibility, base.inventoryVisibility)
  const team = input(meta.team, 'Из активного режима')
  team.dataset.access = 'team'
  team.maxLength = 80
  const teams = teamNames(source)
  const options = el('datalist', '', teams.map(name => new Option(name, name)))
  options.id = 'mk-access-teams-' + ++serial
  if (teams.length) team.setAttribute('list', options.id)
  const description = area(meta.description, 2)
  description.dataset.access = 'description'
  description.className = 'mk-access-description'
  description.maxLength = 2000
  description.spellcheck = true
  const initialTeam = team.value, initialText = description.value
  const block = box('mk-access',
    pair(visibility.node, inventory.node),
    labeled('Команда доступа', team, 'Явная команда действует и вне боя, отдельно от команд режима. Оставьте поле пустым для автоматического выбора.'),
    options,
    labeled('Описание для карточки', description, 'До 2000 символов. Описание видят те, кому доступна карточка.'),
    (base.description !== undefined || base.team !== undefined) &&
      hint('Очистите текст, чтобы вернуть значение пакета.'),
    hint('Без доступа к карточке на видимой клетке остаётся безымянная фигура. Полное скрытие убирает и её.'))
  return { node: block, read() {
    const patch = {}
    const visible = visibility.read(), items = inventory.read()
    if (visible !== local.visibility) patch.visibility = visible
    if (items !== local.inventoryVisibility) patch.inventoryVisibility = items
    // An untouched textarea normalizes CRLF. Keep the actual source unchanged.
    if (team.value !== initialTeam) {
      check(team.value.trim() === team.value && team.value.length <= 80 && !team.value.includes('\0'),
        'Название команды должно содержать от 1 до 80 символов без пробелов по краям. Для автоматической команды очистите поле.')
      patch.team = team.value || undefined
    }
    if (description.value !== initialText) {
      check(description.value.length <= 2000, 'Описание не должно превышать 2000 символов.')
      patch.description = description.value || undefined
    }
    return patch
  } }
}

export function accessDetails(access, open = false) {
  const node = el('details', 'mk-details mk-access-details', el('summary', '', 'Карточка и доступ'), access.node)
  node.open = open
  return node
}

export function accessPreview(meta) {
  if (!meta || !cardKeys.some(key => own(meta, key))) return
  const authorText = (cls, value) => {
    const node = el('p', cls, value)
    node.setAttribute('translate', 'no')
    return node
  }
  return stack(row(badge('Карточка · ' + accessName(meta.visibility)),
    meta.inventoryVisibility && badge('Инвентарь · ' + accessName(meta.inventoryVisibility))),
  meta.team && authorText('mk-access-team', meta.team),
  meta.description && authorText('mk-access-preview', meta.description))
}
