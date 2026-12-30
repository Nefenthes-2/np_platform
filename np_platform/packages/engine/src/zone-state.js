import { isDeepStrictEqual as same } from 'node:util'
import { requireThat } from './protocol.js'
import { availablePortal, entering, exits } from './portals.js'

function valid(ok) {
  requireThat(ok, 'STATE', 'Предложение перехода расходится с журналом')
}

// Решение сверяем с фактической записью поля атласа. Ни согласие,
// ни загрузка не дают права выбрать отсутствующую в предложении доску.
export function verifyDecision(before, after, entry) {
  if (entry.kind !== 'portal') return
  valid(entry.user === 'gm' && !entry.refs.length && !entry.public)
  if (!entry.command.accept) return valid(!entry.receipts.length && before === after)
  const edge = exits(before)?.get(entry.command.id)
  valid(edge && before.board.id === edge.from.board && after.board.id === edge.to.board)
  const { id, field } = before.atlas
  const switches = entry.receipts.flatMap(receipt => receipt.changes.filter(c => c.id === id && c.field === field))
  valid(switches.length === 1 && switches[0].before === edge.from.board && switches[0].after === edge.to.board)
}

// Отдельной блокировки партии нет. Движение другой фигуры, сообщение,
// часы и административные правки могут продолжаться. Закрывшийся выбор
// не возникает сам при повторном открытии двери без нового входа.
export function updatePortal(build, state, world, entry) {
  const { motion, kind, command } = entry
  if (!build.network) return valid(motion?.portals === undefined)
  if (entry.board !== build.board.id || motion?.zone !== undefined || entry.after !== undefined ||
      ['mode', 'endTurn', 'endTeam', 'skip', 'portal'].includes(kind)) {
    valid(motion?.portals === undefined)
    delete state.portal
    return
  }
  if (motion) {
    const { path, from, portals } = motion
    const to = path.at(-1), actor = command.actor
    const available = entering(build, state, world, actor, path.at(-2) ?? from, to)
    valid(same(portals, available))
    if (available) {
      state.portal = { revision: entry.revision, actor, x: to.x, y: to.y, ids: available }
      return
    }
  }
  const offer = state.portal
  if (!offer) return
  const { actor } = offer
  const { map } = build.scene
  if ((kind === 'remove' && actor === command.actor) || (motion && actor === command.actor) ||
      entry.receipts.some(receipt => receipt.changes.some(c =>
        c.id === actor && (c.field === map.x || c.field === map.y)))) {
    delete state.portal
    return
  }
  const options = exits(build)
  const ids = offer.ids.filter(id => availablePortal(build, state, world, actor, options.get(id), offer))
  if (ids.length) state.portal = { ...offer, ids }
  else delete state.portal
}

export function verifyOffer(live) {
  const offer = live.state.portal
  if (!offer) return
  const point = live.index?.positions.get(offer.actor)
  valid(point?.x === offer.x && point?.y === offer.y)
}
