import {
  ancestry, catalogue, copy, entityLabel, fieldUI, fieldsOf, get, list, move, names, own,
  record, same, set, valuesOf,
} from './model.js'
import {
  assignPanels, nextTabId, panelBindings, panelSet, practiceChoices, rowLimit, tabLimit, writePractice,
  writeRow, writeTab,
} from './panels.js'
import { choices } from './mode-forms.js'
import { accessSuffix, actionInfo } from './access.js'
import {
  active, area, badge, box, button, confirmEdit, dialog, display, el, empty, heading, hint, input,
  labeled, mini, pair, recordRow, row, select, spacer, span, stack,
} from './ui.js'

const withId = (name, id) => name && name !== id ? name + ' · ' + id : id
const labelOf = (source, id) => withId(entityLabel(source, id), id)
const fieldName = (s, type, key) => {
  const ui = fieldUI(s, type, key)
  return withId(ui.label, key) + accessSuffix(ui.visibility)
}
const actionName = (s, key) => {
  const ui = actionInfo(s, key)
  return withId(ui.label, key) + accessSuffix(ui.visibility)
}
const unchanged = (node, old) => node.value === old ? old : node.value.trim()

export function practiceDialog(ctx) {
  const { source } = ctx
  const picker = choices({
    key: 'practice', title: 'Герои тренировки', current: source.campaign.scene?.practice,
    inherit: 'Все доступные участники', available: practiceChoices(source), ordered: true,
    name: id => labelOf(source, id), empty: 'Выберите хотя бы одного участника.',
    help: 'Включайте только открытых участников сцены. Настройка действует при запуске «За игрока».',
  })
  dialog(ctx, 'Состав тренировки', picker.node, () =>
    ctx.edit('Состав тренировки', s => writePractice(s, picker.read())))
}

function currentSet(ctx) {
  const { source, state } = ctx
  const types = names(source.rules.types)
  const type = [state.sheetType, state.type, ...names(source.campaign.ui?.panels), ...types]
    .find(key => key && own(source.rules.types, key))
  const layout = panelSet(source, type)
  const index = Math.max(0, layout.tabs.findIndex(tab => tab?.id === state.sheetTab))
  return { ...layout, type, types, index, tab: layout.tabs[index] }
}

function whenSelect(source, type, names, current) {
  return select([['', 'Всегда'], ...names.map(k => [k, fieldName(source, type, k)])], current ?? '')
}

export function tabDialog(ctx, type, index) {
  const { source, inspection } = ctx
  const tabs = panelSet(source, type).tabs
  const current = tabs[index]
  if (index !== undefined && !record(current)) return ctx.sourceJSON()
  const label = input(current?.label, 'Например, Рюкзак')
  const id = input(current?.id ?? nextTabId(tabs))
  id.maxLength = 256
  label.maxLength = 120
  const show = whenSelect(source, type, panelBindings(source, inspection, type).when, current?.when)
  dialog(ctx, current ? 'Свойства вкладки' : 'Новая вкладка',
    stack(pair(labeled('Название вкладки', label), labeled('ID вкладки', id)),
      labeled('Показывать вкладку', show, 'Всегда или когда выбранное логическое поле героя истинно.'),
      hint('Игрок увидит вкладку, когда ему доступна хотя бы одна строка.')),
    () => {
      const value = { id: unchanged(id, current?.id), label: unchanged(label, current?.label),
        when: show.value || undefined }
      ctx.edit('Вкладка · ' + value.label, s => writeTab(s, inspection, type, index, value),
        { sheetType: type, sheetTab: value.id })
    }, { focus: label, ok: current ? 'Применить' : 'Создать' })
}

