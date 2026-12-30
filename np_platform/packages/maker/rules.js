import { ancestry, catalogue, entityLabel, entries, fieldUI, fieldsOf, get, names, own, valuesOf } from './model.js'
import { placeable } from './board.js'
import { shapes } from './area.js'
import { statusSection } from './status-dialog.js'
import { functionSection } from './function-dialog.js'
import { dataTypeSection } from './data-type-dialog.js'
import { prioritySection } from './priority-dialog.js'
import { gridRuleRow } from './grid-forms.js'
import { openTrial } from './trial.js'
import { typeLabel } from './type-choices.js'
import { accessName, actionAccessDialog, actionInfo, restricted } from './access.js'
import {
  actionDialog, advancedType, fieldDialog, presentationDialog, removeRule, stepDialog, typeDialog,
} from './rule-forms.js'
import {
  badge, box, button, dialog, display, el, empty, fieldSearch, heading, hint, item, library, mini, portrait,
  recordRow, row, section, span, spacer, stack, title,
} from './ui.js'

// Keep the list in place when a nested dialog commits. Each accepted change
// is still one normal project edit with inspection and undo in the main view.
export function commonRules(ctx, issue) {
  const body = stack()
  const modal = dialog(ctx, 'Общие правила', body, null, { cls: 'mk-wide mk-common-rules' })
  const inner = Object.create(ctx)
  try {
    const render = () => {
      body.replaceChildren(gridRuleRow(inner), functionSection(inner), dataTypeSection(inner), prioritySection(inner))
      if (issue) body.prepend(box('mk-alert', issue.message))
    }
    inner.edit = (...args) => {
      const result = ctx.edit(...args)
      issue = null
      if (modal.open) render()
      return result
    }
    render()
    const [, group, marker] = /^(?:rules\.)?(enums|structs|functions|priorities)\.([^.[\]]+)/.exec(issue?.path || '') || []
    const row = marker && [...body.querySelectorAll('[data-type-name],[data-function],[data-priority]')]
      .find(({ dataset: d }) => group === 'functions' ? d.function === marker : group === 'priorities' ?
        d.priority === marker : d.typeKind + 's' === group && d.typeName === marker)
    if (row) row.querySelector('button')?.focus()
    else body.querySelector('button')?.focus({ preventScroll: true })
  } catch (e) {
    body.replaceChildren(box('mk-alert', e.message))
  }
}

function fieldInfo(ctx, type, name, def) {
  const ui = fieldUI(ctx.source, type, name)
  const detail = [typeLabel(def.type)]
  if (def.computed) detail.push((def.constant ? 'один раз · ' : '') + display(def.calc))
  else if (own(def, 'default')) detail.push('по умолчанию ' + display(def.default))
  else if (def.required) detail.push('обязательно')
  if (def.min != null || def.max != null) detail.push(display(def.min) + ' … ' + display(def.max))
  if (restricted(ui.visibility)) detail.push(accessName(ui.visibility))
  if (ui.compact === false) detail.push('в полном листе')
  if (ui.signed) detail.push('со знаком')
  const owner = def.declaredIn || type
  if (owner !== type) detail.push('от ' + owner)
  const kind = def.relation ? 'relations' : 'fields'
  const edit = () => fieldDialog(ctx, owner, name, def.relation ? 'relation' : 'value')
  const caption = ui.label && String(ui.label).toLowerCase() === name.toLowerCase() ? ui.label :
    ui.label ? name + ' · ' + ui.label : name
  const result = recordRow(caption, detail.join('  ·  '),
    def.relation ? 'link' : def.computed ? 'formula' : 'cube', edit,
    mini('Подпись и видимость · ' + name, restricted(ui.visibility) ? 'lock' : 'eye',
      () => presentationDialog(ctx, type, name)), owner === type ?
      mini('Удалить · ' + name, 'trash', () => removeRule(ctx, type, kind, name)) :
      mini('К типу ' + owner, 'right', () => ctx.go({ type: owner, field: name })))
  result.dataset.field = name
  if (ctx.state.field === name) result.classList.add('mk-current')
  return result
}

function actionList(ctx, type, group, titleText, addLabel) {
  const raw = ctx.source.rules.types[type]
  const all = new Map()
  for (const owner of ancestry(ctx.source, type).reverse()) {
    for (const [name, action] of entries(ctx.source.rules.types[owner]?.[group])) {
      if (action == null) all.delete(name)
      else all.set(name, { action, owner })
    }
  }
  const add = button(addLabel, 'plus', () => actionDialog(ctx, type, group), 'mk-subtle')
  const list = [...all].map(([name, { action, owner }]) => {
    const meta = group !== 'triggers' && actionInfo(ctx.source, name)
    const area = meta?.input?.area
    const details = [action.event, meta?.input?.kind === 'cell' && (area ?
      (get(shapes, area.shape) || 'Область') + ' · радиус ' + area.radius : 'Клетка'), meta?.input?.kind === 'entity' && 'Цель',
      ...entries(action.cost).map(([field, amount]) => field + ' − ' + display(amount)), action.when && display(action.when),
      restricted(meta?.visibility) && accessName(meta.visibility),
      meta?.panelOnly && 'только на вкладках', owner !== type && 'от ' + owner].filter(Boolean).join(' · ')
    const node = recordRow(meta?.label && meta.label !== name ? meta.label + ' · ' + name : name,
      details || 'Команд · ' + (action.do?.length ?? action.do?.tree?.length ?? 0), meta?.icon || (group === 'grants' ? 'link' : 'spark'),
      () => actionDialog(ctx, owner, group, name),
      group !== 'triggers' && mini('Видимость действия · ' + name, restricted(meta.visibility) ? 'lock' : 'eye',
        () => actionAccessDialog(ctx, name)),
      group !== 'triggers' && ctx.api.tryAction && mini('Проверить · ' + name, 'dice',
        () => openTrial(ctx, ctx.source, owner, group, name)),
      owner === type && mini('Удалить · ' + name, 'trash', () => removeRule(ctx, type, group, name)))
    node.dataset.action = name
    return node
  })
  const info = group === 'grants' && raw.grantTo && badge('через ' + raw.grantTo)
  return el('section', 'mk-section', heading(titleText, info, add), list)
}

