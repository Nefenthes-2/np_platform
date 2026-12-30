import {
  catalogue, check, copy, entityLabel, entries, fieldUI, get, group, identifier, list, move, own, record, set,
} from './model.js'
import {
  actionNames, afterActions, afterLimit, builtins, canonical, conditionFields, flowName, modeIds, modeName, modeSummary, modeUses,
  movementNames, removeMode, setStart, writeMode, zoneInitiativeIssue,
} from './modes.js'
import { initiativeFields, initiativeIssue, initiativeOrder } from './initiative.js'
import { teamEditor } from './team-forms.js'
import { gmOnly } from './access.js'
import {
  badge, box, button, confirmEdit, dialog, el, heading, hint, input, labeled, mini, pair,
  recordRow, row, section, select, spacer, stack, toggle,
} from './ui.js'

const withId = (label, key) => label && label !== key ? label + ' · ' + key : key
export function modeOptions(scene, legacy = false) {
  return modeIds(scene).filter(id => id === canonical(id)).map(id => {
    const old = legacy && get(builtins, id)?.flow
    return [old || id, withId(modeName(scene, id), id)]
  })
}

// Preserve distinct "use the default", "select none" and "select these IDs".
// A saved order is meaningful for participants of equal turn priority.
export function choices({ key, title, inherit, available, current, name, empty, help, ordered = false }) {
  const selector = inherit && select([['auto', inherit], ['only', 'Только отмеченные']],
    current === undefined ? 'auto' : 'only')
  const rows = box('mk-choices')
  rows.setAttribute('role', 'group')
  rows.setAttribute('aria-label', 'Выбор · ' + title)
  const known = new Set(available)
  const all = [...new Set([...list(current), ...available])]
  const selected = new Set(list(current))
  const count = badge('')
  const status = hint('')
  function draw(focus) {
    rows.replaceChildren()
    const active = all.filter(id => selected.has(id))
    const ids = ordered ? [...active, ...all.filter(id => !selected.has(id))] : all
    ids.forEach((id, i) => {
      const label = known.has(id) ? name(id) : 'Нет в списке · ' + id
      const choice = toggle(label, selected.has(id))
      choice.control.value = id
      choice.control.onchange = () => {
        if (choice.value) selected.add(id)
        else selected.delete(id)
        if (ordered) draw(id)
        else update()
      }
      const line = row(choice.node)
      if (!known.has(id)) line.classList.add('mk-alert')
      if (ordered && choice.value) {
        const shift = (offset, caption, glyph) => {
          const btn = mini(caption + ' · ' + id, glyph, () => {
            all.splice(0, all.length, ...ids)
            ;[all[i], all[i + offset]] = [all[i + offset], all[i]]
            draw(id)
          })
          btn.disabled = !active[i + offset]
          return btn
        }
        line.append(spacer(), shift(-1, 'Выше', 'up'), shift(1, 'Ниже', 'down'))
      }
      rows.append(line)
      if (id === focus) choice.control.focus()
    })
    update()
  }
  function update() {
    const manual = !selector || selector.value === 'only'
    rows.hidden = !manual || !all.length
    count.hidden = !manual
    count.textContent = 'Выбрано · ' + selected.size
    status.textContent = manual && !selected.size ? empty : ''
  }
  if (selector) selector.onchange = update
  const node = box('mk-choice-group', row(selector ? labeled(title, selector) : el('strong', '', title), count),
    rows, status, help && hint(help))
  node.dataset.list = key
  draw()
  return { node, read() {
    if (selector && selector.value === 'auto' || !selector && !selected.size && current === undefined) return undefined
    return all.filter(id => selected.has(id))
  } }
}

export function rosterChoices(source, current, zone = false) {
  const scene = source.campaign.scene
  return choices({ key: 'participants', title: 'Состав', inherit: zone ? 'Из целевого режима' : 'Все участники сцены',
    available: list(scene?.participants), current, ordered: true,
    name: id => withId(entityLabel(source, id), id), empty: 'Пустой состав. Ни у кого не будет хода.',
    help: 'Без команд при равных приоритетах порядок задаёт список. Новых участников добавляйте в кампании.' })
}

