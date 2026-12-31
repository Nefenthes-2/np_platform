import { check, entityLabel, entries, fieldsOf, get } from './model.js'
import { palette } from './landscape.js'
import { relationControl } from './entity-library-forms.js'
import { valueControl } from './script-controls.js'
import { badge, box, button, display, el, fieldSearch, hint, icon, labeled, row, select,
  spacer, span, stack } from './ui.js'
import { inspectorUI, literal, xy } from './selection-ui.js'
import { checkNumbers, numberField, numberType } from './number-field.js'
import { baseCell, changeCell, changeField, changeValues, inspectorFields } from './inspector-values.js'
import { beginInput } from './inspector-draft.js'

function editField(ctx, field) {
  const { ids, name, label, type, mixed } = field
  const world = ctx.world || ctx
  const value = mixed ? undefined : field.values[0]
  const schema = world.inspection?.schema
  const editor = field.relation ? relationControl(world.source, type, value, ids[0]) :
    numberType(type) ? numberField(type, field.values,
      field.types.map(key => get(fieldsOf(world.source, world.inspection, key), name)),
      ids.map(id => entityLabel(world.source, id) + ' (' + id + ')')) :
      valueControl(schema ? { rules: schema } : world.source, type, value)
  let numbers
  const { control } = editor
  if (control) {
    control.dataset.inspectorInput = name
    control.setAttribute('aria-labelledby', 'mk-input-property')
  }
  const options = editor.node.querySelectorAll('option')
  if (field.relation || Array.isArray(get(schema?.enums, type.replace(/\?$/, '')))) {
    for (const option of options) if (option.value) option.setAttribute('translate', 'no')
  }
  if (mixed && control?.tagName === 'SELECT') {
    const prompt = el('option', '', 'Разные значения')
    prompt.value = ''
    prompt.disabled = true
    control.prepend(prompt)
    control.selectedIndex = 0
  }
  const property = literal(name)
  property.id = 'mk-input-property'
  const title = ids.length === 1 ? entityLabel(ctx.source, ids[0]) + ' · ' + label : label
  beginInput(world, {
    key: name, title, count: ids.length,
    label: 'Правка поля · ' + name + ' · ' + (ids.length > 1 ? ids.length : ids[0]),
    node: stack(row(property, spacer(), badge(literal(type))), editor.node,
      mixed && hint('Разные значения. Заменится только это поле.'),
      hint('Правка сохранится в кампании.')),
    prepare(current) {
      if (mixed && control?.tagName === 'SELECT' && !control.disabled)
        check(control.selectedIndex > 0, 'Выберите значение.')
      if (!editor.readAll) return changeField(current.source, current.inspection, field, editor.read())
      numbers = editor.readAll()
      return changeValues(current.source, current.inspection, field, numbers)
    },
    verify(result) {
      if (numbers) ids.forEach((id, i) => checkNumbers(result, id, { [name]: numbers[i] }))
    },
  })
}

function shown(field) {
  if (field.mixed) return span('mk-mixed', 'Разные значения')
  const value = field.values[0]
  const text = display(value, field.signed)
  return value == null || typeof value === 'boolean' ? span('', text) : literal(text)
}

export function propertyList(ctx, ids) {
  const world = ctx.world || ctx
  const fields = inspectorFields(world.source, world.inspection, ids)
  fields.sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked))
  const rows = fields.map(field => {
    const { blocked, name, label, origin } = field
    const node = blocked ? box('mk-inspect-property mk-fixed-value') :
      button('', '', () => editField(ctx, field), 'mk-inspect-property mk-subtle')
    node.dataset.inspectorField = name
    node.dataset.fieldText = [label, name, field.type].join(' ')
    if (field.mixed) node.dataset.mixed = 'true'
    if (!blocked) node.dataset.inspectEdit = name
    const source = blocked || (origin.pack ? literal(origin.pack) : origin.text)
    node.append(box('mk-inspect-label', literal(label), span('mk-muted', source)),
      span('mk-inspect-value', shown(field)), icon(blocked === 'Формула' ? 'formula' : blocked ? 'lock' : 'edit', 15))
    return node
  })
  if (!rows.length) return ids.length > 1 && inspectorUI(hint('Общих редактируемых полей нет. Измените выбор.'))
  const scope = JSON.stringify(ids)
  const find = fieldSearch(rows, null, world.state.propertySearch ??= {}, scope)
  if (find) find.querySelector('input').dataset.maker = 'inspect-filter'
  return inspectorUI(box('mk-inspect-properties',
    row(span('mk-muted', ids.length > 1 ? 'Общие свойства' : 'Свойства'), badge(rows.length)), find, rows))
}

function editBase(ctx, point) {
  const world = ctx.world || ctx
  const current = baseCell(world.source, world.inspection, ctx.state.boardKey, point)
  const map = ctx.source.campaign.scene.map
  const materials = palette(map)
  const price = numberField('Number', [current.cost], [{ min: 0 }])
  const cost = price.control
  price.node.prepend(labeled('Цена основы', cost))
  cost.disabled = !current.writable
  cost.dataset.baseCell = 'cost'
  const codes = entries(materials).map(([code, value]) => [code, map.landscape ? code + ' · ' + value.label : value.label])
  const material = select(current.code ? codes : [['', 'Без покрытия'], ...codes], current.code)
  material.dataset.baseCell = 'material'
  if (map.landscape) for (const option of material.options) option.setAttribute('translate', 'no')
  const opacity = value => value == null ? 'auto' : value ? 'block' : 'clear'
  const sight = select([['auto', 'По проходимости'], ['block', 'Перекрывает обзор'], ['clear', 'Пропускает взгляд']],
    opacity(current.material?.opaque))
  sight.dataset.baseCell = 'sight'
  material.onchange = () => { sight.value = opacity(get(materials, material.value)?.opaque) }
  beginInput(world, {
    key: '@cell', title: current.scene + ' · ' + xy(point),
    label: 'Основа клетки · ' + current.scene + ' · ' + xy(point),
    node: stack(price.node,
      hint(current.writable ? '0 закрывает проход. Зоны могут изменить итог.' : 'Цену задаёт формула сетки.'),
      labeled('Покрытие', material), labeled('Обзор', sight),
      !map.landscape && hint('При выборе покрытия или обзора появится слой ландшафта.')),
    prepare(latest) {
      return changeCell(latest.source, latest.inspection, current, {
        cost: price.read(), code: material.value,
        opaque: sight.value === 'auto' ? undefined : sight.value === 'block',
      })
    },
  })
}

export function editCellButton(ctx, point) {
  const edit = button('Изменить основу', 'edit', () => editBase(ctx, point), 'mk-subtle')
  edit.dataset.inspectEdit = '@cell'
  return edit
}
