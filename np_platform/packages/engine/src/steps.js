import { NPScriptError } from '../../../script.js'
import { Refusal, counter, record, requireThat } from './protocol.js'
import { GM, checkControl, fieldAllowed, offers } from './view.js'
import { argumentIds } from './actions.js'
import { freeCell, afterStep } from './map.js'
import { stepPreparation } from './movement.js'
import { targetKnown } from './fog.js'
import { sameBoardForStep } from './atlas.js'

const refusal = 'Проверьте цель, параметры и доступные ресурсы'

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
export function prepare(build, live, user, cmd, { isolated = false } = {}) {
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
  if (!start) return { offer, world: live.world, index: live.index, receipts: [] }
  // Продолжение маршрута уже работает на отдельной ветви. Следующая
  // клетка не требует ещё одной копии мира с теми же правилами.
  const world = isolated ? live.world : live.world.fork()
  const receipt = start(world)
  sameBoardForStep(build, world)
  const index = receipt ? afterStep(world, build.scene.map, live.index, receipt) : live.index
  const after = selected(build, { ...live, world }, user, cmd)
  const from = live.index.positions.get(actor), to = index.positions.get(actor)
  requireThat(after.input?.movement && from && to && from.x === to.x && from.y === to.y &&
    after.via?.source === offer.via?.source && after.via?.status === offer.via?.status, 'RULE', refusal)
  return { offer: after, world, index, receipts: receipt ? [receipt] : [] }
}

export function accepts(build, state, user, prepared, actor, args) {
  const { offer, world, index } = prepared
  const { input, name } = offer
  // В пачке вердикт относится к конкретной клетке. Если вернуть ошибку
  // на всю пачку лишь для закрытого ID, он будет отличим от неизвестного.
  requireThat(user === GM || !state.hidden.length ||
    !argumentIds(build.script.entities, args, offer).some(id => state.hidden.includes(id)), 'RULE', refusal)
  if (input?.kind === 'cell' && (!targetKnown(state.sight, input, args[input.x], args[input.y]) ||
      !available(index, input, args[input.x], args[input.y]))) {
    if (user === GM) throw new Refusal('CELL', 'Клетка недоступна')
    throw new Refusal('RULE', refusal)
  }
  const result = world.check(actor, name, args)
  if (!result.ok) {
    // Сохраняем LIMIT до выхода из перебора, чтобы не повторять
    // исчерпавший бюджет расчёт для каждой оставшейся клетки.
    if (result.code === 'LIMIT') throw new Refusal('LIMIT', result.reason)
    const error = user === GM ? new Refusal(result.code, result.reason) : new Refusal('RULE', refusal)
    // Внутренний признак для поиска пути. Гостю выходит лишь общий отказ.
    error.retryRoute = result.code === 'COST' || result.code === 'WHEN'
    throw error
  }
  // Текущая цена клетки в памяти могла измениться после наблюдения.
  // Возвращая её до движения, мы раскрыли бы изменения за туманом.
  if (state.sight && input?.movement && state.sight.rows[args[input.y]][args[input.x]] === '1') return []
  return user === GM ? result.costs : result.costs.filter(({ id, field }) =>
    !state.hidden.includes(id) && fieldAllowed(build, state, user, id, build.script.entities[id].type, field))
}

export function preview(build, live, user, cmd) {
  const prepared = prepare(build, live, user, cmd)
  const costs = accepts(build, live.state, user, prepared, cmd.actor, cmd.args ?? {})
  return { ...prepared, costs }
}

export const directions = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]]

export function argsFor(input, args, x, y) {
  return { ...args, [input.x]: x, [input.y]: y }
}

export function cells(build, live, user, cmd, test) {
  if (cmd.cells !== undefined) requireThat(Array.isArray(cmd.cells) && cmd.cells.length <= 128 &&
    cmd.cells.every(cell => record(cell) && Object.keys(cell).length === 2 && counter(cell.x) && counter(cell.y)),
  'CELLS', 'Укажите до 128 клеток с целыми координатами')
  const prepared = prepare(build, live, user, cmd)
  const origin = prepared.index.positions.get(cmd.actor)
  const requested = cmd.cells ?? directions.map(([dx, dy]) => ({ x: origin.x + dx, y: origin.y + dy }))
  const seen = new Set(), result = []
  for (const { x, y } of requested) {
    // Пачкой нельзя сканировать занятость ранее исследованных клеток.
    // Движение по памяти проверяется для одной выбранной цели или пути.
    if (live.state.sight && live.state.sight.rows[y]?.[x] !== '2') continue
    if (!available(prepared.index, prepared.offer.input, x, y)) continue
    const key = y * prepared.index.width + x
    if (seen.has(key)) continue
    seen.add(key)
    const args = argsFor(prepared.offer.input, cmd.args, x, y)
    try {
      const costs = accepts(build, live.state, user, prepared, cmd.actor, args)
      test?.(prepared, args)
      result.push({ x, y, costs })
    } catch (error) {
      if (error.code === 'LIMIT' || !(error instanceof Refusal || error instanceof NPScriptError)) throw error
    }
  }
  return { ok: true, cells: result, revision: live.state.revision }
}