// Keep selected entries in their saved order. Searching does not deselect
// entries and changing the relation and back recovers unsaved choices.
function orderedPicker(key, title, available, current, name, empty) {
  const picker = choices({ key, title, available, current, name, empty, ordered: true })
  if (available.length > 9) {
    const search = input('', 'Фильтр по названию…', 'search')
    search.setAttribute('aria-label', 'Поиск · ' + title)
    const group = picker.node.querySelector('.mk-choices')
    function filter() {
      const part = search.value.trim().toLowerCase()
      for (const line of group.children) line.hidden = !line.textContent.toLowerCase().includes(part)
    }
    group.before(search)
    search.oninput = filter
    group.addEventListener('change', filter)
    group.addEventListener('click', filter)
  }
  return { node: picker.node, read() {
    const selected = picker.read()
    // Repeated entries in an existing document may be intentional.
    if (Array.isArray(current) && same([...new Set(current)], selected)) return current
    return selected
  } }
}

export function rowDialog(ctx, type, tabIndex, index) {
  const { source, inspection } = ctx
  const tab = panelSet(source, type).tabs[tabIndex]
  const current = tab?.rows?.[index]
  if (!record(tab) || index !== undefined && !record(current)) return ctx.sourceJSON()
  const bindings = panelBindings(source, inspection, type)
  const title = input(current?.title, 'По желанию')
  title.maxLength = 120
  const text = area(current?.text || '', 2)
  text.className = ''
  text.maxLength = 2048
  const originalText = text.value
  const show = whenSelect(source, type, bindings.when, current?.when)
  const each = select([['', 'Сам герой'], ...[...bindings.each].map(([key, target]) =>
    [key, fieldName(source, type, key) + ' → ' + target])], current?.each ?? '')
  const actions = orderedPicker('actions', 'Действия героя', bindings.actions, current?.actions,
    key => actionName(source, key), 'Нет кнопок действий.')
  const controls = box('mk-stack')
  const byType = new Map()
  let fields
  function selectFields() {
    const target = each.value ? bindings.each.get(each.value) : type
    if (!byType.has(target)) {
      const initial = each.value === (current?.each ?? '') ? current?.fields : undefined
      const available = target ? names(fieldsOf(source, inspection, target)) : []
      byType.set(target, orderedPicker('fields', 'Поля · ' + (target || 'нет типа'), available, initial,
        key => fieldName(source, target, key), 'Нет выбранных полей.'))
    }
    fields = byType.get(target)
    controls.replaceChildren(fields.node)
  }
  each.onchange = selectFields
  selectFields()
  const body = stack(pair(labeled('Заголовок строки', title), labeled('Показывать строку', show)),
    labeled('Текст строки', text), labeled('Для кого вывести поля', each,
      'Выберите героя или его связь List или Set. Для связи строка повторяется по каждому предмету.'),
    controls, actions.node, hint('Условие и действия относятся к герою. Если действию нужна одна цель, предмет из строки можно подставить автоматически.'),
    hint('Строка листа учитывает доступ к карточке, инвентарю, полям и действиям.'))
  dialog(ctx, (current ? 'Строка' : 'Новая строка') + ' · ' + tab.label, body, () => {
    const value = copy(current || {})
    set(value, 'title', unchanged(title, current?.title) || undefined)
    if (text.value !== originalText) set(value, 'text', text.value.trim() || undefined)
    set(value, 'when', show.value || undefined)
    set(value, 'each', each.value || undefined)
    set(value, 'fields', fields.read())
    set(value, 'actions', actions.read())
    ctx.edit('Строка · ' + tab.label, s => writeRow(s, inspection, type, tabIndex, index, value),
      { sheetType: type, sheetTab: tab.id })
  }, { cls: 'mk-wide', focus: title })
}

function editOrder(ctx, type, index, length, tabIndex) {
  const tabs = tabIndex == null
  return [-1, 1].map(delta => {
    const control = mini((tabs ? 'Вкладку ' : 'Строку ') + (delta === -1 ? 'выше' : 'ниже'),
      delta === -1 ? 'up' : 'down', () => {
        const tab = panelSet(ctx.source, type).tabs[tabs ? index : tabIndex]
        ctx.edit(tabs ? 'Порядок вкладок' : 'Порядок строк', s => {
          const values = s.campaign.ui.panels[type]
          move(tabs ? values : values[tabIndex].rows, index, delta)
        }, { sheetTab: tab.id })
      })
    control.disabled = index + delta < 0 || index + delta >= length
    return control
  })
}

