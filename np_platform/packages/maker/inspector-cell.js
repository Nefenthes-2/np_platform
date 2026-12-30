// The cursor inspects without arming a brush. Entity and cell actions are
// scoped to this board and point, including when opened from the keyboard.
import { isPortalZone } from '../shared/zone-layers.js'
import { entityLabel, entries, list, own } from './model.js'
import { materialAt, opaqueAt } from './landscape.js'
import { graphButton } from './atlas-forms.js'
import { hideZone, zoneDialog } from './zones.js'
import { cellMenu } from './map-menu.js'
import { outOfSight } from './map-layers.js'
import { editCellButton } from './inspector-fields.js'
import { active, badge, box, button, el, hint, mini, row, span, stack } from './ui.js'
import { clearSelection, pointSelection, selectionKind } from './selection.js'
import { inspectorUI, literal, targetButtons, targetsAt, xy, zoneKind, zoneLabel } from './selection-ui.js'

export function clearButton(ctx) {
  const b = inspectorUI(mini('Снять выбор', 'close', () => {
    ctx.go({ ...clearSelection(), tool: 'select', multiple: false })
    if (ctx.state.page === 'entities') ctx.root.querySelector('[data-maker=entity-query]')?.focus()
    else ctx.board?.restoreFocus()
  }))
  b.dataset.maker = 'clear-selection'
  return b
}

export function inspectedPanel(state, ...children) {
  const node = inspectorUI(stack(...children))
  node.classList.add('mk-selection')
  node.dataset.inspector = selectionKind(state)
  if (state.id && !state.selectedIds) node.dataset.selectedId = state.id
  if (state.cursor) node.dataset.cellKey = state.cursor.x + ',' + state.cursor.y
  if (state.inspectedZone != null) node.dataset.selectedZone = state.selectedZoneId ?? state.inspectedZone
  return node
}

export function mapOverview(ctx, tiles, placement) {
  const { scene } = ctx.source.campaign
  const label = ctx.world?.source.campaign.scene.atlas?.boards?.[ctx.state.boardKey]?.label
  return stack(row(literal(label || scene.id, 'strong'), badge(tiles[0].length + ' × ' + tiles.length)),
    row(span('mk-muted', 'Фигуры'), literal(placement.pieces.size), span('mk-muted', 'Зоны'), literal(list(scene.zones).length)),
    hint('Выберите фигуру, клетку или зону.'))
}

const visibility = value => value === 'hide' ? 'Скрыта' : value === 'show' ? 'Всегда видна' : 'По правилам обзора'
const pass = open => open ? 'Открыт' : 'Закрыт'

function facts(rows) {
  return box('mk-cell-facts', rows.filter(Boolean).flatMap(([label, value, note]) =>
    [span('mk-muted', label), box('mk-cell-value', value, note)]))
}

function cellFacts(ctx, tiles, placement, targets) {
  const { scene } = ctx.source.campaign
  const { sources, point: { x, y }, preview, visible } = targets
  const entry = materialAt(scene.map, x, y)
  const base = tiles[y][x]
  const final = placement.areas.tiles[y][x]
  const cause = (prop, source, fallback = 'Основа') => {
    if (preview || !targets.rows.length) return
    const node = source ? literal(zoneLabel(scene, source.zone)) : span('', fallback)
    node.dataset.origin = prop
    return node
  }
  const terrain = entry ? literal([entry.label, entry.badge].filter(Boolean).join(' · ')) : 'Без покрытия'
  return facts([
    ['Покрытие', terrain],
    ['Цена', literal(final), cause('cost', final ? sources.cost : sources.passable,
      final && !base ? 'Значение по умолчанию' : 'Основа')],
    ['Проход', pass(final > 0), cause('passable', sources.passable)],
    ['Обзор', opaqueAt(entry, final) ? 'Перекрывает обзор' : 'Пропускает взгляд'],
    ['Видимость', preview ? visible ? 'Видна фигуре' : 'Вне обзора' : visibility(targets.area?.visibility),
      cause('visibility', sources.visibility, 'Основа')],
  ])
}

