import {
  assetOf, check, compatible, copy, entityLabel, entries, fieldUI, get, list, names, own, set,
} from './model.js'
import {
  applyGroup, applySample, createBlank, entityChoices, initialLabel, initialLink, linkedSamples, linkTargets, markerCoordinates, nextEntityId,
  removeTemplate, renameBlank, renameTemplate, saveTemplate, selfLink,
} from './entity-library.js'
import { boardSource } from './atlas.js'
import { placedSelection, placeInstance } from './map-catalog.js'
import { captureInstances, cloneInstances } from './entity-clones.js'
import { copyReview, duplicateDialog } from './fragment-dialog.js'
import { word as w } from './map-words.js'
import { instanceName, instanceNames, suggestNames } from './names.js'
import { listName } from './inline-rename.js'
import { checkNumbers, entityValue } from './number-field.js'
import { accessDetails, accessPreview, cardAccess, instanceAccess, patchAccess } from './access.js'
import { typeDialog } from './rule-forms.js'
import {
  active, badge, box, button, confirmEdit, dialog, display, el, empty, fieldSearch, hint, input, item, revealField,
  labeled, mini, pair, picture, row, section, select, spacer, span, stack, title, toggle,
} from './ui.js'

function command(id, label, glyph, run, cls) {
  const b = button(label, glyph, run, cls)
  b.dataset.maker = id
  return b
}

export function libraryControls(ctx) {
  const open = command('entity-library', 'Типы и шаблоны', 'book', () => openEntityLibrary(ctx))
  open.disabled = ctx.checking
  return box('mk-entity-tools',
    command('empty-entity', 'Пустая сущность', 'plus', () => blankEntityDialog(ctx)), open)
}

export function blankSection(ctx, id, compact = false) {
  const fill = command('fill-entity', 'Выбрать тип или образец', 'book', () => openEntityLibrary(ctx, id), 'mk-primary')
  fill.disabled = ctx.checking
  if (compact) return fill
  return section('Пустая сущность',
    hint('Выберите тип или возьмите значения и оформление готовой сущности. ID «' + id + '» сохранится.'),
    row(fill, command('rename-empty', 'Изменить имя', 'edit', () => blankEntityDialog(ctx, id))))
}

export function blankEntityDialog(ctx, id) {
  const { source } = ctx
  const key = id ?? nextEntityId(source)
  const name = input(id ? entityLabel(source, id) : key)
  const access = !id && cardAccess(source)
  const note = id ? 'При смене имени связи сохранятся.' : 'Добавится в кампанию без полей и участия в сцене.'
  dialog(ctx, id ? 'Изменить имя' : 'Пустая сущность',
    stack(labeled('Имя сущности', name), suggestNames(source, name).node,
      row(badge('ID · ' + key), hint(note)), access && accessDetails(access)), () => {
      check(ctx.source === source, 'Проект изменился. Откройте форму ещё раз.')
      if (id) ctx.edit('Имя сущности · ' + id, s => renameBlank(s, id, name.value))
      else {
        const patch = access.read()
        ctx.edit('Пустая сущность · ' + key, s => {
          const created = createBlank(s, name.value)
          patchAccess(s.campaign.ui.entities[created], patch)
        }, { page: 'entities', id: key, layer: 'campaign' })
      }
    }, { ok: id ? 'Применить' : 'Создать', focus: name })
  name.select()
}

// Normal editing and instantiation use the same controls. The latter can
// offer an explicit self target and restrict private objects to participants.
export function relationControl(source, type, value, self, choices) {
  const ids = choices ?? compatible(source, type)
  const options = ids.map(id => [id, id === selfLink ? 'На себя' : entityLabel(source, id) + ' · ' + id])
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
    value ?? (!choices && ids.length === 1 && !type.endsWith('?') && ids[0] !== self ? ids[0] : ''))
  input.setAttribute('aria-label', 'Связанная сущность')
  return {
    node: stack(input, !choices && !ids.length && hint('Нет совместимых сущностей. Связь можно назначить позднее.')),
    control: input,
    read() { return input.value || (type.endsWith('?') ? null : undefined) },
  }
}

