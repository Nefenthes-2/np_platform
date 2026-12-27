// Author-facing terrain. Prices, appearance and sight are independent layers.
// Coordinates and paint operations always refer to the unmasked source map.
import { check, copy, entries, get, identifier, names, own, record, set } from './model.js'
import { cellAt, cellCenter, hexDistance, isHex, neighbors } from '../engine/grid.js'

const codes = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
export const materials = [
  ['g', 'grass', 'Трава', '#617a48'], ['t', 'forest', 'Лес', '#285842'],
  ['r', 'rock', 'Скалы', '#707677'], ['w', 'water', 'Вода', '#28678b'],
  ['d', 'road', 'Дорога', '#b08a55'], ['s', 'sand', 'Песок', '#d2b479'],
  ['m', 'marsh', 'Болото', '#536c55'], ['n', 'snow', 'Снег', '#c4d6dc'],
  ['f', 'floor', 'Пол', '#877053'], ['x', 'wall', 'Стена', '#393e44'],
  ['b', 'bridge', 'Мост', '#9d6243'], ['u', 'ruins', 'Руины', '#837b68'],
]
export const presets = Object.fromEntries(materials.map(([code, kind, label]) => [code, { label, kind }]))
const colors = Object.fromEntries(materials.map(([, kind, , color]) => [kind, color]))
export const validColor = value => typeof value === 'string' && /^#[\da-fA-F]{6}$/.test(value)
export function materialColor(entry, cost) {
  if (validColor(entry?.color)) return entry.color
  return get(colors, entry?.kind) ?? (cost === 0 ? '#30393a' : cost !== 1 ? '#377778' : '#526659')
}
export const opaqueAt = (entry, cost) => typeof entry?.opaque === 'boolean' ? entry.opaque : cost === 0
export const materialAt = (map, x, y) => get(map?.landscape?.legend, map?.landscape?.rows?.[y]?.[x])
export const palette = map => map.landscape === undefined ? presets : map.landscape?.legend
export function selectedMaterial(map, state) {
  const legend = palette(map)
  return own(legend, state.material) ? state.material : own(legend, 't') ? 't' : names(legend)[0]
}

export function nextCode(legend) {
  return [...codes].find(code => !own(legend, code))
}

// A badge is optional. Only the form accepts an empty value to remove it.
export function badgeProblem(value) {
  if (typeof value !== 'string' || !/^.{1,6}$/su.test(value))
    return 'Подпись на клетке должна содержать от 1 до 6 символов.'
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value))
    return 'Уберите из подписи переносы строк и управляющие символы.'
  if (value.trim() !== value) return 'Уберите пробелы в начале и конце подписи.'
  return ''
}

export function checkEntry(entry) {
  check(record(entry) && own(colors, entry.kind), 'Выберите вид местности из списка.')
  check(typeof entry.label === 'string' && entry.label.trim() && entry.label.length <= 120 && !entry.label.includes('\0'),
    'Укажите название от 1 до 120 символов.')
  if (own(entry, 'badge')) {
    const problem = badgeProblem(entry.badge)
    check(!problem, problem)
  }
  if (own(entry, 'color')) check(validColor(entry.color), 'Цвет задаётся шестью цифрами после #. Например, #457856.')
  if (own(entry, 'opaque')) check(typeof entry.opaque === 'boolean', 'Укажите, перекрывает ли местность обзор.')
}

export function checkLandscape(landscape, tiles) {
  check(record(landscape) && record(landscape.legend) && names(landscape.legend).length,
    'Для ландшафта нужна непустая палитра.')
  for (const [code, entry] of entries(landscape.legend)) {
    check(/^[A-Za-z0-9]$/.test(code), 'Код покрытия — одна латинская буква или цифра.')
    checkEntry(entry)
  }
  check(Array.isArray(landscape.rows) && landscape.rows.length === tiles.length,
    'Высота ландшафта должна совпадать с сеткой цен.')
  const known = new Set(names(landscape.legend))
  landscape.rows.forEach((row, y) => {
    check(typeof row === 'string' && row.length === tiles[y].length,
      'Строка ландшафта ' + y + ' не совпадает с шириной карты.')
    for (let x = 0; x < row.length; x++) {
      if (!known.has(row[x])) throw new Error('В клетке (' + x + ', ' + y + ') отсутствует покрытие из палитры.')
    }
  })
}

