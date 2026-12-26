import { requireThat, counter, Refusal, routeStepLimit } from './protocol.js'
import { GM, fieldAllowed, visible } from './view.js'
import { accepts, argsFor, directions, prepare } from './steps.js'
import { afterStep } from './map.js'
import { zoneAt } from './modes.js'
import { beginTrail, recordStep } from './fog.js'
import { sameBoardForStep } from './atlas.js'

const maxVisited = 4096
const unavailable = 'Маршрут недоступен. Проверьте путь и запас ресурсов.'

// A* рассматривает только известные адресату препятствия. В противном случае
// изгиб маршрута мог бы выдать позицию скрытой фигуры. Каждый реальный шаг
// проверяется по полному состоянию ниже.
function knownObstacles(build, live, user, index) {
  const blocked = new Set()
  for (const [id, point] of index.positions) {
    const type = build.script.entities[id].type
    if (visible(live.state, user, id) && ['x', 'y'].every(axis =>
      fieldAllowed(build, live.state, user, id, type, build.scene.map[axis])))
      blocked.add(point.y * index.width + point.x)
  }
  return blocked
}

function pathTo({ tiles, width, minCost }, blocked, origin, goal, diagonal, avoid, budget) {
  const key = (x, y) => y * width + x
  const queue = []
  const best = new Map()
  const compare = (a, b) => a.score - b.score || a.left - b.left || a.key - b.key
  const neighbors = diagonal ? directions : directions.slice(0, 4)
  function push(x, y, cost, parent) {
    const id = key(x, y)
    if ((best.get(id) ?? Infinity) <= cost) return
    best.set(id, cost)
    const dx = Math.abs(x - goal.x), dy = Math.abs(y - goal.y)
    const left = diagonal ? Math.max(dx, dy) : dx + dy
    const node = { x, y, key: id, cost, parent, left, score: cost + minCost * left }
    let i = queue.length
    while (i > 0) {
      const up = (i - 1) >> 1
      if (compare(queue[up], node) <= 0) break
      queue[i] = queue[up]
      i = up
    }
    queue[i] = node
  }
  function pop() {
    const top = queue[0], last = queue.pop()
    if (queue.length) {
      let i = 0
      while (i * 2 + 1 < queue.length) {
        let c = i * 2 + 1
        if (c + 1 < queue.length && compare(queue[c + 1], queue[c]) < 0) c++
        if (compare(queue[c], last) >= 0) break
        queue[i] = queue[c]
        i = c
      }
      queue[i] = last
    }
    return top
  }
  push(origin.x, origin.y, 0, null)
  while (queue.length && budget.visited++ < maxVisited) {
    const node = pop()
    if (best.get(node.key) !== node.cost) continue
    if (node.left === 0) {
      const path = []
      for (let step = node; step.parent; step = step.parent) {
        requireThat(path.length < routeStepLimit, 'ROUTE_LIMIT', 'Выберите более короткий маршрут')
        path.push({ x: step.x, y: step.y })
      }
      return path.reverse()
    }
    for (const [dx, dy] of neighbors) {
      const x = node.x + dx, y = node.y + dy
      const cost = tiles[y]?.[x]
      const id = key(x, y)
      if (cost > 0 && !blocked.has(id) && !avoid.has(node.key + '>' + id))
        push(x, y, node.cost + cost, node)
    }
  }
  if (queue.length) throw new Refusal('ROUTE_LIMIT', 'Выберите более близкую клетку')
  if (diagonal === undefined) return pathTo({ tiles, width, minCost }, blocked, origin, goal, true, avoid, budget)
  throw new Refusal('ROUTE', unavailable)
}

function canMoveDiagonally(build, live, user, first, cmd, origin) {
  const { sight } = live.state
  let remembered = false
  for (const [dx, dy] of directions.slice(4)) {
    const x = origin.x + dx, y = origin.y + dy
    // Занятость соседней клетки за туманом не должна менять форму пути,
    // который через неё вообще не проходит.
    if (sight && sight.rows[y]?.[x] !== '2') {
      if (sight.tiles[y]?.[x] > 0) remembered = true
      continue
    }
    const args = argsFor(first.offer.input, cmd.args, x, y)
    try {
      accepts(build, live.state, user, first, cmd.actor, args)
      return true
    } catch (error) {
      if (!(error instanceof Refusal) || error.code === 'LIMIT') throw error
    }
  }
  // Если диагональ известна только по памяти, сначала ищем путь по осям.
  // При отсутствии такого связного пути можно попробовать диагональный.
  return remembered ? undefined : false
}

