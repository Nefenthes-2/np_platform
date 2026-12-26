import {
  catalogue, check, entityLabel, entries, fieldUI, fieldsOf, get, list, numeric, same, updateList, valuesOf,
} from './model.js'
import {
  configureMap, mapErrors, paint, place, placeable, positions, rectangular, terrainOf,
} from './board.js'
import { appearanceDialog, stats } from './entities.js'
import { modeName, zoneCells } from './modes.js'
import { brushSettings, brushZone, zoneInspector } from './zones.js'
import { typeDialog } from './rule-forms.js'
import {
  active, badge, box, button, confirmEdit, dialog, el, empty, heading, hint, icon, input, labeled,
  mini, pair, portrait, row, select, spacer, span, stack, title, toggle,
} from './ui.js'

export const tools = [
  ['select', 'Обзор', 'Выбрать фигуру или осмотреть клетку'],
  ['floor', 'Пол', 'Нарисовать проход, цена 1'],
  ['wall', 'Стена', 'Закрыть клетку, цена 0'],
  ['waves', 'Цена', 'Нарисовать клетки с заданной ценой'],
  ['place', 'Фигура', 'Поставить или переместить выбранную сущность'],
  ['erase', 'Снять', 'Убрать фигуру с карты, оставив в проекте'],
  ['zone', 'Зоны', 'Нарисовать зону перехода в другой режим'],
]

export function mapDialog(ctx) {
  const { source, inspection } = ctx
  const map = source.campaign.scene?.map
  const before = terrainOf(source, inspection)
  const width = input(before[0]?.length || 8, '', 'number')
  const height = input(before.length || 5, '', 'number')
  for (const control of [width, height]) { control.min = 1; control.step = 1; control.required = true }
  const x = input(map?.x || 'x'), y = input(map?.y || 'y')
  const refs = []
  for (const [id, { entity }] of catalogue(source)) {
    for (const [field, def] of entries(fieldsOf(source, inspection, entity?.type))) {
      if (def.type === 'List<List<Number>>' && def.writable) refs.push({ id, field })
    }
  }
  const found = refs.findIndex(ref => ref.id === map?.terrain?.id && ref.field === map?.terrain?.field)
  const choose = select([['-1', 'В сцене'], ...refs.map(({ id, field }, i) =>
    [String(i), entityLabel(source, id) + ' · ' + field])], String(found))
  const retain = toggle('Перенести текущие цены в выбранную сетку', true)
  const note = hint('')
  function update() {
    const next = refs[Number(choose.value)]
    const other = next && !same(next, map?.terrain)
    retain.node.hidden = !other
    const existing = other && terrainOf(source, inspection, { terrain: next })
    if (other && rectangular(existing)) {
      retain.control.checked = false
      width.value = existing[0].length
      height.value = existing.length
    } else retain.control.checked = true
    note.textContent = other ? 'При переносе цены запишутся в выбранное поле кампании.' :
      found >= 0 && !next ? 'Отдельная сетка сцены не будет менять поле, используемое формулами.' :
        'Изменение размера сохраняет верхний левый угол. Фигуры за границами отмечаются как ошибки.'
  }
  choose.onchange = update
  update()
  const clear = map && button('Убрать карту', 'trash', () =>
    confirmEdit(ctx, 'Убрать карту?', 'Сохранятся сущности и их координаты. Действия с выбором клетки потребуют изменения.' +
      (list(source.campaign.scene.zones).length ? ' Зоны останутся в черновике. Для них потребуется карта.' : ''),
      'Убрать', () => {
        ctx.edit('Убрана карта', s => { s.campaign.scene.map = null }, { tool: 'select', cursor: null })
        modal.close()
      }), 'mk-danger')
  const modal = dialog(ctx, map ? 'Параметры карты' : 'Новая карта',
    stack(pair(labeled('Ширина', width), labeled('Высота', height)), pair(labeled('Поле X', x), labeled('Поле Y', y)),
      labeled('Источник цен', choose), retain.node, note, hint('Координаты начинаются с нуля. Цена 0 означает стену.')),
    () => {
      const ref = refs[Number(choose.value)]
      const useTarget = ref && !retain.value && !same(ref, map?.terrain)
      ctx.edit('Настроена карта', s => {
        if (useTarget) s.campaign.scene.map = { ...s.campaign.scene.map, terrain: ref }
        configureMap(s, inspection, { width: Number(width.value), height: Number(height.value),
          x: x.value.trim(), y: y.value.trim(), ref })
      }, { page: 'map', tool: 'select', zoom: null, cursor: null })
    }, { ok: map ? 'Применить' : 'Создать карту', extra: clear })
}

