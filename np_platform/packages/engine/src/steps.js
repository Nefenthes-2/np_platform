import { NPScriptError } from '../../../script.js'
import { Refusal, counter, record, requireThat } from './protocol.js'
import { GM, checkControl, fieldAllowed, offers, visible } from './view.js'
import { argumentIds } from './actions.js'
import { resolveTargets } from './access.js'
import { shownCosts } from './costs.js'
import { prepareModifier, ruleArgs } from './modifiers.js'
import { freeCell, afterStep, directionsFor } from './map.js'
import { isHex, hexDistance } from '../grid.js'
import { visiblyFull } from './stacks.js'
import { stepPreparation } from './movement.js'
import { targetKnown } from './fog.js'
import { sameBoardForStep } from './atlas.js'
import { scriptMap } from './layers.js'

const refusal = 'Проверьте цель, параметры и доступные ресурсы'

// Ищем препятствие только в текущем представлении адресата. Позиция из
// памяти или закрытая координата не дают права на отдельный код отказа.
export function knownPieces(build, live, user) {
  const { index, state } = live
  const map = build.scene.map
  const known = new Map()
  for (const [key, pieces] of index.occupied) {
    const seen = pieces.filter(id => {
      if (state.anonymous?.has(id)) return true
      const type = build.script.entities[id].type
      return visible(state, user, id) && [map.x, map.y].every(field => fieldAllowed(build, state, user, id, type, field))
    })
    if (seen.length) known.set(key, seen)
  }
  return known
}

export const occupied = () => new Refusal('OCCUPIED', 'Клетка на пути занята. Выберите другую клетку.')

function sameGroup(ids, other) {
  return ids.length === other?.length && ids.every((id, i) => id === other[i])
}

// Промежуточный проход сохраняет старые права. Для остановки нужны
// все видимые участники отряда и явный выбор этой клетки до подготовки.
export function passAt(known, index, actor, x, y) {
  const key = y * index.width + x
  const others = known?.get(key)
  if (others && !others.includes(actor) && sameGroup(others, index.occupied.get(key)))
    return { actor, others, x, y }
}

export function landingAt(build, live, user, prepared, actor, x, y, known) {
  const { index, state } = live
  if (!prepared.offer.input?.movement || state.turns.mode !== 'free' ||
      !counter(x) || !counter(y) || x >= index.width || !index.occupied.has(y * index.width + x)) return
  known ??= knownPieces(build, live, user)
  const seen = known.get(y * index.width + x)
  if (!seen?.some(id => id !== actor)) return
  if (!prepared.offer.input.stackable || !seen.every(id => state.roster.includes(id))) throw occupied()
  requireThat(passAt(known, index, actor, x, y), 'RULE', refusal)
  const landing = passAt(known, prepared.index, actor, x, y)
  if (!landing) throw occupied()
  // Оптимистичный расчёт по открытой части карты нужен только при отказе.
  landing.visiblyFull = () => user === GM || visiblyFull(live, known, landing)
  return landing
}

export function guardOccupied(build, live, user, actor, path, previously) {
  const { index, state } = live
  if (!index || state.turns.mode !== 'free') return
  let known
  for (const { x, y } of path) {
    if (!counter(x) || !counter(y) || x >= index.width || y >= index.tiles.length) continue
    const key = y * index.width + x
    if (!index.occupied.has(key)) continue
    known ??= knownPieces(build, live, user)
    const prior = previously?.get(key)
    if (known.get(key)?.some(id => id !== actor && !prior?.includes(id))) throw occupied()
  }
}

// Выбор клетки также нужен заклинаниям. Проверка занятости относится
// только к движению. Правила сами определяют допустимую цель эффекта.
function available(index, input, x, y) {
  if (input.movement) return freeCell(index, x, y)
  return index && counter(x) && counter(y) && x < index.width && y < index.tiles.length
}

function selected(build, live, user, cmd) {
  const { world, state } = live
  const { actor, action } = cmd
  checkControl(build, state, user, cmd)
  const offer = offers(build, state, world, user, actor).find(row => row.name === action)
  requireThat(offer, 'ACTION', 'Действие недоступно')
  return offer
}

