// Both the inspector and the cell menu place the same samples. Keep only a
// reference to a catalogue entry between gestures, never the entity contents.
import {
  assetOf, check, copy, entityInfo, entityLabel, list, setHidden,
} from './model.js'
import { markerPiece } from './board.js'
import { addingToSelection, pointSelection, selected as isSelected, toggleId } from './selection.js'
import { inspectorUI, literal, targetsAt, zoneLabel } from './selection-ui.js'
import { blankFigure, mapChoices, mapDestination, needsValues, placeChoice, placedSelection } from './map-catalog.js'
import { appearanceDialog } from './entities.js'
import { copyToCell, instanceDialog, openEntityLibrary } from './entity-library-forms.js'
import { isBlankEntity } from './entity-library.js'
import { listName } from './inline-rename.js'
import { hideZone, zoneDialog } from './zones.js'
import { box, button, el, hint, icon, input, item, mini, picture, row, spacer, stack } from './ui.js'

const pending = new WeakMap()
const transfers = new WeakMap()
let transferId = 0
const mime = 'application/x-np-maker-piece'
const labels = { blank: 'Пустая фигура', templates: 'Шаблон', types: 'Тип', move: 'Переместить', entities: 'Копия' }

function options(ctx) {
  return mapChoices((ctx.world || ctx).source, ctx.inspection, ctx.state.boardKey)
}

function ref({ kind, id, label }) { return { kind, id, label } }

export function pendingPlacement(ctx) { return pending.has(ctx.root) }

// A new project can replace the chart while its predecessor is being checked.
// The old response must neither keep the new chart busy nor finish a newer task.
export function disposePlacement(ctx, wrap) {
  if (pending.get(ctx.root)?.wrap === wrap) pending.delete(ctx.root)
  if (transfers.get(ctx.root)?.board?.wrap === wrap) transfers.delete(ctx.root)
}

export function cancelPlacement(ctx) {
  const operation = pending.get(ctx.root)
  if (!operation) return false
  pending.delete(ctx.root)
  operation.wrap.removeAttribute('aria-busy')
  ctx.message('Расстановка отменена.')
  return true
}

export async function putSample(ctx, selected, point) {
  const world = ctx.world || ctx
  const { root, state, source, inspection, board } = world
  if (pending.has(root) || !board) return
  const { wrap } = board
  const task = { wrap }
  try {
    check(!world.checking && !inspection?.errors?.length, 'Дождитесь успешной проверки проекта.')
    const entry = options(ctx).find(row => row.kind === selected.kind && row.id === selected.id)
    check(entry, 'Образец недоступен. Выберите другой.')
    const destination = mapDestination(source, state.boardKey, point)
    if (entry.kind === 'entities') return copyToCell(world, inspection, entry, destination)
    if (['templates', 'types'].includes(entry.kind) && needsValues(source, inspection, entry, destination))
      return instanceDialog(world, inspection, entry, undefined, null, destination)
    const project = { ...source, campaign: copy(source.campaign) }
    if (entry.kind === 'blank' || entry.kind === 'move' && isBlankEntity(source, entry.id))
      project.rules = { ...source.rules, types: { ...source.rules.types } }
    const id = placeChoice(project, inspection, entry, destination)
    pending.set(root, task)
    wrap.setAttribute('aria-busy', 'true')
    let result
    try {
      result = await world.api.inspect(project)
    } catch (error) {
      if (pending.get(root) === task) throw error
      return
    }
    if (pending.get(root) !== task || world.source !== source || world.board !== board ||
      !wrap.isConnected || root.closest('[hidden]') || document.querySelector('dialog[open]')) return
    check(Array.isArray(result?.errors), 'Не получен результат проверки.')
    check(!result.errors.length, result.errors[0]?.message || 'Проверьте значения и связи.')
    pending.delete(root)
    wrap.removeAttribute('aria-busy')
    const label = entry.kind === 'move' ? 'Расстановка' : 'Новая фигура'
    world.edit(label + ' · ' + entityLabel(project, id), draft => {
      draft.campaign = project.campaign
      if (source.rules !== project.rules) draft.rules = project.rules
    }, placedSelection(id, destination), result)
    world.board?.restoreFocus()
  } catch (error) {
    world.message(error.message, true)
  } finally {
    if (pending.get(root) === task) {
      pending.delete(root)
      wrap.removeAttribute('aria-busy')
    }
  }
}