function mergeCosts(total, costs) {
  for (const { id, field, amount } of costs) {
    const key = JSON.stringify([id, field])
    const sum = (total.get(key)?.amount ?? 0) + amount
    requireThat(Number.isFinite(sum), 'ROUTE', unavailable)
    total.set(key, { id, field, amount: sum })
  }
}

// Выполняем маршрут на отдельной ветви. Для check она просто отбрасывается,
// для dispatch становится кандидатом на публикацию вместе с одной записью.
export function route(build, live, user, cmd, { remember = false } = {}) {
  const first = prepare(build, live, user, cmd)
  const { actor, args } = cmd
  const { offer, index } = first
  const origin = index.positions.get(actor)
  const goal = { x: args[offer.input.x], y: args[offer.input.y] }
  // Планирование не расширяет карту по мере пробных шагов. Даже оценка
  // минимальной цены берётся только из известных на старте клеток.
  const plan = live.state.sight ?? index
  requireThat(counter(goal.x) && counter(goal.y) && plan.tiles[goal.y]?.[goal.x] > 0 &&
    (origin.x !== goal.x || origin.y !== goal.y), 'ROUTE', unavailable)
  const blocked = knownObstacles(build, live, user, live.state.sight ? live.index : index)
  requireThat(!blocked.has(goal.y * index.width + goal.x), 'ROUTE', unavailable)
  const diagonal = canMoveDiagonally(build, live, user, first, cmd, origin)
  // Цена из формулы NP Script может отличаться от цены настила. При отказе
  // исключаем из плана дорогое ребро и проверяем обход на новой ветви.
  const avoid = new Set(), budget = { visited: 0, steps: 0 }
  let original
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const planned = pathTo(plan, blocked, origin, goal, diagonal, avoid, budget)
      const start = attempt ? prepare(build, live, user, cmd) : first
      return traverse(build, live, user, cmd, start, planned, budget, remember)
    } catch (error) {
      if (!error.retryRoute || !error.edge) throw original ?? error
      original ??= error
      avoid.add(error.edge)
    }
  }
  throw original
}

function traverse(build, live, user, cmd, first, planned, budget, remember) {
  const trail = remember ? beginTrail(live.fog) : undefined
  const { actor, args, action } = cmd
  const { offer, index } = first
  const origin = index.positions.get(actor)
  const path = [], receipts = [], totals = new Map()
  const world = first.world === live.world ? live.world.fork() : first.world
  let current = { ...first, world }, previous = origin
  let expensive = null, excess = 0, zone
  let throughMemory = false
  for (const cell of planned) {
    if (live.state.sight?.rows[cell.y][cell.x] === '1') throughMemory = true
    requireThat(++budget.steps <= routeStepLimit * 2, 'ROUTE_LIMIT', 'Выберите более короткий маршрут')
    const step = argsFor(offer.input, args, cell.x, cell.y)
    if (path.length) {
      current = prepare(build, { ...live, world, index: current.index }, user, { ...cmd, args: step }, { isolated: true })
      requireThat(current.offer.via?.source === offer.via?.source &&
        current.offer.via?.status === offer.via?.status, 'ROUTE', unavailable)
    }
    const edge = (previous.y * index.width + previous.x) + '>' + (cell.y * index.width + cell.x)
    let costs
    try {
      costs = accepts(build, live.state, user, current, actor, step)
    } catch (error) {
      if (throughMemory && error instanceof Refusal && error.code !== 'LIMIT') throw new Refusal('ROUTE', unavailable)
      if (error.retryRoute) error.edge = expensive ?? edge
      throw error
    }
    const terrain = live.state.sight ?? index
    const extra = costs.reduce((sum, item) => sum + item.amount, 0) - terrain.tiles[cell.y][cell.x]
    if (extra > excess) {
      excess = extra
      expensive = edge
    }
    mergeCosts(totals, costs)
    const receipt = world.run(actor, action, step)
    sameBoardForStep(build, world)
    receipts.push(...current.receipts, receipt)
    current.index = afterStep(world, build.scene.map, current.index, receipt)
    const actual = current.index.positions.get(actor)
    requireThat(actual?.x === cell.x && actual.y === cell.y, 'ROUTE', unavailable)
    recordStep(trail, build, live, world, current.index)
    path.push(cell)
    zone = zoneAt(build, live.state, user === GM, previous, cell, world)
    if (zone !== undefined) break
    previous = cell
  }
  // Не показываем частичную сумму как цену всего маршрута.
  return { world, offer, receipts, path, costs: throughMemory ? [] : [...totals.values()], zone, trail }
}