function avatar(source, sample, lazy = false) {
  const ui = sample.ui
  return picture(assetOf(source, ui?.portrait), '', ui?.icon || (sample.kind === 'types' ? 'cube' : 'user'), lazy)
}

function artworkChoice(source, sample, target) {
  const previous = target && get(source.campaign.ui?.entities, target)
  if (!(previous?.portrait || previous?.icon) || !(sample.ui?.portrait || sample.ui?.icon)) return
  if (sample.ui.portrait === previous.portrait && sample.ui.icon === previous.icon) return
  const keep = toggle('Сохранить прежний портрет и значок', false)
  keep.control.dataset.maker = 'keep-art'
  return keep
}

function summary(source, sample) {
  return box('mk-hero', avatar(source, sample), stack(title(sample.label),
    hint(sample.kind === 'types' ? sample.origin :
      [sample.entity?.type, sample.origin, sample.id].filter(Boolean).join(' · '))))
}

// Check the complete project with the desktop adapter. Cancelling during an
// asynchronous check or opening a different document cannot commit a late edit.
async function verifiedEdit(ctx, modal, text, mutate, patch, tip = '', verify) {
  const source = ctx.source
  const candidate = { ...source, campaign: copy(source.campaign) }
  mutate(candidate)
  const body = modal.querySelector('.mk-modal-body')
  body.inert = true
  modal.setAttribute('aria-busy', 'true')
  try {
    const result = await ctx.api.inspect(candidate)
    if (!modal.open || !modal.isConnected || ctx.source !== source) return false
    check(Array.isArray(result?.errors), 'Не получен результат проверки.')
    check(!result.errors.length, (result.errors[0]?.message || 'Проверьте значения и связи.') + tip)
    verify?.(result)
    // Both operations only change campaign data. Commit the exact validated
    // version and reuse its inspection, including the resolved pack order.
    ctx.edit(text, s => { s.campaign = candidate.campaign }, patch, result)
    return true
  } finally {
    body.inert = false
    modal.removeAttribute('aria-busy')
  }
}

export function saveTemplateButton(ctx, id) {
  const save = command('save-template', 'Сохранить как шаблон', 'book', () => {
    const { source, inspection } = ctx
    const sample = entityChoices(source, inspection).entities.find(row => row.id === id)
    if (!sample) return ctx.message('Сначала завершите проверку проекта и исправьте ошибки.', true)
    const name = input(sample.label)
    const modal = dialog(ctx, 'Сохранить как шаблон',
      stack(summary(source, sample), labeled('Название шаблона', name),
        hint('Сохранятся начальные значения, связи и оформление из итоговой сборки. Дальнейшие правки сущности не изменят шаблон.'),
        sample.hidden === true && hint('Новые экземпляры будут скрыты от игроков. Это можно изменить в разделе «Карточка и доступ» шаблона.'),
        hint('Шаблон появится в этом проекте в разделе «Типы и шаблоны».')), async () => {
        check(ctx.source === source, 'Проект изменился. Откройте форму ещё раз.')
        const next = name.value
        return verifiedEdit(ctx, modal, 'Добавлен шаблон · ' + next.trim(),
          s => saveTemplate(s, inspection, id, next))
      }, { ok: 'Сохранить шаблон', focus: name })
    name.select()
  })
  save.disabled = ctx.checking
  return save
}

