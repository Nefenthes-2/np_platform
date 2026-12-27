import { isDeepStrictEqual as same } from 'node:util'
import { Refusal, requireThat } from './protocol.js'
import { directionsFor, indexMap } from './map.js'
import { isHex } from '../grid.js'
import { GM } from './fields.js'

// Диагональ не пересекает сплошную преграду в углу. При одинаковой
// дальности сначала пробуем север, восток, юг и запад, затем диагонали.
function neighbors(index, x, y, open) {
  const keys = []
  for (const [dx, dy] of directionsFor(index, y)) {
    if (!open(x + dx, y + dy)) continue
    if (!isHex(index) && dx && dy && !open(x + dx, y) && !open(x, y + dy)) continue
    keys.push((y + dy) * index.width + x + dx)
  }
  return keys
}

// Только доказуемая по исходному обзору нехватка мест даёт подсказку
// о проходе. Все закрытые клетки считаем свободными, даже при наличии
// в памяти старой стены. Само размещение проверяем по настоящей карте.
export function visiblyFull({ index, state: { sight } }, known, { x, y, actor }) {
  const { width, tiles } = index
  const open = (x, y) => x >= 0 && x < width && y >= 0 && y < tiles.length &&
    ((sight && sight.rows[y][x] !== '2') || tiles[y][x] > 0)
  const stacks = [], occupied = new Set()
  for (const [key, seen] of known) {
    const ids = seen.filter(id => id !== actor)
    if (key === y * width + x) ids.push(actor)
    if (ids.length) occupied.add(key)
    if (ids.length >= 2) stacks.push({ x: key % width, y: Math.floor(key / width), ids })
  }
  return !formation({ width, occupied, stacks, grid: index.grid }, open)
}

// Выбор первого свободного соседа может оставить вторую группу без
// единственной доступной клетки. Ищем цепочку перестановок, не меняя мир.
function reserve(taken, slot) {
  const queue = [slot], parent = new Map([[slot, null]])
  for (let i = 0; i < queue.length; i++) {
    let current = queue[i]
    for (let key of current.choices) {
      const prior = taken.get(key)
      if (!prior) {
        while (current) {
          taken.set(key, current)
          const old = current.key
          current.key = key
          key = old
          current = parent.get(current)
        }
        return true
      }
      if (!parent.has(prior)) {
        parent.set(prior, current)
        queue.push(prior)
      }
    }
  }
  return false
}

// После первого кольца расширяем фронт по достижимым клеткам. Занятые
// до начала расстановки позиции и стены не дают перейти в другую область.
function* beyond(center, adjacent, width) {
  const queue = adjacent(center)
  const seen = new Set(queue)
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i]
    for (const next of adjacent({ x: key % width, y: Math.floor(key / width) })) {
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(next)
      yield next
    }
  }
}

function formation(index, open = (x, y) => index.tiles[y]?.[x] > 0) {
  const { width, occupied, stacks } = index
  const outer = 1 + directionsFor(index, 0).length
  const adjacent = ({ x, y }) => neighbors(index, x, y, open).filter(key => !occupied.has(key))
  const taken = new Map()
  const slots = []
  for (const group of stacks) {
    const choices = adjacent(group)
    for (const id of group.ids.slice(1, outer)) {
      const slot = { id, choices }
      if (!reserve(taken, slot)) return
      slots.push(slot)
    }
  }
  for (const group of stacks) {
    if (group.ids.length <= outer) continue
    const cells = beyond(group, adjacent, width)
    for (const id of group.ids.slice(outer)) {
      let key
      do key = cells.next().value
      while (taken.has(key))
      if (key === undefined) return
      const slot = { id, key }
      taken.set(key, slot)
      slots.push(slot)
    }
  }
  return slots.map(({ id, key }) => ({ id, x: key % width, y: Math.floor(key / width) }))
}

const noRoom = 'Недостаточно свободных клеток рядом с группой'