function conditionEditor(source, fields, old, title) {
  const all = catalogue(source)
  const entity = select([['', 'Без условия'], ...[...fields.keys()].map(id =>
    [id, withId(entityLabel(source, id), id)])], old?.id ?? '')
  const value = select([['true', 'Да'], ['false', 'Нет']], String(old?.equals ?? true))
  let field
  const details = box('mk-stack')
  const visibility = hint('')
  visibility.setAttribute('aria-live', 'polite')
  function update() {
    const id = entity.value
    const type = all.get(id)?.entity?.type
    const options = (fields.get(id) || []).map(key => [key, withId(fieldUI(source, type, key).label, key)])
    field = select(options, id === old?.id ? old.field : undefined)
    field.onchange = () => {
      const access = fieldUI(source, type, field.value).visibility
      visibility.textContent = !fields.get(id)?.includes(field.value) ? 'Выберите логическое поле.' :
        list(source.campaign.scene?.hidden).includes(id) ? 'Объект скрыт от игроков.' :
          gmOnly(access) ? 'Поле видно только ГМу.' :
            access === 'protected' ? 'Поле видно команде, владельцу и ГМу при доступе к карточке.' :
            access === 'owner' ? 'Поле видно владельцу и ГМу.' : 'Поле видно всем. Изменить доступ можно в правилах.'
    }
    field.onchange()
    details.replaceChildren(pair(labeled('Поле для ' + title, field), labeled('Значение для ' + title, value)), visibility)
    details.hidden = !id
  }
  entity.onchange = update
  update()
  return {
    node: stack(labeled('Условие ' + title, entity), details),
    read() {
      if (!entity.value) return undefined
      check(['true', 'false'].includes(value.value), 'Выберите «Да» или «Нет» в условии ' + title + '.')
      const rule = record(old) ? copy(old) : {}
      rule.id = entity.value
      rule.field = field.value
      if (value.value === 'false' || own(rule, 'equals')) rule.equals = value.value === 'true'
      return rule
    },
  }
}