function templateActions(ctx, sample, refresh) {
  const { source } = ctx
  function accessDialog() {
    const editor = cardAccess(source, sample.ui)
    const hidden = toggle('Скрыть от игроков', sample.hidden === true)
    hidden.control.dataset.maker = 'template-hidden'
    dialog(ctx, 'Доступ к шаблону · ' + sample.label,
      stack(hidden.node, editor.node, hint('Настройки получат новые экземпляры. Уже созданные сущности сохранят свои значения.')), () => {
        check(ctx.source === source, 'Проект изменился. Откройте форму ещё раз.')
        const patch = editor.read()
        const changeHidden = hidden.value !== (sample.hidden === true)
        const changeCard = names(patch).length > 0
        if (!changeHidden && !changeCard) return
        ctx.edit('Доступ к шаблону · ' + sample.id, s => {
          const template = s.campaign.templates.find(row => row.id === sample.id)
          if (changeHidden) set(template, 'hidden', hidden.value || undefined)
          if (changeCard) {
            const info = patchAccess(template.ui || {}, patch)
            set(template, 'ui', names(info).length ? info : undefined)
          }
        })
        refresh(sample.id)
      })
  }
  function rename() {
    const label = input(sample.label)
    dialog(ctx, 'Переименовать шаблон', stack(labeled('Название шаблона', label),
      hint('Имена уже созданных сущностей не изменятся.')), () => {
      check(ctx.source === source, 'Проект изменился. Откройте форму ещё раз.')
      ctx.edit('Название шаблона · ' + sample.id, s => renameTemplate(s, sample.id, label.value))
      refresh(sample.id)
    }, { ok: 'Переименовать' })
    label.select()
  }
  function remove() {
    confirmEdit(ctx, 'Удалить шаблон «' + sample.label + '»?',
      'Удалится только запись в библиотеке. Сущности и изображения проекта сохранятся.', 'Удалить шаблон', () => {
        check(ctx.source === source, 'Проект изменился. Откройте форму ещё раз.')
        ctx.edit('Удалён шаблон · ' + sample.label, s => removeTemplate(s, sample.id))
        refresh()
      })
  }
  return row(command('template-access', 'Карточка и доступ', 'eye', accessDialog),
    command('rename-template', 'Переименовать', 'edit', rename),
    command('remove-template', 'Удалить шаблон', 'trash', remove, 'mk-danger'))
}

function describeField(source, sample, name, def) {
  if (def.computed) {
    const fixed = get(sample.entity.constants, name)
    return fixed === undefined ? 'По формуле' : display(fixed)
  }
  const value = get(def.relation ? sample.entity.relations : sample.entity.fields, name)
  if (value === undefined) {
    if (def.required) return 'Нужно заполнить'
    return own(def, 'default') ? display(def.default) : 'Из типа'
  }
  if (!def.relation || value === null) return display(value)
  const labels = (Array.isArray(value) ? value : [value]).map(id =>
    id === sample.id ? 'На себя' : entityLabel(source, id))
  return labels.join(', ') || 'Нет связей'
}

function preview(ctx, inspection, sample, refresh) {
  const { source } = ctx
  const entity = sample.entity
  const type = get(inspection?.schema?.types, entity?.type)
  const rows = entries(type?.fields).map(([name, def]) => {
    const caption = fieldUI(source, entity.type, name).label || name
    const line = box('mk-library-value', span('', caption), span('mk-muted', describeField(source, sample, name, def)))
    line.dataset.fieldText = [name, caption, def.type].join(' ')
    return line
  })
  const info = sample.ui
  const statuses = names(entity?.statuses)
  return stack(summary(source, sample), sample.kind === 'templates' && templateActions(ctx, sample, refresh),
    sample.hidden === true && row(badge('Скрыто целиком')),
    accessPreview(info),
    info?.ownerField && hint('Личный предмет · владелец по связи «' + info.ownerField + '».'),
    info?.greeting && hint('Реплика · ' + info.greeting.field),
    statuses.length > 0 && hint('Начальные статусы · ' + statuses.join(', ')),
    !type ? hint('Тип недоступен. Проверьте правила и подключённые пакеты.') :
      rows.length ? stack(fieldSearch(rows), box('mk-library-values', rows)) : hint('У типа нет полей.'))
}

function hiddenHelp() {
  const note = hint('Чтобы показать сущность, откройте «Карточка и доступ» и снимите флажок «Скрыть от игроков».')
  note.dataset.maker = 'hidden-note'
  return note
}

