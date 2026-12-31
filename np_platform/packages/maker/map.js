import {
  catalogue, detachPiece, entityInfo, entityLabel, entries, fieldUI, fieldsOf, get, list, own, record, sceneBoards, valuesOf,
} from './model.js'
import {
  configureMap, mapErrors, placeable, positions, presenceFields, rectangular, terrainOf,
} from './board.js'
import { appearanceDialog } from './entities.js'
import { propertyList } from './inspector-fields.js'
import { isBlankEntity } from './entity-library.js'
import { bindName, headingName } from './inline-rename.js'
import { blankSection, libraryControls } from './entity-library-forms.js'
import { boardPatch, otherBoards } from './atlas.js'
import { atlasDialog, boardPicker, graphButton } from './atlas-forms.js'
import { zoneInspector } from './zones.js'
import { layerPreview } from './zone-paint.js'
import { cellPanel, clearButton, inspectedPanel, mapOverview } from './inspector-cell.js'
import { literal, multipleButton } from './selection-ui.js'
import { groupPanel } from './inspector-group.js'
import { addingToSelection, clearSelection, selected, toggleId } from './selection.js'
import { fragmentPanel } from './fragment-ui.js'
import { chart } from './chart.js'
import { mapLayersButton, outOfSight, readGridOpacity, readMapLayers } from './map-layers.js'
import { armedFigure, dragSample, figureCatalog } from './map-menu.js'
import { mapAdjustment } from './map-adjustment.js'
import { shapeControl } from './grid-forms.js'
import { brushFor } from './landscape.js'
import { numberLayer } from './numbers.js'
import { openPacks } from './pack-editor.js'
import { brushPanel, fogDialog, presenceDialog, sightPicker } from './map-forms.js'
import { typeDialog } from './rule-forms.js'
import {
  active, badge, box, button, chooseImage, confirmEdit, dialog, el, empty, heading, hint, icon, input, labeled,
  mini, pair, portrait, row, section, select, spacer, span, stack, title, toggle,
} from './ui.js'

export const tools = [
  ['select', 'Обзор', 'ПКМ · меню. ЛКМ · перенос фигуры. Двойной щелчок · правка. Зажатое колесо · сдвиг'],
  ['floor', 'Пол', 'Нарисовать проход, цена 1'],
  ['wall', 'Стена', 'Закрыть клетку, цена 0'],
  ['waves', 'Цена', 'Нарисовать клетки с заданной ценой'],
  ['place', 'Фигура', 'Перетащите фигуру или шаблон из списка справа. ПКМ · меню клетки'],
  ['erase', 'Снять', 'Убрать фигуру с карты, оставив в проекте'],
  ['zone', 'Зоны', 'Переходы, логические зоны и текстуры'],
  ['land', 'Рельеф', 'Рисовать покрытия ландшафта'],
  ['sight', 'Зрение', 'Менять препятствия для взгляда и проверять обзор'],
  ['numbers', 'Числа', 'Рисовать значения числового поля правил отдельно от цены'],
]

