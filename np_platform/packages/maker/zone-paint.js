// The old single-mode brush owns only {mode, cells, participants?}. Authored
// layers are independent. In particular a visible floor may cover a wall.
import { isLayer, isPortalZone, layerIssue } from '../shared/zone-layers.js'
import { check, copy, list, own, record } from './model.js'

export const layerPresets = [
  { id: 'trap', label: 'Ловушка', logic: { events: { enter: 'trap' } } },
  { id: 'floor', label: 'Покрытие', visual: { color: '#b79363', opacity: 0.6 } },
  { id: 'marsh', label: 'Болото', visual: { color: '#67844f', opacity: 0.65 }, logic: { cost: 2 } },
  { id: 'barrier', label: 'Преграда', visual: { color: '#594e47', opacity: 0.85 }, logic: { passable: false } },
  { id: 'portal', label: 'Портал', visual: { color: '#9472cb', opacity: 0.65 }, logic: { portal: true } },
  { id: 'zone', label: 'Своя зона', visual: { color: '#42af9b', opacity: 0.5 }, logic: {} },
]

export function newLayer(scene, pattern) {
  const preset = layerPresets.find(item => item.id === pattern?.id)
  check(preset, 'Выберите образец зоны.')
  const ids = new Set(list(scene.zones).map(zone => zone?.id))
  let n = 1
  while (ids.has(preset.id + '_' + n)) n++
  const zone = { id: preset.id + '_' + n, label: preset.label + (n === 1 ? '' : ' ' + n), cells: [] }
  if (pattern.logic ?? !!preset.logic) zone.logic = copy(preset.logic || {})
  if (pattern.visual ?? !!preset.visual) zone.visual = copy(preset.visual || layerPresets.at(-1).visual)
  check(zone.logic || zone.visual, 'Включите логику или оформление зоны.')
  return zone
}

function portalEnds(scene, id) {
  return list(scene.portals).flatMap(p => [p?.from, p?.to])
    .filter(end => end?.board === scene.id && end?.zone === id)
}

export function checkUnlinked(scene, zone) {
  if (isLayer(zone)) check(!portalEnds(scene, zone.id).length,
    'Сначала отсоедините зону в графе порталов.')
}

export function writeLayer(scene, index, zone, rows, assets) {
  const zones = list(scene.zones)
  const previous = zones[index]
  check(isLayer(previous), 'Выберите существующий слой.')
  check(!zones.some((other, i) => i !== index && other?.id === zone.id), 'Этот ID зоны уже занят на карте.')
  const issue = layerIssue(zone, { rows, assets })
  check(!issue, [issue?.path, issue?.message].filter(Boolean).join(' · '))
  if (zone.id !== previous.id || !isPortalZone(zone)) {
    const ends = portalEnds(scene, previous.id)
    if (ends.length) {
      checkUnambiguous(zones, previous)
      check(isPortalZone(zone), 'Сначала отсоедините зону в графе порталов.')
      for (const end of ends) end.zone = zone.id
    }
  }
  zones[index] = zone
}

function checkUnambiguous(zones, zone) {
  check(zones.filter(z => z?.id === zone.id).length === 1,
    'Одинаковые ID зон. Проверьте связи в графе порталов перед переименованием.')
}

// Preserve legacy positions and relative order, including a mode trigger
// between two overlays. Only the two chosen layers exchange their indices.
export function adjacentLayer(scene, index, direction) {
  const zones = list(scene?.zones)
  if (!isLayer(zones[index]) || Math.abs(direction) !== 1) return
  for (let i = index + direction; i >= 0 && i < zones.length; i += direction)
    if (isLayer(zones[i])) return i
}

export function moveLayer(scene, index, direction) {
  const next = adjacentLayer(scene, index, direction)
  check(next != null, 'Слой уже на краю списка.')
  const original = scene.zones[index]
  scene.zones[index] = scene.zones[next]
  scene.zones[next] = original
  return next
}

const key = p => p?.x + ',' + p?.y

export function paintLayer(scene, rows, points, index, pattern, erase = false) {
  check(scene.zones === undefined || Array.isArray(scene.zones), 'Проверьте список зон в исходнике.')
  const zones = list(scene.zones)
  check(index != null || !erase, 'Чтобы стереть клетки, сначала выберите зону.')
  const zone = index == null ? newLayer(scene, pattern) : zones[index]
  check(isLayer(zone) && Array.isArray(zone.cells), 'Выберите существующий слой.')
  const stroke = new Map()
  for (const { x, y } of points) {
    check(Number.isSafeInteger(x) && Number.isSafeInteger(y) && rows?.[y]?.[x] != null, 'Клетка вне карты.')
    stroke.set(key({ x, y }), { x, y })
  }
  check(stroke.size, 'Укажите хотя бы одну клетку.')
  if (erase) {
    const kept = zone.cells.filter(cell => !stroke.has(key(cell)))
    check(kept.length < zone.cells.length, 'Укажите клетку выбранной зоны.')
    if (!kept.length) {
      checkUnlinked(scene, zone)
      zones.splice(index, 1)
      if (!zones.length) delete scene.zones
      return null
    }
    zone.cells = kept
  } else {
    for (const cell of zone.cells) stroke.delete(key(cell))
    for (const cell of stroke.values()) zone.cells.push(cell)
    if (index == null) {
      const problem = layerIssue(zone, { rows })
      check(!problem, problem?.message)
      return (scene.zones ??= []).push(zone) - 1
    }
  }
  return index
}

// Preview the same independent overrides as the runtime. Never write these
// prices into the base matrix. Keep one index for drawing and hit testing.
export function layerPreview(scene, base) {
  const cells = new Map()
  let tiles = base
  const layers = list(scene?.zones).filter(isLayer)
  for (const zone of layers) {
    for (const p of list(zone.cells)) {
      if (!Number.isSafeInteger(p?.x) || !Number.isSafeInteger(p.y) || base?.[p.y]?.[p.x] == null) continue
      const k = key(p)
      if (!cells.has(k)) cells.set(k, { x: p.x, y: p.y, layers: [] })
      const cell = cells.get(k)
      cell.layers.push(zone)
      if (!record(zone.logic)) continue
      for (const prop of ['passable', 'cost', 'visibility'])
        if (own(zone.logic, prop)) cell[prop] = zone.logic[prop]
    }
  }
  let concealed = false
  for (const { x, y, passable, cost, visibility } of cells.values()) {
    if (visibility === 'hide') concealed = true
    const before = base[y][x]
    const open = typeof passable === 'boolean' ? passable : before > 0
    const price = open ? Number.isSafeInteger(cost) && cost > 0 ? cost : before || 1 : 0
    if (before === price) continue
    if (tiles === base) tiles = base.slice()
    if (tiles[y] === base[y]) tiles[y] = base[y].slice()
    tiles[y][x] = price
  }
  return { layers, tiles, cells, concealed }
}