function instancePolicy(source, sample, target) {
  const previous = target === undefined ? undefined : get(source.campaign.ui?.entities, target) ?? {}
  const initial = instanceAccess(previous, sample.ui)
  const editor = cardAccess(source, initial)
  const conflict = previous?.team && sample.ui?.team && previous.team !== sample.ui.team &&
    ['visibility', 'inventoryVisibility'].some(key => previous[key] === 'protected' || sample.ui[key] === 'protected')
  const note = target && hint(conflict
    ? 'Команды различаются. Для командного доступа выбрано «Только ГМу». Проверьте настройки перед применением.'
    : 'Имя команды и описание заготовки сохраняются. Из двух заданных уровней выбран более закрытый. Проверьте доступ перед применением.')
  return { node: stack(note, accessDetails(editor, !!names(initial).length)), read: editor.read }
}

// Some campaigns have cycles of mandatory relations. Inspect all planned
// IDs and omissions before the user commits any part of the group.
function instanceSelection(ctx, id, type, destination) {
  if (destination) return placedSelection(id, destination)
  const fixed = markerCoordinates(ctx.source, id)
  if (fixed && ctx.state.page === 'map') {
    const map = boardSource(ctx.source, ctx.state.boardKey).campaign.scene.map
    if (list(map?.pieces).includes(id)) return placedSelection(id, { x: fixed[map.x], y: fixed[map.y] })
  }
  return { page: 'entities', id, type, layer: 'campaign' }
}

function groupDialog(ctx, inspection, selected, full, parent, destination) {
  const { source } = ctx
  const minimal = linkedSamples(source, inspection, selected, full.target, true)
  const keepArt = artworkChoice(source, selected, full.target)
  const access = instancePolicy(source, selected, full.target)
  const compact = toggle('Только обязательные образцы', false)
  compact.node.hidden = minimal.members.length === full.members.length
  compact.control.dataset.maker = 'required-samples'
  const contents = stack()
  const labels = new Map(source.campaign.templates.map(row => [row.id, row.label]))
  const namesOf = ids => ids.map(id => labels.get(id) || id).join(', ')
  let plan
  function render() {
    plan = compact.value ? minimal : full
    const ordinary = plan.omitted.filter(id => !plan.privateItems.includes(id))
    const issues = plan.missing.map(({ id, field, target }) =>
      (labels.get(id) || id) + ' · ' + field + (target ? ' → ' + target : ''))
    const hidden = new Set(list(source.campaign.scene?.hidden))
    for (const sample of plan.members) if (sample.hidden === true) hidden.add(plan.ids.get(sample.id))
    const rows = plan.members.map(sample => {
      const id = plan.ids.get(sample.id)
      const label = initialLabel(source, sample, id === plan.target ? id : undefined)
      const line = box('mk-library-value', span('', label), span('mk-muted', sample.entity.type + ' · ' + id))
      const entry = hidden.has(id) ? row(stack(line), badge('Скрыто целиком')) : line
      entry.dataset.groupEntry = sample.id
      return entry
    })
    contents.replaceChildren(stack(
      issues.length > 0 && el('p', 'mk-alert', 'Сначала назначьте обязательные связи · ' + issues.join(', ')),
      plan.privateItems.length > 0 && hint('Личные предметы без владельца в составе пока не добавятся · ' +
        namesOf(plan.privateItems)),
      ordinary.length > 0 && hint('Пропустим необязательные связи · ' + namesOf(ordinary)),
      plan.existing.length > 0 && hint('Связи с существующими объектами · ' +
        plan.existing.map(id => entityLabel(source, id) + ' (' + id + ')').join(', ')),
      plan.members.some(sample => hidden.has(plan.ids.get(sample.id))) && hiddenHelp(),
      section('Состав группы · ' + rows.length, rows)))
    modal.querySelector('[type=submit]').disabled = issues.length > 0
  }
  compact.control.onchange = render
  const note = full.target ? 'Сущность «' + full.target + '» получит выбранный образец. Остальные будут созданы отдельно.' :
    'Все экземпляры появятся в кампании одновременно, со связями друг с другом.'
  const modal = dialog(ctx, 'Связанные образцы',
    stack(hint(note + (destination ? ' На карте появится только основная фигура.' :
      ' Карта и состав участников останутся прежними.') + ' Ctrl+Z отменит всю операцию.'),
      compact.node, keepArt?.node, contents, hint('Доступ задаётся для основного образца. Связанные сущности сохранят настройки своих шаблонов.'),
      access.node), async () => {
      check(ctx.source === source, 'Проект изменился. Откройте форму ещё раз.')
      const current = plan
      const id = current.ids.get(selected.id)
      const patch = access.read()
      const applied = await verifiedEdit(ctx, modal, 'Связанные образцы · ' + current.members.length,
        s => {
          applyGroup(s, current, keepArt?.value, patch)
          if (destination) placeInstance(s, inspection, id, destination)
        }, instanceSelection(ctx, id, selected.entity.type, destination),
        compact.value ? ' Если правила используют дополнительные связи, снимите отметку «Только обязательные образцы».' : '')
      if (applied) parent.close()
      return applied
    }, { cls: 'mk-wide', ok: 'Применить группу' })
  render()
}

