import {
  catalogue, check, compatible, copy, editableEntity, entityInfo, entityLabel, entries, fieldUI, fieldsOf,
  get, group, hasSpecificMembership, layers, list, names, onMap, own, projectKey, record, referencesTo, removeEntity,
  same, sceneBoards, set, setHidden, setMembership, updateList, valuesOf,
} from './model.js'
import { ownerFields, ownerLists, writeOwnership } from './items.js'
import { exportButton, importButton } from './template-forms.js'
import { placeable } from './board.js'
import { boardPatch } from './atlas.js'
import { assignmentFields } from './team-forms.js'
import {
  badge, box, button, chooseImage, confirmEdit, dialog, display, el, empty, heading, hint, input,
  iconPicker, item, jsonDialog, labeled, library, mini, pair, portrait, recordRow, row, section, select, spacer, span,
  stack, title, toggle,
} from './ui.js'
import { valueControl } from './script-controls.js'
import { fieldDialog, presentationDialog, typeDialog } from './rule-forms.js'
import { openPacks } from './pack-editor.js'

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

function creatableTypes({ source, inspection }) {
  const types = source.pack_format === 2 && inspection?.schema?.types || source.rules.types
  return entries(types).filter(([, t]) => t && !t.abstract).map(([k]) => k)
}

export function entityDialog(ctx, preferred, duplicate) {
  const { source, inspection } = ctx
  const types = creatableTypes(ctx)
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
  const teams = assignmentFields(ctx)
  player.control.onchange = () => { teams.node.hidden = !player.value }
  const hidden = toggle('Виден только ГМу', false)
  const fields = stack()
  let editors
  type.onchange = () => {
    teams.sync(type.value)
    player.control.checked = !!placeable(source, inspection, type.value) || !all.size
    player.control.onchange()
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
      row(player.node, hidden.node), teams.node, fields),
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
        const meta = duplicate ? copy(entityInfo(s, duplicate) || {}) : {}
        meta.label = label.value.trim() || id
        set(group(s.campaign, 'ui', 'entities'), id, meta)
        const scene = group(s.campaign, 'scene')
        if (player.value) teams.include(s, id)
        if (hidden.value) scene.hidden = updateList(scene.hidden, id, true)
      }, { page: 'entities', id, layer: target.value, type: type.value })
    }, { ok: 'Создать', focus: label })
}

function ownershipControls(ctx, id, meta, participant) {
  const { source, inspection } = ctx
  const fields = ownerFields(source, inspection, id)
  const placed = onMap(source.campaign.scene, id)
  const field = select([['', 'Без привязки'], ...fields.keys()], meta.ownerField || '')
  const target = box('mk-stack')
  const node = stack(labeled('Связь с владельцем предмета', field), target)
  const ownerByField = new Map()
  const linked = box('mk-stack')
  let transfers = []
  let picker
  function sync() {
    node.hidden = !meta.ownerField && (!fields.size || placed || participant.value && !field.value)
  }
  field.onchange = () => {
    target.replaceChildren()
    sync()
    const binding = fields.get(field.value)
    if (!binding) return
    if (!ownerByField.has(field.value)) {
      const options = binding.owners.map(key => {
        const label = entityLabel(source, key)
        return [key, label === key ? key : label + ' · ' + key]
      })
      if (binding.optional) options.unshift(['', 'Без владельца'])
      ownerByField.set(field.value, select(options, binding.current || ''))
    }
    picker = ownerByField.get(field.value)
    picker.onchange = () => {
      transfers = []
      linked.replaceChildren()
      if (binding.current === (picker.value || null)) return
      const options = ownerLists(source, inspection, id, field.value, picker.value)
      for (const key of options.keys()) {
        const change = toggle('Перенести между списками «' + key + '»', false)
        transfers.push([key, change])
        linked.append(change.node)
      }
      linked.append(hint(options.size ?
        'Без отметки содержимое списков останется прежним. Другие связи, например надетый предмет, не меняются.' :
        'Меняется только связь с владельцем. Проверьте списки и другие ссылки на этот предмет.'))
    }
    picker.onchange()
    target.append(labeled('Начальный владелец', picker),
      linked, hint('Вещь видят ГМ и игрок, управляющий владельцем. Если вещь или владелец скрыты, её видит только ГМ.'),
      hint('Смена владельца запишет связь в слой кампании. Действия передачи задают правила.'))
  }
  field.onchange()
  return { node, sync, write(s, info) {
    const lists = transfers.filter(([, toggle]) => toggle.value).map(([key]) => key)
    writeOwnership(s, inspection, id, info, field.value, picker?.value || null, lists)
  } }
}

