import { t } from '../locale.js'
import { cellAt, cellBox, cellCenter, gridSize, hexDistance, hexHeight, isHex, rowStep } from '../../engine/grid.js'

// Геометрия стола в пикселях CSS. Ни одна из этих функций не читает данные игры.
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n))

// Имена осей помещаются на поля. Крайняя строка и колонка доступны даже
// при малом окне, без накопления лишнего масштаба на границах.
export const margin = { x: 36, y: 32 }

// Pointer capture keeps reporting the map as event.target after the pointer
// crosses a floating window. Check what is actually under the release point.
export function overBoard(board, event) {
  const top = board.ownerDocument.elementFromPoint(event.clientX, event.clientY)
  return !!top && board.contains(top)
}

// Исходной точкой выбора при входе на другую доску служит участник,
// имеющий позицию на ней. Осматриваемый объект прежней доски не подходит.
export function boardLeader(view, preferred) {
  const { entities, turns } = view
  const onMap = Object.values(entities).filter(entity => entity.position)
  const turn = turns.mode === 'turns' ? entities[turns.current] : null
  if (turn?.position && turn.controlled) return turn.id
  if (entities[preferred]?.position && entities[preferred].controlled) return preferred
  return onMap.find(entity => entity.controlled)?.id ??
    onMap.find(entity => entity.assigned)?.id ??
    (view.role === 'gm' ? onMap[0]?.id : undefined)
}

// Индексы остаются целыми. Все вычисления камеры используют плоскость
// доски в единицах ширины клетки, включая половину сдвига нечётного ряда.
export function scaleLimits(width, height, area, map) {
  const shape = gridSize(map, width, height)
  const hex = isHex(map)
  const availableX = Math.max(1, area.width - 2 * margin.x - 6)
  const availableY = Math.max(1, area.height - 2 * margin.y - 6)
  const fit = Math.floor(Math.min(availableX / shape.width, availableY / shape.height))
  const min = Math.max(24, Math.ceil(Math.sqrt(area.width * area.height / (1500 * (hex ? rowStep : 1)))))
  const maxHeight = hex ? Math.floor((area.height - 14) / hexHeight) : area.height - 4
  const max = Math.max(min, Math.min(262, maxHeight, area.width - (hex ? 14 : 4)))
  const initial = Math.min(max, fit >= min ? Math.min(fit, 190) : Math.max(min, Math.min(52, Math.floor(area.height / 6))))
  return { min, initial, max, fits: fit >= min }
}

// Поля вокруг короткой карты симметричны благодаря margin:auto у рамки.
export function gridOffset(area, width, height, size, map) {
  const extent = gridSize(map, width, height, size)
  return {
    x: Math.max(margin.x, (area.width - extent.width) / 2),
    y: Math.max(margin.y, (area.height - extent.height) / 2),
  }
}

export function viewport(area, width, height, size, map) {
  const extent = gridSize(map, width, height)
  const offset = gridOffset(area, width, height, size, map)
  const x = area.left - offset.x, y = area.top - offset.y
  return {
    left: clamp(x / size, 0, extent.width),
    top: clamp(y / size, 0, extent.height),
    right: clamp((x + area.width) / size, 0, extent.width),
    bottom: clamp((y + area.height) / size, 0, extent.height),
  }
}

// Непрерывная точка задаётся в проекции cellCenter. При смене масштаба
// и размера окна сохраняем одну и ту же точку под заданным пикселем.
export function scrollFor(area, width, height, size, point, pixel, map) {
  const extent = gridSize(map, width, height, size)
  const offset = gridOffset(area, width, height, size, map)
  const x = pixel?.x ?? area.width / 2, y = pixel?.y ?? area.height / 2
  return {
    left: clamp(Math.round(offset.x + point.x * size - x), 0, Math.max(0, extent.width + margin.x * 2 - area.width)),
    top: clamp(Math.round(offset.y + point.y * size - y), 0, Math.max(0, extent.height + margin.y * 2 - area.height)),
  }
}