function removePiece(ctx, id) {
  ctx.edit('Снята фигура · ' + id, s => {
    const map = s.campaign.scene.map
    map.pieces = updateList(map.pieces, id, false)
  }, { id })
}

function setTerrain(cell, cost) {
  cell.classList.toggle('mk-wall', cost === 0)
  cell.classList.toggle('mk-shallow', cost > 0 && cost !== 1)
  cell.querySelector('.mk-cost').textContent = cost === 0 ? '×' : cost
}

function chart(ctx, tiles, cells, caption, status) {
  const { state, source, inspection } = ctx
  const scene = source.campaign.scene
  const zones = zoneCells(scene)
  const zoning = state.tool === 'zone'
  const brush = zoning && brushSettings(ctx)
  const width = tiles[0].length, height = tiles.length
  const surface = box('mk-board')
  surface.setAttribute('role', 'group')
  surface.setAttribute('aria-label', 'Сетка стоимости')
  const scroll = box('mk-viewport', surface)
  scroll.dataset.scroll = 'board'
  const wrap = box('mk-chart', scroll)
  let step = 0, stroke, resize, lastRange
  const coords = state.cursor ?? { x: 0, y: 0 }
  let fx = Math.min(width - 1, Math.max(0, coords.x || 0))
  let fy = Math.min(height - 1, Math.max(0, coords.y || 0))
  const visible = new Map()
  function position(node, x, y) {
    node.style.left = (x * step + 24) + 'px'
    node.style.top = (y * step + 24) + 'px'
  }

  function cellButton(x, y) {
    const key = x + ',' + y
    const occupants = cells.get(key) || []
    const id = occupants[0]
    const cost = tiles[y][x]
    const name = occupants.map(id => entityLabel(source, id)).join(', ')
    const zone = zones.get(key)
    const zoneTip = zone == null ? '' : ' · Зона № ' + (zone + 1) + ' · ' + modeName(scene, scene.zones[zone].mode)
    const tip = '(' + x + ', ' + y + ') · ' + (cost === 0 ? 'Стена' : 'Цена ' + cost) + (name ? ' · ' + name : '') + zoneTip
    const cell = el('button', 'mk-tile', span('mk-cost'))
    cell.type = 'button'
    cell.dataset.cell = key
    cell.tabIndex = fx === x && fy === y ? 0 : -1
    cell.setAttribute('aria-label', tip)
    cell.title = tip
    if (id) {
      cell.append(portrait(source, id), span('mk-tile-name', name))
      if (list(source.campaign.scene.hidden).includes(id)) cell.append(span('mk-secret', icon('lock', 14)))
      cell.classList.toggle('mk-selected', occupants.includes(state.id))
      cell.classList.toggle('mk-conflict', occupants.length > 1 || cost === 0)
    }
    if (state.cursor?.x === x && state.cursor?.y === y) cell.classList.add('mk-target')
    if (zone != null) {
      cell.dataset.zoneCell = zone
      cell.classList.toggle('mk-zone-active', zone === brush?.index)
      cell.append(span('mk-zone-number', '№' + (zone + 1)))
    }
    setTerrain(cell, !zoning && stroke?.points.has(key) ? stroke.cost : cost)
    if (zoning && stroke?.points.has(key)) previewZone(cell, key, cost)
    position(cell, x, y)
    return cell
  }

  // Window the grid instead of allocating one DOM element per source cell.
  function draw() {
    if (!step) return
    const a = Math.max(0, Math.floor(scroll.scrollLeft / step) - 2)
    const b = Math.max(0, Math.floor(scroll.scrollTop / step) - 2)
    const c = Math.min(width, a + Math.ceil(scroll.clientWidth / step) + 4)
    const d = Math.min(height, b + Math.ceil(scroll.clientHeight / step) + 4)
    const range = [a, b, c, d, step].join()
    if (range === lastRange) return
    lastRange = range
    const retain = new Set()
    function add(key, make) {
      retain.add(key)
      if (visible.has(key)) return
      const node = make()
      visible.set(key, node)
      surface.append(node)
    }
    function axis(x, y) {
      const n = span('mk-axis ' + (x < 0 ? 'mk-axis-y' : 'mk-axis-x'), Math.max(x, y))
      position(n, x, y)
      if (x < 0) n.style.left = 0
      else n.style.top = 0
      return n
    }
    for (let x = a; x < c; x++) add('x' + x, () => axis(x, -1))
    for (let y = b; y < d; y++) {
      add('y' + y, () => axis(-1, y))
      for (let x = a; x < c; x++) add(x + ',' + y, () => cellButton(x, y))
    }
    for (const [key, node] of visible) {
      if (!retain.has(key)) { node.remove(); visible.delete(key) }
    }
    if (!surface.querySelector('[tabindex="0"]')) {
      fx = a; fy = b
      const first = visible.get(a + ',' + b)
      if (first) first.tabIndex = 0
    }
  }
  function fit() {
    if (!scroll.clientWidth || !scroll.clientHeight) return
    const ideal = Math.floor(Math.min((scroll.clientWidth - 68) / width, (scroll.clientHeight - 68) / height))
    const next = state.zoom ?? Math.max(46, Math.min(164, ideal))
    if (step !== next) {
      step = next
      visible.clear()
      surface.replaceChildren()
      surface.style.setProperty('--step', step + 'px')
      surface.style.width = (width * step + 24) + 'px'
      surface.style.height = (height * step + 24) + 'px'
      surface.classList.toggle('mk-small-tiles', step < 78)
      caption.textContent = state.zoom ? step + ' px' : 'Авто'
    }
    draw()
  }
  function focusCell(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    if (x * step < scroll.scrollLeft) scroll.scrollLeft = x * step
    if (y * step < scroll.scrollTop) scroll.scrollTop = y * step
    if ((x + 1) * step + 60 > scroll.scrollLeft + scroll.clientWidth)
      scroll.scrollLeft = (x + 1) * step + 60 - scroll.clientWidth
    if ((y + 1) * step + 60 > scroll.scrollTop + scroll.clientHeight)
      scroll.scrollTop = (y + 1) * step + 60 - scroll.clientHeight
    draw()
    const previous = visible.get(fx + ',' + fy)
    if (previous) previous.tabIndex = -1
    fx = x; fy = y
    const next = visible.get(x + ',' + y)
    if (next) { next.tabIndex = 0; next.focus({ preventScroll: true }) }
  }
  const costOfBrush = () => state.tool === 'floor' ? 1 : state.tool === 'wall' ? 0 :
    state.tool === 'waves' ? state.price : null
  function previewZone(cell, key, cost) {
    const occupied = zones.get(key)
    const invalid = brush.erase ? occupied !== brush.index :
      cost === 0 || occupied != null && occupied !== brush.index
    cell.classList.add(invalid ? 'mk-zone-blocked' : brush.erase ? 'mk-zone-remove' : 'mk-zone-paint')
  }
  function visit(cell) {
    const key = cell.dataset.cell
    const [x, y] = key.split(',').map(Number)
    const id = cells.get(key)?.[0]
    const zone = zones.get(key)
    status.textContent = x + ', ' + y + ' · ' + (tiles[y][x] ? 'Цена ' + tiles[y][x] : 'Стена') +
      (zone == null ? '' : ' · Зона № ' + (zone + 1))
    if (stroke) {
      stroke.points.set(key, { x, y })
      if (zoning) previewZone(cell, key, tiles[y][x])
      else setTerrain(cell, stroke.cost)
    }
    return { x, y, id }
  }
  function activate(cell) {
    const { x, y, id } = visit(cell)
    const cursor = { x, y }
    try {
      if (zoning) brushZone(ctx, tiles, [cursor])
      else if (costOfBrush() != null)
        ctx.edit('Кисть · ' + costOfBrush(), s => paint(s, inspection, [cursor], costOfBrush()), { cursor })
      else if (state.tool === 'place') {
        check(state.id, 'Сначала выберите фигуру справа.')
        ctx.edit('Расстановка · ' + entityLabel(source, state.id), s => place(s, inspection, state.id, x, y), { cursor })
      } else if (state.tool === 'erase' && id) removePiece(ctx, id)
      else ctx.go({ cursor, id: id || state.id, layer: null })
    } catch (e) { ctx.message(e.message, true) }
  }
  surface.onpointerdown = event => {
    const cell = event.target.closest('[data-cell]')
    if (!cell || (!zoning && costOfBrush() == null) || event.button !== 0) return
    event.preventDefault()
    cell.focus({ preventScroll: true })
    stroke = { cost: costOfBrush(), points: new Map(), pointer: event.pointerId }
    surface.setPointerCapture(event.pointerId)
    visit(cell)
  }
  surface.onpointermove = event => {
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-cell]')
    if (cell && surface.contains(cell)) visit(cell)
  }
  surface.onpointercancel = () => { if (stroke) { stroke = null; ctx.render() } }
  surface.onpointerup = event => {
    if (!stroke || stroke.pointer !== event.pointerId) return
    const { points, cost } = stroke
    stroke = null
    try {
      if (zoning) brushZone(ctx, tiles, [...points.values()])
      else ctx.edit('Кисть · цена ' + cost, s => paint(s, inspection, points.values(), cost),
        { cursor: [...points.values()].at(-1) })
    } catch (e) { ctx.render(); ctx.message(e.message, true) }
  }
  surface.onclick = event => {
    const cell = event.target.closest('[data-cell]')
    if (cell && (event.detail === 0 || (!zoning && costOfBrush() == null))) activate(cell)
  }
  surface.onkeydown = event => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[event.key]
    if (move) {
      event.preventDefault()
      const [x, y] = event.target.dataset.cell.split(',').map(Number)
      focusCell(x + move[0], y + move[1])
    }
  }
  scroll.onscroll = draw
  resize = new ResizeObserver(fit)
  resize.observe(scroll)
  ctx.dispose.push(() => resize.disconnect())
  return { wrap, fit, focusCell, get step() { return step } }
}

