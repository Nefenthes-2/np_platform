import { check, list, own, record } from './model.js'
import { initiativeOrder } from './initiative.js'

export const teamLimit = 64
export const labelLimit = 80

// The mode and each zone select from the same table. A reserve need not be
// assigned until one of these compositions actually uses that participant.
export function teamRoster(scene, participants, zones) {
  const active = new Set(list(participants ?? scene.participants))
  const required = new Set(active)
  for (const zone of zones) for (const id of list(zone?.participants)) required.add(id)
  return { active, required }
}

export function checkTeams(scene, mode, zones = []) {
  if (!own(mode, 'teams')) return
  check(mode.flow === 'turns', 'Для свободного режима отключите команды в разделе «Состав».')
  const { teams } = mode
  check(Array.isArray(teams) && teams.length >= 2 && teams.length <= teamLimit,
    'Для игры по командам нужны от 2 до ' + teamLimit + ' команд.')
  const names = new Set(), assigned = new Map(), roster = new Set(list(scene.participants))
  teams.forEach((team, index) => {
    const number = index + 1
    check(record(team) && Object.keys(team).every(k => k === 'members' || k === 'label'),
      'Проверьте запись команды № ' + number + '. Нужны название и список участников.')
    const label = typeof team.label === 'string' && team.label.trim()
    check(label && label.length <= labelLimit && !label.includes('\0'),
      'Укажите название команды № ' + number + ' длиной от 1 до ' + labelLimit + ' символов.')
    check(!names.has(label), 'Название «' + label + '» уже занято. Переименуйте команду № ' + number + '.')
    names.add(label)
    check(Array.isArray(team.members) && team.members.length, 'Добавьте участника в команду «' + label + '».')
    for (const id of team.members) {
      check(typeof id === 'string' && roster.has(id),
        'В команде «' + label + '» есть участник вне состава сцены. Уберите «' + id + '» из команды.')
      check(!assigned.has(id), 'Участник «' + id + '» уже входит в команду «' + assigned.get(id) + '».')
      assigned.set(id, label)
    }
  })
  const { active, required } = teamRoster(scene, mode.participants, zones)
  for (const id of required) {
    check(assigned.has(id), 'Назначьте «' + id + '» в команду. Участник включён в состав ' +
      (active.has(id) ? 'режима.' : 'зоны этого режима.'))
  }
}

export function checkTeamZone(mode, id, participants) {
  if (!Array.isArray(mode?.teams) || !participants?.length) return
  const members = new Set(mode.teams.flatMap(team => list(team?.members)))
  for (const actor of participants) {
    check(members.has(actor), 'Сначала назначьте «' + actor + '» в команду режима «' + id +
      '» или уберите этого участника из состава зоны.')
  }
}

// Flatten in author order before the stable initiative sort. The first
// appearance of each team then gives its best score and breaks ties correctly.
export function teamOrder(source, inspection, teams, active, initiative) {
  const byActor = new Map()
  for (const team of teams) {
    for (const id of team.members) if (active.has(id)) byActor.set(id, team)
  }
  const ids = [...byActor.keys()]
  const actors = initiative ? initiativeOrder(source, inspection, ids, initiative.field, initiative.descending)
    : ids.map(id => ({ id }))
  const ordered = new Map()
  for (const actor of actors) {
    const team = byActor.get(actor.id)
    if (!ordered.has(team)) ordered.set(team, { label: team.label.trim(), members: [] })
    ordered.get(team).members.push(actor)
  }
  return [...ordered.values()]
}

export function initialTeams(required) {
  const ids = [...required], half = Math.ceil(ids.length / 2)
  return [
    { label: 'Команда 1', members: ids.slice(0, half) },
    { label: 'Команда 2', members: ids.slice(half) },
  ]
}
