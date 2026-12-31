import { inlineName, nameGesture } from '../../shared/inline-name.js'
import { t } from '../locale.js'
import { checkedPayload, nameEdit, workshopSeat, workshopVersion } from './workshop-model.js'

export function bindWorkshopName(entity, rename, label, control = label) {
  if (rename && entity.authored !== false) {
    nameGesture({ scope: entity, key: control === label ? 'title' : 'item', label, control, translate: t,
      open: anchor => rename(entity.id, anchor) })
  }
  return label
}

// Enter confirms exactly one label. Keep the same host checks as the full
// workshop, including its one-use preview and fresh authority on apply.
export function startRename({ screen, api, status, report, list, apply, id, anchor }) {
  const start = status()
  const seat = workshopSeat(start)
  const entity = seat && start.view.entities[id]
  if (!entity || entity.anonymous || start.intermission || !anchor?.isConnected || !anchor.getClientRects().length) return
  if (start.view.worldTools?.created?.includes(id)) {
    report?.(t('Чтобы дать копии новое имя, сохраните её как шаблон.'), true)
    return
  }
  const { sessionId } = start.view
  const label = entity.label || id
  const version = workshopVersion(start)
  function sameSeat(next) {
    return workshopSeat(next) === seat && !next.intermission
  }
  function valid(next) {
    const row = next.view.entities[id]
    return next.view.sessionId === sessionId && row && !row.anonymous && (row.label || id) === label
  }
  function check() {
    const now = status()
    if (!sameSeat(now) || !valid(now) || workshopVersion(now) !== version)
      throw Error(t('Партия изменилась. Проверьте выбор заново.'))
  }
  const editor = inlineName({ root: screen, anchor, label, translate: t,
    async save(next, token) {
      check()
      const data = await list()
      if (!token.active) return false
      check()
      const item = data.entities.find(row => row.id === id)
      if (!item || (item.label || id) !== label || data.stamp !== status().extras.workshop.stamp)
        throw Error(t('Партия изменилась. Проверьте выбор заново.'))
      const edit = nameEdit(item, 'rename', next)
      const plan = await api.exchange('workshop.preview', checkedPayload({ stamp: data.stamp, edit }), sessionId)
      if (!token.active) return false
      check()
      if (!plan?.token || typeof plan.token !== 'string' || (plan.id != null && plan.id !== id))
        throw Error(t('Не удалось получить предпросмотр. Повторите проверку.'))
      if (!token.commit()) return false
      return apply({ seat, from: sessionId, id, edit }, plan.token)
    },
  })
  // A matching new session can precede the apply receipt. A change of role
  // always closes the input, even during a request.
  editor.observe = next => {
    if (!sameSeat(next) || (!editor.committed && !valid(next))) editor.close()
  }
  return editor
}
