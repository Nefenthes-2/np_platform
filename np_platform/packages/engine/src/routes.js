import { requireThat, counter, Refusal, routeStepLimit } from './protocol.js'
import { GM } from './view.js'
import { accepts, argsFor, knownPieces, landingAt, occupied, passAt, prepare } from './steps.js'
import { directions, directionsFor } from './map.js'
import { isHex, hexDistance } from '../grid.js'
import { zoneAt } from './modes.js'
import { entering } from './portals.js'
import { beginTrail, recordStep } from './fog.js'
import { runStep, routeUnavailable as unavailable } from './movement.js'

const maxVisited = 4096

function pathTo(plan, blocked, origin, goal, diagonal, avoid, budget, pass, visibleOnly = false) {
  const { tiles, width, minCost, rows } = plan
  const key = (x, y) => y * width + x
  const queue = []
  const best = new Map()
  // При равной цене на оси сохраняем направление стрелки, даже если на
  // прямой стоит напарник. Среди прочих путей предпочитаем меньше встреч.
  const hex = isHex(plan)
  const vertical = !hex && pass && origin.x === goal.x
  const horizontal = pass && origin.y === goal.y
  const prefer = (a, b) => a.detour - b.detour || a.meetings - b.meetings
  const compare = (a, b) => a.score - b.score || prefer(a, b) ||
    a.left - b.left || a.remaining - b.remaining || a.key - b.key
  const squareSteps = diagonal ? directions : directions.slice(0, 4)
  function push(x, y, cost, parent) {
    const id = key(x, y)
    const prior = best.get(id)
    if (prior && prior.cost < cost) return
    const detour = parent?.detour || ((vertical && x !== goal.x) || (horizontal && y !== goal.y) ? 1 : 0)
    const meetings = (parent?.meetings ?? 0) + (parent && pass?.has(id) ? 1 : 0)
    const dx = Math.abs(x - goal.x), dy = Math.abs(y - goal.y)
    const left = hex ? hexDistance({ x, y }, goal) : diagonal ? Math.max(dx, dy) : dx + dy
    const node = { x, y, key: id, cost, parent, left, meetings, detour,
      remaining: dx + dy, score: cost + minCost * left }
    if (prior?.cost === cost && prefer(prior, node) <= 0) return
    best.set(id, node)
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
    if (best.get(node.key) !== node) continue
    if (node.left === 0) {
      const path = []
      for (let step = node; step.parent; step = step.parent) {
        requireThat(path.length < routeStepLimit, 'ROUTE_LIMIT', 'Выберите более короткий маршрут')
        path.push({ x: step.x, y: step.y })
      }
      return path.reverse()
    }
    for (const [dx, dy] of hex ? directionsFor(plan, node.y) : squareSteps) {
      const x = node.x + dx, y = node.y + dy
      const cost = tiles[y]?.[x]
      if (visibleOnly && rows[y]?.[x] !== '2') continue
      const id = key(x, y)
      if (cost > 0 && !blocked.has(id) && !avoid.has(node.key + '>' + id))
        push(x, y, node.cost + cost, node)
    }
  }
  if (queue.length) throw new Refusal('ROUTE_LIMIT', 'Выберите более близкую клетку')
  if (diagonal === undefined) return pathTo(plan, blocked, origin, goal, true, avoid, budget, pass, visibleOnly)
  throw new Refusal('ROUTE', unavailable)
}

