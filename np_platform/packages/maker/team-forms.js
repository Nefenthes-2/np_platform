import { catalogue, check, copy, entityLabel, list, move, record, teamAssignments } from './model.js'
import { includeParticipant, membershipConflicts } from './modes.js'
import { checkTeams, initialTeams, teamLimit, teamOrder, teamRoster } from './teams.js'
import {
  badge, box, button, dialog, el, hint, input, labeled, mini, row, select, spacer, span, stack, toggle,
} from './ui.js'

const caption = (source, id) => {
  const name = entityLabel(source, id)
  return name === id ? id : name + ' · ' + id
}

const title = (team, index) => (index + 1) + '. ' + (String(team?.label ?? '').trim() || 'Без названия')

// Used by all three ways to add a participant: a new entity, its card,
// or the campaign roster. Keep team choices when the new entity's type changes.
export function assignmentFields(ctx, id) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const controls = new Map()
  const labels = teamAssignments(scene, id).map(([key, mode]) => {
    const field = select([['', 'Выберите команду'], ...mode.teams.map((team, index) =>
      [index, title(team, index)])], '')
    field.dataset.teamMode = key
    controls.set(key, field)
    return labeled('Команда · ' + (mode.label && mode.label !== key ? mode.label + ' · ' : '') + key, field)
  })
  const orders = new Map()
  const issues = stack()
  issues.setAttribute('aria-live', 'polite')
  function sync(type) {
    orders.clear()
    issues.replaceChildren()
    for (const { key, label, field, fallback, fields } of membershipConflicts(source, inspection, type, id)) {
      const direction = scene.modes[key].initiative.descending === false ? 'сначала малые' : 'сначала большие'
      const order = select([['', 'Выберите порядок'], ['-', fallback],
        ...fields.map(name => [name, 'По полю «' + name + '» · ' + direction])])
      order.dataset.initiativeMode = key
      orders.set(key, order)
      const notice = box('mk-alert', 'Для инициативы в режиме «' + label + '» нужно числовое поле «' +
        field + '». У типа «' + type + '» его нет.')
      order.onchange = () => { notice.className = order.value ? 'mk-hint' : 'mk-alert' }
      issues.append(notice, labeled('Инициатива · ' + (label === key ? key : label + ' · ' + key), order))
    }
    issues.hidden = !orders.size
    if (orders.size) issues.append(hint('Новый порядок затронет весь режим и его зоны. Чтобы сохранить инициативу, ' +
      'отмените добавление и в составе режима выберите «Только отмеченные». Отметьте тех, кто получит ход.'))
  }
  if (id !== undefined) sync(catalogue(source).get(id)?.entity?.type)
  return {
    node: stack(issues, ...labels), hasTeams: controls.size > 0, sync,
    get needed() { return controls.size > 0 || orders.size > 0 },
    include(s, actor) {
      const teams = new Map(), replacements = new Map()
      for (const [key, field] of controls) if (field.value !== '') teams.set(key, Number(field.value))
      for (const [key, order] of orders) if (order.value) replacements.set(key, order.value === '-' ? null : order.value)
      includeParticipant(s, inspection, actor, teams, replacements)
    },
  }
}

function shiftButton(array, index, offset, subject, refresh) {
  const control = mini(subject + (offset < 0 ? ' выше' : ' ниже'), offset < 0 ? 'up' : 'down', () => {
    move(array, index, offset)
    refresh(index + offset)
  })
  control.disabled = index + offset < 0 || index + offset >= array.length
  return control
}

function editable(teams) {
  if (!Array.isArray(teams) || teams.length > teamLimit) return false
  return teams.every(team => record(team) && typeof team.label === 'string' &&
    Object.keys(team).every(k => k === 'members' || k === 'label') &&
    Array.isArray(team.members) && team.members.every(id => typeof id === 'string'))
}

