// Optional action recipe. The saved document contains only ordinary NP Script
// rules. No special transition command or separate runtime door table.
import {
  actionUsed, catalogue, check, get, identifier, list, own, sceneBoards, writeAction,
} from './model.js'
import { bindWorldObject, placeable, positions, terrainOf } from './board.js'
import { selectors } from './atlas.js'

export function passageOptions(source, inspection, start) {
  const scene = source.campaign.scene
  const boards = sceneBoards(scene)
  const origin = boards.find(([key]) => key === start)?.[1]
  const all = catalogue(source)
  const options = []
  for (const [key, board] of boards) {
    if (key === start || !board?.map) continue
    const types = new Map()
    const others = new Set(list(board.map.pieces))
    for (const id of list(origin?.map?.pieces)) {
      if (!others.has(id)) continue
      const type = all.get(id)?.entity?.type
      if (!type || !placeable(source, inspection, type)) continue
      if (!types.has(type)) types.set(type, [])
      types.get(type).push(id)
    }
    if (types.size) options.push({ key, board, types })
  }
  return options
}

export function passageName(source) {
  let index = 1
  while (actionUsed(source, 'Переход' + index) || own(source.campaign.ui?.actions, 'Переход' + index)) index++
  return 'Переход' + index
}

function checkCell(source, inspection, board, point, title) {
  const tiles = terrainOf(source, inspection, board.map)
  check(Number.isSafeInteger(point.x) && Number.isSafeInteger(point.y) && tiles[point.y]?.[point.x] > 0,
    'Выберите проходимую клетку ' + title + ' в границах карты.')
  return positions(source, inspection, catalogue(source), board.map).cells.get(point.x + ',' + point.y)?.[0]
}

export function createPassage(source, inspection, { type, name, label, from, to, origin, destination, both }) {
  const scene = source.campaign.scene
  const { atlas, map } = scene
  check(atlas && from !== to, 'Для перехода нужны две разные карты.')
  const start = from == null ? scene : get(atlas.boards, from)
  const end = passageOptions(source, inspection, from).find(item => item.key === to)
  check(start?.map && end?.types.has(type), 'На обеих картах нужна общая фигура выбранного типа.')
  const actors = end.types.get(type)
  const departing = checkCell(source, inspection, start, origin, 'отправления')
  const arriving = checkCell(source, inspection, end.board, destination, 'прибытия')
  check(!departing || actors.includes(departing), 'Клетка отправления занята другой фигурой.')
  check(!arriving || actors.includes(arriving) && (!departing || arriving === departing),
    'Клетка прибытия занята другой фигурой.')
  const field = selectors(source, inspection).find(option => option.id === atlas.id && option.field === atlas.field)
  check(field?.writable, 'Для команды смены карты нужен изменяемый переключатель типа String.')
  identifier(name, true)
  check(!actionUsed(source, name) && !own(source.campaign.ui?.actions, name), 'Имя действия уже используется.')
  check(typeof label === 'string' && label.trim() && label.length <= 256, 'Укажите подпись действия.')
  const link = bindWorldObject(source, type, atlas.id, 'мир') + '.' + identifier(atlas.field)
  const x = 'self.' + identifier(map.x), y = 'self.' + identifier(map.y)
  const on = key => link + ' == ' + JSON.stringify(key ?? scene.id)
  const near = (key, p) => on(key) + ' && ' + x + ' == ' + p.x + ' && ' + y + ' == ' + p.y
  const go = (key, p) => [link + ' = ' + JSON.stringify(key ?? scene.id), x + ' = ' + p.x, y + ' = ' + p.y]
  const when = near(from, origin)
  const forward = go(to, destination)
  const spec = both ? {
    when: '(' + when + ') || (' + near(to, destination) + ')',
    do: [{ if: on(from), then: forward, else: go(from, origin) }],
  } : { when, do: forward }
  writeAction(source, type, 'actions', null, name, spec, { label, icon: 'stairs' })
}