function greetingControls(ctx, id, previous) {
  const { source, inspection } = ctx
  const entity = catalogue(source).get(id)?.entity
  const fields = entries(fieldsOf(source, inspection, entity?.type))
    .filter(([, def]) => ['String', 'String?'].includes(def?.type)).map(([k]) => k)
  if (!fields.length && !previous) return
  const field = select([['', 'Без реплики'], ...fields], previous?.field || '')
  const range = input(previous?.range ?? 2, '', 'number')
  range.min = range.step = 1
  range.max = 64
  const distance = labeled('Дальность реплики', range, 'От 1 до 64 клеток.')
  const note = hint('')
  const sample = box('mk-preview')
  field.onchange = () => {
    const key = field.value
    range.disabled = distance.hidden = note.hidden = sample.hidden = !key
    range.required = !!key
    if (!key) return
    const meta = fieldUI(source, entity?.type, key)
    sample.textContent = display(get(valuesOf(source, inspection, id, entity), key))
    note.textContent = meta.visibility === 'gm' ? 'Это поле видит только ведущий.' :
      'Игрок получит реплику, только если видит это поле. Аудиофайлы хранятся отдельно.'
  }
  field.onchange()
  return { node: stack(pair(labeled('Поле реплики', field), distance), sample, note), write(info) {
    if (!field.value) { delete info.greeting; return }
    check(fields.includes(field.value), 'Выберите текстовое поле String или String?.')
    const value = Number(range.value)
    check(Number.isInteger(value) && value >= 1 && value <= 64, 'Дальность реплики от 1 до 64 клеток.')
    const greeting = record(previous) ? copy(previous) : {}
    greeting.field = field.value
    if (value !== 2 || own(greeting, 'range')) greeting.range = value
    info.greeting = greeting
  } }
}

export function appearanceDialog(ctx, id) {
  const local = get(ctx.source.campaign.ui?.entities, id) || {}
  const meta = entityInfo(ctx.source, id) || local
  const name = input(meta.label || id)
  const image = chooseImage(ctx, meta.portrait)
  const symbol = iconPicker(meta.icon)
  const hidden = toggle('Скрыть от игроков', list(ctx.source.campaign.scene?.hidden).includes(id))
  const participant = toggle('В составе участников', list(ctx.source.campaign.scene?.participants).includes(id))
  const owner = ownershipControls(ctx, id, meta, participant)
  const greeting = greetingControls(ctx, id, meta.greeting)
  const notice = hint('Исключение из состава также уберёт персонажа из команд, списков режимов, зон и тренировки.')
  notice.hidden = true
  const inScene = participant.value
  const teams = assignmentFields(ctx, id)
  teams.node.hidden = true
  participant.control.onchange = () => {
    owner.sync()
    teams.node.hidden = inScene || !participant.value
    notice.hidden = !inScene || participant.value || !hasSpecificMembership(ctx.source.campaign.scene, id)
  }
  dialog(ctx, 'Карточка · ' + id,
    stack(pair(labeled('Подпись', name), symbol.node), image.node, hint('Портрет имеет приоритет над значком.'),
      !same(meta, local) && hint('Показана итоговая карточка. Кампания сохранит только ваши правки. Снятие местной правки вернёт значение пакета.'),
      participant.node, teams.node, notice, hidden.node, owner.node, greeting?.node), () => {
    ctx.edit('Карточка · ' + id, s => {
      const info = copy(meta)
      if (name.value !== (meta.label || id)) info.label = name.value.trim() || id
      set(info, 'icon', symbol.value || undefined)
      image.write(s, info, 'portrait')
      const scene = group(s.campaign, 'scene')
      if (participant.value && !inScene) teams.include(s, id)
      if (!participant.value && inScene) setMembership(scene, id, false)
      setHidden(scene, id, hidden.value)
      owner.write(s, info)
      greeting?.write(info)
      if (!same(meta, info)) {
        const changed = copy(local)
        for (const key of new Set([...names(meta), ...names(info)]))
          if (!same(get(meta, key), get(info, key))) set(changed, key, get(info, key))
        if (!same(local, changed))
          set(group(s.campaign, 'ui', 'entities'), id, names(changed).length || s.pack_format !== 2 ? changed : undefined)
      }
    })
  })
}