// Выбор между обзором и памятью делаем только по карте игрока, до проб
// NP Script. Ответ правила или занятость за туманом не выбирают обход.
function knownPath(plan, blocked, origin, goal, diagonal, avoid, budget, pass) {
  const search = (allowDiagonal, visibleOnly) =>
    pathTo(plan, blocked, origin, goal, allowDiagonal, avoid, budget, pass, visibleOnly)
  const path = search(diagonal)
  if (!plan.rows) return path
  const firstMemory = path.findIndex(({ x, y }) => plan.rows[y][x] === '1')
  if (firstMemory < 0) return path

  // Сохраняем найденный план, если более безопасный вариант не помещается
  // в общий бюджет поиска или доступен только через запомненные клетки.
  function alternative(allowDiagonal, visibleOnly = false) {
    if (budget.visited >= maxVisited) return
    try {
      return search(allowDiagonal, visibleOnly)
    } catch (error) {
      if (!(error instanceof Refusal) || !['ROUTE', 'ROUTE_LIMIT'].includes(error.code)) throw error
    }
  }
  if (plan.rows[goal.y][goal.x] === '2') {
    const visible = alternative(diagonal === true, true)
    if (visible) return visible
  }
  // Если первый диагональный шаг можно проверить лишь за туманом,
  // выбираем путь по осям, когда карта это позволяет.
  if (!diagonal) return path
  const firstDiagonal = path.findIndex(({ x, y }, i) => {
    const from = path[i - 1] ?? origin
    return x !== from.x && y !== from.y
  })
  return firstDiagonal >= firstMemory ? alternative(false) ?? path : path
}

function knownDiagonals(plan, origin, blocked) {
  // Выбор графа зависит только от известных клеток. Проба when на соседней
  // клетке вне пути могла бы выдать скрытую фигуру даже через правило автора.
  let remembered = false
  for (const [dx, dy] of directions.slice(4)) {
    const x = origin.x + dx, y = origin.y + dy
    if (!(plan.tiles[y]?.[x] > 0) || blocked.has(y * plan.width + x)) continue
    if (plan.rows?.[y][x] === '1') remembered = true
    else return true
  }
  // Если диагональ известна только по памяти, сначала ищем путь по осям.
  // При отсутствии такого связного пути можно попробовать диагональный.
  return remembered ? undefined : false
}

function mergeCosts(total, costs, shown) {
  for (const item of costs) {
    const { id, field, amount } = item
    const key = JSON.stringify([id, field])
    const line = total.get(key) ?? { id, field, amount: 0 }
    line.amount += amount
    requireThat(Number.isFinite(line.amount), 'ROUTE', unavailable)
    // Суммируем как обычно, но одна закрытая часть скрывает весь итог ресурса.
    if (shown && !shown.has(item)) line.hidden = true
    total.set(key, line)
  }
}

// Выполняем маршрут на отдельной ветви. Для check она просто отбрасывается,
// для dispatch становится кандидатом на публикацию вместе с одной записью.
export function route(build, live, user, cmd, { remember = false, charges } = {}) {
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
  // Поиск не использует скрытые препятствия. Изгиб пути выдал бы их положение.
  const known = knownPieces(build, live, user)
  if (known.has(goal.y * index.width + goal.x)) {
    if (live.state.turns.mode !== 'free') throw new Refusal('ROUTE', unavailable)
    landingAt(build, live, user, first, actor, goal.x, goal.y, known)
  }
  const pass = offer.input.passThrough ? known : null
  const blocked = pass ? new Set() : known
  let diagonal = !isHex(plan) && knownDiagonals(plan, origin, blocked)
  // Цена из формулы NP Script может отличаться от цены настила. При отказе
  // исключаем из плана дорогое ребро и проверяем обход на новой ветви.
  const avoid = new Set(), budget = { visited: 0, steps: 0 }
  let original, start = first
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const planned = knownPath(plan, blocked, origin, goal, diagonal, avoid, budget, pass)
      start ??= prepare(build, live, user, cmd)
      if (charges) charges.length = 0
      return traverse(build, live, user, cmd, start, planned, budget, { remember, charges, pass })
    } catch (error) {
      // Пока не исполнена первая клетка, подготовка шага остаётся
      // действительной. Не повторяем её событие или бросок при смене плана.
      if (!error.atOrigin) start = null
      // Если само правило запрещает диагональный шаг на выбранном пути,
      // следующий план строим по осям. Занятость такого повода не даёт.
      if (diagonal && error.diagonal) {
        diagonal = false
        continue
      }
      if (!error.retryRoute || !error.edge) throw original ?? error
      original ??= error
      avoid.add(error.edge)
    }
  }
  throw original
}