// В Travel подготовка может вызвать событие из проекта. Весь её результат
// остаётся на копии. Для всех клеток одной подсказки достаточно одной копии.
export function prepare(build, live, user, cmd, { isolated = false, initialTiles = live.index?.tiles } = {}) {
  const offer = selected(build, live, user, cmd)
  const { actor, kind } = cmd
  if (kind === 'cells' || kind === 'route') {
    requireThat(offer.input?.kind === 'cell' && live.index &&
      (kind !== 'route' || offer.input.movement), 'ACTION', 'Действие не подходит для такого запроса')
    if (offer.input.movement || !cmd.cells) {
      const type = build.script.entities[actor].type
      requireThat(live.index.positions.has(actor) && ['x', 'y'].every(axis =>
        fieldAllowed(build, live.state, user, actor, type, build.scene.map[axis])), 'ACTION', 'Позиция недоступна')
    }
  }
  const start = stepPreparation(build, live.state, actor, offer)
  const stepEnd = offer.input?.movement && build.modes.get(live.state.mode).stepEnd
  const base = { stepEnd, schema: live.schema, fields: live.fields, initialTiles }
  // Нельзя переносить кэш чтения полей через событие подготовки или границу шага.
  if (!start) return { ...base, offer, world: live.world, index: live.index, receipts: [],
    audience: isolated || !live.state.read ? undefined : live.state }
  // Продолжение маршрута уже работает на отдельной ветви. Следующая
  // клетка не требует ещё одной копии мира с теми же правилами.
  const world = isolated ? live.world : live.world.fork()
  const receipt = start(world)
  sameBoardForStep(build, world)
  const index = receipt ? afterStep(world, build.scene.map, live.index, [receipt]) : live.index
  const after = selected(build, { ...live, world }, user, cmd)
  const from = live.index.positions.get(actor), to = index.positions.get(actor)
  requireThat(after.input?.movement && from && to && from.x === to.x && from.y === to.y &&
    after.via?.source === offer.via?.source && after.via?.status === offer.via?.status, 'RULE', refusal)
  return { ...base, offer: after, world, index, receipts: receipt ? [receipt] : [] }
}

export function accepts(build, state, user, prepared, actor, args, { charges, transit } = {}) {
  const { offer, world, index } = prepared
  const { input, name } = offer
  // В пачке вердикт относится к конкретной клетке. Если вернуть ошибку
  // на всю пачку лишь для закрытого ID, он будет отличим от неизвестного.
  requireThat(user === GM || !state.hidden.length ||
    !argumentIds(build.script.entities, args, offer).some(id => state.hidden.includes(id)), 'RULE', refusal)
  args = resolveTargets(state, prepared.schema, offer, args)
  if (input?.kind === 'cell' && (!targetKnown(state.sight, input, args[input.x], args[input.y]) ||
      (!transit && !available(index, input, args[input.x], args[input.y])))) {
    if (user === GM) throw new Refusal('CELL', 'Клетка недоступна')
    throw new Refusal('RULE', refusal)
  }
  const bound = ruleArgs(prepared.point, args)
  const result = world.check(actor, name, bound, scriptMap(build.scene.map, world, actor))
  if (!result.ok) {
    // Сохраняем LIMIT до выхода из перебора, чтобы не повторять
    // исчерпавший бюджет расчёт для каждой оставшейся клетки.
    if (result.code === 'LIMIT') throw new Refusal('LIMIT', result.reason)
    const error = user === GM ? new Refusal(result.code, result.reason) : new Refusal('RULE', refusal)
    // Внутренний признак для поиска пути. Гостю выходит лишь общий отказ.
    error.retryRoute = result.code === 'COST' || result.code === 'WHEN'
    error.condition = result.code === 'WHEN'
    throw error
  }
  // Полная цена остаётся внутри повторной проверки, в том числе за туманом.
  charges?.push(result.costs)
  // Текущая цена клетки в памяти могла измениться после наблюдения.
  // Возвращая её до движения, мы раскрыли бы изменения за туманом.
  if (state.sight && input?.movement && state.sight.rows[args[input.y]][args[input.x]] === '1') return { args, costs: [] }
  if (user === GM) return { args, costs: result.costs }
  const prices = result.costs.filter(({ id, field }) =>
    !state.hidden.includes(id) && fieldAllowed(build, state, user, id, build.script.entities[id].type, field))
  const costs = shownCosts(build, state, user, prepared, actor, bound, prices)
  return prices.length === costs.length ? { args, costs } : { args, costs, prices }
}