export function dragSample(ctx, node, sample) {
  node.draggable = true
  node.ondragstart = event => {
    if (ctx.checking || !ctx.board || pendingPlacement(ctx) || document.querySelector('dialog[open]'))
      return event.preventDefault()
    const token = String(++transferId)
    transfers.set(ctx.root, { node, token, sample: ref(sample), board: ctx.board })
    event.dataTransfer.effectAllowed = sample.kind === 'move' ? 'move' : 'copy'
    event.dataTransfer.setData(mime, token)
    node.classList.add('mk-lifting')
  }
  node.ondragend = () => {
    if (transfers.get(ctx.root)?.node === node) transfers.delete(ctx.root)
    node.classList.remove('mk-lifting')
    ctx.board?.endDrop?.()
  }
  for (const img of node.querySelectorAll('img')) img.draggable = false
  return node
}

export function draggedSample(ctx, event, drop) {
  const current = transfers.get(ctx.root)
  if (!current || current.board !== ctx.board || !current.node.isConnected || !event.dataTransfer?.types.includes(mime)) return
  if (drop) {
    transfers.delete(ctx.root)
    if (current.token !== event.dataTransfer.getData(mime)) return
  }
  return current.sample
}

function catalogueRows(ctx, entries, activate, dragging, first) {
  const { state, source } = ctx
  const filter = input(dragging ? state.figureQuery || '' : '', 'Найти по имени, типу или ID', 'search')
  filter.setAttribute('aria-label', 'Поиск фигур и шаблонов')
  filter.dataset.maker = 'figure-query'
  const list = box('mk-figure-list')
  if (dragging) list.dataset.scroll = 'figure-list'
  const note = hint('')
  const more = button('Показать ещё', 'down', () => populate(false))
  const indexed = entries.filter(entry => entry.kind !== 'blank').map(entry => ({
    entry, text: [entry.id, entry.label, entry.entity?.type, labels[entry.kind]].join(' ').toLowerCase(),
  }))
  let matches, offset
  function populate(reset = true) {
    if (reset) {
      list.replaceChildren()
      const query = filter.value.trim().toLowerCase().split(/\s+/)
      matches = indexed.filter(({ text }) => query.every(term => text.includes(term)))
      offset = 0
    }
    const items = matches.slice(offset, offset + 36).map(({ entry }) => {
      const { id, kind, label } = entry
      const title = kind === 'move' ? (entry.placed ? 'Переместить' : 'Поставить') : labels[kind]
      const info = entry.ui || kind === 'move' && entityInfo(source, id)
      const glyph = info?.portrait ? picture(assetOf(source, info.portrait), label, 'user', true) :
        info?.icon || { move: 'place', types: 'cube', templates: 'book', entities: 'copy' }[kind]
      const type = kind === 'move' && isBlankEntity((ctx.world || ctx).source, id) ? 'Пустая фигура' : entry.entity?.type
      const detail = [title, type !== label && type, id !== label && id]
        .filter(Boolean).join(' · ')
      const line = item(label, detail, glyph, event => {
        if (dragging && kind === 'move' && addingToSelection(state, event))
          ctx.go({ ...toggleId(state, id), tool: 'select' })
        else activate(entry)
      }, dragging && (state.tool === 'spawn' && state.stamp.kind === kind && state.stamp.id === id ||
        state.tool === 'select' && kind === 'move' && isSelected(state, id)))
      line.dataset.figureKind = kind
      line.dataset.figureId = id
      if (dragging && ['move', 'entities', 'templates'].includes(kind))
        listName(ctx, line, id, 'map-' + kind, { template: kind === 'templates' })
      line.dataset.npHint = [title, label, id].join(' · ')
      return dragging ? dragSample(ctx, line, entry) : line
    })
    offset += items.length
    list.append(...items)
    more.hidden = offset >= matches.length
    if (!more.hidden) list.append(more)
    note.hidden = !!matches.length
    note.textContent = indexed.length ? 'Нет совпадений' : 'Добавьте тип с двумя числовыми координатами или начните с пустой фигуры.'
    if (reset) list.scrollTop = 0
  }
  filter.oninput = () => {
    if (dragging) state.figureQuery = filter.value
    populate()
  }
  filter.onkeydown = event => {
    if (event.key === 'Enter' && matches.length) {
      event.preventDefault()
      list.querySelector('button')?.click()
    } else if (event.key === 'Escape' && filter.value) {
      event.preventDefault()
      filter.value = ''
      filter.oninput()
    }
  }
  populate()
  return box('mk-figure-choices', first, indexed.length > 0 && filter, list, note)
}

