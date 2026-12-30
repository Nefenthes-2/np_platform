import { ship } from './atlas.js'

export const cell = (x, y) => ({ x, y })
export const layer = (id, cells, logic = {}, extra = {}) => ({ id, label: id, cells, logic, ...extra })
export const visual = { color: '#338899', opacity: 0.6 }
export const image = { name: 'tile.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
export const assign = (actor = 'ira', player = 'a') => ({ kind: 'assign', actor, player })
export const move = (x, y, actor = 'ira', kind = 'action') => ({ kind, actor, action: 'Шаг', args: cell(x, y) })
export const route = (x, y, actor) => move(x, y, actor, 'route')
export const place = (x, y, actor = 'ira') => ({ kind: 'place', actor, x, y })
export const edit = (id, cells, erase = false) => ({ kind: 'zonePaint', id, cells, erase })
export const hide = (id, hidden = true) => ({ kind: 'zoneVisibility', id, hidden })
export const decide = (accept = true, id = 'stairs') => ({ kind: 'portal', id, accept })

// Два настоящих перехода делят один вход. На трёх досках допустим
// один и тот же ID зоны, но общий переключатель и разные настилы.
export function cabins({ fog = false, two = false, hex = false, when } = {}) {
  const p = ship()
  const { scene, entities } = p.campaign
  const { hold, pier } = scene.atlas.boards
  if (hex) {
    p.rules.grid = 'both'
    hold.map.grid = 'hex'
  }
  if (!fog) {
    delete scene.map.fog
    delete hold.map.fog
  } else {
    entities.lev.fields.x = 6
    scene.map.fog.radius = 1
  }
  scene.zones.push(layer('gate', [cell(2, 2), cell(2, 1)], { portal: true }, { label: 'Люк', visual }))
  hold.zones.push(layer('gate', [cell(2, 2)], { portal: true }, { label: 'Выход' }))
  const end = (board, spawn) => ({ board, zone: 'gate', spawn })
  const from = end('deck', cell(2, 2))
  scene.portals = [
    { id: 'stairs', label: 'Спуститься', from, to: end('hold', cell(2, 2)), twoWay: true, ...(when && { when }) },
  ]
  if (two) {
    pier.zones = [layer('gate', [cell(3, 3)], { portal: true }, { label: 'У трапа' })]
    scene.portals.push({ id: 'ramp', label: 'Сойти на берег', from: structuredClone(from),
      to: end('pier', cell(5, 1)), twoWay: false })
  }
  return p
}