function target(build, live, user, prepared, actor, args, charges, known) {
  const { input } = prepared.offer
  if (input?.movement && isHex(prepared.index)) {
    const from = prepared.index.positions.get(actor)
    const x = args[input.x], y = args[input.y]
    requireThat(from && counter(x) && counter(y) && hexDistance(from, { x, y }) === 1,
      user === GM ? 'CELL' : 'RULE', user === GM ? 'Выберите соседний гекс' : refusal)
  }
  const landing = input?.movement &&
    landingAt(build, live, user, prepared, actor, args[input.x], args[input.y], known)
  const checked = accepts(build, live.state, user, prepared, actor, args, { charges, transit: landing })
  return { ...prepared, args: checked.args, costs: checked.costs, landing }
}

export function preview(build, live, user, cmd, charges) {
  const prepared = prepare(build, live, user, cmd)
  if (build.modifierPoints) {
    prepared.point = prepareModifier(build, live, user, cmd)
    // Подбор имени служебного аргумента должен давать тот же отказ, что
    // неизвестный параметр. Ведущий получит точное пояснение.
    if (prepared.point) requireThat(!prepared.offer.via && !Object.hasOwn(cmd.args ?? {}, prepared.point.param),
      user === GM ? 'MODIFIER' : 'RULE', user === GM ? 'Значение проверки задаёт ведущий' : refusal)
  }
  return target(build, live, user, prepared, cmd.actor, cmd.args ?? {}, charges)
}

export function argsFor(input, args, x, y) {
  return { ...args, [input.x]: x, [input.y]: y }
}

export function cells(build, live, user, cmd, test) {
  if (cmd.cells !== undefined) requireThat(Array.isArray(cmd.cells) && cmd.cells.length <= 128 &&
    cmd.cells.every(cell => record(cell) && Object.keys(cell).length === 2 && counter(cell.x) && counter(cell.y)),
  'CELLS', 'Укажите до 128 клеток с целыми координатами')
  const prepared = prepare(build, live, user, cmd)
  const origin = prepared.index.positions.get(cmd.actor)
  const requested = cmd.cells ?? directionsFor(prepared.index, origin.y)
    .map(([dx, dy]) => ({ x: origin.x + dx, y: origin.y + dy }))
  const seen = new Set(), result = []
  let known
  for (const { x, y } of requested) {
    // Пачкой нельзя сканировать занятость ранее исследованных клеток.
    // Движение по памяти проверяется для одной выбранной цели или пути.
    if (live.state.sight && live.state.sight.rows[y]?.[x] !== '2') continue
    if (x < 0 || y < 0 || x >= prepared.index.width || y >= prepared.index.tiles.length) continue
    const key = y * prepared.index.width + x
    if (seen.has(key)) continue
    seen.add(key)
    const args = argsFor(prepared.offer.input, cmd.args, x, y)
    try {
      if (prepared.offer.input.movement && live.index.occupied.has(key)) known ??= knownPieces(build, live, user)
      const step = target(build, live, user, prepared, cmd.actor, args, undefined, known)
      test?.(step, args)
      result.push({ x, y, costs: step.costs })
    } catch (error) {
      if (error.code === 'LIMIT' || !(error instanceof Refusal || error instanceof NPScriptError)) throw error
    }
  }
  return { ok: true, cells: result, revision: live.state.revision }
}