function startPlacement(ctx, entry) {
  ctx.go({ tool: 'spawn', stamp: ref(entry) })
  ctx.board?.restoreFocus()
}

export function figureCatalog(ctx) {
  const { state } = ctx
  const contents = stack()
  const details = el('details', 'mk-figure-catalog',
    el('summary', '', icon('book'), 'Фигуры и шаблоны'), contents)
  details.dataset.maker = 'map-catalog'
  function populate() {
    if (contents.childElementCount) return
    if (ctx.checking || ctx.inspection?.errors?.length) {
      contents.append(hint('Дождитесь успешной проверки проекта.'))
      return
    }
    const blank = button(blankFigure.label, 'plus', () => startPlacement(ctx, blankFigure), 'mk-primary')
    blank.dataset.figureKind = 'blank'
    contents.append(hint('Перетащите на карту или выберите и укажите клетку.'),
      catalogueRows(ctx, options(ctx), entry => startPlacement(ctx, entry), true, dragSample(ctx, blank, blankFigure)))
  }
  if (state.tool === 'place' || state.tool === 'spawn' || state.catalogOpen) {
    details.open = true
    populate()
  }
  details.ontoggle = () => {
    if (!details.isConnected) return
    if (state.tool === 'select') state.catalogOpen = details.open
    if (details.open) populate()
  }
  return details
}

export function armedFigure(ctx) {
  const { stamp } = ctx.state
  return box('mk-armed-figure', row(icon('place'), el('strong', '', stamp.label), spacer(),
    mini('Отменить расстановку · Esc', 'close', () => ctx.go({ tool: 'select', stamp: null }))),
  hint((stamp.kind === 'move' ? 'Переместить на клетку.' : 'Создать на клетке.') + ' Esc отменяет выбор.'))
}

export function editMapFigure(ctx, id) {
  appearanceDialog(ctx.world || ctx, id, true)
}