const groups = [['types', 'Типы'], ['entities', 'Сущности'], ['templates', 'Мои шаблоны']]

export function openEntityLibrary(ctx, target, templateId) {
  const { inspection } = ctx
  let source = ctx.source
  const position = markerCoordinates(source, target)
  function choices() {
    const data = entityChoices(source, inspection)
    if (position) for (const [key] of groups) data[key] = data[key].filter(sample => {
      const fields = get(inspection?.schema?.types, sample.entity?.type)?.fields
      return !sample.ui?.ownerField && names(position).every(axis => {
        const field = get(fields, axis)
        return field?.writable && field.type === 'Number'
      })
    })
    return data
  }
  let data = choices()
  let tab = templateId || data.templates.length || !data.ready ? 'templates' : 'types'
  let selected, plan
  const tabs = row()
  const find = input('', 'Имя, тип или ID', 'search')
  find.setAttribute('aria-label', 'Поиск образца')
  const rows = box('mk-list')
  const detail = box('mk-library-detail')
  const action = command('use-sample', target ? 'Заполнить сущность' : 'Создать экземпляр', 'plus', () => {
    if (selected && ctx.source === source) instanceDialog(ctx, inspection, selected, target, modal)
  }, 'mk-primary')
  const linked = command('use-group', target ? 'Заполнить со связями' : 'Создать со связями', 'link', () => {
    if (plan && ctx.source === source) groupDialog(ctx, inspection, selected, plan, modal)
  })
  function refresh(id, keepFilter = false) {
    source = ctx.source
    data = choices()
    if (!keepFilter) find.value = ''
    show(id)
  }
  function choose(sample) {
    selected = sample
    action.disabled = !sample || !data.ready
    plan = data.ready && sample?.kind === 'templates' ? linkedSamples(source, inspection, sample, target) : null
    linked.hidden = !plan || plan.members.length < 2
    for (const b of rows.children) active(b, b.dataset.libraryEntry === sample?.id)
    if (sample) {
      detail.replaceChildren(preview(ctx, inspection, sample, refresh))
      detail.scrollTop = 0
    } else {
      const noTemplates = tab === 'templates'
      const message = find.value ? 'Проверьте имя или очистите поиск.' : noTemplates ?
        'Выберите сущность проекта и нажмите «Сохранить как шаблон».' :
        tab === 'types' ? 'В разделе «Правила» создайте тип без признака «Абстрактный».' :
          'Создайте экземпляр по типу. Он появится в этом списке.'
      const create = tab === 'types' && !find.value && data.ready &&
        command('library-new-type', 'Создать тип', 'plus', () => { modal.close(); typeDialog(ctx) })
      detail.replaceChildren(empty('book', find.value ? 'Нет совпадений' : noTemplates ? 'Шаблонов пока нет' :
        'Пока нет образцов', message, create))
    }
  }
  function filter(id) {
    const query = find.value.toLowerCase().trim()
    const options = data[tab].filter(s => !query ||
      [s.label, s.id, s.entity?.type, s.origin].some(value => String(value).toLowerCase().includes(query)))
    rows.replaceChildren(...options.map(sample => {
      const b = item(sample.label, tab === 'types' ? sample.origin :
        [sample.entity?.type, sample.id].join(' · '), avatar(source, sample, true), () => choose(sample))
      b.dataset.libraryEntry = sample.id
      if (tab !== 'types') listName(ctx, b, sample.id, 'library', {
        template: tab === 'templates', refresh: id => refresh(id, true),
      })
      return b
    }))
    choose(options.find(row => row.id === id) || options[0])
    rows.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }
  function show(id) {
    tabs.replaceChildren(...groups.map(([key, text]) => {
      const b = button(text + ' · ' + data[key].length, '', () => {
        tab = key
        find.value = ''
        show()
        find.focus()
      })
      b.dataset.libraryTab = key
      return active(b, tab === key)
    }))
    filter(id)
  }
  find.oninput = () => filter(selected?.id)
  const description = data.ready ? target ?
    'Сохранится ID «' + target + '». На следующем шаге можно настроить значения и связи.' :
    'Выберите тип, готовую сущность или свой шаблон. На следующем шаге можно изменить значения и связи.' :
    'Список образцов станет доступен после успешной проверки проекта. Шаблоны можно переименовать и удалить.'
  const body = stack(hint(description), position && hint('Фигура останется на клетке. Здесь доступны образцы с координатами ' +
    names(position).join(', ') + '. Для другого типа сначала снимите фигуру с карты.'), tabs, box('mk-library-columns', stack(find, rows), detail))
  const modal = dialog(ctx, target ? 'Заполнить · ' + entityLabel(source, target) : 'Типы и шаблоны',
    body, null, { cls: 'mk-wide mk-entity-library', extra: [action, linked], focus: find })
  show(templateId)
  return modal
}