// Пока перед фигурой остаётся 22% окна, фон неподвижен. На въезде
// в полосу возвращаем запас с местом ещё как минимум для одного шага.
// Считаем от края клетки, чтобы в крупном масштабе не обрезать портрет.
export function followScroll(area, width, height, size, from, to, manual = false, map) {
  const extent = gridSize(map, width, height)
  const offset = gridOffset(area, width, height, size, map)
  const a = cellBox(map, from), b = cellBox(map, to)
  function axis(start, length, origin, cells, border, before, after, span) {
    const limit = cells * size + 2 * border - length
    if (limit <= 0 || before === after) return start
    const direction = Math.sign(after - before)
    const gap = n => direction > 0 ? start + length - origin - (n + span) * size : origin + n*size - start
    const available = gap(after)
    const trigger = length * .22
    // При ручном обзоре фигура уже могла находиться у края.
    if (available >= trigger || (manual && gap(before) < trigger)) return start
    const reserve = Math.min((length - span * size) / 2, Math.max(length * .375, trigger + span * size + 1))
    if (available >= reserve) return start
    return clamp(Math.round(start + direction * (reserve - available)), 0, limit)
  }
  return {
    left: axis(area.left, area.width, offset.x, extent.width, margin.x, a.x, b.x, b.width),
    top: axis(area.top, area.height, offset.y, extent.height, margin.y, a.y, b.y, b.height),
  }
}

export function cellWindow(rect, width, height, pad = 2, map) {
  if (isHex(map)) return {
    x0: Math.max(0, Math.floor(rect.left - .5) - pad), x1: Math.min(width, Math.ceil(rect.right) + pad),
    y0: Math.max(0, Math.floor((rect.top - hexHeight / 4) / rowStep) - pad),
    y1: Math.min(height, Math.ceil(rect.bottom / rowStep) + pad),
  }
  return {
    x0: Math.max(0, Math.floor(rect.left) - pad), x1: Math.min(width, Math.ceil(rect.right) + pad),
    y0: Math.max(0, Math.floor(rect.top) - pad), y1: Math.min(height, Math.ceil(rect.bottom) + pad),
  }
}

export function containsCell(map, rect, cell) {
  const { x, y, width, height } = cellBox(map, cell)
  return x >= rect.left && y >= rect.top && x + width <= rect.right && y + height <= rect.bottom
}

// cellAt не ограничивает координаты. В выемках между соседними гексами
// клик не должен выбирать ближайшую фигуру на краю.
export function pointedCell(map, point, size = 1) {
  const { x, y } = cellAt(map, point, size)
  if (x >= 0 && y >= 0 && x < map.tiles[0].length && y < map.tiles.length) return { x, y }
}

export function distance(map, a, b) {
  return isHex(map) ? hexDistance(a, b) : Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
}

export function hexPath(ctx, x, y, width, height) {
  ctx.beginPath()
  ctx.moveTo(x + width / 2, y)
  ctx.lineTo(x + width, y + height / 4)
  ctx.lineTo(x + width, y + height * .75)
  ctx.lineTo(x + width / 2, y + height)
  ctx.lineTo(x, y + height * .75)
  ctx.lineTo(x, y + height / 4)
  ctx.closePath()
}

const colors = {
  grass: '#58734e', forest: '#285640', rock: '#746c62', water: '#296081',
  road: '#a6865c', sand: '#c4a471', marsh: '#48665b', snow: '#b2c8ce',
  floor: '#6f6451', wall: '#3c3b39', bridge: '#977048', ruins: '#777566',
}

// Область — геометрическая подсказка автора. Она не читает фигуры,
// не проверяет допуск к действию и не перечисляет его фактические цели.
export function actionArea(input) {
  if (input?.kind !== 'cell' || input.movement || !input.area) return null
  const { shape, radius } = input.area
  if (!Number.isInteger(radius) || radius < 1 || radius > 32) return null
  const names = { square: t('квадрат'), diamond: t('ромб'), circle: t('круг') }
  if (!Object.hasOwn(names, shape)) return null
  return { shape, radius, label: t('{shape}, радиус {radius}', { shape: names[shape], radius }) }
}

