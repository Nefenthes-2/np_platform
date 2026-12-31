import {
  catalogue, check, copy, editableEntity, entityInfo, entityLabel, entries, fieldUI, fieldsOf,
  get, group, hasSpecificMembership, layers, list, names, onMap, own, projectKey, record, referencesTo, removeEntity,
  same, sceneBoards, set, setHidden, setMembership, updateList, valuesOf,
} from './model.js'
import { ownerFields, ownerLists, writeOwnership } from './items.js'
import { accessDetails, accessPreview, cardAccess, gmOnly, patchAccess, restricted } from './access.js'
import { exportButton, importButton } from './template-forms.js'
import { isBlankEntity, isBlankType } from './entity-library.js'
import { blankEntityDialog, blankSection, libraryControls, relationControl, saveTemplateButton } from './entity-library-forms.js'
import { copyReview } from './fragment-dialog.js'
import { captureInstances, cloneInstances } from './entity-clones.js'
import { word as w } from './map-words.js'
import { suggestNames } from './names.js'
import { headingName, listName } from './inline-rename.js'
import { placeable } from './board.js'
import { boardPatch } from './atlas.js'
import { assignmentFields } from './team-forms.js'
import {
  badge, box, button, chooseImage, confirmEdit, dialog, display, el, empty, fieldSearch, heading, hint, input,
  iconPicker, item, jsonDialog, labeled, library, mini, pair, portrait, recordRow, revealField, row, section, select, spacer, span,
  stack, title, toggle,
} from './ui.js'
import { checkNumbers, entityValue, numberType } from './number-field.js'
import { fieldDialog, presentationDialog, typeDialog } from './rule-forms.js'
import { openPacks } from './pack-editor.js'
import { addingToSelection, selected as isSelected, toggleId } from './selection.js'
import { inspectorUI, literal, multipleButton, xy } from './selection-ui.js'
import { filterEntities, groupPage, selectionActions } from './inspector-group.js'
import { clearButton } from './inspector-cell.js'

function valueEditor(ctx, field, value, id) {
  return field.relation ? relationControl(ctx.source, field.type, value, id) :
    entityValue(ctx.source, field, value)
}

function writeValue(entity, name, field, value) {
  const key = field.relation ? 'relations' : 'fields'
  if (value !== undefined) set(group(entity, key), name, value)
  else if (own(entity[key], name)) delete entity[key][name]
}

function creatableTypes({ source, inspection }) {
  const types = source.pack_format === 2 && inspection?.schema?.types || source.rules.types
  return entries(types).filter(([id, t]) => t && !t.abstract && !isBlankType(source, id)).map(([k]) => k)
}

