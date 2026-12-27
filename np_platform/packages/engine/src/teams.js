import { record, requireThat, token } from './protocol.js'
import { GM, canControl, visible } from './fields.js'

// Индекс относится к определению режима. Ни он, ни сведения о скрытых
// отрядах не нужны в снимке или в представлении игрока.
export function teamIndex(rows, flow, roster, participants) {
  if (rows === undefined) return
  requireThat(flow === 'turns' && Array.isArray(rows) && rows.length >= 2 && rows.length <= 64,
    'MODE', 'Для пошагового режима задайте от 2 до 64 команд')
  const teams = new Map(), labels = new Set()
  for (const row of rows) {
    requireThat(record(row) && Object.keys(row).every(key => key === 'label' || key === 'members') &&
      typeof row.label === 'string' && Array.isArray(row.members) && row.members.length,
    'MODE', 'Нужны подпись команды и непустой список участников')
    const label = row.label.trim()
    requireThat(label.length && label.length <= 80 && !label.includes('\0') && !labels.has(label),
      'MODE', 'Подписи команд должны быть непустыми, разными и не длиннее 80 символов')
    labels.add(label)
    const team = { label, members: row.members }
    for (const id of row.members) {
      requireThat(token(id) && roster.has(id) && !teams.has(id),
        'MODE', 'Участник сцены может входить только в одну команду и только один раз')
      teams.set(id, team)
    }
  }
  requireThat(participants.every(id => teams.has(id)), 'MODE', 'Распределите всех участников режима по командам')
  return teams
}

// Map сохраняет авторский порядок команд. Стабильная сортировка оставляет
// этот порядок при равной инициативе, даже если состав зоны задан иначе.
export function teamOrder(teams, participants, scores, descending) {
  const active = new Map(participants.map((id, i) => [id, scores?.[i]]))
  const groups = []
  for (const team of new Set(teams.values())) {
    const members = team.members.filter(id => active.has(id))
    if (members.length) groups.push(members)
  }
  if (scores) {
    const compare = (a, b) => descending ? active.get(b) - active.get(a) : active.get(a) - active.get(b)
    for (const group of groups) group.sort(compare)
    groups.sort((a, b) => compare(a[0], b[0]))
  }
  return groups.flat()
}

// Порядок заморожен при входе. Удаление участника не пересчитывает
// инициативу. Даже если отряд остался один, его ход ограничен концом раунда.
export function currentTeam(mode, { order, current }) {
  const team = mode.teams?.get(current)
  if (!team) return
  const members = order.filter(id => mode.teams.get(id) === team)
  const remaining = members.slice(members.indexOf(current))
  const next = order[order.indexOf(current) + remaining.length] ?? order[0]
  return { label: team.label, members, remaining, next }
}

export function canEndTeam(state, user, remaining) {
  return user === GM || (!state.paused && remaining.every(id => canControl(state, user, id)))
}

export function teamView(mode, state, user) {
  const { label, members, remaining, next } = currentTeam(mode, state.turns)
  const show = id => visible(state, user, id)
  const team = {
    label, members: members.filter(show),
    nextActor: remaining.length > 1 && show(remaining[1]) ? remaining[1] : null,
    canEnd: canEndTeam(state, user, remaining),
  }
  if (!members.includes(next) && show(next)) team.nextLabel = mode.teams.get(next).label
  return team
}