// Nested edits are completely local. Only the outer mode form calls ctx.edit.
function openTeams(ctx, original, participants, zones, accept) {
  const { source } = ctx
  const scene = source.campaign.scene
  const { active, required } = teamRoster(scene, participants, zones)
  const roster = new Set(list(scene.participants))
  const validShape = editable(original)
  const replace = original !== undefined && !validShape && toggle('Заменить повреждённую таблицу команд', false)
  const teams = validShape ? copy(original) : initialTeams(required)
  const groups = stack(), pending = box('mk-team-pool'), reserves = el('details')
  reserves.open = required.size < 2
  const count = badge(''), feedback = hint('')
  feedback.setAttribute('aria-live', 'polite')
  const add = button('Добавить команду', 'plus', () => {
    const used = new Set(teams.map(team => team.label.trim()))
    let n = 1
    while (used.has('Команда ' + n)) n++
    teams.push({ label: 'Команда ' + n, members: [] })
    draw()
    focusTeam(teams.length - 1, true)
  })
  add.dataset.maker = 'add-team'

  function focusTeam(i, highlight = false) {
    const name = groups.children[i]?.querySelector('input') ?? add
    name.focus()
    if (highlight && name !== add) name.select()
  }

  function focusMember(id) {
    const target = Array.from(body.querySelectorAll('[data-team-member]')).find(row => row.dataset.teamMember === id)
    if (target && reserves.contains(target)) reserves.open = true
    const control = target?.querySelector('select') ?? add
    control.focus()
  }

  function validate() {
    checkTeams(scene, { flow: 'turns', teams, participants }, zones)
  }

  function status() {
    count.textContent = teams.length + ' / ' + teamLimit
    add.disabled = teams.length >= teamLimit || teams.length >= roster.size
    add.dataset.npHint = teams.length >= teamLimit ? 'Достигнут предел команд' :
      add.disabled ? 'Для новой команды добавьте ещё одного участника сцены.' : ''
    try {
      validate()
      feedback.textContent = 'Все участники режима и зон распределены.'
      feedback.className = 'mk-hint mk-ok'
    } catch (e) {
      feedback.textContent = e.message
      feedback.className = 'mk-hint mk-alert'
    }
  }

  function member(id, from, position) {
    const assigned = from !== undefined
    const inScene = roster.has(id)
    const role = !inScene ? 'Вне сцены' : active.has(id) ? '' : required.has(id) ? 'Для зоны' : 'Запас'
    const options = teams.map((team, i) => [i, title(team, i)])
    const field = select([['', assigned ? 'Убрать из команды' : 'Выберите команду'], ...options], from ?? '')
    field.setAttribute('aria-label', 'Команда · ' + id)
    field.onchange = () => {
      if (assigned) teams[from].members.splice(position, 1)
      if (field.value !== '') teams[Number(field.value)].members.push(id)
      draw()
      focusMember(id)
    }
    const label = span('mk-team-actor', assigned && span('mk-muted', (position + 1) + '. '),
      caption(source, id), role && badge(role))
    const actions = assigned && [-1, 1].map(offset =>
      shiftButton(teams[from].members, position, offset, 'Участник', () => { draw(); focusMember(id) }))
    const line = box('mk-team-member', label, field, actions)
    line.setAttribute('role', 'group')
    line.setAttribute('aria-label', caption(source, id))
    line.dataset.teamMember = id
    return line
  }

  function card(team, index) {
    const name = input(team.label, 'Название команды')
    name.setAttribute('aria-label', 'Название команды № ' + (index + 1))
    name.oninput = () => {
      team.label = name.value.trim()
      for (const field of body.querySelectorAll('[data-team-member] select'))
        field.options[index + 1].text = title(team, index)
      status()
    }
    const arrows = [-1, 1].map(offset => shiftButton(teams, index, offset, 'Команда', next => {
      draw()
      focusTeam(next)
    }))
    const remove = mini('Убрать команду', 'trash', () => {
      teams.splice(index, 1)
      draw()
      focusTeam(Math.min(index, teams.length - 1))
    })
    remove.disabled = teams.length <= 2
    if (remove.disabled) remove.dataset.npHint = 'Нужны хотя бы две команды. Отключить их можно в настройках режима.'
    const header = row(badge(index + 1), name, arrows, remove)
    const members = team.members.map((id, i) => member(id, index, i))
    const node = box('mk-section mk-team', header, members,
      !members.length && hint('Переведите сюда участника из списка или из другой команды.'))
    node.setAttribute('role', 'group')
    node.setAttribute('aria-label', 'Команда № ' + (index + 1))
    node.dataset.team = index
    return node
  }

  function draw() {
    const assigned = new Set(teams.flatMap(team => team.members))
    const missing = [...required].filter(id => !assigned.has(id))
    pending.hidden = !missing.length
    pending.replaceChildren(hint('Выберите команду для каждого участника режима и его зон.'),
      ...missing.map(id => member(id)))
    const spare = [...roster].filter(id => !required.has(id) && !assigned.has(id))
    reserves.hidden = !spare.length
    reserves.replaceChildren(el('summary', '', 'Запас без команды · ' + spare.length),
      ...spare.map(id => member(id)))
    groups.replaceChildren(...teams.map(card))
    status()
    // Buttons change the form just like typing, clearing stale submit errors.
    groups.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const body = stack(row(add, count, spacer(), feedback),
    hint('Команды определяют очередь ходов. Связи персонажей и правила победы вы задаёте отдельно.'),
    original === undefined && hint(required.size < 2 ?
      'Дополните команды участниками из запаса. Они получат ход только при включении в состав режима или зоны.' :
      'Для начала состав разделён пополам. Выберите другую команду рядом с именем, чтобы перевести участника.'),
    replace && box('mk-alert', 'Прежний список не удалось прочитать. Отмена сохранит исходные данные.', replace.node),
    pending, groups, reserves,
    hint('Стрелки меняют порядок команд и участников. При равной инициативе сохраняется этот порядок. ' +
      'Игрок может завершить ход команды, если управляет всеми, кто ещё должен ходить в ней.'))
  draw()
  dialog(ctx, 'Команды и порядок ходов', body, () => {
    check(!replace || replace.value, 'Подтвердите замену повреждённой таблицы или нажмите «Отмена».')
    validate()
    accept(teams)
  }, { cls: 'mk-wide mk-teams-dialog', ok: 'К режиму', focus: groups.querySelector('input') ?? add })
}

export function teamEditor(ctx, original, flow, roster, zones) {
  const scene = ctx.source.campaign.scene
  let value = original, enabled = original !== undefined
  const summary = hint(''), problem = box('mk-alert')
  const edit = button('Настроить команды', 'group', () =>
    openTeams(ctx, value, roster.read(), zones, next => {
      value = next
      enabled = true
      changed()
    }))
  edit.dataset.maker = 'teams'
  const switchTeams = button('', 'undo', () => {
    enabled = !enabled
    changed()
  })
  const toggleLabel = span('')
  switchTeams.append(toggleLabel)
  switchTeams.dataset.maker = 'toggle-teams'
  const node = stack(row(edit, switchTeams), summary, problem)

  function read() {
    if (!enabled) return undefined
    checkTeams(scene, { flow: flow.value, teams: value, participants: roster.read() }, zones)
    return value
  }

  function sync() {
    node.hidden = flow.value !== 'turns' && !enabled
    edit.hidden = flow.value !== 'turns'
    edit.disabled = !enabled && list(scene.participants).length < 2
    switchTeams.hidden = value === undefined
    toggleLabel.textContent = enabled ? 'Отключить команды' : 'Вернуть команды'
    summary.textContent = edit.disabled ? 'Добавьте в сцену хотя бы двух участников для игры по командам.' :
      enabled ? 'Команд · ' + list(value).length + '. Отдельно можно передать ход следующему персонажу или завершить ход команды.' :
        value !== undefined ? 'После применения останется обычная очередь персонажей.' : ''
    try { read(); problem.textContent = '' }
    catch (error) { problem.textContent = error.message }
  }

  function changed() {
    sync()
    node.dispatchEvent(new Event('input', { bubbles: true }))
    node.dispatchEvent(new Event('change', { bubbles: true }))
  }
  roster.node.addEventListener('change', sync)
  sync()
  function preview(initiative) {
    try { read() } catch { return [] }
    const active = new Set(list(roster.read() ?? scene.participants))
    const order = teamOrder(ctx.source, ctx.inspection, value, active, initiative)
    if (!order.length) return [hint('Нет активных участников.')]
    const lines = order.slice(0, 6).map(team => {
      const members = team.members.slice(0, 8).map(({ id, value }) =>
        entityLabel(ctx.source, id) + (initiative ? ' (' + (Number.isFinite(value) ? value : '—') + ')' : ''))
      return el('p', '', el('strong', '', team.label), ' · ', members.join(' → '), team.members.length > 8 && ' …')
    })
    return [box('mk-preview', lines, order.length > 6 && hint('Остальные команды · ' + (order.length - 6)))]
  }
  return { node, sync, read, preview, get enabled() { return enabled } }
}
