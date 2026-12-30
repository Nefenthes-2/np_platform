import { t } from '../locale.js'

// A filtered order can skip the real next actor. Only the server's team
// projection can name a recipient or authorize ending the whole team.
export function turnControls(view) {
  const { current, team } = view.turns
  const actor = view.entities[current]
  const target = team?.nextActor && view.entities[team.nextActor]
  const recipient = target && !target.anonymous ? target.label : ''
  const last = !!team?.canEnd && !team.nextActor
  const allLabel = t('Завершить ход команды')
  const label = !team ? t('Завершить ход') : last ? allLabel
    : recipient ? t('Передать ход · {name}', { name: recipient }) : t('Передать ход')
  const title = !team ? t('Завершить ход · {name}', { name: actor?.label ?? '' })
    : last ? team.nextLabel
      ? t('Следующей ходит команда «{team}»', { team: team.nextLabel })
      : t('Завершить ход последнего участника команды')
    : recipient ? t('Дальше ходит {name}. Ход команды продолжается.', { name: recipient })
      : t('Завершить ход текущего персонажа')
  const allTitle = team?.canEnd
    ? t('Оставшиеся участники команды пропустят ход. Потребуется подтверждение.')
    : t('Вы не можете пропускать ходы других игроков')
  return {
    last, label, title, allLabel, allTitle,
    waiting: t('Ждём окончания хода'),
    unknown: t('Другой участник'),
  }
}