export function checkFog(fog) {
  check(record(fog) && Number.isInteger(fog.radius) && fog.radius >= 1 && fog.radius <= 64,
    'Радиус зрения должен быть целым числом от 1 до 64.')
  if (own(fog, 'field')) {
    check(typeof fog.field === 'string' && fog.field.length <= 256, 'Проверьте имя поля зрения.')
    identifier(fog.field)
  }
  if (own(fog, 'memory')) check(typeof fog.memory === 'boolean', 'Укажите, запоминать ли открытые клетки.')
}

export function layerErrors(map, tiles) {
  const errors = []
  for (const [name, validate] of [['fog', checkFog], ['landscape', checkLandscape]]) {
    if (!own(map, name)) continue
    try { validate(map[name], tiles) }
    catch (e) { errors.push({ code: 'MAP', path: 'campaign.scene.map.' + name, message: e.message }) }
  }
  return errors
}

export function makeLandscape(tiles) {
  return { legend: copy(presets), rows: tiles.map(row => row.map(cost => cost === 0 ? 'x' : 'g').join('')) }
}

export function ensureLandscape(map, tiles) {
  if (!own(map, 'landscape')) map.landscape = makeLandscape(tiles)
  checkLandscape(map.landscape, tiles)
  return map.landscape
}

export function resizeLandscape(map, tiles, repair = false) {
  if (!own(map, 'landscape')) return
  const { legend, rows } = map.landscape ?? {}
  check(record(legend) && names(legend).length && (Array.isArray(rows) || repair),
    'Сначала исправьте палитру ландшафта.')
  const fill = names(legend).find(key => legend[key]?.kind === 'grass') ?? names(legend)[0]
  map.landscape.rows = tiles.map((row, y) => {
    const old = typeof rows?.[y] === 'string' ? rows[y] : ''
    const resized = old.slice(0, row.length).padEnd(row.length, fill)
    return repair ? [...resized].map(code => own(legend, code) ? code : fill).join('') : resized
  })
  checkLandscape(map.landscape, tiles)
}

export function deleteMaterial(map, code, replacement) {
  const { legend, rows } = map.landscape
  check(own(legend, code) && names(legend).length > 1, 'Нельзя убрать последнее покрытие.')
  if (rows.some(row => row.includes(code))) {
    check(own(legend, replacement) && code !== replacement, 'Выберите покрытие на замену.')
    map.landscape.rows = rows.map(row => row.replaceAll(code, replacement))
  }
  delete legend[code]
}

// Painting opacity must never change all other cells of the same kind.
// Reuse a matching legend entry or create one variant per source code.
function variant(legend, original, opaque) {
  const entry = legend[original]
  if (entry.opaque === opaque) return original
  const match = entries(legend).find(([, candidate]) =>
    entry.kind === candidate.kind && entry.label === candidate.label && entry.color === candidate.color &&
    entry.badge === candidate.badge && candidate.opaque === opaque)
  if (match) return match[0]
  const key = nextCode(legend)
  check(key, 'Все 62 кода палитры заняты. Объедините ненужные покрытия или измените обзор в свойствах покрытия.')
  const other = { ...entry }
  set(other, 'opaque', opaque)
  set(legend, key, other)
  return key
}

export function paintLandscape(map, tiles, points, brush) {
  const landscape = ensureLandscape(map, tiles)
  const { legend, rows } = landscape
  if (brush.tool === 'land') check(own(legend, brush.code), 'Выберите покрытие в палитре.')
  else check(brush.tool === 'sight' && (brush.opaque === undefined || typeof brush.opaque === 'boolean'),
    'Выберите действие кисти обзора.')
  const changedRows = new Map(), variants = new Map()
  for (const { x, y } of points) {
    check(Number.isSafeInteger(x) && Number.isSafeInteger(y) && tiles[y]?.[x] != null,
      'Клетка находится за пределами карты.')
    if (!changedRows.has(y)) changedRows.set(y, rows[y].split(''))
    const current = rows[y][x]
    if (brush.tool === 'sight' && !variants.has(current))
      variants.set(current, variant(legend, current, brush.opaque))
    changedRows.get(y)[x] = brush.tool === 'land' ? brush.code : variants.get(current)
  }
  for (const [y, row] of changedRows) rows[y] = row.join('')
}