// The list lives inside the pending mode form. Reordering or cancelling a row
// cannot commit half a mode or change the project's undo history.
function afterEditor(ctx, original, conditions, actions, movement, destinations, actionName) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const records = copy(list(original))
  const replace = original !== undefined && !Array.isArray(original) &&
    toggle('Заменить повреждённый список переходов', false)
  const rows = stack(), counter = badge(''), note = hint('')
  const add = button('Добавить переход', 'plus', () => edit(records.length))
  add.dataset.maker = 'add-after'
  const targets = destinations.map(key => [key, withId(modeName(scene, key), key)])
  const names = actionNames(source, inspection)
  const available = () => afterActions(names, { actions: actions.read(), movement: movement.read() })
  const conditionName = rule => rule?.when ? entityLabel(source, rule.when.id) + ' · ' +
    rule.when.field + ' = ' + (rule.when.equals === false ? 'Нет' : 'Да') : 'Без условия'
  function edit(index) {
    const old = records[index]
    const options = available()
    const action = select(options.map(name => [name, actionName(name)]), old?.action)
    const target = select(targets, canonical(old?.to))
    const condition = conditionEditor(source, conditions, old?.when, 'перехода')
    const info = hint('')
    action.onchange = () => {
      info.textContent = !options.includes(action.value) ? 'Выберите действие режима без перемещения.' :
        get(source.campaign.ui?.actions, action.value)?.input?.kind === 'cell' ?
          'Для действия по клетке переход сработает, только если это не шаг. Маршрут переход не запускает.' : ''
    }
    action.onchange()
    const modal = dialog(ctx, 'После действия · № ' + (index + 1), stack(
      pair(labeled('После действия', action), labeled('Режим назначения', target)), info,
      conditions.size || old?.when ? condition.node : hint('Для условия добавьте сущность с логическим полем.'),
      hint('Значение проверяется уже после действия. Переход не даёт игроку права вручную сменить режим.')),
    () => {
      check(options.includes(action.value), 'Выберите доступное действие. Список задаётся в разделе «Состав».')
      check(destinations.includes(target.value), 'Выберите другой режим назначения.')
      const rule = record(old) ? copy(old) : {}
      rule.action = action.value
      if (target.value !== canonical(rule.to)) rule.to = target.value
      const when = condition.read()
      check(!when || conditions.get(when.id)?.includes(when.field), 'Выберите логическое поле в условии перехода.')
      set(rule, 'when', when)
      records[index] = rule
      draw()
    }, { ok: 'К списку', focus: action })
    modal.addEventListener('close', () => focus(index), { once: true })
  }
  function focus(index) {
    const target = rows.children[index]?.querySelector('.mk-item') ?? add
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest' })
  }
  function draw() {
    const allowed = new Set(available()), unconditional = new Set()
    counter.textContent = records.length + ' / ' + afterLimit
    add.hidden = records.length >= afterLimit || !allowed.size
    note.textContent = !allowed.size ? 'В разделе «Состав» включите хотя бы одно действие без перемещения.' :
      records.length > afterLimit ? 'Оставьте не больше ' + afterLimit + ' строк.' : ''
    rows.replaceChildren(...records.map((rule, index) => {
      const shift = delta => {
        const control = mini(delta < 0 ? 'Переход выше' : 'Переход ниже', delta < 0 ? 'up' : 'down', () => {
          move(records, index, delta)
          draw()
          focus(index + delta)
        })
        control.disabled = index + delta < 0 || index + delta >= records.length
        return control
      }
      const invalid = !allowed.has(rule?.action) ? 'Проверьте доступность действия и перемещение' :
        !destinations.includes(canonical(rule?.to)) ? 'Выберите другой режим' :
          own(rule, 'when') && !conditions.get(rule.when?.id)?.includes(rule.when?.field) ? 'Проверьте условие' : ''
      const problem = invalid || (unconditional.has(rule?.action) ? 'Выше уже есть переход без условия' : '')
      if (!rule?.when) unconditional.add(rule?.action)
      const line = recordRow((index + 1) + '. ' + actionName(rule?.action ?? '—') + ' → ' + modeName(scene, rule?.to),
        [conditionName(rule), problem].filter(Boolean).join(' · '), problem ? 'alert' : 'link', () => edit(index),
        shift(-1), shift(1), mini('Убрать переход', 'trash', () => {
          records.splice(index, 1)
          draw()
          focus(Math.min(records.length - 1, index))
        }))
      line.dataset.after = index
      return line
    }))
  }
  for (const control of [actions, movement]) control.node.addEventListener('change', draw)
  draw()
  const node = section('Переходы после действий', replace && replace.node, row(add, counter), note, rows,
    hint('Срабатывает первая подходящая строка сверху вниз. Нужны условия выхода и входа. Если они закрыты, перехода не будет.'),
    hint('Ручное разрешение не требуется. Маршруты и шаги, пауза ведущего и запрет смены режима для игрока исключают автопереход.'))
  return { node, read() {
    check(!replace || replace.value, 'Подтвердите замену повреждённого списка в разделе «После действия».')
    return records.length || Array.isArray(original) && !original.length ? records : undefined
  } }
}

function eventEditor(source, def, key, travel = false) {
  const turn = key === 'turnStart', end = key === 'stepEnd'
  const value = def[key]
  const fromScene = source.campaign.scene?.turnStart
  const inherited = turn ? 'Из сцены · ' + (fromScene || 'без события') :
    travel ? 'Автоматически · простое восстановление' : 'По умолчанию · без события'
  const policy = select([['auto', inherited], ['none', 'Отключить'], ['custom', 'Своё событие']],
    value === undefined ? 'auto' : value === null ? 'none' : 'custom')
  const field = input(value || '', turn ? 'turn_start' : end ? 'step_end' : 'travel_step')
  policy.dataset.event = key
  const suggestions = new Set()
  for (const [, type] of entries(source.rules.types)) {
    for (const [, trigger] of entries(type?.triggers)) if (trigger?.event) suggestions.add(trigger.event)
  }
  const options = el('datalist', '', [...suggestions].map(name => new Option(name, name)))
  options.id = turn ? 'mk-turn-events' : end ? 'mk-step-end-events' : 'mk-step-events'
  field.setAttribute('list', options.id)
  const custom = labeled('Имя события ' + (turn ? 'хода' : end ? 'после шага' : 'шага'), field)
  policy.onchange = () => { custom.hidden = policy.value !== 'custom' }
  policy.onchange()
  return {
    node: stack(pair(labeled(turn ? 'Начало хода' : end ? 'После шага' : 'Перед шагом', policy), custom), options,
      hint(turn ? 'Событие вызывается для участника в начале его хода.' :
        end ? 'После каждого успешного шага, до входа в зону. Например, можно восстановить силы в триггере персонажа.' :
        'Для маршрута используйте отдельное событие шага. Включайте только необходимые эффекты.')),
    read() {
      if (policy.value === 'auto') return undefined
      if (policy.value === 'none') return null
      check(field.value.trim(), 'Укажите имя события или отключите его.')
      return identifier(field.value.trim())
    },
  }
}

