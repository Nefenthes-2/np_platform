import { t } from '../locale.js'
import { box, button, el, input, label, note, optionFinder, select, span } from './widgets.js'

const mark = (node, tag) => {
  node.dataset.workshop = tag
  return node
}
const levels = () => [
  ['public', t('Всем')], ['protected', t('Команде и владельцу')],
  ['owner', t('Владельцу персонажа')], ['private', t('Только ГМу')],
]
const level = value => value === 'gm' ? 'private' : value
const current = (value, fallback) => level(value ?? fallback)
const caption = row => row.name === row.label ? row.name : row.label + ' · ' + row.name

// Keep the full set of changes while browsing a long list. Only two
// controls are needed even when a character has hundreds of fields.
function policies(name, rows, title, explanation, refresh) {
  if (!rows.length) return
  const draft = new Map(), options = new Map(rows.map(row => [row.name, row]))
  const choice = mark(select(rows.map(row => [row.name, caption(row)])), name)
  const control = mark(select(levels()), name + '-visibility')
  const count = span('rn-good')
  const reset = mark(button(t('Вернуть исходный доступ'), 'undo', () => {
    const row = options.get(choice.value)
    if (row.changed) draft.set(row.name, null)
    else draft.delete(row.name)
    update()
    refresh()
  }, 'rn-flat'), name + '-reset')
  function update() {
    const row = options.get(choice.value)
    const value = draft.has(row.name) ? draft.get(row.name) : row.visibility
    control.value = value ?? row.original
    reset.disabled = value === null || (!row.changed && !draft.has(row.name))
    reset.dataset.npHint = reset.disabled ? t('Действует исходное правило.') : t('Вернуть исходный доступ')
    count.textContent = draft.size ? t('Правок · {n}', { n: draft.size }) : ''
    for (const option of choice.options) {
      const row = options.get(option.value)
      option.textContent = (draft.has(row.name) ? '• ' : '') + caption(row)
    }
  }
  choice.onchange = update
  control.onchange = () => {
    const row = options.get(choice.value)
    if (control.value === row.visibility) draft.delete(row.name)
    else draft.set(row.name, control.value)
    update()
    refresh()
  }
  update()
  return {
    node: box('rn-ws-stack rn-ws-permissions',
      box('rn-ws-pair', optionFinder(choice, name, title, label(title, choice)), label(t('Доступ'), control)),
      box('rn-ws-line', reset, count), note(explanation)),
    read: () => draft.size ? Object.fromEntries(draft) : undefined,
  }
}

export function accessForm(info, refresh) {
  const { id, card, original } = info
  const visibility = mark(select(levels(), current(card.visibility, 'public')), 'visibility')
  const inventory = mark(select(levels(), current(card.inventoryVisibility, 'owner')), 'inventory')
  const team = mark(input(card.team ?? '', 'text', t('Из активного режима')), 'team')
  team.maxLength = 80
  const description = mark(el('textarea'), 'description')
  description.rows = 3
  description.maxLength = 2000
  description.value = card.description ?? ''
  const help = note('')
  const fields = policies('field', info.fields, t('Поле типа «{type}»', { type: info.type }),
    t('Для всех объектов этого типа и наследников без своего правила.'), refresh)
  const actions = policies('action', info.actions, t('Действие'),
    t('Для всех одноимённых действий в партии. Право на ход и управление проверяются отдельно.'), refresh)
  const reset = mark(button(t('Вернуть исходную карточку'), 'undo', () => {
    visibility.value = current(original.visibility, 'public')
    inventory.value = current(original.inventoryVisibility, 'owner')
    team.value = original.team ?? ''
    description.value = original.description ?? ''
    update()
  }, 'rn-flat'), 'reset-card')
  const node = box('rn-ws-stack', info.copies > 0 && note(t('Изменения затронут и копии кисти · {n}', { n: info.copies })),
    box('rn-ws-pair', label(t('Кто видит карточку'), visibility),
      info.item ? note(t('Доступ к вещи также зависит от инвентаря владельца.')) : label(t('Кто видит инвентарь'), inventory)),
    help, !info.item && label(t('Команда'), team), label(t('Описание'), description), box('rn-ws-line', reset),
    fields?.node, actions?.node)
  function values() {
    return { visibility: visibility.value, inventoryVisibility: inventory.value,
      team: team.value.trim(), description: description.value }
  }
  const normalized = row => ({ visibility: current(row.visibility, 'public'),
    inventoryVisibility: current(row.inventoryVisibility, 'owner'), team: row.team ?? '', description: row.description ?? '' })
  function update() {
    help.textContent = visibility.value === 'private'
      ? t('Игроки не увидят карточку, даже если управляют этой фигурой.')
      : visibility.value === 'protected' || (!info.item && inventory.value === 'protected')
        ? (info.item ? t('Для вещи используется команда владельца.')
          : t('Одинаковые названия объединяют союзников. Пустое поле берёт команду из текущего режима.'))
        : t('Скрытие, туман и ограничения на отдельные поля продолжают действовать.')
    reset.disabled = JSON.stringify(values()) === JSON.stringify(normalized(original))
    reset.dataset.npHint = reset.disabled ? t('Действует исходное правило.') : t('Вернуть исходную карточку')
    if (node.isConnected) refresh()
  }
  node.addEventListener('input', update)
  node.addEventListener('change', update)
  update()
  function read() {
    const edit = { kind: 'access', id }
    const before = normalized(card)
    const patch = Object.entries(values()).filter(([k, v]) => before[k] !== v)
    if (patch.length) edit.card = Object.fromEntries(patch.map(([k, v]) => [k, v || null]))
    for (const [k, group] of [['fields', fields], ['actions', actions]]) {
      const changes = group?.read()
      if (changes) edit[k] = changes
    }
    return edit
  }
  return { node, read, reason() {
    const edit = read()
    return !edit.card && !edit.fields && !edit.actions ? t('Карточка и доступ не изменились.') : ''
  } }
}