export function entityDialog(ctx, preferred, duplicate) {
  const { source, inspection } = ctx
  if (ctx.state.page === 'rules' && !duplicate && isBlankType(source, preferred)) return blankEntityDialog(ctx)
  const types = creatableTypes(ctx)
  if (!types.length) return typeDialog(ctx)
  const type = select(types, types.includes(preferred) ? preferred : types[0])
  type.disabled = !!duplicate
  const all = catalogue(source)
  let n = 1
  while (all.has('e' + n)) n++
  const key = input('e' + n)
  const label = input('', 'Например, Ира')
  const target = select(layers(source).map(l => [l.key, l.title]), 'campaign')
  const player = toggle('Добавить в состав участников', true)
  const teams = assignmentFields(ctx)
  player.control.onchange = () => { teams.node.hidden = !player.value }
  const hidden = toggle('Виден только ГМу', !!duplicate && list(source.campaign.scene?.hidden).includes(duplicate))
  const access = cardAccess(source, duplicate ? entityInfo(source, duplicate) : {})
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
    const rows = required.map(([name, def]) => {
      const editor = valueEditor(ctx, def, def.type === 'Number' ? 0 : undefined)
      editor.control?.setAttribute('aria-label', name)
      editors.push({ name, def, editor })
      const field = stack(el('strong', '', name + ' · ' + def.type), editor.node)
      field.dataset.fieldText = [name, fieldUI(source, type.value, name).label, def.type].join(' ')
      return field
    })
    fields.append(stack(fieldSearch(rows), rows))
  }
  type.onchange()
  if (duplicate) {
    const bundle = captureInstances(source, inspection, {}, [duplicate])
    let previous = player.value
    if (entityInfo(source, duplicate)?.ownerField) {
      player.control.disabled = true
      player.control.checked = false
      player.control.onchange()
    }
    const review = copyReview(ctx, bundle, {
      primary: { key: duplicate, id: key, label, name: w('Подпись', 'Label'), useSuggestedId: true },
      change(name, value) {
        if (name !== 'inventory') return
        if (value) previous = player.value
        player.control.disabled = value
        player.control.checked = value || previous
        player.control.onchange()
      },
    })
    const modal = dialog(ctx, 'Копия сущности',
      stack(pair(labeled('Тип', type), labeled('Слой', target)), review.body,
        row(player.node, hidden.node), teams.node, accessDetails(access)), async () => {
        const options = review.read()
        if (!options) return false
        const candidate = copy(source)
        const added = cloneInstances(candidate, bundle, { ...options, include: teams.include })
        const id = added.get(duplicate)
        const scene = candidate.campaign.scene
        if (player.value && !list(scene.participants).includes(id)) teams.include(candidate, id)
        setHidden(scene, id, hidden.value)
        patchAccess(candidate.campaign.ui.entities[id], access.read())
        const layer = layers(candidate).find(l => l.key === target.value)
        check(layer, w('Выберите слой.', 'Choose a layer.'))
        if (layer.key !== 'campaign') {
          const records = candidate.campaign.entities
          for (const key of added.values()) {
            set(group(layer.data, 'entities'), key, records[key])
            delete records[key]
          }
        }
        const body = modal.querySelector('.mk-modal-body')
        body.inert = true
        try {
          const checked = await ctx.api.inspect(candidate)
          if (ctx.source !== source || !modal.open || !modal.isConnected) return false
          check(checked?.errors?.length === 0, checked?.errors?.[0]?.message || w('Проверьте значения и связи.', 'Check values and links.'))
          ctx.edit('Создана сущность · ' + id, draft => {
            draft.campaign = candidate.campaign
            if (layer.key !== 'campaign')
              layers(draft).find(l => l.key === layer.key).data.entities = layer.data.entities
          }, { page: 'entities', id, layer: layer.key, type: type.value }, checked)
        } finally { body.inert = false }
      }, { ok: 'Создать', focus: label, cls: 'mk-frag-dialog', extra: review.extra })
    modal.dataset.maker = 'entity-copy'
    return modal
  }
  dialog(ctx, 'Новая сущность',
    stack(pair(labeled('Тип', type), labeled('Слой', target)), pair(labeled('ID сущности', key), labeled('Подпись', label)),
      suggestNames(source, label, () => type.value).node, row(player.node, hidden.node), teams.node, fields, accessDetails(access)),
    () => {
      const id = projectKey(key.value.trim())
      check(!all.has(id), 'ID уже используется. Для замены выберите сущность и нужный слой.')
      const entity = { type: type.value }
      for (const { name, def, editor } of editors) {
        if (editor.control?.value === '' && !def.relation && def.type !== 'String') continue
        writeValue(entity, name, def, editor.read())
      }
      const patch = access.read()
      ctx.edit('Создана сущность · ' + id, s => {
        const layer = layers(s).find(l => l.key === target.value)
        set(group(layer.data, 'entities'), id, entity)
        const meta = {}
        meta.label = label.value.trim() || id
        patchAccess(meta, patch)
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
      linked, hint('Проверьте доступ к инвентарю в карточке владельца. Вещь учитывает его команду и свои ограничения.'),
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
    note.textContent = gmOnly(meta.visibility) ? 'Это поле видит только ведущий.' :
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

// Coordinates belong to the placement gesture. Only create a field editor
// after it is requested, especially for matrices and long relationship lists.
function mapValueEditors(ctx, id) {
  const { source, inspection } = ctx
  const entity = catalogue(source).get(id)?.entity
  if (!entity || isBlankEntity(source, id)) return
  const fields = fieldsOf(source, inspection, entity.type)
  const values = valuesOf(source, inspection, id, entity)
  const coordinates = new Set(sceneBoards(source.campaign.scene)
    .filter(([, board]) => list(board?.map?.pieces).includes(id)).flatMap(([, board]) => [board.map.x, board.map.y]))
  const edits = new Map()
  const rows = []
  for (const [name, def] of entries(fields)) {
    if (def.computed || coordinates.has(name)) continue
    const caption = fieldUI(source, entity.type, name).label || name
    const value = get(values, name)
    const field = box('mk-card-field')
    field.dataset.cardField = name
    field.dataset.fieldText = [name, caption, def.type].join(' ')
    const summary = button('', 'edit', () => {
      const editor = def.relation ? relationControl(source, def.type, value, id) :
        entityValue(inspection?.schema ? { rules: inspection.schema } : source, def, value)
      editor.control?.setAttribute('aria-label', name)
      const reset = mini('Отменить правку · ' + caption, 'undo', () => {
        edits.delete(name)
        field.replaceChildren(summary)
        summary.focus()
      })
      const content = stack(editor.node)
      const touched = () => edits.set(name, { field, def, value, caption, editor })
      content.oninput = touched
      content.onchange = touched
      content.onclick = event => { if (event.target.closest('button')) touched() }
      field.replaceChildren(row(el('strong', '', caption), badge(def.type), spacer(), reset), content)
      const focus = editor.control || content.querySelector('input,select,textarea,button')
      focus?.focus()
    }, 'mk-subtle')
    summary.append(span('', caption), spacer(), span('mk-muted', display(value)))
    field.append(summary)
    rows.push(field)
  }
  if (!rows.length) return
  const listNode = box('mk-card-fields', rows)
  const node = el('details', 'mk-library-more', el('summary', '', 'Поля и связи · ' + rows.length),
    stack(fieldSearch(rows), listNode))
  node.open = true
  return { node, get numeric() { return [...edits.values()].some(row => numberType(row.def.type)) }, write(project) {
    const expected = Object.create(null)
    for (const [name, { field, def, value, caption, editor }] of edits) {
      try {
        const next = editor.read()
        if (def.required) check(next != null, 'Заполните обязательное значение.')
        if (!same(value, next)) {
          writeValue(editableEntity(project, id, 'campaign'), name, def, next)
          if (numberType(def.type)) expected[name] = next
        }
      } catch (error) {
        revealField(field)
        editor.control?.focus()
        throw new Error('«' + caption + '» · ' + error.message)
      }
    }
    return expected
  } }
}

// Keep the card and the single-field editor consistent when an expression
// depends on another value in the same edit, including a dynamic maximum.
async function verifyValues(ctx, modal, id, mutate) {
  const source = ctx.source
  const candidate = copy(source)
  const expected = mutate(candidate)
  const body = modal.querySelector('.mk-modal-body')
  body.inert = true
  try {
    const checked = await ctx.api.inspect(candidate)
    if (!modal.open || ctx.source !== source) return
    const issue = checked.errors.find(e => !ctx.inspection?.errors?.some(old =>
      old.path === e.path && old.message === e.message && old.code === e.code))
    check(!issue, issue?.message)
    checkNumbers(checked, id, expected)
    return checked
  } finally { body.inert = false }
}

export function appearanceDialog(ctx, id, fromMap = false) {
  const values = fromMap ? mapValueEditors(ctx, id) : undefined
  const local = get(ctx.source.campaign.ui?.entities, id) || {}
  const meta = entityInfo(ctx.source, id) || local
  const name = input(meta.label || id)
  const image = chooseImage(ctx, meta.portrait)
  const symbol = iconPicker(meta.icon)
  const hidden = toggle('Скрыть от игроков', list(ctx.source.campaign.scene?.hidden).includes(id))
  const participant = toggle('В составе участников', list(ctx.source.campaign.scene?.participants).includes(id))
  const owner = ownershipControls(ctx, id, meta, participant)
  const access = cardAccess(ctx.source, meta, id)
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
  const modal = dialog(ctx, 'Карточка · ' + id,
    stack(pair(labeled('Подпись', name), symbol.node), values?.node, image.node, hint('Портрет имеет приоритет над значком.'),
      !same(meta, local) && hint('Показана итоговая карточка. Кампания сохранит только ваши правки. Снятие местной правки вернёт значение пакета.'),
      participant.node, teams.node, notice, hidden.node, access.node, owner.node, greeting?.node), async () => {
    const patch = access.read()
    const mutate = s => {
      const expected = values?.write(s)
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
      const changed = copy(local)
      for (const key of new Set([...names(meta), ...names(info)]))
        if (!same(get(meta, key), get(info, key))) set(changed, key, get(info, key))
      patchAccess(changed, patch)
      if (!same(local, changed))
        set(group(s.campaign, 'ui', 'entities'), id, names(changed).length || s.pack_format !== 2 ? changed : undefined)
      return expected
    }
    let checked
    if (values?.numeric) {
      checked = await verifyValues(ctx, modal, id, mutate)
      if (!checked) return false
    }
    ctx.edit('Карточка · ' + id, mutate, {}, checked)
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
  const source = ctx.source
  const modal = dialog(ctx, entityLabel(source, id) + ' · ' + (meta.label || name),
    stack(hint(name + ' · ' + field.type + ' · ' + (explicit ? 'Задано у сущности' : modern ? 'Итоговое значение' : 'Значение типа')),
      explicit && inherited.node, editor.node,
      field.required && hint('Обязательное поле. Без значения запуск будет недоступен.')),
    async () => {
      const next = inherited.value ? undefined : editor.read()
      if (same(value, next)) return
      const mutate = s => {
        writeValue(editableEntity(s, id, layer), name, field, next)
        return { [name]: next }
      }
      let checked
      if (numberType(field.type) && next != null && layer === 'campaign') {
        checked = await verifyValues(ctx, modal, id, mutate)
        if (!checked) return false
      }
      ctx.edit('Значение · ' + id + '.' + name, mutate, {}, checked)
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
      const line = row(span('mk-muted', meta.label || field), spacer(), el('strong', '', display(value, meta.signed)))
      line.dataset.fieldText = [meta.label, field, typeof value].join(' ')
      return line
    })
  return box('mk-stack mk-stats', ctx.state?.page === 'map' && fieldSearch(rows), rows)
}

export function entitiesPage(ctx) {
  const { source, state, inspection } = ctx
  const all = catalogue(source)
  const id = state.id
  const add = () => entityDialog(ctx, state.type)
  const items = [...all].map(([key, { entity }]) => {
    const b = item(entityLabel(source, key), entity?.type + ' · ' + key, portrait(source, key),
      event => ctx.go(addingToSelection(state, event) ? toggleId(state, key) : { id: key, layer: null }),
      isSelected(state, key))
    b.dataset.entity = key
    listName(ctx, b, key, 'entities')
    return b
  })
  const choosing = state.multiple || state.selectedIds?.size > 1
  const left = library('Сущности', [all.size > 1 && multipleButton(ctx), mini('Новая сущность', 'plus', add)], items,
    button('Новая сущность', 'plus', add),
    choosing ? selectionActions(ctx, items) : stack(libraryControls(ctx), importButton(ctx)))
  left.classList.add('mk-entity-list')
  left.querySelector('.mk-list').dataset.scroll = 'entity-list'
  filterEntities(ctx, left, items)
  if (state.selectedIds?.size > 1) return groupPage(ctx, left)
  if (!all.has(id)) {
    if (all.size) return {
      left,
      main: inspectorUI(empty('people', 'Ничего не выбрано', 'Выберите сущность в списке.')),
      side: inspectorUI(hint('Для группы включите выбор нескольких или используйте Ctrl + щелчок.')),
    }
    const ready = creatableTypes(ctx).length > 0
    return { left, main: empty('people', 'Кого добавить в кампанию?', ready ? 'Создайте экземпляр одного из типов или выберите образец слева.' :
      'Можно начать с пустой сущности слева и назначить тип позже.',
    button(ready ? 'Создать сущность' : 'Создать тип', 'plus', add, 'mk-primary')),
    side: hint('Здесь будут видны вычисляемые значения и отличия от типа.') }
  }
  const { entity: effective, layer: origin, below } = all.get(id)
  const blank = isBlankEntity(source, id)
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
      mini('Видимость · ' + name, restricted(meta.visibility) ? 'lock' : 'eye',
        () => presentationDialog(ctx, entity.type, name)))
    b.dataset.field = name
    return b
  })
  const participant = list(scene?.participants).includes(id)
  const hidden = list(scene?.hidden).includes(id)
  const info = entityInfo(source, id)
  const preview = accessPreview(info)
  const ownerField = info?.ownerField
  const owner = ownerField && get(valuesOf(source, inspection, id, effective), ownerField)
  const boards = sceneBoards(scene).filter(([, b]) => list(b?.map?.pieces).includes(id))
  const placed = boards.length > 0
  const placeOn = boards.find(([key]) => key === ctx.state.boardKey) || boards[0]
  let locate
  if (placeOn) {
    const [board, { map }] = placeOn
    const values = valuesOf(source, inspection, id, effective)
    const point = { x: get(values, map.x), y: get(values, map.y) }
    if (Number.isSafeInteger(point.x) && Number.isSafeInteger(point.y)) {
      locate = inspectorUI(button('', 'center', () => {
        ctx.go({ ...boardPatch(ctx.state, board), page: 'map', tool: 'select', id,
          cursor: point, mapFocus: point, layer: null, multiple: false })
        ctx.board?.focusCell(point.x, point.y, true)
      }, 'mk-subtle', 'Найти фигуру на карте'))
      locate.append(literal(xy(point)))
      locate.dataset.maker = 'inspect-position'
    }
  }
  return {
    left,
    main: stack(heading(headingName(ctx, id, 'heading'), badge(literal(id)), mini('Подпись и портрет', 'image', () => appearanceDialog(ctx, id)),
      !blank && mini('Дублировать', 'copy', () => entityDialog(ctx, entity.type, id)), mini('Исходник сущности', 'code', raw),
      mini('Удалить из слоя', 'trash', () => removeDialog(ctx, id, fresh ? origin.key : selected))),
    !blank && row(labeled('Править слой', writeLayer), button('Тип · ' + entity?.type, 'book',
      () => modern && !own(source.rules.types, entity.type)
        ? openPacks(ctx, { tab: 'entries', path: ['rules', 'types', entity.type] })
        : ctx.go({ page: 'rules', type: entity?.type }))),
    blank ? null : modern ? hint('Сохранится только правка выбранного слоя. Справа показан итог всех включённых пакетов и кампании.') :
    fresh ? hint('Исходник в слое «' + origin.title + '». Первая правка создаст полную копию в кампании.') :
      entity !== effective ? hint('Этот слой перекрыт слоем «' + origin.title + '». Расчёт справа относится к итоговой сущности.') :
        below && hint('Заменяет запись слоя «' + below.layer.title + '».'),
    blank ? blankSection(ctx, id) : section('Начальные значения', fieldSearch(rows, null, state, 'entity/' + id), rows.length ? rows : hint('В типе пока нет полей.')),
    row(button('Карточка и доступ', 'settings', () => appearanceDialog(ctx, id)), button('Исходник', 'code', raw))),
    side: stack(box('mk-selected-head', box('mk-hero', portrait(source, id), stack(title(headingName(ctx, id, 'inspector')),
      hint(blank ? 'Пустая сущность' : effective?.type))), clearButton(ctx)),
      row(hidden ? badge('Скрыто целиком') : ownerField ? badge('Личный предмет') : !preview && badge('Всем'),
        participant && badge('Участник'), placed && badge('На карте'), locate),
      preview,
      ownerField && button(owner ? 'Владелец · ' + entityLabel(source, owner) : 'Без владельца', 'lock',
        () => appearanceDialog(ctx, id)),
      placed && scene?.atlas && hint('Карты · ' + boards.map(([key, b]) => b.label || key || scene.id).join(', ')),
      !ownerField && (blank && scene?.map || placeable(source, inspection, effective?.type)) &&
        button(placed ? 'Переместить' : 'Разместить', 'place',
        () => ctx.go({ ...boardPatch(ctx.state, placeOn ? placeOn[0] : ctx.state.boardKey),
          page: 'map', id, layer: null, tool: blank && !placed ? 'spawn' : 'place',
          stamp: blank && !placed ? { kind: 'move', id, label: entityLabel(source, id) } : null })),
      !modern && !fresh && origin.key !== 'campaign' && button('Скопировать в кампанию из «' + layer.title + '»', 'copy', () =>
        ctx.edit('Замена · ' + id, s => set(group(s.campaign, 'entities'), id, copy(entity)), { layer: 'campaign' })),
      !blank && saveTemplateButton(ctx, id), exportButton(ctx, id),
      !blank && heading('Итоговые значения'), !blank && stats(ctx, id, effective),
      !blank && !get(inspection?.entities, id) && hint('До успешной проверки видны только исходные значения.')),
  }
}