function inspector(ctx, type) {
  const { source, inspection } = ctx
  const { guide } = ctx.state
  const exercise = guide && get(get(source.rules.types, guide.type)?.[guide.group], guide.action)
  const samples = [...catalogue(source)].filter(([, { entity }]) => ancestry(source, entity?.type).includes(type))
  const fields = fieldsOf(source, inspection, type)
  const calc = entries(fields).filter(([, f]) => f.computed)
  const lesson = exercise && box('mk-section', heading(guide.title,
    mini('Скрыть подсказку', 'close', () => ctx.go({ guide: null }))),
    hint(guide.text), button('Проверить действие', 'dice',
      () => openTrial(ctx, source, guide.type, guide.group, guide.action), 'mk-primary'))
  return stack(lesson, heading('Проверка значений', badge(samples.length)),
    samples.length ? samples.map(([id, { entity }]) => {
      const values = valuesOf(source, inspection, id, entity)
      const rows = calc.length ? calc : entries(fields).filter(([, f]) => !f.relation).slice(0, 5)
      return box('mk-sample', item(entityLabel(source, id), entity.type, portrait(source, id),
        () => ctx.go({ page: 'entities', id, layer: null })), rows.map(([field, def]) =>
        row(span('mk-muted', field), spacer(), el('strong', '', display(get(values, field))),
          def.computed && mini('Формула · ' + field, 'formula',
            () => fieldDialog(ctx, def.declaredIn || type, field)))))
    }) : hint('Создайте экземпляр, чтобы проверить значения полей и формул.'),
    !source.rules.types[type].abstract && button('Создать сущность', 'people', () => ctx.newEntity(type)),
    hint('Унаследованные поля правятся у родителя. Глаз у поля настраивает его видимость для выбранного типа.'))
}

export function rulesPage(ctx) {
  const { source, state } = ctx
  const types = source.rules.types
  const type = state.type
  const newType = () => typeDialog(ctx)
  const common = button('Общие правила', 'book', () => commonRules(ctx), '',
    'Функции, списки выбора, структуры и приоритеты для всего проекта')
  common.dataset.maker = 'common-rules'
  const left = library('Типы', mini('Новый тип', 'plus', newType),
    entries(types).map(([key, spec]) => {
      const b = item(key, [spec?.abstract && 'Абстрактный', spec?.extends && 'от ' + spec.extends].filter(Boolean)
        .join(' · ') || 'Поля · ' + names(fieldsOf(source, ctx.inspection, key)).length, 'cube',
      () => ctx.go({ type: key, field: null }), key === type)
      b.dataset.type = key
      return b
    }), stack(button('Новый тип', 'plus', newType), common, button('NP Script', 'code', ctx.rulesJSON)))
  if (!type) return { left, main: empty('book', 'Создайте первый тип',
    'Тип объединяет общие поля, связи и действия. Затем на его основе можно добавить персонажей или предметы.',
    button('Создать тип', 'plus', newType, 'mk-primary')),
  side: stack(title('Правила'), hint('Начните с типа героя. Для размещения на сетке оставьте включёнными координаты.')) }

  const def = types[type]
  const fields = fieldsOf(source, ctx.inspection, type)
  const rows = entries(fields).map(([key, f]) => fieldInfo(ctx, type, key, f))
  const tools = row(button('Поле', 'plus', () => fieldDialog(ctx, type)),
    button('Формула', 'formula', () => fieldDialog(ctx, type, null, 'formula')),
    button('Связь', 'link', () => fieldDialog(ctx, type, null, 'relation')),
    button('Действие', 'spark', () => actionDialog(ctx, type, 'actions')),
    placeable(source, ctx.inspection, type) && button('Шаг по сетке', 'place', () => stepDialog(ctx, type)))
  return {
    left,
    main: stack(heading(type, def?.abstract && badge('Абстрактный'), def?.extends && badge('от ' + def.extends),
      mini('Свойства типа', 'settings', () => typeDialog(ctx, type)),
      mini('NP Script · ' + type, 'code', () => advancedType(ctx, type)),
      mini('Удалить тип', 'trash', () => removeRule(ctx, type))),
    tools,
    section('Поля и связи', fieldSearch(rows, null, ctx.state, 'type/' + type), rows.length ? rows :
      hint('Добавьте начальное значение, формулу или связь.')),
    actionList(ctx, type, 'actions', 'Действия', 'Действие'),
    actionList(ctx, type, 'grants', 'Действия владельца', 'Выдать'),
    actionList(ctx, type, 'triggers', 'Триггеры', 'Триггер'),
    statusSection(ctx, type),
    row(button('Исходник типа', 'code', () => advancedType(ctx, type)), hint('Приоритеты и полное описание'))),
    side: inspector(ctx, type),
  }
}