function initiativeEditor(ctx, original, flow, roster, zones, teams) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const key = select([])
  const direction = select([['desc', 'Сначала большие'], ['asc', 'Сначала малые']],
    original?.descending === false ? 'asc' : 'desc')
  const order = labeled('Порядок инициативы', direction)
  const example = hint('')
  example.setAttribute('aria-live', 'polite')
  const queue = box('')
  queue.setAttribute('aria-live', 'polite')
  const node = stack(pair(labeled('Инициатива', key), order), queue, example)
  const selected = () => roster.read() ?? scene?.participants ?? []
  function preview() {
    order.hidden = !key.value
    queue.hidden = true
    key.options[0].text = teams.enabled && flow.value === 'turns' ? 'По порядку команд' : 'По приоритету типа'
    const problem = flow.value === 'turns' && initiativeIssue(source, inspection, key.value, selected(), zones)
    example.classList.toggle('mk-alert', !!problem)
    if (problem) {
      example.textContent = problem + ' Измените состав режима или зоны, выберите общее поле или «' +
        key.options[0].text + '».'
      return
    }
    if (flow.value !== 'turns') {
      example.textContent = 'Для свободного режима отключите инициативу, выбрав приоритет типа.'
      return
    }
    if (teams.enabled) {
      const initiative = key.value && { field: key.value, descending: direction.value === 'desc' }
      queue.replaceChildren(...teams.preview(initiative))
      queue.hidden = !queue.childElementCount
      example.textContent = initiative ?
        'Первой ходит команда с лучшей инициативой. Внутри неё действует та же сортировка. При равенстве сохраняется заданный порядок.' :
        'В очереди показаны участники режима. При входе через зону состав может измениться.'
      return
    }
    if (!key.value) {
      example.textContent = key.options.length === 1 ?
        'Для инициативы нужно общее поле Number у всех выбранных участников.' :
        'По умолчанию действует приоритет типа. Можно выбрать общее числовое поле.'
      return
    }
    const actors = initiativeOrder(source, inspection, selected(), key.value, direction.value === 'desc')
    const names = actors.slice(0, 10).map(({ id, value }) =>
      entityLabel(source, id) + ' (' + (Number.isFinite(value) ? value : '—') + ')')
    example.textContent = (names.length ? names.join(' → ') + (actors.length > 10 ? ' …' : '') + '. ' : '') +
      'Порядок фиксируется при входе в режим. При равенстве действует порядок состава.'
  }
  function sync(preserve = true) {
    const current = preserve ? key.value : original?.field
    const participants = selected()
    const fields = initiativeFields(source, inspection, participants, zones)
    key.replaceChildren(new Option('По приоритету типа', ''), ...fields.map(k => new Option(k, k)))
    if (current && !fields.includes(current)) {
      const active = participants.length || zones.some(zone => list(zone?.participants).length)
      key.add(new Option(active ? 'Нет общего поля · ' + current : current + ' · нет участников', current))
    }
    key.value = current ?? ''
    node.hidden = flow.value !== 'turns' && !key.value
    preview()
  }
  sync(false)
  key.onchange = direction.onchange = preview
  teams.node.addEventListener('change', preview)
  roster.node.addEventListener('change', () => sync())
  roster.node.addEventListener('click', event => { if (event.target.closest('button')) preview() })
  return { node, sync, read() {
    if (!key.value) return undefined
    const result = record(original) ? copy(original) : {}
    result.field = key.value
    if (direction.value === 'asc' || own(result, 'descending')) result.descending = direction.value !== 'asc'
    return result
  } }
}