export function cellMenu(ctx, placement, point, anchor, removePiece) {
  const { root, state, source } = ctx
  if (document.querySelector('dialog[open]')) return
  const world = ctx.world || ctx
  const original = world.source
  const { x, y } = point
  const key = x + ',' + y
  const targets = targetsAt(ctx, placement, point)
  const { ids } = targets
  const prepared = state.readyToPlace || state.id
  const selected = markerPiece(ids, state.id)
  const scene = source.campaign.scene
  function selectTarget(id = null, index = null) {
    ctx.go({ ...pointSelection(point, id, index), tool: 'select' })
  }
  if (state.tool === 'select') {
    const currentZone = targets.rows.find(row => row.index === state.inspectedZone)
    ctx.go(pointSelection(point, currentZone ? null : selected, currentZone?.index))
  }
  const modal = el('dialog', 'mk-cell-menu')
  modal.dataset.maker = 'cell-menu'
  modal.setAttribute('aria-label', 'Клетка ' + x + ', ' + y)
  const done = action => () => {
    modal.close()
    if (original !== world.source) return
    try { action() } catch (error) { ctx.message(error.message, true) }
  }
  function command(id, label, glyph, action, cls = '') {
    const control = button(label, glyph, done(action), cls)
    control.dataset.cellAction = id
    return control
  }
  const inspectCell = inspectorUI(command('cell', 'Клетка', 'grid', () => selectTarget(), 'mk-subtle'))
  inspectCell.append(literal('(' + x + ', ' + y + ')'))
  const header = row(inspectCell, spacer(),
    mini('Закрыть', 'close', () => modal.close()))
  const body = box('mk-cell-actions')
  modal.append(header, body)
  let primary
  for (const id of selected ? [selected, ...ids.filter(id => id !== selected)] : []) {
    const name = entityLabel(source, id)
    const hidden = list(scene.hidden).includes(id)
    const edit = command('edit', 'Изменить', 'edit', () => {
      selectTarget(id)
      editMapFigure(ctx, id)
    })
    primary ??= edit
    const hide = command('visibility', hidden ? 'Показать игрокам' : 'Скрыть от игроков',
      hidden ? 'eye' : 'lock', () => world.edit((hidden ? 'Открыта фигура · ' : 'Скрыта фигура · ') + id,
        project => setHidden(project.campaign.scene, id, !hidden), placedSelection(id, point)))
    const blank = isBlankEntity(original, id)
    const next = blank ? command('fill', 'Заполнить по образцу', 'book', () => {
      selectTarget(id)
      openEntityLibrary(world, id)
    }) :
      command('copy', 'Копия на другой клетке', 'copy', () => startPlacement(ctx,
        { kind: 'entities', id, label: name }))
    const pick = command('select', '', 'people', () => selectTarget(id), 'mk-subtle')
    pick.append(literal(name, 'strong'))
    if (placement.reserve.has(id)) pick.append(inspectorUI(span('mk-muted', 'Резерв')))
    const entry = stack(pick,
      row(edit, hide), next, command('remove', 'Снять с карты', 'erase', () => removePiece(id)))
    entry.dataset.cellFigure = id
    body.append(entry)
  }
  for (const { zone, index, layer } of targets.rows) {
    const choose = command('select-zone', '', 'zone', () => selectTarget(null, index), 'mk-subtle')
    choose.append(literal(zoneLabel(scene, zone)))
    const edit = inspectorUI(command('zone', '', 'edit', () => {
      selectTarget(null, index)
      zoneDialog(ctx, index)
    }, 'mk-mini'))
    edit.dataset.npHint = 'Настройка слоя'
    edit.setAttribute('aria-label', edit.dataset.npHint)
    const entry = box('mk-cell-layer', choose, row(edit, layer &&
      command('zone-visibility', zone.hidden ? 'Показать зону' : 'Скрыть зону',
        zone.hidden ? 'eye' : 'lock', () => { selectTarget(null, index); hideZone(ctx, index) })))
    entry.dataset.cellZone = zone.id ?? index
    body.append(entry)
  }
  const free = !placement.cells.has(key) && placement.areas.tiles[y][x] > 0
  if (free && !ctx.checking && !ctx.inspection?.errors?.length) {
    const place = entry => putSample(ctx, entry, point)
    const blank = command('blank', blankFigure.label, 'plus', () => place(blankFigure), 'mk-primary')
    primary ??= blank
    if (state.tool === 'spawn') {
      primary = command('place', 'Поставить · ' + state.stamp.label, 'place', () => place(state.stamp))
      body.append(primary)
    }
    const choices = options(ctx)
    const current = choices.find(entry => entry.kind === 'move' && entry.id === prepared)
    if (current && !current.placed && state.tool !== 'spawn') body.append(command('place',
      'Поставить · ' + current.label, 'place', () => place(current)))
    body.append(catalogueRows(ctx, choices, entry => done(() => place(entry))(), false, blank))
  } else if (!ids.length) {
    body.append(hint(free ? 'Дождитесь успешной проверки проекта.' : 'Клетка закрыта для размещения.'))
  }
  body.append(command('new-zone', 'Кисть зон', 'zone', () =>
    ctx.go({ ...pointSelection(point), tool: 'zone', zoneIndex: null, zonePattern: null, zoneErase: false })))
  modal.onpointerdown = event => {
    if (event.target !== modal) return
    const r = modal.getBoundingClientRect()
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)
      modal.close()
  }
  modal.onkeydown = event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
    event.preventDefault()
    const actions = [...body.querySelectorAll('button,input')].filter(n => n.getClientRects().length)
    const index = actions.indexOf(document.activeElement)
    actions[(index + (event.key === 'ArrowDown' ? 1 : -1) + actions.length) % actions.length]?.focus()
  }
  modal.onclose = () => {
    modal.remove()
    if (document.activeElement === document.body && !document.querySelector('dialog[open]'))
      world.board?.restoreFocus()
  }
  root.append(modal)
  modal.showModal()
  modal.style.left = Math.max(6, Math.min(innerWidth - modal.offsetWidth - 6, anchor.clientX + 4)) + 'px'
  modal.style.top = Math.max(6, Math.min(innerHeight - modal.offsetHeight - 6, anchor.clientY + 4)) + 'px'
  const focused = primary || body.querySelector('button')
  focused?.focus({ preventScroll: true })
}
