import {
  catalogue, check, compatible, copy, editableEntity, entityLabel, entries, fieldUI, fieldsOf,
  get, group, hasSpecificMembership, layers, list, own, projectKey, record, referencesTo, removeEntity,
  same, set, setMembership, updateList, valuesOf,
} from './model.js'
import { placeable } from './board.js'
import {
  badge, box, button, chooseImage, confirmEdit, dialog, display, el, empty, heading, hint, input,
  item, jsonDialog, labeled, library, mini, pair, portrait, recordRow, row, section, select, spacer, span,
  stack, title, toggle,
} from './ui.js'
import { valueControl } from './script-controls.js'
import { fieldDialog, presentationDialog, typeDialog } from './rule-forms.js'

function relationControl(source, type, value, self) {
  const ids = compatible(source, type)
  const options = ids.map(id => [id, entityLabel(source, id) + ' · ' + id])
  if (/^(Set|List)</.test(type)) {
    const controls = new Set()
    const rows = stack()
    function add(id) {
      const field = select([['', 'Выберите сущность'], ...options], id)
      field.setAttribute('aria-label', 'Связанная сущность')
      const line = row(field, mini('Убрать ссылку', 'close', () => { controls.delete(field); line.remove() }))
      controls.add(field)
      rows.append(line)
    }
    for (const id of list(value)) add(id)
    return {
      node: stack(rows, button('Добавить ссылку', 'plus', () => add(''))),
      read() {
        const result = [...controls].map(field => field.value).filter(Boolean)
        check(!type.startsWith('Set<') || result.length === new Set(result).size, 'Набор не допускает повторов.')
        return result
      },
    }
  }
  const input = select([['', type.endsWith('?') ? 'Нет связи' : 'Выберите сущность'], ...options],
    value ?? (ids.length === 1 && !type.endsWith('?') && ids[0] !== self ? ids[0] : ''))
  input.setAttribute('aria-label', 'Связанная сущность')
  return {
    node: stack(input, !ids.length && hint('Нет совместимых сущностей. Связь можно назначить позднее.')),
    control: input,
    read() { return input.value || (type.endsWith('?') ? null : undefined) },
  }
}

function valueEditor(ctx, field, value, id) {
  return field.relation ? relationControl(ctx.source, field.type, value, id) :
    valueControl(ctx.source, field.type, value)
}

function writeValue(entity, name, field, value) {
  const key = field.relation ? 'relations' : 'fields'
  if (value !== undefined) set(group(entity, key), name, value)
  else if (own(entity[key], name)) delete entity[key][name]
}

export function entityDialog(ctx, preferred, duplicate) {
  const { source, inspection } = ctx
  const types = entries(source.rules.types).filter(([, t]) => t && !t.abstract).map(([k]) => k)
  if (!types.length) return typeDialog(ctx)
  const type = select(types, types.includes(preferred) ? preferred : types[0])
  type.disabled = !!duplicate
  const all = catalogue(source)
  let n = 1
  while (all.has('e' + n)) n++
  const key = input('e' + n)
  const label = input(duplicate ? entityLabel(source, duplicate) + ' · копия' : '', 'Например, Ира')
  const target = select(layers(source).map(l => [l.key, l.title]), 'campaign')
  const player = toggle('Добавить в состав участников', true)
  const hidden = toggle('Виден только ГМу', false)
  const fields = stack()
  let editors
  type.onchange = () => {
    player.control.checked = !!placeable(source, inspection, type.value) || !all.size
    editors = []
    fields.replaceChildren()
    const required = entries(fieldsOf(source, inspection, type.value)).filter(([, def]) => def.required)
    if (!required.length || duplicate) return
    fields.append(heading('Обязательные поля'), hint('Пропущенные значения можно заполнить в черновике.'))
    for (const [name, def] of required) {
      const editor = valueEditor(ctx, def, def.type === 'Number' ? 0 : undefined)
      editor.control?.setAttribute('aria-label', name)
      editors.push({ name, def, editor })
      fields.append(stack(el('strong', '', name + ' · ' + def.type), editor.node))
    }
  }
  type.onchange()
  dialog(ctx, duplicate ? 'Копия сущности' : 'Новая сущность',
    stack(pair(labeled('Тип', type), labeled('Слой', target)), pair(labeled('ID сущности', key), labeled('Подпись', label)),
      row(player.node, hidden.node), fields),
    () => {
      const id = projectKey(key.value.trim())
      check(!all.has(id), 'ID уже используется. Для замены выберите сущность и нужный слой.')
      const entity = duplicate ? copy(all.get(duplicate).entity) : { type: type.value }
      for (const { name, def, editor } of editors) {
        if (editor.control?.value === '' && !def.relation && def.type !== 'String') continue
        writeValue(entity, name, def, editor.read())
      }
      ctx.edit('Создана сущность · ' + id, s => {
        const layer = layers(s).find(l => l.key === target.value)
        set(group(layer.data, 'entities'), id, entity)
        const meta = duplicate ? copy(get(s.campaign.ui?.entities, duplicate) || {}) : {}
        meta.label = label.value.trim() || id
        set(group(s.campaign, 'ui', 'entities'), id, meta)
        const scene = group(s.campaign, 'scene')
        if (player.value) scene.participants = updateList(scene.participants, id, true)
        if (hidden.value) scene.hidden = updateList(scene.hidden, id, true)
      }, { page: 'entities', id, layer: target.value, type: type.value })
    }, { ok: 'Создать', focus: label })
}