function initialEditors(source, inspection, sample, target, fixed, bundle) {
  const individual = bundle && bundle.rows.get(sample.id).partial
  const policy = { state: false, inventory: false }
  const { schema } = inspection
  // A package can supply the enum or structure used by a required field.
  const effective = { rules: schema }
  const main = [], optional = [], readers = [], switches = new Map()
  for (const [name, def] of entries(get(schema.types, sample.entity.type)?.fields)) {
    if (def.computed || own(fixed, name)) continue
    const initial = def.relation ? initialLink(sample, name) : get(sample.entity.fields, name)
    const explicit = initial !== undefined
    const owner = sample.ui?.ownerField === name
    const caption = fieldUI(source, sample.entity.type, name).label || name
    const use = def.required ? null : toggle('Задать', explicit)
    use?.control.setAttribute('aria-label', 'Задать · ' + caption)
    const help = hint('')
    const content = stack()
    let editor, edited = false, picked = false, seed = initial
    const targets = def.relation && linkTargets(source, inspection, sample, name, target)
    function linkHint() {
      if (!targets || content.hidden) return
      const missing = [...content.querySelectorAll('select')].map(control => control.value)
        .filter(id => id && !targets.includes(id))
      if (owner && !targets.length) {
        help.textContent = 'Чтобы выбрать владельца, включите подходящую сущность в состав участников через «Карточка и доступ».'
      } else if (missing.length) {
        help.textContent = 'Замените недоступные связи · ' + missing.join(', ')
      } else if (!targets.length && def.required) {
        help.textContent = 'Сначала создайте цель связи типа «' + def.type + '».'
      } else help.textContent = owner ? 'Владелец предмета должен входить в состав участников.' : ''
    }
    function sync() {
      const enabled = !use || use.value
      content.hidden = !enabled
      help.textContent = enabled ? '' : 'Из типа · ' + (own(def, 'default') ? display(def.default) : def.type)
      if (!enabled) return
      if (!editor) {
        editor = def.relation ? relationControl(source, def.type, seed, target, targets) :
          entityValue(effective, def, explicit ? initial : def.default)
        if (editor.control) editor.control.setAttribute('aria-label', name)
        content.replaceChildren(editor.node)
        content.oninput = () => { edited = true; linkHint() }
        content.onclick = event => {
          if (event.target.closest('button')) { edited = true; linkHint() }
        }
      }
      linkHint()
    }
    if (use && explicit && own(individual, name)) {
      function follow() {
        // A bag can be copied without taking unrelated mutable fields.
        // Leave any explicit per-field override (including clearing it) intact.
        if (picked || edited) return
        const local = id => id === selfLink || (policy.inventory && bundle.rows.has(id))
        const keepLinks = def.relation && !policy.state
        const subset = keepLinks && Array.isArray(initial) ? initial.filter(local) : initial
        const active = keepLinks && (Array.isArray(subset) ? !!subset.length : local(subset))
        const next = active ? subset : initial
        if (seed !== next) { seed = next; editor = undefined }
        use.control.checked = policy.state || !!active
        sync()
      }
      switches.set(name, { use, follow })
      follow()
    }
    if (use) use.control.onchange = () => { picked = true; sync() }
    sync()
    const control = box('mk-library-field',
      row(el('strong', '', caption), caption.toLowerCase() !== name.toLowerCase() && span('mk-muted', name),
        badge(def.type), spacer(), use ? use.node : span('mk-gold', 'Обязательно')), help, content)
    control.dataset.initial = name
    control.dataset.fieldText = [name, caption, def.type, def.required ? 'обязательно' : ''].join(' ')
    if (explicit || def.required || owner) main.push(control)
    else optional.push(control)
    readers.push(result => {
      const values = def.relation ? result.relations : result.fields
      if (use && !use.value) {
        if (explicit) values[name] = undefined
        return
      }
      // An untouched structure can have a different key order from its
      // declaration. Keep the source, including large numeric matrices, intact.
      if (explicit && !edited && seed === initial) return
      try {
        const value = editor.read()
        if (def.required) check(value != null, 'Заполните обязательное значение.')
        if (value !== undefined) set(values, name, value)
      } catch (error) {
        revealField(control)
        editor.control?.focus()
        throw new Error('«' + caption + '» · ' + error.message)
      }
    })
  }
  const more = optional.length ? el('details', 'mk-library-more',
    el('summary', '', 'Значения из типа · ' + optional.length), stack(optional)) : null
  return {
    node: stack(fieldSearch([...main, ...optional], more), main, more),
    takeValues(key, value) {
      policy[key] = value
      for (const { follow } of switches.values()) follow()
    },
    chosen: name => switches.get(name)?.use.value,
    read() {
      const result = { fields: Object.create(null), relations: Object.create(null) }
      for (const read of readers) read(result)
      return result
    },
  }
}