export function insideArea(area, center, target, map) {
  if (!area || center?.light !== 2 || target?.light !== 2) return false
  const { shape, radius } = area
  if (isHex(map)) {
    if (shape === 'circle') return hexDistance(center, target) <= radius
    center = cellCenter(map, center)
    target = cellCenter(map, target)
  }
  const dx = Math.abs(center.x - target.x), dy = Math.abs(center.y - target.y)
  if (shape === 'diamond') return dx + dy <= radius
  if (shape === 'circle') return dx * dx + dy * dy <= radius * radius
  return shape === 'square' && Math.max(dx, dy) <= radius
}

export function sight(map, x, y) {
  if (map.tiles[y]?.[x] == null) return 0
  if (!map.fog) return 2
  const value = map.fog.rows[y]?.[x]
  return value === '2' ? 2 : value === '1' ? 1 : 0
}

// Готовим один раз при смене представления. Входом служат только данные
// текущего адресата, без обращения к проекту или полной карте ведущего.
export function legendOf(map) {
  const legend = new Map()
  for (const [key, item] of Object.entries(map.landscape?.legend ?? {})) {
    if (!Object.hasOwn(colors, item.kind)) continue
    const color = /^#[a-f\d]{6}$/i.test(item.color) ? item.color : colors[item.kind]
    legend.set(key, { kind: item.kind, label: item.label, color, ...(item.badge && { badge: item.badge }) })
  }
  return legend
}

// A cell draws a single face. The selected character must still be the one
// dragged when another player steps onto the same square.
export function boardPieces(view, selected) {
  const { map, entities } = view
  const pieces = new Map(), stacks = new Map()
  for (const entity of Object.values(entities)) {
    const p = entity.position
    if (p && sight(map, p.x, p.y) === 2) pieces.set(p.x + ',' + p.y, entity)
  }
  for (const { x, y, ids } of map.stacks ?? []) {
    const cell = x + ',' + y
    if (!pieces.has(cell)) continue
    const group = ids.map(id => entities[id]).filter(e => e?.position?.x === x && e.position.y === y)
    if (group.length < 2) continue
    stacks.set(cell, group)
    pieces.set(cell, group.find(e => e.id === selected) ?? group.at(-1))
  }
  return { pieces, stacks }
}

export function tileInfo(map, legend, x, y, entity, group) {
  const light = sight(map, x, y)
  if (!light) return { x, y, light, cost: null, label: t('Неизведанная клетка') }
  const cost = map.tiles[y][x]
  const surface = legend.get(map.landscape?.rows[y]?.[x])
  const figure = light === 2 ? entity : undefined
  const stack = figure && group
  const people = stack ? stack.map(e => e.label).join(', ') + ' · ' + t('Выбрать фигуру') : figure?.label
  const label = [people, surface?.label, surface?.badge, cost ? (surface ? '×' + cost : t('Местность ×{cost}', { cost })) : t('Непроходимо'),
    light === 1 && t('Вне поля зрения')].filter(Boolean).join(' · ')
  return { x, y, light, cost, surface, entity: figure, label, ...(stack && { stack }) }
}

const fallback = cost => cost === 0 ? '#171e21' : cost === 1 ? '#426050' : '#2c6571'