export function modeDialog(ctx, previous = null, error, duplicate = false) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const original = previous == null ? undefined : get(scene?.modes, previous)
  const base = get(builtins, previous)
  const fixed = !duplicate && !!base
  const def = record(original) ? original : { flow: base?.flow || 'free' }
  const fresh = previous === null || duplicate
  const id = input(fresh ? '' : previous, 'Например, Patrol')
  id.readOnly = fixed
  const label = input(duplicate ? 'Копия · ' + modeName(scene, previous) : def.label,
    fixed ? base.label : 'Например, Дозор')
  const flow = select([['free', 'Свободный'], ['turns', 'По ходам']], fixed ? base.flow : def.flow)
  flow.disabled = fixed
  const initial = !fresh && canonical(scene?.mode) === previous
  const start = toggle('Сделать начальным режимом', false)
  const roster = rosterChoices(source, def.participants)
  const zones = fresh ? [] : modeUses(scene, previous).zones
  const teams = teamEditor(ctx, def.teams, flow, roster, zones)
  const initiative = initiativeEditor(ctx, def.initiative, flow, roster, zones, teams)
  const actionName = key => withId(get(source.campaign.ui?.actions, key)?.label, key)
  const actions = choices({ key: 'actions', title: 'Действия', inherit: 'Все действия',
    available: actionNames(source, inspection), current: def.actions, name: actionName,
    empty: 'Нет доступных действий. Сменить режим можно по разрешённому переходу.' })
  const movement = choices({ key: 'movement', title: 'Перемещение', inherit: 'Распознать простой шаг',
    available: movementNames(source, inspection), current: def.movement, name: actionName,
    empty: 'Маршруты отключены.', help: 'Отмечайте только действия перемещения с выбором клетки.' })
  const obstacles = toggle('Фигуры преграждают путь', def.blockPieces === true)
  const passage = stack(obstacles.node, hint('Без флажка можно пройти сквозь видимую фигуру или остановиться вместе с другим участником, если рядом хватит места для боя. С флажком фигуры блокируют путь. Правила действия сохраняются.'))
  const destinations = modeIds(scene).filter(key => key === canonical(key) && (fresh || key !== previous))
  const exits = choices({ key: 'to', title: 'Куда игроки могут перейти', available: destinations,
    current: def.to === undefined ? undefined : list(def.to).map(canonical),
    name: key => withId(modeName(scene, key), key), empty: 'Игрок не может сменить режим вручную.',
    help: 'Разрешение действует и при входе на клетки зоны. Обратный переход настройте в целевом режиме.' })
  const turn = eventEditor(source, def, 'turnStart')
  const step = eventEditor(source, def, 'stepStart', fixed && previous === 'Travel')
  const end = eventEditor(source, def, 'stepEnd')
  const conditions = conditionFields(source, inspection)
  const enter = conditionEditor(source, conditions, def.enterWhen, 'входа')
  const leave = conditionEditor(source, conditions, def.exitWhen, 'выхода')
  const after = afterEditor(ctx, def.after, conditions, actions, movement, destinations, actionName)
  flow.onchange = () => {
    // Keep explicitly supplied events accessible even when they are inactive.
    // This lets the author repair an invalid import without using JSON.
    turn.node.hidden = flow.value !== 'turns' && !own(def, 'turnStart')
    step.node.hidden = flow.value === 'turns' && !own(def, 'stepStart')
    end.node.hidden = flow.value === 'turns' && !own(def, 'stepEnd')
    passage.hidden = flow.value !== 'free'
    teams.sync()
    initiative.sync()
  }
  flow.onchange()
  const caption = fresh ? duplicate ? 'Копия режима' : 'Новый режим' : 'Режим · ' + modeName(scene, previous)
  const body = stack(error && box('mk-alert', error.message),
    pair(labeled('Название режима', label), labeled('ID режима', id,
      fixed ? 'Встроенный ID' : fresh ? 'Если оставить пустым, используем название.' : 'Ссылки обновятся при переименовании.')),
    row(labeled('Порядок действий', flow), initial ? badge('Начальный режим') : start.node),
    section('Переходы', exits.node, (conditions.size > 0 || def.enterWhen || def.exitWhen) && pair(enter.node, leave.node),
      hint(conditions.size ? 'При переходе игрока и входе в зону действуют условия выхода из старого режима и входа в новый. Ведущий может сменить режим вручную.' :
        'Для условий перехода добавьте сущность с логическим полем. Подходит и вычисляемое значение.')),
    section('Участники и действия', roster.node, teams.node, initiative.node, pair(actions.node, movement.node), passage),
    after.node,
    section('События NP Script', turn.node, step.node, end.node))
  const sections = body.querySelectorAll(':scope > section')
  const shortcuts = row(...[['Переходы', 'link'], ['Состав', 'people'], ['После действия', 'route'], ['События', 'spark']].map(([title, glyph], i) =>
    button(title, glyph, () => {
      const target = sections[i]
      target.scrollIntoView({ block: 'start' })
      const inputs = [...target.querySelectorAll('input:enabled, select:enabled, button:enabled')]
      inputs.find(node => !node.closest('[hidden]'))?.focus({ preventScroll: true })
    }, 'mk-subtle', 'Перейти к разделу «' + title + '»')))
  return dialog(ctx, caption, body, () => {
    const key = !fresh && id.value === previous ? previous : id.value.trim() || (fresh ? label.value.trim() : '')
    check(key, 'Укажите ID режима.')
    const next = copy(def)
    next.flow = flow.value
    if (duplicate || typeof def.label !== 'string' || label.value !== def.label.replace(/[\r\n]/g, ''))
      set(next, 'label', label.value.trim() || undefined)
    set(next, 'participants', roster.read())
    set(next, 'teams', teams.read())
    set(next, 'initiative', initiative.read())
    set(next, 'actions', actions.read())
    set(next, 'movement', movement.read())
    set(next, 'blockPieces', next.flow === 'free' && (obstacles.value || own(def, 'blockPieces'))
      ? obstacles.value : undefined)
    set(next, 'enterWhen', enter.read())
    set(next, 'exitWhen', leave.read())
    set(next, 'after', after.read())
    const to = exits.read()
    // Legacy aliases in imported transitions must survive a no-op edit.
    if (!Array.isArray(def.to) || to?.length !== def.to.length || to.some((v, i) => v !== canonical(def.to[i])))
      set(next, 'to', to)
    if (!turn.node.hidden) set(next, 'turnStart', turn.read())
    if (!step.node.hidden) set(next, 'stepStart', step.read())
    if (!end.node.hidden) set(next, 'stepEnd', end.read())
    ctx.edit('Режим · ' + key, s => writeMode(s, inspection, fresh ? null : previous, key, next, start.value),
      { zoneMode: null })
  }, { cls: 'mk-wide mk-mode-form', focus: label, extra: shortcuts })
}