export function brushFor(map, state) {
  const tool = state.tool
  if (tool === 'floor') return { tool, cost: 1 }
  if (tool === 'wall') return { tool, cost: 0 }
  if (tool === 'waves') return { tool, cost: state.price }
  if (tool === 'land') return { tool, code: selectedMaterial(map, state),
    cost: state.landCost ? state.landPrice : undefined }
  if (tool === 'sight') return { tool, opaque: state.opacity === 'auto' ? undefined : state.opacity !== 'clear' }
  if (tool === 'zone') return { tool }
  if (tool === 'numbers') return { tool, value: state.numberErase ? 0 : state.numberValue }
  return null
}

export function rectangle(points, from, to, width, height) {
  const x0 = Math.max(0, Math.min(from.x, to.x)), y0 = Math.max(0, Math.min(from.y, to.y))
  const x1 = Math.min(width - 1, Math.max(from.x, to.x)), y1 = Math.min(height - 1, Math.max(from.y, to.y))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const key = y * width + x
      if (!points.has(key)) points.set(key, { x, y })
    }
  }
}

export function hexDisk(points, center, width, height, radius) {
  for (let y = Math.max(0, center.y - radius); y <= Math.min(height - 1, center.y + radius); y++) {
    for (let x = Math.max(0, center.x - radius); x <= Math.min(width - 1, center.x + radius); x++) {
      if (hexDistance(center, { x, y }) <= radius) points.set(y * width + x, { x, y })
    }
  }
}

// Include all cells along fast strokes. Browser pointer events need not be consecutive.
export function line(points, from, to, width, height, size = 1, map) {
  const dx = to.x - from.x, dy = to.y - from.y, r = Math.floor(size / 2)
  if (isHex(map)) {
    const a = cellCenter(map, from), b = cellCenter(map, to)
    const distance = Math.max(1, hexDistance(from, to))
    for (let i = 0; i <= distance; i++) {
      // Symmetric weights keep the same tie-break at a shared edge when
      // drawing the same segment backwards.
      const p = cellAt(map, { x: (a.x * (distance - i) + b.x * i) / distance,
        y: (a.y * (distance - i) + b.y * i) / distance })
      // When both endpoints are on a staggered edge, an exact tie between
      // two intervening cells must use the cell inside this board.
      p.x = Math.min(width - 1, Math.max(0, p.x))
      hexDisk(points, p, width, height, r)
    }
    return
  }
  const distance = Math.max(1, Math.abs(dx), Math.abs(dy))
  for (let i = 0; i <= distance; i++) {
    const x = Math.round(from.x + dx * i / distance), y = Math.round(from.y + dy * i / distance)
    rectangle(points, { x: x - r, y: y - r }, { x: x + r, y: y + r }, width, height)
  }
}

// Flood fill is iterative and bounded by map area. Compare one layer only.
export function flood(map, tiles, from, tool) {
  const width = tiles[0].length, height = tiles.length
  const points = new Map(), queue = [from.y * width + from.x]
  function value(x, y) {
    if (tool === 'land') return map.landscape?.rows?.[y]?.[x] ?? (tiles[y][x] === 0 ? 'x' : 'g')
    if (tool === 'sight') return opaqueAt(materialAt(map, x, y), tiles[y][x])
    return tiles[y][x]
  }
  const original = value(from.x, from.y)
  const seen = new Uint8Array(width * height)
  while (queue.length) {
    const key = queue.pop()
    if (seen[key]) continue
    seen[key] = 1
    const x = key % width, y = Math.floor(key / width)
    if (value(x, y) !== original) continue
    points.set(key, { x, y })
    if (isHex(map)) {
      for (const p of neighbors(map, { x, y })) {
        if (p.x >= 0 && p.x < width && p.y >= 0 && p.y < height) queue.push(p.y * width + p.x)
      }
      continue
    }
    if (x > 0) queue.push(key - 1)
    if (x < width - 1) queue.push(key + 1)
    if (y > 0) queue.push(key - width)
    if (y < height - 1) queue.push(key + width)
  }
  return points
}