export function mapDialog(ctx, error) {
  const { source, inspection } = ctx
  const world = ctx.world || ctx
  const home = world.source.campaign.scene
  const boardKey = ctx.world ? ctx.state.boardKey : null
  const map = source.campaign.scene?.map
  const shape = shapeControl(source, map)
  const background = chooseImage(ctx, map?.background, true)
  const before = terrainOf(source, inspection)
  const width = input(before[0]?.length || 8, '', 'number')
  const height = input(before.length || 5, '', 'number')
  for (const control of [width, height]) { control.min = 1; control.step = 1; control.required = true }
  const axes = home?.atlas && home.map ? home.map : map
  const x = input(axes?.x || 'x'), y = input(axes?.y || 'y')
  x.readOnly = y.readOnly = !!home?.atlas && !!home.map
  const refs = []
  for (const [id, { entity }] of catalogue(source)) {
    if (get(source.campaign.ui?.entities, id)?.ownerField) continue
    for (const [field, def] of entries(fieldsOf(source, inspection, entity?.type))) {
      if (def.type === 'List<List<Number>>' && def.writable) refs.push({ id, field })
    }
  }
  let found = refs.findIndex(ref => ref.id === map?.terrain?.id && ref.field === map?.terrain?.field)
  // Preserve a computed or temporarily unresolved terrain reference on a
  // no-op submit. Detaching it into a static grid must be an explicit choice.
  const locked = found < 0 && record(map?.terrain)
  if (locked) found = refs.push(map.terrain) - 1
  const choose = select([['-1', 'В сцене'], ...refs.map(({ id, field }, i) =>
    [String(i), entityLabel(source, id) + ' · ' + field + (locked && i === found ? ' · только чтение' : '')])], String(found))
  const retain = toggle('Перенести текущие цены в выбранную сетку', true)
  const note = hint('')
  function update() {
    const next = refs[Number(choose.value)]
    const other = next && Number(choose.value) !== found
    width.readOnly = height.readOnly = locked && Number(choose.value) === found
    if (width.readOnly) {
      width.value = before[0]?.length || 8
      height.value = before.length || 5
    }
    retain.node.hidden = !other
    const existing = other && terrainOf(source, inspection, { terrain: next })
    if (other && rectangular(existing)) {
      retain.control.checked = false
      width.value = existing[0].length
      height.value = existing.length
    } else retain.control.checked = true
    note.textContent = width.readOnly ? 'Для изменения размера или цен выберите «В сцене» либо записываемое поле.' :
      other ? 'При переносе цены запишутся в выбранное поле кампании.' :
      found >= 0 && !next ? 'Отдельная сетка сцены не будет менять поле, используемое формулами.' :
        ''
    const shared = next && sceneBoards(home).filter(([id, board]) => id !== boardKey &&
      board?.map?.terrain?.id === next.id && board.map.terrain.field === next.field)
    if (shared?.length) note.textContent += ' Это поле также меняет цены на картах «' +
      shared.map(([id]) => id ?? home.id).join('», «') + '».'
  }
  const adjustment = mapAdjustment(ctx, { width, height, shape, background, input() {
    const ref = refs[Number(choose.value)]
    return { x: x.value.trim(), y: y.value.trim(), ref, useTarget: ref && !retain.value && Number(choose.value) !== found }
  } })
  choose.onchange = () => { update(); adjustment.update() }
  retain.control.onchange = adjustment.update
  update()
  const clear = map && !home?.atlas && button('Убрать карту', 'trash', () =>
    confirmEdit(ctx, 'Убрать карту?', 'Сохранятся сущности и их координаты. Действия с выбором клетки потребуют изменения.' +
      (list(source.campaign.scene.zones).length ? ' Зоны останутся в черновике. Для них потребуется карта.' : ''),
      'Убрать', () => {
        ctx.edit('Убрана карта', s => { s.campaign.scene.map = null }, { tool: 'select', cursor: null })
        modal.close()
      }), 'mk-danger')
  const modal = dialog(ctx, map ? 'Параметры карты' : 'Новая карта',
    stack(error?.message && box('mk-alert', error.message),
      pair(labeled('Ширина', width), labeled('Высота', height)), shape.node,
      map && row(button('Карты мира', 'link', () => { modal.close(); atlasDialog(world) }),
        graphButton(world, undefined, () => modal.close())),
      background.node, adjustment.node, hint('Для готовой разметки совместите сетку с рисунком по образцу. При тумане подложку видит только ведущий.'),
      pair(labeled('Поле X', x), labeled('Поле Y', y)),
      labeled('Источник цен', choose), retain.node, note,
      hint('Координаты начинаются с нуля. Цена 0 означает стену.' + (home?.atlas ? ' Поля X и Y общие для всех карт.' : ''))),
    () => {
      if (adjustment.previewing) return adjustment.commit()
      const ref = refs[Number(choose.value)]
      const useTarget = ref && !retain.value && Number(choose.value) !== found
      ctx.edit('Настроена карта', s => {
        if (useTarget) s.campaign.scene.map = { ...s.campaign.scene.map, terrain: ref }
        configureMap(s, inspection, { width: Number(width.value), height: Number(height.value),
          x: x.value.trim(), y: y.value.trim(), ref })
        shape.write(s, s.campaign.scene.map)
        background.write(s, s.campaign.scene.map, 'background')
      }, { ...boardPatch(ctx.state, boardKey), page: 'map', tool: 'select', camera: {}, mapFocus: null, cursor: null })
    }, { ok: map ? 'Применить' : 'Создать карту', extra: clear })
  adjustment.mount(modal)
}

