import { ancestry, catalogue, entityLabel, entries, fieldUI, fieldsOf, get, names, own, valuesOf } from './model.js'
import { placeable } from './board.js'
import { shapes } from './area.js'
import {
  actionDialog, advancedType, fieldDialog, presentationDialog, removeRule, stepDialog, typeDialog,
} from './rule-forms.js'
import {
  badge, box, button, display, el, empty, heading, hint, item, library, mini, portrait,
  recordRow, row, section, span, spacer, stack, title,
} from './ui.js'

function fieldInfo(ctx, type, name, def) {
  const ui = fieldUI(ctx.source, type, name)
  const detail = [def.type]
  if (def.computed) detail.push((def.constant ? 'один раз · ' : '') + display(def.calc))
  else if (own(def, 'default')) detail.push('по умолчанию ' + display(def.default))
  else if (def.required) detail.push('обязательно')
  if (def.min != null || def.max != null) detail.push(display(def.min) + ' … ' + display(def.max))
  if (ui.visibility === 'gm') detail.push('только ГМ')
  if (ui.compact === false) detail.push('в полном листе')
  if (ui.signed) detail.push('со знаком')
  const owner = def.declaredIn || type
  if (owner !== type) detail.push('от ' + owner)
  const kind = def.relation ? 'relations' : 'fields'
  const edit = () => fieldDialog(ctx, owner, name, def.relation ? 'relation' : 'value')
  const result = recordRow(name + (ui.label && ui.label !== name ? ' · ' + ui.label : ''), detail.join('  ·  '),
    def.relation ? 'link' : def.computed ? 'formula' : 'cube', edit,
    mini('Подпись и видимость · ' + name, ui.visibility === 'gm' ? 'lock' : 'eye',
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
    const meta = group !== 'triggers' && get(ctx.source.campaign.ui?.actions, name)
    const area = meta?.input?.area
    const details = [action.event, meta?.input?.kind === 'cell' && (area ?
      (get(shapes, area.shape) || 'Область') + ' · радиус ' + area.radius : 'Клетка'), meta?.input?.kind === 'entity' && 'Цель',
      ...entries(action.cost).map(([field, amount]) => field + ' − ' + display(amount)), action.when && display(action.when),
      meta?.panelOnly && 'только на вкладках', owner !== type && 'от ' + owner].filter(Boolean).join(' · ')
    const node = recordRow(meta?.label && meta.label !== name ? meta.label + ' · ' + name : name,
      details || 'Команд · ' + (action.do?.length || 0), meta?.icon || (group === 'grants' ? 'link' : 'spark'),
      () => actionDialog(ctx, owner, group, name),
      owner === type && mini('Удалить · ' + name, 'trash', () => removeRule(ctx, type, group, name)))
    node.dataset.action = name
    return node
  })
  const info = group === 'grants' && raw.grantTo && badge('через ' + raw.grantTo)
  return el('section', 'mk-section', heading(titleText, info, add), list)
}

function inspector(ctx, type) {
  const { source, inspection } = ctx
  const samples = [...catalogue(source)].filter(([, { entity }]) => ancestry(source, entity?.type).includes(type))
  const fields = fieldsOf(source, inspection, type)
  const calc = entries(fields).filter(([, f]) => f.computed)
  return stack(heading('Проверка значений', badge(samples.length)),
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
  const left = library('Типы', mini('Новый тип', 'plus', newType),
    entries(types).map(([key, spec]) => {
      const b = item(key, [spec?.abstract && 'Абстрактный', spec?.extends && 'от ' + spec.extends].filter(Boolean)
        .join(' · ') || 'Поля · ' + names(fieldsOf(source, ctx.inspection, key)).length, 'cube',
      () => ctx.go({ type: key, field: null }), key === type)
      b.dataset.type = key
      return b
    }), stack(button('Новый тип', 'plus', newType), button('NP Script', 'code', ctx.rulesJSON)))
  if (!type) return { left, main: empty('book', 'Создайте первый тип',
    'Тип объединяет общие поля, связи и действия. Затем на его основе можно добавить персонажей или предметы.',
    button('Создать тип', 'plus', newType, 'mk-primary')),
  side: stack(title('Правила'), hint('Начните с типа героя. Для размещения на сетке оставьте включёнными координаты.')) }

  const def = types[type]
  const fields = fieldsOf(source, ctx.inspection, type)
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
    section('Поля и связи', names(fields).length ? entries(fields).map(([key, f]) => fieldInfo(ctx, type, key, f)) :
      hint('Добавьте начальное значение, формулу или связь.')),
    actionList(ctx, type, 'actions', 'Действия', 'Действие'),
    actionList(ctx, type, 'grants', 'Действия владельца', 'Выдать'),
    actionList(ctx, type, 'triggers', 'Триггеры', 'Триггер'),
    row(button('Исходник типа', 'code', () => advancedType(ctx, type)), hint('Статусы, приоритеты и полное описание'))),
    side: inspector(ctx, type),
  }
}