export function checkLanding(index, landing) {
  const { x, y, actor, others } = landing
  requireThat(same(index.occupied.get(y * index.width + x), [...others, actor]),
    'MAP', 'Состав группы изменился во время шага')
  const plan = formation(index)
  if (!plan) throw new Refusal(landing.visiblyFull() ? 'OCCUPIED' : 'MAP', noRoom)
  return plan
}

// Одна пакетная запись координат. Обычная реакция NP Script на запись
// допустима, но она не может передвинуть опору или подменить расстановку.
export function disperse(world, map, index, receipts, plan, leaving) {
  const keep = leaving && index.stacks.filter(group => !group.ids.includes(leaving))
  const stacks = leaving ? index.stacks.filter(group => group.ids.includes(leaving)) : index.stacks
  plan ??= formation({ ...index, stacks })
  requireThat(plan, 'MAP', noRoom)
  const changes = []
  const expected = new Map(stacks.map(({ ids, x, y }) => [ids[0], { x, y }]))
  for (const { id, x, y } of plan) {
    expected.set(id, { x, y })
    changes.push({ id, field: map.x, value: x }, { id, field: map.y, value: y })
  }
  receipts.push(world.update(changes))
  const result = indexMap(world, map, keep)
  for (const [id, point] of expected)
    requireThat(same(result.positions.get(id), point), 'MAP', 'Правила изменили расстановку фигур')
  return result
}

// У прибытия ровно один предшественник. Отдельная метка в закрытом
// журнале отличает выбор товарища от шага на свободную клетку. Состав
// восстанавливается без повторного запуска действий и подготовки хода.
export function replayStacks(build, state, entry, from) {
  const { stackedOn, command, motion } = entry
  const groups = state.stacks ?? []
  if (!groups.length && stackedOn === undefined) return
  const { map } = build.scene
  const valid = ok => requireThat(ok, 'STATE', 'Состав группы расходится с журналом')
  if (stackedOn !== undefined) {
    const { actor, args, action } = command
    const input = build.ui?.actions?.[action]?.input
    valid(motion && from.flow === 'free' && !from.blockPieces && actor !== stackedOn &&
      [actor, stackedOn].every(id => state.roster.includes(id) && map.pieces.includes(id)))
    const { x, y } = motion.path.at(-1)
    valid(x === args[input.x] && y === args[input.y])
    let cell = groups.find(group => group.x === x && group.y === y)
    if (!cell) {
      cell = { x, y, ids: [stackedOn] }
      groups.push(cell)
    }
    valid(cell.ids.at(-1) === stackedOn && !cell.ids.includes(actor))
    valid(entry.user === GM || !cell.ids.some(id => state.hidden.includes(id)))
    cell.ids.push(actor)
  }

  // Уход возможен и через place, реакцию или пакетное рассредоточение.
  // Учитываем последнюю запись каждой оси, включая вычисляемые координаты.
  const xs = new Map(), ys = new Map()
  for (const receipt of entry.receipts) {
    valid(Array.isArray(receipt?.changes))
    for (const change of receipt.changes) {
      if (change?.field === map.x) xs.set(change.id, change.after)
      if (change?.field === map.y) ys.set(change.id, change.after)
    }
  }
  for (const group of groups) {
    group.ids = group.ids.filter(id => (!build.placed || build.placed.has(id)) &&
      (!xs.has(id) || xs.get(id) === group.x) && (!ys.has(id) || ys.get(id) === group.y))
  }
  const remaining = groups.filter(group => group.ids.length > 1)
  if (remaining.length) {
    const mode = build.modes.get(state.mode)
    valid(mode.flow === 'free' && !mode.blockPieces &&
      remaining.every(group => group.ids.every(id => state.roster.includes(id))))
    state.stacks = remaining.sort((a, b) => a.y - b.y || a.x - b.x)
  } else delete state.stacks
}