export function appearanceDialog(ctx, id) {
  const meta = get(ctx.source.campaign.ui?.entities, id) || {}
  const name = input(meta.label || id)
  const image = chooseImage(ctx, meta.portrait)
  const hidden = toggle('Скрыть от игроков', list(ctx.source.campaign.scene?.hidden).includes(id))
  const participant = toggle('В составе участников', list(ctx.source.campaign.scene?.participants).includes(id))
  const notice = hint('Исключение из состава также уберёт персонажа из списков режимов и зон.')
  notice.hidden = true
  const inScene = participant.value
  participant.control.onchange = () => {
    notice.hidden = !inScene || participant.value || !hasSpecificMembership(ctx.source.campaign.scene, id)
  }
  dialog(ctx, 'Карточка · ' + id, stack(labeled('Подпись', name), image.node, participant.node, notice, hidden.node), () => {
    ctx.edit('Карточка · ' + id, s => {
      const info = copy(meta)
      if (meta.label || name.value.trim() !== id) info.label = name.value.trim() || id
      image.write(s, info, 'portrait')
      if (!same(meta, info)) set(group(s.campaign, 'ui', 'entities'), id, info)
      const scene = group(s.campaign, 'scene')
      setMembership(scene, id, participant.value)
      if (hidden.value || scene.hidden) scene.hidden = updateList(scene.hidden, id, hidden.value)
    })
  })
}

function editValue(ctx, id, layer, entity, name, field, effective) {
  const raw = field.relation ? entity.relations : entity.fields
  const explicit = own(raw, name)
  const value = explicit ? raw[name] : effective
  const editor = valueEditor(ctx, field, value, id)
  editor.control?.setAttribute('aria-label', name)
  const inherited = toggle('Использовать значение типа', false)
  inherited.control.onchange = () => { editor.node.hidden = inherited.value }
  const meta = fieldUI(ctx.source, entity.type, name)
  dialog(ctx, entityLabel(ctx.source, id) + ' · ' + (meta.label || name),
    stack(hint(name + ' · ' + field.type + ' · ' + (explicit ? 'Задано у сущности' : 'Значение типа')),
      explicit && inherited.node, editor.node,
      field.required && hint('Обязательное поле. Без значения запуск будет недоступен.')),
    () => {
      const next = inherited.value ? undefined : editor.read()
      if (same(value, next)) return
      ctx.edit('Значение · ' + id + '.' + name, s => writeValue(editableEntity(s, id, layer), name, field, next))
    })
}

export function removeDialog(ctx, id, layer) {
  const refs = referencesTo(ctx.source, id)
  const defines = layers(ctx.source).filter(l => own(l.data?.entities, id))
  const current = defines.find(l => l.key === layer)
  const lines = refs.map(ref => el('li', '', ref))
  confirmEdit(ctx, 'Удалить «' + id + '» из слоя «' + current.title + '»?',
    stack(defines.length > 1 ? hint('После удаления будет действовать оставшееся определение из другого слоя.') :
      hint('Фигура, подпись и участие в сцене будут сняты. Входящие связи нужно переназначить вручную.'),
    refs.length ? stack(title('Затронутые ссылки'), el('ul', '', lines)) : hint('Прямых ссылок нет.')),
    'Удалить', () => ctx.edit('Удаление · ' + id, s => removeEntity(s, id, layer), { layer: null }))
}

export function stats(ctx, id, entity) {
  const { source, inspection } = ctx
  const values = valuesOf(source, inspection, id, entity)
  const rows = entries(values).filter(([, v]) => typeof v !== 'object')
    .map(([field, value]) => {
      const meta = fieldUI(source, entity.type, field)
      return row(span('mk-muted', meta.label || field), spacer(), el('strong', '', display(value)))
    })
  return box('mk-stack mk-stats', rows)
}