function inspector(ctx, tiles, pieces, errors) {
  const { state, source, inspection } = ctx
  const { id, cursor, tool } = state
  const all = catalogue(source)
  const entity = all.get(id)?.entity
  const location = pieces.get(id)
  const map = source.campaign.scene.map
  const choices = [...all].filter(([, { entity }]) => placeable(source, inspection, entity?.type))
  const picker = select([['', 'Выберите фигуру'], ...choices.map(([key]) =>
    [key, entityLabel(source, key) + (pieces.has(key) ? ' · на карте' : ' · в запасе')])],
  choices.some(([key]) => key === id) ? id : '')
  picker.onchange = () => ctx.go({ id: picker.value, tool: 'place', cursor: null, layer: null })
  const price = input(state.price, '', 'number')
  price.min = 0
  price.onchange = () => {
    try {
      const value = numeric(price.value, 'Цена')
      check(value > 0, 'Укажите цену больше нуля. Для 0 есть инструмент «Стена».')
      state.price = value
    } catch (e) { price.value = state.price; ctx.message(e.message, true) }
  }
  const v = cursor && tiles[cursor.y]?.[cursor.x]
  const detail = cursor && v != null && box('mk-preview', 'Клетка (' + cursor.x + ', ' + cursor.y + ') · ' +
    (v === 0 ? 'Стена' : 'Цена ' + v))
  return stack(heading('Инспектор', mini('Параметры карты', 'settings', () => mapDialog(ctx))),
    tool === 'waves' && labeled('Цена кисти', price), detail,
    errors.length && errors.length > 0 ? button(errors[0].message, 'alert', () => ctx.jump(errors[0]), 'mk-error') : null,
    choices.length ? labeled('Фигура', picker) :
      stack(hint('Для размещения типу нужны числовые поля ' + map.x + ' и ' + map.y + '.'),
        button('Настроить тип', 'cube', () => typeDialog(ctx, entity?.type))),
    entity && box('mk-hero', portrait(source, id), stack(title(entityLabel(source, id)),
      hint(entity.type + ' · ' + (location ? '(' + location.x + ', ' + location.y + ')' : 'Вне карты')))),
    entity && row(placeable(source, inspection, entity.type) &&
      active(button(location ? 'Переместить' : 'Разместить', 'place', () => ctx.go({ tool: 'place' })), tool === 'place'),
    location && mini('Снять с карты', 'erase', () => removePiece(ctx, id)),
    mini('Открыть сущность', 'edit', () => ctx.go({ page: 'entities', layer: null })),
    mini('Подпись и портрет', 'image', () => appearanceDialog(ctx, id))),
    tool === 'place' && hint('Укажите свободную клетку. Esc вернёт инструмент обзора.'),
    entity && stats(ctx, id, entity),
    button('Новая сущность', 'plus', () => ctx.newEntity(entity?.type)),
    !Array.isArray(map.terrain) && button('Сетка · ' + map.terrain.id + '.' + map.terrain.field, 'link',
      () => ctx.go({ page: 'entities', id: map.terrain.id, layer: null }), 'mk-subtle'))
}