function describeRow(source, definition) {
  const { when, each, fields, actions } = definition
  return [when && 'Если ' + when, each && 'По связи «' + each + '»', list(fields).join(', '),
    list(actions).map(k => actionName(source, k)).join(', ')].filter(Boolean).join(' · ')
}

function rowList(ctx, type, tab, index, editable) {
  const rows = list(tab.rows)
  if (!rows.length) return hint('Добавьте строку с текстом, полями или действиями. Пустая вкладка в партии не появится.')
  return rows.map((definition, i) => {
    if (!record(definition)) return button('Проверить строку ' + (i + 1), 'alert', ctx.sourceJSON)
    const name = definition.title || definition.text || (definition.each ? 'По каждому предмету' : 'Строка ' + (i + 1))
    const detail = describeRow(ctx.source, definition)
    if (!editable) return stack(el('strong', '', name), hint(detail))
    const control = recordRow(name, detail, definition.each ? 'cube' : 'book', () => rowDialog(ctx, type, index, i),
      editOrder(ctx, type, i, rows.length, index),
      mini('Удалить строку', 'trash', () => confirmEdit(ctx, 'Удалить строку?', name, 'Удалить', () =>
        ctx.edit('Удалена строка · ' + tab.label, s => s.campaign.ui.panels[type][index].rows.splice(i, 1)))))
    control.dataset.panelRow = i
    return control
  })
}

export function panelsPage(ctx) {
  const { source } = ctx
  const { owner, type, types, local, tabs, index, tab, malformed } = currentSet(ctx)
  if (!type) return empty('book', 'Листы героев', 'Для вкладок нужен тип с полями или действиями.',
    button('К правилам', 'book', () => ctx.go({ page: 'rules' })))
  const picker = select(types, type)
  picker.onchange = () => ctx.go({ sheetType: picker.value, sheetTab: null, sheetHero: null })
  const head = stack(heading('Листы героев', badge(tabs.length + ' / ' + tabLimit)),
    labeled('Тип для листа', picker))
  if (malformed || tabs.some(t => !record(t))) return stack(head, hint('Проверьте описание вкладок.'),
    button('Открыть исходник', 'code', ctx.sourceJSON))
  const inherited = owner && !local
  const parent = ancestry(source, type).slice(1).find(key => own(source.campaign.ui?.panels, key))
  function setLayout(label, value) {
    ctx.edit(label + ' · ' + type, s => assignPanels(s, type, value), { sheetType: type, sheetTab: null })
  }
  const override = inherited ? stack(hint('Вкладки унаследованы от типа «' + owner + '». Здесь видна их структура.'),
    row(button('К родительскому типу', 'link', () => ctx.go({ sheetType: owner, sheetTab: null })),
      button('Скопировать к себе', 'copy', () => setLayout('Скопированы вкладки', tabs), 'mk-primary'),
      tabs.length > 0 && button('Скрыть вкладки', 'lock', () => setLayout('Скрыты вкладки', [])))) :
    row(tabs.length < tabLimit && button('Новая вкладка', 'plus', () => tabDialog(ctx, type), 'mk-primary'),
      local && button(parent ? 'Восстановить наследование' : 'Убрать настройки', 'undo', () =>
        confirmEdit(ctx, 'Убрать свои вкладки?', parent ? 'Лист снова возьмёт вкладки типа «' + parent + '».' :
          'Тип получит обычный лист без дополнительных вкладок.', 'Продолжить', () => setLayout('Восстановлен лист', undefined))))
  const selectors = row(tabs.map(current => {
    const b = active(button(current.label, '', () => ctx.go({ sheetType: type, sheetTab: current.id })), current === tab)
    b.dataset.sheetTab = current.id
    return b
  }))
  selectors.classList.add('mk-sheet-tabs')
  if (!tab) return stack(head, override,
    hint(owner ? 'Вкладки отключены для этого типа.' : 'Соберите вкладки для снаряжения, заданий или диалогов.'))
  const manage = local && row(button('Свойства вкладки', 'edit', () => tabDialog(ctx, type, index)),
    editOrder(ctx, type, index, tabs.length),
    mini('Удалить вкладку', 'trash', () => confirmEdit(ctx, 'Удалить вкладку «' + tab.label + '»?',
      'Будут удалены все её строки. Правила и сущности сохранятся.', 'Удалить', () =>
        ctx.edit('Удалена вкладка · ' + tab.label, s => s.campaign.ui.panels[type].splice(index, 1),
          { sheetTab: tabs[index - 1]?.id ?? tabs[index + 1]?.id }))))
  return stack(head, override, selectors, manage,
    hint('ID · ' + tab.id + (tab.when ? '  ·  Если ' + tab.when : '  ·  Без условия')),
    heading('Строки', badge(list(tab.rows).length + ' / ' + rowLimit),
      local && list(tab.rows).length < rowLimit && button('Новая строка', 'plus', () => rowDialog(ctx, type, index))),
    rowList(ctx, type, tab, index, local))
}

