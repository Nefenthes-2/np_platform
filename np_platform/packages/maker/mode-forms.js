import {
  catalogue, check, copy, entityLabel, entries, fieldUI, get, group, identifier, list, own, record, set,
} from './model.js'
import {
  actionNames, builtins, canonical, conditionFields, flowName, modeIds, modeName, modeSummary, modeUses,
  movementNames, removeMode, setStart, writeMode,
} from './modes.js'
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
function choices({ key, title, inherit, available, current, name, empty, help, ordered = false }) {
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
    help: 'При равных приоритетах порядок задаёт список. Новых участников добавляйте в кампании.' })
}

function conditionEditor(source, fields, old, entering) {
  const title = entering ? 'входа' : 'выхода'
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
          access === 'gm' ? 'Поле видно только ГМу.' :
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

function eventEditor(source, def, turn, travel) {
  const value = def[turn ? 'turnStart' : 'stepStart']
  const fromScene = source.campaign.scene?.turnStart
  const inherited = turn ? 'Из сцены · ' + (fromScene || 'без события') :
    travel ? 'Автоматически · простое восстановление' : 'По умолчанию · без события'
  const policy = select([['auto', inherited], ['none', 'Отключить'], ['custom', 'Своё событие']],
    value === undefined ? 'auto' : value === null ? 'none' : 'custom')
  const field = input(value || '', turn ? 'turn_start' : 'travel_step')
  const suggestions = new Set()
  for (const [, type] of entries(source.rules.types)) {
    for (const [, trigger] of entries(type?.triggers)) if (trigger?.event) suggestions.add(trigger.event)
  }
  const options = el('datalist', '', [...suggestions].map(name => new Option(name, name)))
  options.id = turn ? 'mk-turn-events' : 'mk-step-events'
  field.setAttribute('list', options.id)
  const custom = labeled('Имя события ' + (turn ? 'хода' : 'шага'), field)
  policy.onchange = () => { custom.hidden = policy.value !== 'custom' }
  policy.onchange()
  return {
    node: stack(pair(labeled(turn ? 'Начало хода' : 'Перед шагом', policy), custom), options,
      hint(turn ? 'Событие вызывается для участника в начале его хода.' :
        'Для маршрута используйте отдельное событие шага. Включайте только необходимые эффекты.')),
    read() {
      if (policy.value === 'auto') return undefined
      if (policy.value === 'none') return null
      check(field.value.trim(), 'Укажите имя события или отключите его.')
      return identifier(field.value.trim())
    },
  }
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
  const actionName = key => withId(get(source.campaign.ui?.actions, key)?.label, key)
  const actions = choices({ key: 'actions', title: 'Действия', inherit: 'Все действия',
    available: actionNames(source, inspection), current: def.actions, name: actionName,
    empty: 'Нет доступных действий. Сменить режим можно по разрешённому переходу.' })
  const movement = choices({ key: 'movement', title: 'Перемещение', inherit: 'Распознать простой шаг',
    available: movementNames(source, inspection), current: def.movement, name: actionName,
    empty: 'Маршруты отключены.', help: 'Отмечайте только действия перемещения с выбором клетки.' })
  const destinations = modeIds(scene).filter(key => key === canonical(key) && (fresh || key !== previous))
  const exits = choices({ key: 'to', title: 'Куда игроки могут перейти', available: destinations,
    current: def.to === undefined ? undefined : list(def.to).map(canonical),
    name: key => withId(modeName(scene, key), key), empty: 'Сменить режим может только ведущий.',
    help: 'Разрешение действует и при входе на клетки зоны. Обратный переход настройте в целевом режиме.' })
  const turn = eventEditor(source, def, true)
  const step = eventEditor(source, def, false, fixed && previous === 'Travel')
  const conditions = conditionFields(source, inspection)
  const enter = conditionEditor(source, conditions, def.enterWhen, true)
  const leave = conditionEditor(source, conditions, def.exitWhen, false)
  flow.onchange = () => {
    // Keep explicitly supplied events accessible even when they are inactive.
    // This lets the author repair an invalid import without using JSON.
    turn.node.hidden = flow.value !== 'turns' && !own(def, 'turnStart')
    step.node.hidden = flow.value === 'turns' && !own(def, 'stepStart')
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
    section('Участники и действия', roster.node, pair(actions.node, movement.node)),
    section('События NP Script', turn.node, step.node))
  const sections = body.querySelectorAll(':scope > section')
  const shortcuts = row(...[['Переходы', 'link'], ['Состав', 'people'], ['События', 'spark']].map(([title, glyph], i) =>
    button(title, glyph, () => {
      const target = sections[i]
      target.scrollIntoView({ block: 'start' })
      const inputs = [...target.querySelectorAll('input:enabled, select:enabled')]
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
    set(next, 'actions', actions.read())
    set(next, 'movement', movement.read())
    set(next, 'enterWhen', enter.read())
    set(next, 'exitWhen', leave.read())
    const to = exits.read()
    // Legacy aliases in imported transitions must survive a no-op edit.
    if (!Array.isArray(def.to) || to?.length !== def.to.length || to.some((v, i) => v !== canonical(def.to[i])))
      set(next, 'to', to)
    if (!turn.node.hidden) set(next, 'turnStart', turn.read())
    if (!step.node.hidden) set(next, 'stepStart', step.read())
    ctx.edit('Режим · ' + key, s => writeMode(s, inspection, fresh ? null : previous, key, next, start.value),
      { zoneMode: null })
  }, { cls: 'mk-wide mk-mode-form', focus: label, extra: shortcuts })
}

function deleteDialog(ctx, id) {
  const scene = ctx.source.campaign.scene
  const { initial, incoming, zones } = modeUses(scene, id)
  const reset = own(builtins, id)
  const replace = !reset && (initial || zones.length)
  const options = select([['', 'Выберите режим'], ...modeOptions(scene).filter(([key]) => key !== id)])
  const description = reset ? hint('Встроенный режим сохранится. Его особые настройки, в том числе разрешения игрокам, будут сброшены.') :
    stack(incoming.length ? hint('Разрешения на переход сюда будут удалены из режимов «' +
      incoming.map(key => modeName(scene, key)).join('», «') + '».') : hint('Настройки режима будут удалены.'),
    replace && labeled('Режим на замену', options,
      [initial && 'Начальный режим', zones.length > 0 && 'Зон на карте · ' + zones.length].filter(Boolean).join(' · ')))
  const verb = reset ? 'Сбросить' : 'Удалить'
  confirmEdit(ctx, verb + ' «' + modeName(scene, id) + '»?', description, verb,
    () => ctx.edit(verb + ' режим · ' + id, s => removeMode(s.campaign.scene, id, options.value), { zoneMode: null }))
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
      (def.enterWhen || def.exitWhen ? ' · с условием' : '') +
      (to.length ? ' → ' + to.join(', ') : ' · переходы только у ГМа')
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
    detail('Действия', own(def, 'actions') ? labels(def.actions) || 'Нет действий' : 'Все по правилам'),
    detail('Перемещение', own(def, 'movement') ? labels(def.movement) || 'Без маршрутов' : 'Простой шаг'),
    detail(turns ? 'В начале хода' : 'Перед шагом', event || 'Без события'),
    detail('Переходы для игроков', exits || 'Только ведущий может сменить режим'),
    def.exitWhen && detail('Условие выхода', entityLabel(source, def.exitWhen.id) + ' · ' +
      def.exitWhen.field + ' = ' + (def.exitWhen.equals === false ? 'Нет' : 'Да')),
    button('К участникам', 'people', () => ctx.go({ tab: 'cast' })))
}