function traverse(build, live, user, cmd, first, planned, budget, { remember, charges, pass }) {
  const trail = remember ? beginTrail(live.fog) : undefined
  const { actor, args } = cmd
  const { offer, index } = first
  const origin = index.positions.get(actor)
  const path = [], receipts = [], totals = new Map()
  let world = first.world
  let current = { ...first }, previous = origin
  let expensive = null, excess = 0, zone, portals, landing
  let throughMemory = false, resolved
  for (const cell of planned) {
    if (live.state.sight?.rows[cell.y][cell.x] === '1') throughMemory = true
    requireThat(++budget.steps <= routeStepLimit * 2, 'ROUTE_LIMIT', 'Выберите более короткий маршрут')
    let step = argsFor(offer.input, args, cell.x, cell.y)
    if (path.length) {
      current = prepare(build, { ...live, world, index: current.index }, user,
        { ...cmd, args: step }, { isolated: true, initialTiles: first.initialTiles })
      requireThat(current.offer.via?.source === offer.via?.source &&
        current.offer.via?.status === offer.via?.status, 'ROUTE', unavailable)
    }
    const edge = (previous.y * index.width + previous.x) + '>' + (cell.y * index.width + cell.x)
    const final = cell === planned.at(-1)
    let costs, shown, transit
    try {
      if (final) {
        landing = landingAt(build, live, user, current, actor, cell.x, cell.y, pass)
        transit = landing
      } else if (passAt(pass, live.index, actor, cell.x, cell.y)) {
        transit = passAt(pass, current.index, actor, cell.x, cell.y)
      }
      const checked = accepts(build, live.state, user, current, actor, step, { charges, transit })
      // Доступность числовой подсказки не меняет подбор обхода.
      costs = checked.prices ?? checked.costs
      if (checked.prices) shown = new Set(checked.costs)
      if (checked.args !== step) {
        step = checked.args
        resolved ??= argsFor(offer.input, step, args[offer.input.x], args[offer.input.y])
      }
    } catch (error) {
      if (throughMemory && error instanceof Refusal && error.code !== 'LIMIT') throw new Refusal('ROUTE', unavailable)
      if (error.condition) {
        if (transit) error.blockedStep = cell
        else if (!isHex(index) && previous.x !== cell.x && previous.y !== cell.y) error.diagonal = true
      }
      if (error.retryRoute) {
        error.atOrigin = !path.length
        error.edge = expensive ?? edge
      }
      throw error
    }
    const terrain = live.state.sight ?? index
    const extra = costs.reduce((sum, item) => sum + item.amount, 0) - terrain.tiles[cell.y][cell.x]
    if (extra > excess) {
      excess = extra
      expensive = edge
    }
    mergeCosts(totals, costs, shown)
    if (world === live.world) world = live.world.fork()
    const executed = runStep(build, world, current, actor, step, transit, true)
    receipts.push(...current.receipts, ...executed.receipts)
    current.index = executed.index
    recordStep(trail, build, live, world, current.index)
    path.push(cell)
    zone = zoneAt(build, live.state, user === GM, previous, cell, world)
    if (zone === undefined && build.network) portals = entering(build, live.state, world, actor, previous, cell)
    if (zone !== undefined || portals) {
      // Зона не превращает проход через соседа в намеренную остановку.
      if (!final && current.index.occupied.get(cell.y * index.width + cell.x)?.length > 1) throw occupied()
      break
    }
    previous = cell
  }
  // Не показываем частичную сумму как цену всего маршрута.
  const costs = throughMemory ? [] : [...totals.values()].filter(item => !item.hidden)
  return { world, offer, receipts, path, args: resolved, costs,
    zone, portals, trail, index: current.index, landing, stepEnd: first.stepEnd }
}