// The inspector is a bounded example from the author's data. It never grants
// permissions or simulates action availability. Player projection is in Engine.
export function sheetInspector(ctx) {
  const { source, inspection, state } = ctx
  const { owner, type, tab } = currentSet(ctx)
  const intro = heading('Пример заполнения')
  if (!type || !record(tab)) return stack(intro, hint('Выберите вкладку, чтобы увидеть пример на данных сущности.'),
    hint('Размер карточки настраивается у полей. Подсказки и быстрые кнопки находятся в свойствах действия.'))
  const all = catalogue(source)
  const ids = [...all].filter(([, { entity }]) => ancestry(source, entity?.type).includes(type) &&
    panelSet(source, entity.type).owner === owner).map(([id]) => id)
  if (!ids.length) return stack(intro, hint('Нет сущностей с этим листом.'),
    button('К сущностям', 'people', () => ctx.go({ page: 'entities', type })))
  const id = [state.sheetHero, state.id].find(key => ids.includes(key)) ?? ids[0]
  const actor = select(ids.map(key => [key, labelOf(source, key)]), id)
  actor.onchange = () => ctx.go({ sheetHero: actor.value })
  const values = valuesOf(source, inspection, id, all.get(id).entity)
  const sample = stack(intro, labeled('Пример героя', actor),
    hint('Данные автора. Права игрока и доступность действий проверяются в пробной партии.'))
  if (tab.when && get(values, tab.when) !== true) {
    sample.append(hint('Вкладка скрыта. Поле «' + tab.when + '» сейчас не истинно.'))
    return sample
  }
  let count = 0
  for (const def of list(tab.rows)) {
    if (!record(def) || def.when && get(values, def.when) !== true) continue
    for (const subject of def.each ? list(get(values, def.each)) : [id]) {
      const entity = all.get(subject)?.entity
      if (!entity) continue
      if (count++ >= 24) {
        sample.append(hint('Показаны первые 24 строки.'))
        return sample
      }
      const fields = valuesOf(source, inspection, subject, entity)
      sample.append(box('mk-sheet-example',
        def.title && el('strong', '', def.title), def.text && el('p', 'mk-description', def.text),
        def.each && el('strong', '', entityLabel(source, subject)),
        list(def.fields).map(k => {
          const meta = fieldUI(source, entity.type, k)
          return row(span('mk-muted', meta.label || k), spacer(), span('', display(get(fields, k), meta.signed)))
        }),
        list(def.actions).length > 0 && row(def.actions.map(k => badge(get(source.campaign.ui?.actions, k)?.label || k)))))
    }
  }
  if (!count) sample.append(hint('Пока нет строк. Проверьте условия и содержимое связей.'))
  return sample
}