function deleteDialog(ctx, id) {
  const scene = ctx.source.campaign.scene
  const { initial, incoming, automatic, zones, timers } = modeUses(scene, id)
  const reset = own(builtins, id)
  const replace = !reset && (initial || zones.length || timers.length)
  const options = select([['', 'Выберите режим'], ...modeOptions(scene).filter(([key]) => key !== id)])
  const warning = box('mk-alert')
  warning.setAttribute('aria-live', 'polite')
  const affected = zones.flatMap(zone => list(zone?.participants))
  const redirectIssue = () => options.value && zoneInitiativeIssue(ctx.source, ctx.inspection, options.value, affected)
  options.onchange = () => { warning.textContent = redirectIssue() }
  const description = reset ? hint('Встроенный режим сохранится. Его особые настройки, в том числе разрешения игрокам, будут сброшены.') :
    stack(incoming.length ? hint('Разрешения на переход сюда будут удалены из режимов «' +
      incoming.map(key => modeName(scene, key)).join('», «') + '».') : hint('Настройки режима будут удалены.'),
    automatic.length > 0 && hint('Автопереходы сюда после действий удалятся из режимов «' +
      automatic.map(key => modeName(scene, key)).join('», «') + '».'),
    replace && labeled('Режим на замену', options,
      [initial && 'Начальный режим', zones.length > 0 && 'Зон на карте · ' + zones.length,
        timers.length > 0 && 'Таймеров · ' + timers.length].filter(Boolean).join(' · ')), warning)
  const verb = reset ? 'Сбросить' : 'Удалить'
  confirmEdit(ctx, verb + ' «' + modeName(scene, id) + '»?', description, verb,
    () => {
      const problem = redirectIssue()
      check(!problem, problem)
      ctx.edit(verb + ' режим · ' + id, s => removeMode(s.campaign.scene, id, options.value), { zoneMode: null })
    })
}