export function mapPage(ctx) {
  const { source, inspection, state } = ctx
  const map = source.campaign.scene?.map
  const tiles = terrainOf(source, inspection)
  if (!map || !rectangular(tiles)) {
    const create = button(map ? 'Исправить сетку' : 'Создать карту', 'grid', () => mapDialog(ctx), 'mk-primary')
    return {
      left: stack(mini('Новая сущность', 'people', () => ctx.newEntity()), mini('Параметры карты', 'settings', () => mapDialog(ctx))),
      main: empty('map', map ? 'Проверьте сетку' : 'Стартовая карта',
        map ? 'Нет прямоугольной матрицы цен. Проверьте источник или создайте сетку в сцене.' :
          'Выберите размер, нарисуйте проходы и стены, затем расставьте фигуры.', create),
      side: stack(title('Сцена'), hint('Игра может идти без карты. Выбор клетки в действии требует сетку.'),
        button('К кампании', 'flag', () => ctx.go({ page: 'campaign' }))),
    }
  }
  const { cells, pieces } = positions(source, inspection)
  const errors = mapErrors(source, inspection)
  const left = stack(tools.map(([key, text, tip], i) => {
    const b = active(button(text, key, () => ctx.go({ tool: key }), 'mk-tool', (i + 1) + ' · ' + tip), state.tool === key)
    b.dataset.tool = key
    return b
  }), mini('Параметры карты', 'settings', () => mapDialog(ctx)))
  const caption = span('mk-muted')
  const status = span('', 'X, Y')
  const board = chart(ctx, tiles, cells, caption, status)
  ctx.board = board
  const zoom = factor => ctx.go({ zoom: factor ? Math.min(210, Math.max(36, Math.round(board.step * factor))) : null })
  const main = box('mk-map-panel', box('mk-map-head', icon('compass', 24), title(source.campaign.scene.id),
    badge(tiles[0].length + ' × ' + tiles.length), spacer(), mini('Уменьшить', 'minus', () => zoom(0.8)),
    caption, mini('Увеличить', 'plus', () => zoom(1.25)), mini('Вписать карту', 'fit', () => zoom(0)),
    button('Сетка', 'grid', () => mapDialog(ctx))),
  board.wrap, box('mk-map-foot', icon(state.tool), span('', tools.find(t => t[0] === state.tool)?.[2]), spacer(), status))
  return { left, main, side: state.tool === 'zone' ? zoneInspector(ctx) : inspector(ctx, tiles, pieces, errors) }
}

