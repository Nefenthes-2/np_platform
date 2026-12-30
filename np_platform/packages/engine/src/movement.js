import { isDeepStrictEqual } from 'node:util'
import { requireThat } from './protocol.js'
import { isHex } from '../grid.js'
import { sameBoardForStep } from './atlas.js'
import { afterStep } from './map.js'
import { scriptMap } from './layers.js'
import { stepEvents } from './zone-events.js'

// Узнаём только присваивания из двух параметров действия двум координатам.
// Проверяем дерево NP Script, чтобы имена, пробелы и запись в Maker не влияли.
function simpleStep(world, action, input, map) {
  const commands = world.lambda(action.do).tree
  return commands.length === 2 && ['x', 'y'].every(axis => commands.some(command =>
    command.set?.[0]?.var === 'self.' + map[axis] && command.set[1]?.var === input[axis]))
}

function refills(world, type, turnStart) {
  const fields = new Set()
  for (const trigger of Object.values(type.triggers)) {
    if (!turnStart || trigger.event !== turnStart || trigger.when || trigger.field) continue
    for (const command of world.lambda(trigger.do).tree) {
      const [target, value] = command.set ?? []
      if (!target?.var?.startsWith('self.')) continue
      const name = target.var.slice(5)
      const def = type.fields[name]
      if (def?.writable && !def.constant && def.paths.max &&
          isDeepStrictEqual(world.lambda(def.paths.max).tree, value)) fields.add(name)
    }
  }
  return fields
}

export function configureMovement(build, world, schema) {
  const result = new Map()
  const { map, turnStart } = build.scene
  if (map) {
    for (const id of build.atlas?.pieces ?? map.pieces) {
      const typeId = build.script.entities[id].type
      if (result.has(typeId)) continue
      const type = schema.types[typeId]
      const refresh = refills(world, type, turnStart)
      const byName = new Map()
      for (const [name, action] of Object.entries(type.actions)) {
        const input = build.ui?.actions?.[name]?.input
        if (input?.kind !== 'cell') continue
        const costs = Object.keys(action.cost).map(field => field.replace(/^self\./, ''))
        byName.set(name, { simple: simpleStep(world, action, input, map), refill: costs.filter(f => refresh.has(f)) })
      }
      result.set(typeId, byName)
    }
  }
  build.movement = result
}

function motion(build, id, action) {
  const type = build.script.entities[id].type
  return build.movement.get(type)?.get(action)
}

export function isMovement(build, mode, id, name, via) {
  if (!build.scene.map?.pieces.includes(id)) return false
  if (mode.movement) return mode.movement.includes(name)
  return !via && !!motion(build, id, name)?.simple
}

// При подсветке и подтверждении выполняем одну и ту же подготовку шага.
// Обработчики начала боевого хода никогда не запускаются неявно в Travel.
export function stepPreparation(build, state, actor, offer) {
  const mode = build.modes.get(state.mode)
  if (mode.flow !== 'free' || !offer.input?.movement || mode.stepStart === null) return
  if (mode.stepStart) return world =>
    world.emit(actor, mode.stepStart, null, scriptMap(build.scene.map, world, actor))
  if (mode.id !== 'Travel' || offer.via) return
  const fields = motion(build, actor, offer.name)?.refill
  if (!fields?.length) return
  return world => {
    const changes = []
    for (const field of fields) {
      const { max, value } = world.describe(actor, field)
      requireThat(Number.isFinite(max), 'RULE', 'Не задан лимит ресурса шага')
      if (value < max) changes.push({ id: actor, field, value: max })
    }
    if (changes.length) return world.update(changes)
  }
}

export const routeUnavailable = 'Маршрут недоступен. Проверьте путь и запас ресурсов.'

// Одиночная команда, прогноз и каждый участок маршрута используют одну
// последовательность. Событие получает уже оплаченную клетку. Оно не
// может исправить сорванный шаг или перенаправить фигуру мимо зоны.
export function runStep(build, world, prepared, actor, args, transit, routed = false) {
  const { offer, stepEnd } = prepared
  const { map } = build.scene
  const { input, name } = offer
  let { index } = prepared
  const context = scriptMap(map, world, actor)
  const receipts = [world.run(actor, name, args, context)]
  sameBoardForStep(build, world)
  const strict = routed || isHex(map) || stepEnd || map.layers?.motion
  function verifyPosition() {
    const position = index.positions.get(actor)
    requireThat(position && position.x === args[input.x] && position.y === args[input.y],
      routed ? 'ROUTE' : 'MAP', routed ? routeUnavailable : 'Правила изменили конечную клетку шага')
  }
  if (strict || transit || index.stacks) index = afterStep(world, map, index, receipts, transit)
  if (strict) verifyPosition()
  if (stepEnd) {
    const end = world.emit(actor, stepEnd, null, context)
    sameBoardForStep(build, world)
    index = afterStep(world, map, index, [end])
    verifyPosition()
    receipts.push(end)
  }
  if (map.layers?.motion) {
    stepEvents(build, world, actor, prepared.index.positions.get(actor), index.positions.get(actor), receipt => {
      sameBoardForStep(build, world)
      index = afterStep(world, map, index, [receipt])
      verifyPosition()
      receipts.push(receipt)
    })
  }
  return { index, receipts }
}