export function modesPage(ctx, zones) {
  const scene = ctx.source.campaign.scene
  const start = select(modeOptions(scene), canonical(scene?.mode))
  start.dataset.maker = 'start-mode'
  start.onchange = () => {
    try { ctx.edit('Начальный режим · ' + start.value, s => setStart(group(s.campaign, 'scene'), start.value)) }
    catch (e) { ctx.message(e.message, true) }
  }
  const add = button('Новый режим', 'plus', () => modeDialog(ctx), 'mk-primary')
  add.dataset.maker = 'new-mode'
  const rows = modeIds(scene).map(id => {
    const base = get(builtins, id)
    const def = get(scene?.modes, id) || base || {}
    const current = canonical(scene?.mode) === id
    const to = list(def.to).map(key => modeName(scene, key))
    const desc = flowName(def.flow) + ' · ' + (base ? 'встроенный' : id) +
      (list(def.teams).length ? ' · команд ' + def.teams.length : '') +
      (def.initiative?.field ? ' · инициатива ' + def.initiative.field : '') +
      (def.enterWhen || def.exitWhen ? ' · с условием' : '') +
      (list(def.after).length ? ' · после действий ' + def.after.length : '') +
      (to.length ? ' → ' + to.join(', ') : ' · вручную только ГМ')
    const node = recordRow(modeName(scene, id), desc, def.flow === 'turns' ? 'people' : 'compass',
      () => modeDialog(ctx, id), current ? badge('Старт') :
        mini('Начать в режиме · ' + id, 'flag', () => { start.value = id; start.onchange() }),
    mini('Копировать режим · ' + id, 'copy', () => modeDialog(ctx, id, null, true)),
    own(scene?.modes, id) && mini((base ? 'Сбросить настройки · ' : 'Удалить режим · ') + id,
      base ? 'undo' : 'trash', () => deleteDialog(ctx, id)))
    node.classList.toggle('mk-current', current)
    node.dataset.mode = id
    return node
  })
  return stack(heading('Режимы игры', add), labeled('Начальный режим', start),
    box('mk-section', rows), zones)
}

export function modeInspector(ctx) {
  const { source } = ctx
  const scene = source.campaign.scene
  const id = canonical(scene?.mode)
  const def = get(scene?.modes, id) ?? get(builtins, id)
  if (!record(def)) return stack(heading('Начало партии'), box('mk-alert', modeSummary(scene)),
    hint('Выберите режим в списке или добавьте недостающее описание.'))
  const detail = (title, text) => box('mk-sample', hint(title), el('strong', '', text))
  const labels = ids => list(ids).map(key => get(source.campaign.ui?.actions, key)?.label || key).join(', ')
  const party = list(def.participants ?? scene?.participants).map(key => entityLabel(source, key)).join(', ')
  const exits = list(def.to).map(key => modeName(scene, key)).join(', ')
  const turns = def.flow === 'turns'
  const event = turns ? own(def, 'turnStart') ? def.turnStart : scene.turnStart :
    own(def, 'stepStart') ? def.stepStart : id === 'Travel' ? 'Автоматическое восстановление' : null
  return stack(heading('Начало партии', mini('Настроить начальный режим', 'edit', () => modeDialog(ctx, id))),
    box('mk-preview', modeSummary(scene)),
    detail('Состав', party || 'Нет участников'),
    turns && list(def.teams).length > 0 && detail('Команды', def.teams.map(team => team?.label).join(', ')),
    turns && def.initiative && detail('Инициатива', def.initiative.field +
      (def.initiative.descending === false ? ' · по возрастанию' : ' · по убыванию')),
    detail('Действия', own(def, 'actions') ? labels(def.actions) || 'Нет действий' : 'Все по правилам'),
    detail('Перемещение', own(def, 'movement') ? labels(def.movement) || 'Без маршрутов' : 'Простой шаг'),
    !turns && detail('Фигуры на пути', def.blockPieces ? 'Преграждают путь' : 'Можно пройти, если разрешают правила'),
    detail(turns ? 'В начале хода' : 'Перед шагом', event || 'Без события'),
    !turns && own(def, 'stepEnd') && detail('После шага', def.stepEnd || 'Без события'),
    detail('Ручные переходы игроков', exits || 'Вручную только ведущий'),
    list(def.after).length > 0 && detail('После действий · ' + def.after.length,
      def.after.slice(0, 3).map(rule => labels([rule?.action]) + ' → ' + modeName(scene, rule?.to)).join(', ') +
      (def.after.length > 3 ? ' …' : '')),
    def.exitWhen && detail('Условие выхода', entityLabel(source, def.exitWhen.id) + ' · ' +
      def.exitWhen.field + ' = ' + (def.exitWhen.equals === false ? 'Нет' : 'Да')),
    button('К участникам', 'people', () => ctx.go({ tab: 'cast' })))
}