export function partyStrip(ctx) {
  const { source, inspection, state } = ctx
  const scene = source.campaign.scene
  const all = catalogue(source)
  const ids = [...new Set([...list(scene?.participants), ...list(scene?.map?.pieces)])]
  const cards = ids.filter(id => all.has(id)).map(id => {
    const { entity } = all.get(id)
    const values = valuesOf(source, inspection, id, entity)
    const defs = fieldsOf(source, inspection, entity?.type)
    const bars = entries(values).flatMap(([field, value]) => {
      const meta = fieldUI(source, entity?.type, field)
      const max = get(values, meta.maxField) ?? get(defs, field)?.max
      if (typeof value !== 'number' || typeof max !== 'number' || max <= 0) return []
      const bar = el('progress')
      bar.max = max
      bar.value = value
      bar.setAttribute('aria-label', meta.label || field)
      return [{ priority: meta.maxField ? 1 : 0,
        node: box('mk-bar', span('', meta.label || field), span('', value + '/' + max), bar) }]
    }).sort((a, b) => b.priority - a.priority).slice(0, 2).map(item => item.node)
    const card = active(button('', '', () => {
      const map = state.page === 'map'
      const cursor = map && positions(source, inspection, all).pieces.get(id)
      ctx.go({ page: map ? 'map' : 'entities', id, layer: null, cursor: cursor || null,
        tool: map && state.tool === 'place' ? 'place' : 'select' })
      if (cursor) ctx.board?.focusCell(cursor.x, cursor.y)
    }, 'mk-card'), state.id === id && ['entities', 'map'].includes(state.page))
    card.dataset.party = id
    card.append(portrait(source, id), box('mk-card-info', el('strong', '', entityLabel(source, id)),
      bars.length ? bars : hint(entity?.type)))
    return card
  })
  const strip = box('mk-party', box('mk-party-caption', icon('people', 23), span('', 'Состав')), cards,
    mini('Добавить сущность', 'plus', () => ctx.newEntity()), !cards.length && hint('Участники и фигуры появятся здесь.'))
  strip.dataset.scroll = 'party'
  return strip
}