function removePiece(ctx, id) {
  ctx.edit('Снята фигура · ' + id, s => {
    detachPiece(s.campaign.scene.map, id)
  }, { id, ...(ctx.state.visionId === id && { visionId: null }) })
}

function inspector(ctx, tiles, placement, errors) {
  const { pieces, reserve } = placement
  const { state, source, inspection } = ctx
  const { id, cursor, tool } = state
  const all = catalogue(source)
  const settings = mini('Параметры карты', 'settings', () => mapDialog(ctx))
  const multiple = all.size > 1 && multipleButton(ctx)
  if (state.visionId) {
    const ids = state.selectedIds || (id ? [id] : [])
    for (const key of ids) {
      const point = pieces.get(key)
      if (!point || !placement.markers.get(point.x + ',' + point.y)?.includes(key))
        return stack(heading(outOfSight(), clearButton(ctx)))
    }
  }
  if (state.selectedIds?.size > 1 && !['place', 'spawn'].includes(tool))
    return stack(groupPanel(ctx, multiple, settings), figureCatalog(ctx))
  const entity = all.get(id)?.entity
  const location = pieces.get(id)
  const map = source.campaign.scene.map
  const world = ctx.world || ctx
  const scene = world.source.campaign.scene
  const shared = otherBoards(scene, state.boardKey, id)
  const choices = [...all].filter(([key, { entity }]) =>
    pieces.has(key) || !entityInfo(source, key)?.ownerField && placeable(source, inspection, entity?.type))
  const blank = entity && isBlankEntity(world.source, id)
  const canPlace = entity && !entityInfo(source, id)?.ownerField &&
    (blank || placeable(source, inspection, entity.type))
  const hasPresence = own(map.presence, id)
  const canPrepare = hasPresence || entity && (location || canPlace) && !list(scene.participants).includes(id) &&
    presenceFields(source, inspection, entity.type).length > 0
  const appearance = canPrepare && button(hasPresence ?
    (reserve.has(id) ? 'Резерв' : 'Появление') + ' · ' + map.presence[id] : 'Появление · всегда',
  'eye', () => presenceDialog(ctx, id), 'mk-subtle', 'Настроить появление фигуры по логическому полю')
  if (appearance) appearance.dataset.maker = 'presence'
  const picker = select([['', 'Выберите фигуру'], ...choices.map(([key]) =>
    [key, entityLabel(source, key) + (reserve.has(key) ? ' · резерв' : pieces.has(key) ? ' · на карте' : ' · вне карты')])],
  choices.some(([key]) => key === id) ? id : '')
  picker.onchange = () => {
    if (!picker.value) return ctx.go({ ...clearSelection(), tool: 'select', multiple: false })
    if (state.multiple) return ctx.go(toggleId(state, picker.value))
    const pos = pieces.get(picker.value)
    ctx.go({ id: picker.value, tool: pos ? 'select' : 'place', cursor: pos ?? null, layer: null })
    if (pos) ctx.board?.focusCell(pos.x, pos.y, true)
  }
  const point = id ? location : cursor
  const { title: target, menu, location: cell, others } = cellPanel(ctx, tiles, placement, point,
    key => removePiece(ctx, key))
  if (state.visionId && point && !ctx.board.canSee(point.x, point.y))
    return inspectedPanel(state, heading(target, clearButton(ctx)), cell)
  if (tool === 'spawn') return stack(heading('Инспектор', settings), armedFigure(ctx), figureCatalog(ctx))
  const head = heading(target || (entity ? 'Фигура' : 'Сводка карты'), menu,
    tool === 'select' && multiple, settings, (point || entity) && clearButton(ctx))
  const hero = entity && box('mk-hero', portrait(source, id), stack(title(headingName(ctx, id, 'map-card')),
    box('mk-hint', blank ? 'Пустая фигура' : literal(entity.type), ' · ',
      location ? literal('(' + location.x + ', ' + location.y + ')') : 'Вне карты')))
  if (canPlace) dragSample(ctx, hero, { kind: 'move', id, label: entityLabel(source, id) })
  const selectFigure = choices.length ? row(labeled('Фигура', picker), location &&
      mini('Найти фигуру на карте', 'center', () => ctx.board?.focusCell(location.x, location.y, true))) :
      !all.size ? stack(hint(list(world.source.campaign.templates).length ?
        'Перетащите шаблон на карту или нажмите ПКМ по клетке.' :
        'Нажмите ПКМ по клетке и выберите «Пустая фигура». Заполнить её можно позже.'),
      libraryControls(world)) : blank ? null :
      stack(hint('Для размещения типу нужны числовые поля ' + map.x + ' и ' + map.y + '.'),
        button('Настроить тип', 'cube', () => typeDialog(world, entity?.type)))
  const catalog = figureCatalog(ctx)
  return inspectedPanel(state, head,
    state.multiple && hint('Выбирайте фигуры по одной. Повторный щелчок убирает фигуру из группы.'),
    !entity && !cell && mapOverview(ctx, tiles, placement),
    !entity && state.readyToPlace && row(span('mk-muted', 'Двойной щелчок для размещения'),
      literal(entityLabel(source, state.readyToPlace)), mini('Отменить расстановку', 'close',
        () => ctx.go({ readyToPlace: null, mapTap: null }))),
    cell,
    tool === 'place' && [selectFigure, catalog],
    hero,
    blank && blankSection(world, id, true),
    entity && shared.length > 0 && hint('Общие координаты с картами «' +
      shared.map(([key, board]) => board.label || key || scene.id).join('», «') + '».'),
    entity && row(canPlace &&
      active(button(location ? 'Переместить' : 'Разместить', 'place', () =>
        ctx.go(blank && !location ? { tool: 'spawn', stamp: { kind: 'move', id, label: entityLabel(source, id) } } :
          { tool: 'place' })), tool === 'place'),
    location && mini('Снять с карты', 'erase', () => removePiece(ctx, id)),
    mini('Открыть сущность', 'edit', () => ctx.go({ page: 'entities', layer: null })),
    mini('Подпись и портрет', 'image', () => appearanceDialog(world, id))),
    appearance,
    tool === 'place' && hint((!id ? 'Сначала выберите фигуру справа.' : reserve.has(id) ? 'Укажите клетку резерва.' : 'Укажите свободную клетку.') +
      ' Esc вернёт инструмент обзора.'),
    tool === 'place' && entity && !canPrepare && !list(scene.participants).includes(id) &&
      hint('Для появления по условию добавьте типу поле Boolean.'),
    others,
    errors.length > 0 && button(errors[0].message, 'alert', () => ctx.jump(errors[0]), 'mk-error'),
    tool !== 'place' && catalog,
    entity && !blank && propertyList(ctx, [id]),
    tool !== 'place' && selectFigure,
    button('Новая сущность', 'plus', () => ctx.newEntity(entity?.type)),
    !Array.isArray(map.terrain) && button('Сетка · ' + map.terrain.id + '.' + map.terrain.field, 'link',
      () => ctx.go({ page: 'entities', id: map.terrain.id, layer: null }), 'mk-subtle'))
}