export function entitiesPage(ctx) {
  const { source, state, inspection } = ctx
  const all = catalogue(source)
  const id = state.id
  const add = () => entityDialog(ctx, state.type)
  const left = library('Сущности', mini('Новая сущность', 'plus', add), [...all].map(([key, { entity }]) => {
    const b = item(entityLabel(source, key), entity?.type + ' · ' + key, portrait(source, key),
      () => ctx.go({ id: key, layer: null }), key === id)
    b.dataset.entity = key
    return b
  }), button('Новая сущность', 'plus', add))
  if (!all.has(id)) {
    const ready = entries(source.rules.types).some(([, type]) => type && !type.abstract)
    return { left, main: empty('people', 'Кого добавить в кампанию?', ready ? 'Создайте экземпляр одного из типов.' :
      'Сначала создайте тип без признака «Абстрактный».',
    button(ready ? 'Создать сущность' : 'Создать тип', 'plus', add, 'mk-primary')),
    side: hint('Здесь будут видны вычисляемые значения и отличия от типа.') }
  }
  const { entity: effective, layer: origin, below } = all.get(id)
  const available = layers(source).filter(l => own(l.data?.entities, id) || l.key === 'campaign')
  const layer = available.find(l => l.key === state.layer) || available.at(-1)
  const entity = get(layer.data?.entities, id) ?? effective
  const selected = layer.key
  const fresh = !own(layer.data.entities, id)
  const writeLayer = select(available.map(l =>
    [l.key, l.title + (!own(l.data.entities, id) ? ' · создать замену' : '')]), selected)
  writeLayer.onchange = () => ctx.go({ layer: writeLayer.value })
  const values = valuesOf(source, entity === effective ? inspection : null, id, entity)
  const fields = fieldsOf(source, inspection, entity?.type)
  const scene = source.campaign.scene
  const raw = () => jsonDialog(ctx, 'Сущность · ' + id, entity, value => {
    check(record(value) && typeof value.type === 'string', 'Нужно описание с полем type.')
    ctx.edit('Исходник · ' + id, s => set(group(layers(s).find(l => l.key === selected).data, 'entities'), id, value))
  }, 'Полная запись в слое «' + layer.title + '». Заменяет нижние слои целиком.')
  const rows = entries(fields).map(([name, def]) => {
    const ownValue = own(def.relation ? entity?.relations : entity?.fields, name)
    const value = get(values, name)
    const meta = fieldUI(source, entity?.type, name)
    const detail = [def.type, def.computed ? 'формула' : ownValue ? 'задано здесь' :
      def.required && value === undefined ? 'нужно заполнить' : 'из типа', def.declaredIn !== entity?.type &&
      def.declaredIn].filter(Boolean).join(' · ')
    const edit = () => def.computed ? fieldDialog(ctx, def.declaredIn || entity.type, name, 'formula') :
      editValue(ctx, id, selected, entity, name, def, value)
    const b = recordRow(meta.label || name, detail,
      def.computed ? 'formula' : def.relation ? 'link' : ownValue ? 'edit' : 'cube', edit,
      button(display(value), '', edit, 'mk-value', 'Изменить · ' + name),
      mini('Видимость · ' + name, meta.visibility === 'gm' ? 'lock' : 'eye',
        () => presentationDialog(ctx, entity.type, name)))
    b.dataset.field = name
    return b
  })
  const participant = list(scene?.participants).includes(id)
  const hidden = list(scene?.hidden).includes(id)
  const placed = list(scene?.map?.pieces).includes(id)
  return {
    left,
    main: stack(heading(entityLabel(source, id), badge(id), mini('Подпись и портрет', 'image', () => appearanceDialog(ctx, id)),
      mini('Дублировать', 'copy', () => entityDialog(ctx, entity.type, id)), mini('Исходник сущности', 'code', raw),
      mini('Удалить из слоя', 'trash', () => removeDialog(ctx, id, fresh ? origin.key : selected))),
    row(labeled('Править слой', writeLayer), button('Тип · ' + entity?.type, 'book',
      () => ctx.go({ page: 'rules', type: entity?.type }))),
    fresh ? hint('Исходник в слое «' + origin.title + '». Первая правка создаст полную копию в кампании.') :
      entity !== effective ? hint('Этот слой перекрыт слоем «' + origin.title + '». Расчёт справа относится к итоговой сущности.') :
        below && hint('Заменяет запись слоя «' + below.layer.title + '».'),
    section('Начальные значения', rows.length ? rows : hint('В типе пока нет полей.')),
    row(button('Подпись и портрет', 'image', () => appearanceDialog(ctx, id)), button('Исходник', 'code', raw))),
    side: stack(box('mk-hero', portrait(source, id), stack(title(entityLabel(source, id)), hint(effective?.type))),
      row(badge(hidden ? 'Только ГМ' : 'Всем'), participant && badge('Участник'), placed && badge('На карте')),
      placeable(source, inspection, effective?.type) && button(placed ? 'Переместить' : 'Разместить', 'place',
        () => ctx.go({ page: 'map', tool: 'place', id, layer: null })),
      !fresh && origin.key !== 'campaign' && button('Скопировать в кампанию из «' + layer.title + '»', 'copy', () =>
        ctx.edit('Замена · ' + id, s => set(group(s.campaign, 'entities'), id, copy(entity)), { layer: 'campaign' })),
      heading('Итоговые значения'), stats(ctx, id, effective),
      !get(inspection?.entities, id) && hint('До успешной проверки видны только исходные значения.')),
  }
}