function editValue(ctx, id, layer, entity, name, field, effective) {
  const raw = field.relation ? entity.relations : entity.fields
  const explicit = own(raw, name)
  const value = explicit ? raw[name] : effective
  const editor = valueEditor(ctx, field, value, id)
  editor.control?.setAttribute('aria-label', name)
  const modern = ctx.source.pack_format === 2
  const inherited = toggle(modern ? 'Снять значение этого слоя' : 'Использовать значение типа', false)
  inherited.control.onchange = () => { editor.node.hidden = inherited.value }
  const meta = fieldUI(ctx.source, entity.type, name)
  dialog(ctx, entityLabel(ctx.source, id) + ' · ' + (meta.label || name),
    stack(hint(name + ' · ' + field.type + ' · ' + (explicit ? 'Задано у сущности' : modern ? 'Итоговое значение' : 'Значение типа')),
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
      return row(span('mk-muted', meta.label || field), spacer(), el('strong', '', display(value, meta.signed)))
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
  }), button('Новая сущность', 'plus', add), importButton(ctx))
  if (!all.has(id)) {
    const ready = creatableTypes(ctx).length > 0
    return { left, main: empty('people', 'Кого добавить в кампанию?', ready ? 'Создайте экземпляр одного из типов.' :
      'Сначала создайте тип без признака «Абстрактный».',
    button(ready ? 'Создать сущность' : 'Создать тип', 'plus', add, 'mk-primary')),
    side: hint('Здесь будут видны вычисляемые значения и отличия от типа.') }
  }
  const { entity: effective, layer: origin, below } = all.get(id)
  const available = layers(source).filter(l => own(l.data?.entities, id) || l.key === 'campaign')
  const layer = available.find(l => l.key === state.layer) || available.at(-1)
  const modern = source.pack_format === 2
  const recordHere = get(layer.data?.entities, id) ?? (modern ? {} : effective)
  const entity = modern ? { type: effective.type, ...recordHere } : recordHere
  const selected = layer.key
  const fresh = !own(layer.data.entities, id)
  const writeLayer = select(available.map(l =>
    [l.key, l.title + (!own(l.data.entities, id) ? modern ? ' · создать поправку' : ' · создать замену' : '')]), selected)
  writeLayer.onchange = () => ctx.go({ layer: writeLayer.value })
  const values = modern ? valuesOf(source, inspection, id, effective) :
    valuesOf(source, entity === effective ? inspection : null, id, entity)
  const fields = fieldsOf(source, inspection, entity?.type)
  const scene = source.campaign.scene
  const raw = () => jsonDialog(ctx, 'Сущность · ' + id, recordHere, value => {
    check(record(value) && (typeof value.type === 'string' || modern && (fresh || below) && !own(value, 'type')),
      'Нужно описание с полем type.')
    if (fresh && !names(value).length) return
    ctx.edit('Исходник · ' + id, s => set(group(layers(s).find(l => l.key === selected).data, 'entities'), id, value))
  }, modern ? 'Запись слоя «' + layer.title + '». Укажите только изменённые свойства.' :
    'Полная запись в слое «' + layer.title + '». Заменяет нижние слои целиком.')
  const rows = entries(fields).map(([name, def]) => {
    const ownValue = own(def.relation ? entity?.relations : entity?.fields, name)
    const value = modern && ownValue ? get(def.relation ? entity.relations : entity.fields, name) : get(values, name)
    const meta = fieldUI(source, entity?.type, name)
    const detail = [def.type, def.computed ? 'формула' : ownValue ? 'задано здесь' :
      def.required && value === undefined ? 'нужно заполнить' : modern ? 'итоговое значение' : 'из типа', def.declaredIn !== entity?.type &&
      def.declaredIn].filter(Boolean).join(' · ')
    const edit = () => {
      if (!def.computed) return editValue(ctx, id, selected, entity, name, def, value)
      const type = def.declaredIn || entity.type
      if (modern && layers(source).some(l => l.key.startsWith('packs[') &&
        own(get(get(l.data.rules?.types, type)?.fields, name), 'calc')))
        return openPacks(ctx, { tab: 'entries', path: ['rules', 'types', type, 'fields', name, 'calc'] })
      if (!own(source.rules.types, type)) return ctx.sourceJSON()
      return fieldDialog(ctx, type, name, 'formula')
    }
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
  const ownerField = entityInfo(source, id)?.ownerField
  const owner = ownerField && get(valuesOf(source, inspection, id, effective), ownerField)
  const boards = sceneBoards(scene).filter(([, b]) => list(b?.map?.pieces).includes(id))
  const placed = boards.length > 0
  const placeOn = boards.find(([key]) => key === ctx.state.boardKey) || boards[0]
  return {
    left,
    main: stack(heading(entityLabel(source, id), badge(id), mini('Подпись и портрет', 'image', () => appearanceDialog(ctx, id)),
      mini('Дублировать', 'copy', () => entityDialog(ctx, entity.type, id)), mini('Исходник сущности', 'code', raw),
      mini('Удалить из слоя', 'trash', () => removeDialog(ctx, id, fresh ? origin.key : selected))),
    row(labeled('Править слой', writeLayer), button('Тип · ' + entity?.type, 'book',
      () => modern && !own(source.rules.types, entity.type)
        ? openPacks(ctx, { tab: 'entries', path: ['rules', 'types', entity.type] })
        : ctx.go({ page: 'rules', type: entity?.type }))),
    modern ? hint('Сохранится только правка выбранного слоя. Справа показан итог всех включённых пакетов и кампании.') :
    fresh ? hint('Исходник в слое «' + origin.title + '». Первая правка создаст полную копию в кампании.') :
      entity !== effective ? hint('Этот слой перекрыт слоем «' + origin.title + '». Расчёт справа относится к итоговой сущности.') :
        below && hint('Заменяет запись слоя «' + below.layer.title + '».'),
    section('Начальные значения', rows.length ? rows : hint('В типе пока нет полей.')),
    row(button('Карточка и доступ', 'settings', () => appearanceDialog(ctx, id)), button('Исходник', 'code', raw))),
    side: stack(box('mk-hero', portrait(source, id), stack(title(entityLabel(source, id)), hint(effective?.type))),
      row(badge(hidden ? 'Только ГМ' : ownerField ? 'Личный предмет' : 'Всем'),
        participant && badge('Участник'), placed && badge('На карте')),
      ownerField && button(owner ? 'Владелец · ' + entityLabel(source, owner) : 'Без владельца', 'lock',
        () => appearanceDialog(ctx, id)),
      placed && scene?.atlas && hint('Карты · ' + boards.map(([key, b]) => b.label || key || scene.id).join(', ')),
      !ownerField && placeable(source, inspection, effective?.type) && button(placed ? 'Переместить' : 'Разместить', 'place',
        () => ctx.go({ ...boardPatch(ctx.state, placeOn ? placeOn[0] : ctx.state.boardKey),
          page: 'map', tool: 'place', id, layer: null })),
      !modern && !fresh && origin.key !== 'campaign' && button('Скопировать в кампанию из «' + layer.title + '»', 'copy', () =>
        ctx.edit('Замена · ' + id, s => set(group(s.campaign, 'entities'), id, copy(entity)), { layer: 'campaign' })),
      exportButton(ctx, id), heading('Итоговые значения'), stats(ctx, id, effective),
      !get(inspection?.entities, id) && hint('До успешной проверки видны только исходные значения.')),
  }
}