function zoneFacts(ctx, { zone, index, layer }, point) {
  const { scene } = ctx.source.campaign
  const { logic, visual } = zone
  const edit = button('Настройка слоя', 'edit', () => zoneDialog(ctx, index), 'mk-primary')
  edit.dataset.maker = 'inspect-zone'
  const paint = mini('Кисть этой зоны', 'zone', () => {
    ctx.go({ tool: 'zone', zoneIndex: index, zonePattern: null, zoneErase: false })
    ctx.board?.restoreFocus()
  })
  const toggle = layer && mini(zone.hidden ? 'Показать зону' : 'Скрыть зону', zone.hidden ? 'eye' : 'lock',
    () => hideZone(ctx, index))
  const portal = isPortalZone(zone)
  const events = entries(logic?.events)
  const back = button('Клетка', 'grid', () => ctx.go(pointSelection(point)), 'mk-subtle')
  back.append(literal(xy(point)))
  back.dataset.maker = 'inspect-cell'
  return stack(literal(zoneLabel(scene, zone), 'strong'),
    row(badge([span('', 'Клетки'), ' · ', list(zone.cells).length]), zone.hidden && badge('Скрыто от игроков')),
    row(edit, paint, toggle), portal && graphButton(ctx, zone.id),
    !layer && facts([['Участники', !Array.isArray(zone.participants) ? 'Состав режима' :
      zone.participants.length ? literal(zone.participants.map(id => entityLabel(ctx.source, id)).join(', ')) : 'Никого']]),
    layer && facts([
      ['Оформление', visual ? literal(visual.color + ' · ' + Math.round(100 * visual.opacity) + '%') : 'Без оформления'],
      own(logic, 'passable') && ['Проход', pass(logic.passable)],
      own(logic, 'cost') && ['Цена', literal(logic.cost)],
      own(logic, 'visibility') && ['Видимость', visibility(logic.visibility)],
      events.length > 0 && ['События', literal(events.map(([, value]) => value).join(', '))],
      ...entries(logic?.properties).map(([name, value]) => [literal(name), literal(value)]),
    ]), zone.hidden && hint(portal ? 'Скрытый портал не предлагает переход.' : 'Скрытый слой продолжает действовать.'),
    back)
}

function layers(ctx, targets, finalCost) {
  const { scene } = ctx.source.campaign
  const { rows, point, preview, sources } = targets
  if (!rows.length) return hint('Слоёв нет')
  const buttons = rows.map(({ index, zone }) => {
    const b = active(button('', '', () => ctx.go({ ...pointSelection(point, null, index), tool: 'select' }),
      'mk-zone-target'), ctx.state.inspectedZone === index)
    b.dataset.inspectZone = zone.id ?? index
    b.append(span('mk-layer-number', String(index + 1)), literal(zoneLabel(scene, zone)), badge(zoneKind(zone)))
    if (zone.hidden) b.append(badge('Скрыто от игроков'))
    return b
  })
  return stack(span('mk-cell-caption', 'Слои снизу вверх'), box('mk-cell-targets', buttons),
    !preview && rows.length > 1 && box('mk-layer-note', hint('Последнее заданное свойство каждого вида определяет итог.')),
    !preview && sources.cost && finalCost === 0 &&
      hint('Стена закрывает проход независимо от цены.'))
}

export function cellPanel(ctx, tiles, placement, point, removePiece) {
  const { state } = ctx
  if (!point || tiles[point.y]?.[point.x] == null) return {}
  const targets = targetsAt(ctx, placement, point)
  if (targets.preview && !targets.visible)
    return { title: ['Клетка', ' ', literal(xy(point))], location: literal(outOfSight()) }
  const row = targets.rows.find(r => state.inspectedZone === r.index)
  const menu = mini('Действия клетки', 'grid', e => {
    const rect = e.currentTarget.getBoundingClientRect()
    cellMenu(ctx, placement, point, { clientX: rect.left, clientY: rect.bottom }, removePiece)
  })
  menu.dataset.maker = 'cell-actions'
  const title = row ? zoneKind(row.zone) : state.id ? 'Фигура' : ['Клетка', ' ', literal(xy(point))]
  const pieces = targets.ids.length > (state.id ? 1 : 0) && box('mk-cell-targets',
    targetButtons(ctx, placement, targets, { includeCell: !!state.id, includeLayers: false }))
  const location = !state.id && stack(row && zoneFacts(ctx, row, point), cellFacts(ctx, tiles, placement, targets),
    !row && editCellButton(ctx, point))
  const others = stack(pieces, (!state.id || targets.rows.length > 0) &&
    layers(ctx, targets, placement.areas.tiles[point.y][point.x]))
  return { title, menu, location, others }
}