// Мини-карта — растровая подложка и отдельная рамка. При перетягивании
// меняется положение рамки. Подложка обновляется построчно при смене мира.
export function createOverview(stage, move) {
  const wrap = document.createElement('div')
  wrap.className = 'rn-overview'
  wrap.hidden = true
  const canvas = document.createElement('canvas')
  const terrain = document.createElement('canvas')
  const outline = document.createElement('span')
  outline.className = 'rn-viewport'
  canvas.dataset.runner = 'minimap'
  canvas.tabIndex = 0
  canvas.setAttribute('role', 'group')
  canvas.setAttribute('aria-label', t('Мини-карта. Перемещайте камеру мышью или стрелками.'))
  canvas.dataset.npHint = t('Переместить камеру · щелчок, перетаскивание или стрелки')
  // The movable title bar lives outside the projection. Every pixel of the
  // canvas, including both corners, must still navigate the main board.
  const projection = document.createElement('div')
  projection.className = 'rn-overview-map'
  projection.append(canvas, outline)
  wrap.append(projection)
  stage.append(wrap)
  let width, height, scale, area, pointer, request, palette, rect
  let rows = []
  let preference

  function clear() {
    wrap.hidden = true
    rows = []
    width = height = request = pointer = palette = rect = preference = undefined
    canvas.width = terrain.width = 0
  }

  function display() {
    if (!width || !area) return
    const w = Math.min(196, Math.max(100, area.width * .26))
    const h = Math.min(152, Math.max(66, area.height * .35))
    const ratio = Math.min(w / width, h / height)
    wrap.style.width = Math.max(30, Math.round(width * ratio)) + 'px'
    wrap.style.height = Math.max(24, Math.round(height * ratio)) + 'px'
    wrap.hidden = !rect || (rect.left <= 0 && rect.top <= 0 && rect.right >= width && rect.bottom >= height) ||
      !(preference ?? (area.width >= 510 && area.height >= 240))
  }

  function render(map, legend, pieces, selected, current, hidden) {
    const relief = !hidden?.has('terrain'), shade = !hidden?.has('fog')
    const w = map.tiles[0].length, h = map.tiles.length
    const extent = gridSize(map, w, h)
    const hex = isHex(map)
    const signature = JSON.stringify([hex, relief, shade, ...legend])
    if (extent.width !== width || extent.height !== height || signature !== palette) {
      width = extent.width
      height = extent.height
      palette = signature
      scale = Math.max(1, Math.min(4, Math.floor(768 / Math.max(width, height))))
      terrain.width = canvas.width = Math.ceil(width * scale)
      terrain.height = canvas.height = Math.ceil(height * scale)
      rows = []
    }
    const base = terrain.getContext('2d'), ink = canvas.getContext('2d')
    if (!base || !ink || base.isContextLost?.() || ink.isContextLost?.()) return clear()
    const sx = terrain.width / width, sy = terrain.height / height
    let first = h, last = -1
    for (let y = 0; y < h; y++) {
      const row = map.landscape?.rows[y] ?? ''
      const key = row + '/' + (map.fog?.rows[y] ?? '') + '/' + map.tiles[y].join(',')
      if (rows[y] === key) continue
      rows[y] = key
      if (hex) {
        first = Math.min(first, y)
        last = y
      } else drawRow(y)
    }

    // Вершины соседних рядов перекрываются в проекции. Стираем всю
    // изменённую полосу до перерисовки, включая края под новым туманом.
    if (first <= last) {
      const start = Math.floor(first * rowStep * sy)
      const end = Math.ceil((last * rowStep + hexHeight) * sy)
      base.save()
      base.beginPath()
      base.rect(0, start, terrain.width, end - start)
      base.clip()
      base.fillStyle = '#091215'
      base.fillRect(0, start, terrain.width, end - start)
      for (let y = Math.max(0, first - 1); y <= Math.min(h - 1, last + 1); y++) drawRow(y)
      base.restore()
    }

    function drawRow(y) {
      const row = map.landscape?.rows[y] ?? ''
      for (let x = 0; x < w; x++) {
        const light = sight(map, x, y)
        if (!light && hex) continue
        base.fillStyle = !light ? '#091215' : !relief ? '#334849' : legend.get(row[x])?.color ?? fallback(map.tiles[y][x])
        if (hex) {
          const box = cellBox(map, { x, y })
          hexPath(base, box.x * sx, box.y * sy, sx, box.height * sy)
          base.fill()
        } else base.fillRect(x * scale, y * scale, scale, scale)
        if (shade && light === 1) {
          base.fillStyle = '#09121599'
          if (hex) base.fill()
          else base.fillRect(x * scale, y * scale, scale, scale)
        }
      }
    }
    ink.drawImage(terrain, 0, 0)
    const radius = Math.max(scale * .6, Math.max(canvas.width, canvas.height) / 84)
    for (const piece of pieces.values()) {
      const { x, y } = piece.position
      if (sight(map, x, y) !== 2) continue
      const marked = piece.id === selected
      ink.beginPath()
      const center = cellCenter(map, piece.position)
      ink.arc(center.x * sx, center.y * sy, radius * (marked ? 1.4 : 1), 0, Math.PI * 2)
      ink.strokeStyle = '#111c1b'
      ink.lineWidth = Math.max(1, radius / 2)
      ink.stroke()
      ink.fillStyle = marked ? '#ffda73' : piece.id === current ? '#ffb587' : piece.controlled ? '#98ffda' : '#fff3d4'
      ink.fill()
    }
    display()
  }

  // Конечные клетки у правого нижнего угла должны оставаться доступны
  // мышью. Пока указатель захвачен, положение мини-карты не меняется.
  function dock() {
    if (pointer != null || !rect) return
    const corner = rect.bottom >= height && rect.top > 0 ? 'top'
      : rect.right >= width && rect.left > 0 ? 'left' : 'bottom'
    if (wrap.dataset.corner !== corner) wrap.dataset.corner = corner
  }

  function covers(tile) {
    if (wrap.hidden || !tile) return false
    const box = wrap.getBoundingClientRect(), cell = tile.getBoundingClientRect()
    return cell.left < box.right && cell.right > box.left && cell.top < box.bottom && cell.bottom > box.top
  }

  function frame(next, space) {
    if (!width) return
    const resized = area?.width !== space.width || area?.height !== space.height
    const full = value => value && value.left <= 0 && value.top <= 0 && value.right >= width && value.bottom >= height
    const update = resized || !rect || full(rect) !== full(next)
    rect = next
    area = space
    if (update) display()
    if (wrap.hidden) return
    dock()
    const x = rect.left / width, y = rect.top / height
    outline.style.left = x * 100 + '%'
    outline.style.top = y * 100 + '%'
    outline.style.width = (rect.right - rect.left) / width * 100 + '%'
    outline.style.height = (rect.bottom - rect.top) / height * 100 + '%'
  }

  function point(event) {
    const box = canvas.getBoundingClientRect()
    return { x: clamp((event.clientX - box.left) / box.width, 0, 1) * width,
      y: clamp((event.clientY - box.top) / box.height, 0, 1) * height }
  }
  function pan(event) {
    if (pointer !== event.pointerId) return
    const { x, y } = point(event)
    move({ x: x + request.x, y: y + request.y })
  }
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || !rect) return
    event.preventDefault()
    pointer = event.pointerId
    const { x, y } = point(event)
    const inside = x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom
    request = inside ? { x: (rect.left + rect.right) / 2 - x, y: (rect.top + rect.bottom) / 2 - y } : { x: 0, y: 0 }
    canvas.setPointerCapture(pointer)
    if (!inside) pan(event)
  })
  canvas.addEventListener('pointermove', pan)
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => {
      if (pointer === event.pointerId) { pointer = null; dock() }
    })
  }
  canvas.addEventListener('keydown', event => {
    if (!rect || event.ctrlKey || event.altKey || event.metaKey) return
    const dx = (event.key === 'ArrowRight') - (event.key === 'ArrowLeft')
    const dy = (event.key === 'ArrowDown') - (event.key === 'ArrowUp')
    if (!dx && !dy) return
    event.preventDefault()
    move({ x: (rect.left + rect.right + dx * (rect.right - rect.left)) / 2,
      y: (rect.top + rect.bottom + dy * (rect.bottom - rect.top)) / 2 })
  })

  canvas.addEventListener('contextlost', clear)
  return {
    clear, frame, covers,
    render(...args) {
      try { render(...args) }
      catch { clear() }
    },
    available: () => !!width,
    visible: () => !wrap.hidden,
    toggle() {
      if (!width) return
      preference = wrap.hidden
      display()
      if (rect) frame(rect, area)
    },
  }
}