const unitCostKey = 'np.maker.showUnitCost'

export function unitCostShown() {
  try { return globalThis.localStorage?.getItem(unitCostKey) === '1' } catch { return false }
}

function unitCostButton(ctx) {
  const b = active(button('Цена 1', null, () => {
    const next = !ctx.state.showUnitCost
    try { globalThis.localStorage?.setItem(unitCostKey, next ? '1' : '0') } catch { /* Session only. */ }
    ctx.go({ showUnitCost: next })
  }, 'mk-unit-cost', 'Показывать цену 1 при приближении. Остальные цены и стены остаются видны.'),
  ctx.state.showUnitCost)
  b.dataset.maker = 'show-unit-cost'
  return b
}

export function mapPage(ctx) {
  const { source, inspection, state } = ctx
  const map = source.campaign.scene?.map
  const id = source.campaign.scene?.id
  const binding = source.pack_format === 2 && get(source.campaign.map_bindings, id)
  const bound = binding && section('Карта из каталога', hint('В игре используется «' + binding +
    '». Здесь видна исходная доска. Для правки карты из пакета скопируйте её в сцену.'),
  button('Управлять привязкой', 'link', () => openPacks(ctx.world || ctx, { tab: 'maps', board: id })))
  const tiles = terrainOf(source, inspection)
  if (!map || !rectangular(tiles)) {
    const create = button(map ? 'Исправить сетку' : 'Создать карту', 'grid', () => mapDialog(ctx), 'mk-primary')
    return {
      left: stack(mini('Новая сущность', 'people', () => ctx.newEntity()), mini('Параметры карты', 'settings', () => mapDialog(ctx))),
      main: empty('map', map ? 'Проверьте сетку' : 'Стартовая карта',
        map ? 'Нет прямоугольной матрицы цен. Проверьте источник или создайте сетку в сцене.' :
          'Выберите размер, нарисуйте проходы и стены, затем расставьте фигуры.', create),
      side: stack(bound, title('Сцена'), hint('Игра может идти без карты. Выбор клетки в действии требует сетку.'),
        source.campaign.scene?.atlas && button('Карты мира', 'link', () => atlasDialog(ctx)),
        button('К кампании', 'flag', () => ctx.go({ page: 'campaign' }))),
    }
  }
  state.hiddenMapLayers ??= readMapLayers()
  state.gridOpacity ??= readGridOpacity()
  const placement = positions(source, inspection)
  const { pieces, reserve } = placement
  placement.areas = layerPreview(source.campaign.scene, tiles)
  if (state.tool === 'select') {
    const pos = pieces.get(state.id)
    if (state.id && !state.fragment) state.cursor = pos && !state.selectedIds ? { x: pos.x, y: pos.y } : null
    if (state.cursor && tiles[state.cursor.y]?.[state.cursor.x] == null) Object.assign(state, clearSelection())
  }
  const errors = mapErrors(source, inspection, placement.areas)
  const left = stack(tools.map(([key, text, tip], i) => {
    const b = active(button(text, key, () => {
      ctx.go({ tool: key })
      ctx.board?.restoreFocus()
    }, 'mk-tool', (key === 'numbers' ? 'N' : i + 1) + ' · ' + tip), state.tool === key || key === 'place' && state.tool === 'spawn')
    b.dataset.tool = key
    return b
  }), mini('Параметры карты', 'settings', () => mapDialog(ctx)))
  const caption = span('mk-muted mk-scale')
  const status = span('mk-coordinate', 'X, Y')
  const layer = state.tool === 'numbers' && numberLayer((ctx.world || ctx).source, inspection, state.boardKey, state.numberField)
  const board = chart(ctx, tiles, placement, caption, status, id => removePiece(ctx, id), layer)
  ctx.board = board
  board.home = () => {
    const p = pieces.get(state.id)
    if (p && tiles[p.y]?.[p.x] != null) board.focusCell(p.x, p.y, true)
    else ctx.message('Выберите фигуру на этой карте.')
  }
  const navigation = source.campaign.scene.atlas ?
    [mini('Карты мира', 'map', () => atlasDialog(ctx)), boardPicker(ctx)] :
    [icon('compass', 22), title(source.campaign.scene.id)]
  const unitCost = unitCostButton(ctx)
  const head = box('mk-map-head', navigation,
    badge(tiles[0].length + ' × ' + tiles.length), spacer(),
    mini('Перейти к клетке · G', 'center', board.jump), mini('Уменьшить', 'minus', () => board.zoom(0.8)),
    caption, mini('Увеличить', 'plus', () => board.zoom(1.25)), mini('Вписать карту', 'fit', () => board.zoom(0)),
    mapLayersButton(ctx, unitCost),
    active(button('Туман', 'fog', () => fogDialog(ctx), '', 'Зрение и туман'), !!map.fog),
    button('Сетка', 'grid', () => mapDialog(ctx)))
  const backdrop = map.background && !state.visionId && !state.hiddenMapLayers.has('image')
  const tip = layer ? layer.ready ? 'Числа · Alt берёт образец' : layer.reason :
    state.tool === 'spawn' ? 'Укажите клетку для «' + state.stamp.label + '». Esc отменяет выбор' :
    backdrop && state.tool === 'select' ? 'ЛКМ · перенос. ПКМ · меню. 8 · рельеф' :
    backdrop && state.tool === 'land' ? '1 · обзор подложки. Esc отменяет мазок' :
    brushFor(map, state) ? 'Левая рисует · Пробел + мышь сдвигает · Esc отменяет мазок' :
    tools.find(t => t[0] === state.tool)?.[2]
  const help = span('mk-map-tip', tip)
  help.dataset.npHint = tip
  const main = box('mk-map-panel', head, board.wrap, box('mk-map-foot', icon(state.tool === 'spawn' ? 'place' : state.tool), board.fragments.bar, board.notice, help, spacer(), status, unitCost))
  let nav
  if (tiles.length * tiles[0].length > 480) {
    board.toggleMini = () => {
      ctx.go({ hideMini: !state.hideMini })
      ctx.board?.restoreFocus()
    }
    nav = state.hideMini ? button('Мини-карта · M', 'map', board.toggleMini, 'mk-subtle') :
      box('mk-navigator', board.mini, stack(mini('Перейти к координатам', 'center', board.jump),
        mini('Свернуть мини-карту · M', 'up', board.toggleMini)))
  }
  const props = state.tool === 'zone' ? zoneInspector(ctx) :
    brushFor(map, state) ? brushPanel(ctx, tiles, layer, () => mapDialog(ctx)) : inspector(ctx, tiles, placement, errors)
  const preview = (!layer || state.visionId) && (map.fog || placement.areas.concealed || state.visionId) && (state.tool === 'sight' || state.tool === 'select' || state.visionId) &&
    sightPicker(ctx, reserve.size ? new Map([...pieces].filter(([key]) => !reserve.has(key))) : pieces)
  return { left, main, side: stack(bound, state.fragment && fragmentPanel(ctx), nav, preview, props) }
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
      if (meta.compact === false) return []
      const max = get(values, meta.maxField) ?? get(defs, field)?.max
      if (typeof value !== 'number' || typeof max !== 'number' || max <= 0) return []
      const bar = el('progress')
      bar.max = max
      bar.value = value
      bar.setAttribute('aria-label', meta.label || field)
      return [{ priority: meta.maxField ? 1 : 0,
        node: box('mk-bar', span('', meta.label || field), span('', value + '/' + max), bar) }]
    }).sort((a, b) => b.priority - a.priority).slice(0, 2).map(item => item.node)
    const card = active(button('', '', event => {
      const map = state.page === 'map'
      if ((map || state.page === 'entities') && addingToSelection(state, event))
        return ctx.go({ ...toggleId(state, id), tool: 'select' })
      const cursor = map && positions(source, inspection, all).pieces.get(id)
      ctx.go({ page: map ? 'map' : 'entities', id, layer: null, cursor: cursor || null,
        readyToPlace: map && !cursor && placeable(source, inspection, entity?.type) ? id : null,
        tool: map && ['place', 'spawn'].includes(state.tool) ? 'place' : 'select' })
      if (cursor) ctx.board?.focusCell(cursor.x, cursor.y, true)
    }, 'mk-card'), selected(state, id) && ['entities', 'map'].includes(state.page))
    card.dataset.party = id
    const waiting = state.page === 'map' && own(scene?.map?.presence, id) &&
      get(values, scene.map.presence[id]) === false
    card.append(portrait(source, id), box('mk-card-info', el('strong', '', waiting && 'Резерв · ',
      bindName(ctx, id, 'party', literal(entityLabel(source, id)), card)),
      bars.length ? bars : hint(isBlankEntity(source, id) ? 'Пустая фигура' : entity?.type)))
    if (state.page === 'map' && scene.map && !entityInfo(source, id)?.ownerField &&
      (placeable(source, inspection, entity?.type) || isBlankEntity(source, id)))
      dragSample(ctx, card, { kind: 'move', id, label: entityLabel(source, id) })
    return card
  })
  const strip = box('mk-party', box('mk-party-caption', icon('people', 23), span('', 'Состав')), cards,
    mini('Добавить сущность', 'plus', () => ctx.newEntity()), !cards.length && hint('Участники и фигуры появятся здесь.'))
  strip.dataset.scroll = 'party'
  strip.onwheel = event => {
    if (!event.deltaY || event.deltaX || event.ctrlKey || strip.scrollWidth <= strip.clientWidth) return
    event.preventDefault()
    strip.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? strip.clientWidth : 1)
  }
  return strip
}