// A catalogue row can refer to an unplaced character. Use the same review
// as a fragment, while retaining the catalogue's normal occupancy checks.
export function copyToCell(ctx, inspection, entry, destination) {
  const { source, board } = ctx
  const map = boardSource(source, destination.key).campaign.scene.map
  const instances = captureInstances(source, inspection, map, [entry.id])
  const clip = { kind: 'pieces', pieces: [entry], zones: [], links: [], instances }
  const modal = duplicateDialog(ctx, clip, destination, options => {
    check(source === ctx.source && board === ctx.board, w('Карта изменилась.', 'The board changed.'))
    const id = options.choices.get(entry.id).id
    const name = w('Копия', 'Copy') + ' · ' + id
    return verifiedEdit(ctx, modal, name, candidate => {
      cloneInstances(candidate, instances, options)
      placeInstance(candidate, inspection, id, destination)
      const presence = instances.rows.get(entry.id).presence
      if (presence) {
        const target = boardSource(candidate, destination.key).campaign.scene.map
        set(target.presence ??= {}, id, presence)
      }
    }, placedSelection(id, destination))
  })
  modal.addEventListener('close', () => ctx.board?.restoreFocus(), { once: true })
  return modal
}

export function instanceDialog(ctx, inspection, sample, target, parent, destination) {
  const source = ctx.source
  const key = input(target ?? nextEntityId(source, 'entity_'))
  key.readOnly = target !== undefined
  const initial = initialLabel(source, sample, target)
  const label = input(target === undefined ? instanceName(source, initial) : initial)
  const keepArt = artworkChoice(source, sample, target)
  const access = instancePolicy(source, sample, target)
  const fixed = destination?.fields || markerCoordinates(source, target)
  const clone = target === undefined && sample.kind === 'entities'
  const bundle = clone && captureInstances(source, inspection, {}, [sample.id])
  const suggestions = !clone && instanceNames(source, key, label, initial, target === undefined && !destination)
  const fields = initialEditors(source, inspection, sample, target, fixed, bundle)
  const review = clone && copyReview(ctx, bundle, {
    primary: { key: sample.id, id: key, label, name: w('Имя сущности', 'Entity name'), chosen: fields.chosen },
    change: fields.takeValues,
  })
  if (review) fields.node.addEventListener('change', review.refresh)
  const plan = destination && sample.kind === 'templates' ? linkedSamples(source, inspection, sample) : null
  const linked = plan?.members.length > 1 && command('map-group', 'Создать со связями', 'link',
    () => groupDialog(ctx, inspection, sample, plan, modal, destination))
  const caption = destination ? 'Фигура на клетке · ' + destination.x + ', ' + destination.y :
    target ? 'Заполнить сущность' : 'Новый экземпляр'
  const note = destination ? 'Выберите недостающие значения и связи. Координаты уже заданы. Фигура появится вне состава участников.' :
    target ? 'ID и участие в сцене сохранятся. Изменения можно отменить.' :
    w('Экземпляры появятся вне карты и состава. Доступ можно изменить в карточке.',
      'Copies start off the map and outside the roster. Change access on the object card.')
  const hidden = sample.hidden === true || list(source.campaign.scene?.hidden).includes(target)
  const modal = dialog(ctx, caption, stack(summary(source, sample),
    review ? review.body : pair(labeled('Имя сущности', label), labeled('ID сущности', key)), suggestions?.node, keepArt?.node,
    !review && hint(note),
    hidden && row(badge('Скрыто целиком'), stack(hiddenHelp())), access.node, fields.node), async () => {
    check(ctx.source === source, 'Проект изменился. Откройте форму ещё раз.')
    const policy = review && review.read()
    if (review && !policy) return false
    const id = review ? key.value : target ?? key.value.trim()
    const options = { ...fields.read(), target, id, label: label.value, keepArt: keepArt?.value, access: access.read() }
    const series = suggestions && suggestions.read()
    if (destination) Object.assign(options.fields, fixed)
    const action = series ? w('Создано экземпляров', 'Copies created') + ' · ' + series.length :
      (target ? 'Заполнена сущность · ' : 'Создана сущность · ') + id
    const accepted = await verifiedEdit(ctx, modal, action,
      s => {
        if (review) {
          // Respect explicitly edited relations (including "self" versus the
          // source ID). Resolve inventory links after assigning every new ID.
          const probe = { ...s, campaign: copy(s.campaign) }
          applySample(probe, inspection, sample, options)
          const edited = new Map([[sample.id, {
            entity: probe.campaign.entities[id], ui: probe.campaign.ui.entities[id],
          }]])
          cloneInstances(s, bundle, { ...policy, edited })
        } else if (series) {
          for (const row of series) applySample(s, inspection, sample, { ...options, ...row })
        } else applySample(s, inspection, sample, options)
        if (destination) placeInstance(s, inspection, id, destination)
      }, instanceSelection(ctx, id, sample.entity.type, destination), '',
      result => {
        for (const entry of series || [options]) checkNumbers(result, entry.id, options.fields)
      })
    if (accepted) parent?.close()
    return accepted
  }, { cls: 'mk-wide mk-instance' + (review ? ' mk-frag-dialog' : ''), extra: review ? review.extra : linked,
    ok: target ? 'Применить' : 'Создать', focus: label })
  label.select()
}
