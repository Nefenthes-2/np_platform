import { isDeepStrictEqual as same } from 'node:util'
import { requireThat } from './protocol.js'
import { boardFor, boardKey } from './atlas.js'
import { absent } from './map.js'
import { layersAt, scriptMap } from './layers.js'
import { startTurn } from './turns.js'

function valueOf(layer) {
  return { zone: layer.id, label: layer.label, properties: layer.logic.properties ?? {} }
}

function fire(build, world, actor, layer, phase, emit) {
  const name = layer.logic?.events?.[phase]
  if (!name) return
  const receipt = world.emit(actor, name, valueOf(layer), scriptMap(build.scene.map, world, actor))
  // Отметка и исходный payload остаются только в закрытой квитанции.
  receipt.zoneEvent = { phase, board: build.board?.id ?? build.scene.id }
  emit(receipt)
}

export function boundaryEvents(build, world, actor, point, phase, receipts) {
  for (const layer of layersAt(build.scene.map, point.x, point.y))
    fire(build, world, actor, layer, phase, receipt => receipts.push(receipt))
}

// Одиночное действие может переместить фигуру через несколько квадратов.
// Геометрия линии определяет только пересечение границ. Ни действие,
// ни расход и stay на промежуточных клетках не повторяем. В пути route
// эта функция вызывается для каждого из реально выполненных шагов.
export function stepEvents(build, world, actor, from, to, emit) {
  const { map } = build.scene
  if (!map.layers?.motion) return
  const dx = to.x - from.x, dy = to.y - from.y
  const count = Math.max(Math.abs(dx), Math.abs(dy))
  let before = layersAt(map, from.x, from.y)
  for (let i = 1; i <= count; i++) {
    const x = Math.round(from.x + dx * i / count)
    const y = Math.round(from.y + dy * i / count)
    const after = layersAt(map, x, y)
    if (before === after) continue
    const oldSet = new Set(before), newSet = new Set(after)
    for (const layer of before) {
      if (!newSet.has(layer)) fire(build, world, actor, layer, 'leave', emit)
    }
    for (const layer of after) {
      if (!oldSet.has(layer)) fire(build, world, actor, layer, 'enter', emit)
    }
    before = after
  }
  for (const layer of before) fire(build, world, actor, layer, 'stay', emit)
}

function active(build, world) {
  return build.atlas ? boardFor(build, boardKey(build, world)) : build
}

// Штатное начало хода может изменить координаты или активную доску.
// Проверяем принадлежность уже там. При загрузке событий не вызываем.
export function turnEvents(build, world, turns, event) {
  const actor = turns.current
  if (actor === null) return []
  const receipts = []
  if (event) {
    const map = active(build, world).scene.map
    receipts.push(startTurn(world, turns, event, scriptMap(map, world, actor)))
  }
  const area = active(build, world)
  const { map } = area.scene
  if (map?.layers?.turn && map.pieces.includes(actor) && !absent(map, world, actor)) {
    const point = { x: world.get(actor, map.x), y: world.get(actor, map.y) }
    boundaryEvents(area, world, actor, point, 'turn', receipts)
  }
  return receipts
}

export function validateZoneEvents(build, entry) {
  for (const receipt of entry.receipts) {
    if (receipt?.zoneEvent === undefined) continue
    const { phase, board } = receipt.zoneEvent ?? {}
    const area = build.atlas ? build.atlas.areas.get(board) : board === build.scene.id && build
    const event = receipt.events?.[0]
    const layer = area?.scene?.map?.layers?.zones.get(event?.value?.zone)
    const allowed = phase === 'turn'
      ? ['action', 'route', 'mode', 'endTurn', 'endTeam', 'skip', 'remove'].includes(entry.kind)
      : (entry.motion && ['enter', 'leave', 'stay'].includes(phase) && entry.command.actor === event?.id) ||
        (entry.kind === 'portal' && entry.command.accept && ['enter', 'leave'].includes(phase))
    requireThat(allowed && layer && area.scene.map.pieces.includes(event.id) &&
      layer.logic?.events?.[phase] === event.name && same(valueOf(layer), event.value),
    'STATE', 'Событие зоны расходится с журналом')
  }
}
