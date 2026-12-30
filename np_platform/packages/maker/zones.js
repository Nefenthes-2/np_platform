import { catalogue, check, copy, entries, get, list, names, record, set } from './model.js'
import { rectangular, terrainOf } from './board.js'
import { boardPicker, graphButton, showGraph } from './atlas-forms.js'
import { isLayer, isPortalZone } from '../shared/zone-layers.js'
import { adjacentLayer, layerPresets, layerPreview, moveLayer, newLayer, paintLayer } from './zone-paint.js'
import { editLayer, layerFlags } from './zone-editor.js'
import { actionDialog } from './rule-forms.js'
import {
  builtins, canonical, cellKey, checkZone, modeIds, modeName, modeUses, paintZone, removeZone, writeMode, zoneCells,
  zoneInitiativeIssue,
} from './modes.js'
import { modeDialog, modeOptions, rosterChoices } from './mode-forms.js'
import {
  active, box, button, confirmEdit, dialog, heading, hint, labeled, mini, pair, recordRow, row,
  section, select, spacer, stack,
} from './ui.js'

function zoneBrief(zone) {
  const { logic, visual } = zone
  return [visual ? (visual.texture ? 'Текстура' : 'Цвет') + ' ' + Math.round(100 * visual.opacity) + ' %' : 'Без оформления · 0 %',
    isPortalZone(zone) && 'Портал', logic?.passable === false && 'Проход закрыт',
    logic?.passable === true && 'Проход открыт', logic?.cost && 'Цена ' + logic.cost,
    logic?.visibility === 'show' && 'Открытый обзор', logic?.visibility === 'hide' && 'Скрытый обзор',
    ...Object.values(logic?.events || {}), zone.hidden && 'Скрыта'].filter(Boolean).join(' · ') || 'Логическая зона'
}

function describe(scene, zone, i) {
  if (isLayer(zone)) return (zone.label || zone.id) + ' · клеток ' + list(zone.cells).length
  return '№ ' + (i + 1) + ' · ' + modeName(scene, zone?.mode) + ' · клеток ' + list(zone?.cells).length
}

function showZone(ctx, index) {
  const zone = list(ctx.source.campaign.scene?.zones)[index]
  const cell = list(zone?.cells)[0]
  ctx.go({ page: 'map', tool: 'zone', zoneIndex: index, zonePattern: null, zoneErase: false, cursor: null })
  if (Number.isSafeInteger(cell?.x) && Number.isSafeInteger(cell?.y)) ctx.board?.focusCell(cell.x, cell.y, true)
}

function deleteZone(ctx, index) {
  const scene = ctx.source.campaign.scene
  confirmEdit(ctx, 'Удалить зону?', describe(scene, scene.zones[index], index) +
    (isLayer(scene.zones[index]) ? '. Остальные слои и основа сохранятся.' :
      '. Сетка, фигуры и разрешения на переход сохранятся.'), 'Удалить',
  () => ctx.edit('Удалена зона № ' + (index + 1), s => removeZone(s.campaign.scene, index),
    { zoneIndex: null, zonePattern: null, zoneErase: false }))
}

function policy(scene, mode) {
  const incoming = modeUses(scene, canonical(mode)).incoming
  if (!incoming.length) return 'Чтобы зона сработала для игрока, разрешите переход в исходном режиме.'
  const conditional = get(scene.modes, canonical(mode))?.enterWhen ||
    incoming.some(id => get(scene.modes, id)?.exitWhen)
  return 'Игрок может войти из «' + incoming.map(id => modeName(scene, id)).join('», «') +
    (conditional ? '» при выполнении условий.' : '».')
}

export function zonesSection(ctx) {
  const scene = ctx.source.campaign.scene
  const rows = list(scene?.zones).map((zone, i) => {
    const node = recordRow(describe(scene, zone, i), isLayer(zone) ? zoneBrief(zone) : policy(scene, zone?.mode), 'zone',
      () => zoneDialog(ctx, i), scene.map && mini('Показать зону № ' + (i + 1), 'map', () => showZone(ctx, i)),
      mini('Удалить зону № ' + (i + 1), 'trash', () => deleteZone(ctx, i)))
    node.dataset.zone = i
    return node
  })
  return section('Зоны и переходы', scene?.atlas && labeled('Открыть карту', boardPicker(ctx, 'campaign')), rows.length ? rows :
    hint('Можно менять режим, задать событие при входе или покрыть клетки текстурой.'),
  row(button(scene?.map ? 'Нарисовать зону' : 'К созданию карты', 'zone', () => showZone(ctx, null)),
    scene?.map && graphButton(ctx)))
}

export function zoneDialog(ctx, index, error) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const zone = list(scene?.zones)[index]
  if (!record(zone)) return ctx.sourceJSON()
  if (isLayer(zone)) return editLayer(ctx, index, error, showGraph)
  const target = select(modeOptions(scene), canonical(zone.mode))
  const notice = hint('')
  const roster = rosterChoices(source, zone.participants, true)
  const warning = box('mk-alert')
  warning.setAttribute('aria-live', 'polite')
  function update() {
    notice.textContent = policy(scene, target.value)
    warning.textContent = zoneInitiativeIssue(source, inspection, target.value, roster.read())
  }
  target.onchange = update
  roster.node.addEventListener('change', update)
  update()
  const tiles = layerPreview(scene, terrainOf(source, inspection)).tiles
  const occupied = zoneCells(scene, index)
  const valid = list(zone.cells).filter(cell => {
    if (!Number.isSafeInteger(cell?.x) || !Number.isSafeInteger(cell?.y) ||
      !(tiles[cell.y]?.[cell.x] > 0) || occupied.has(cellKey(cell))) return false
    occupied.set(cellKey(cell), index)
    return true
  })
  const invalid = list(zone.cells).length - valid.length
  const cleanup = invalid && rectangular(tiles) && valid.length &&
    button('Убрать недопустимые клетки · ' + invalid, 'erase', () => {
      clear = true
      cleanup.hidden = true
      cells.textContent = 'Останется клеток · ' + valid.length
    })
  let clear = false
  const cells = hint('Клеток в зоне · ' + list(zone.cells).length)
  const body = stack(error && box('mk-alert', error.message), labeled('Режим зоны', target), notice,
    roster.node, warning, cells, cleanup || null,
    invalid > 0 && !valid.length && hint('В зоне нет доступных клеток. Исправьте карту или удалите зону.'))
  let goToMap = false
  const modal = dialog(ctx, 'Зона № ' + (index + 1), body, () => {
    const show = goToMap
    goToMap = false
    const participants = roster.read()
    checkZone(scene, target.value, participants)
    const problem = zoneInitiativeIssue(source, inspection, target.value, participants)
    check(!problem, problem)
    ctx.edit('Настроена зона № ' + (index + 1), s => {
      const current = s.campaign.scene.zones[index]
      if (canonical(current.mode) !== target.value) current.mode = target.value
      set(current, 'participants', participants)
      if (clear) current.cells = copy(valid)
    }, { zoneIndex: index, zoneErase: false })
    if (show) showZone(ctx, index)
  }, { extra: scene.map && button('Применить и к карте', 'map', () => {
    goToMap = true
    modal.querySelector('form').requestSubmit()
  }) })
}

export function brushSettings(ctx) {
  const scene = ctx.source.campaign.scene
  const { zoneIndex, zoneMode, zoneErase } = ctx.state
  const zone = list(scene.zones)[zoneIndex]
  const index = record(zone) ? zoneIndex : null
  const fallback = canonical(scene.mode) === 'Fight' ? 'Travel' : 'Fight'
  const mode = zone?.mode || (modeIds(scene).includes(zoneMode) ? zoneMode : fallback)
  const layer = isLayer(zone) ? zone : !zone && ctx.state.zonePattern ? newLayer(scene, ctx.state.zonePattern) : null
  return { zone, index, mode, layer, erase: index != null && !!zoneErase }
}

export function brushZone(ctx, tiles, points) {
  const { index, mode, layer, erase } = brushSettings(ctx)
  if (layer) {
    const patch = { cursor: points.at(-1), zonePattern: null, zoneErase: erase }
    ctx.edit((erase ? 'Ластик зоны · ' : 'Кисть зоны · ') + layer.label, draft => {
      patch.zoneIndex = paintLayer(draft.campaign.scene, tiles, points, index, ctx.state.zonePattern, erase)
      if (patch.zoneIndex == null) patch.zoneErase = false
    }, patch)
    if (index == null && isPortalZone(layer)) showGraph(ctx, layer.id)
    return
  }
  const patch = { cursor: points.at(-1), zoneMode: canonical(mode), zoneErase: erase }
  ctx.edit((erase ? 'Ластик зоны · ' : 'Кисть зоны · ') + modeName(ctx.source.campaign.scene, mode), s => {
    patch.zoneIndex = paintZone(s.campaign.scene, tiles, points, index, mode, erase)
    if (patch.zoneIndex == null) patch.zoneErase = false
  }, patch)
}

function allowFromStart(ctx, mode) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const start = canonical(scene.mode), destination = canonical(mode)
  const def = get(scene.modes, start) ?? get(builtins, start)
  if (!def || start === destination || list(def.to).some(id => canonical(id) === destination)) return
  const caption = modeName(scene, start) + ' → ' + modeName(scene, destination)
  return button('Разрешить · ' + caption, 'link', () =>
    dialog(ctx, 'Разрешить переход?', stack(heading(caption),
      hint('Игроки смогут перейти из начального режима и вручную, и по этой зоне. Обратный переход не изменится.')),
    () => ctx.edit('Разрешён переход · ' + caption, s => {
      const spec = copy(get(scene.modes, start) ?? { flow: def.flow })
      spec.to = [...list(spec.to), destination]
      writeMode(s, inspection, start, start, spec)
    }), { ok: 'Разрешить' }))
}

function moveButton(ctx, index, direction) {
  const scene = ctx.source.campaign.scene
  if (adjacentLayer(scene, index, direction) == null) return
  const label = direction === -1 ? 'Ниже других слоёв' : 'Выше других слоёв'
  const shift = mini(label, direction === -1 ? 'down' : 'up', () => {
    const patch = {}
    ctx.edit('Порядок слоёв · ' + scene.zones[index].label, draft => {
      patch.zoneIndex = moveLayer(draft.campaign.scene, index, direction)
    }, patch)
  })
  shift.dataset.zoneMove = direction
  return shift
}

export function hideZone(ctx, index) {
  const zone = ctx.source.campaign.scene.zones[index]
  const hidden = !zone.hidden
  ctx.edit((hidden ? 'Скрыта зона · ' : 'Открыта зона · ') + zone.label, draft => {
    set(draft.campaign.scene.zones[index], 'hidden', hidden || undefined)
  })
}

function triggerControls(ctx, zone) {
  const events = [...new Set(entries(zone.logic?.events).map(([, name]) => name))]
  if (!events.length) return
  const types = ctx.source.rules.types
  const available = names(types)
  if (!available.length) return hint('Чтобы обработать событие, создайте тип фигуры в правилах.')
  const prior = catalogue(ctx.source).get(ctx.state.id)?.entity?.type
  const type = select(available, available.includes(prior) ? prior : available[0])
  const which = select(events)
  const slot = box('mk-row')
  function refresh() {
    const matches = entries(get(types, type.value)?.triggers).filter(([, trigger]) => trigger?.event === which.value)
    const buttons = matches.map(([key]) => button('Триггер · ' + key, 'edit',
      () => actionDialog(ctx.world || ctx, type.value, 'triggers', key)))
    const add = button('Создать триггер', 'plus', () =>
      actionDialog(ctx.world || ctx, type.value, 'triggers', undefined, which.value), 'mk-subtle')
    add.dataset.maker = 'zone-trigger'
    slot.replaceChildren(...buttons, add)
  }
  which.onchange = type.onchange = refresh
  refresh()
  return stack(pair(labeled('Тип фигуры', type), labeled('Событие зоны', which)), slot)
}

function layerTools(ctx, index, zone, erase) {
  const { state } = ctx
  const method = select([['brush', 'Кисть'], ['rect', 'Прямоугольник'], ['fill', 'Заливка']], state.zoneMethod || 'brush')
  const size = select([1, 3, 5, 9, 15], state.zoneSize || 1)
  const sizeLabel = labeled('Ширина кисти', size)
  const instructions = hint('')
  method.onchange = () => {
    state.zoneMethod = method.value
    sizeLabel.hidden = state.zoneMethod !== 'brush'
    instructions.textContent = erase ? 'Ластик действует только на выбранный слой. Последняя клетка удалит зону.' :
      method.value === 'fill' ? 'Заливка по одинаковой цене основы. Пересечения с другими слоями разрешены.' :
        'ЛКМ рисует. Shift растягивает прямоугольник. Esc отменяет мазок.'
  }
  method.onchange()
  size.onchange = () => { state.zoneSize = Number(size.value) }
  const controls = pair(labeled('Способ рисования', method), sizeLabel)
  if (index == null) {
    const { effects, art, node } = layerFlags(zone.logic, zone.visual)
    function update() {
      if (!effects.value && !art.value) {
        this.checked = true
        ctx.message('Оставьте включённой логику или оформление зоны.', true)
        return
      }
      ctx.go({ zonePattern: { ...state.zonePattern, logic: effects.value, visual: art.value } })
    }
    effects.control.onchange = art.control.onchange = update
    return stack(node, hint(zoneBrief(zone)), controls, instructions,
      hint(isPortalZone(zone) ? 'Первый мазок создаст портал и откроет граф карт.' :
        'Первый мазок создаст зону. Затем можно настроить её свойства, события и текстуру.'))
  }
  const edit = button('Свойства зоны', 'edit', () => zoneDialog(ctx, index), 'mk-primary')
  edit.dataset.maker = 'edit-zone'
  const hide = active(mini(zone.hidden ? 'Показать зону игрокам' : 'Скрыть зону от игроков',
    zone.hidden ? 'sight' : 'eye', () => hideZone(ctx, index)), zone.hidden)
  hide.dataset.maker = 'zone-hidden'
  return stack(row(edit, spacer(), hide, mini('Удалить зону', 'trash', () => deleteZone(ctx, index))),
    hint(zoneBrief(zone)), controls, instructions, triggerControls(ctx, zone),
    ctx.source.campaign.scene.zones.filter(isLayer).length > 1 &&
      row(hint('Порядок слоёв'), spacer(), moveButton(ctx, index, -1), moveButton(ctx, index, 1)),
    hint('Верхний слой рисуется последним. Из совпавших настроек действует последняя.' +
      (zone.hidden ? ' Скрытая зона сохраняет правила, но портал не срабатывает.' : '')))
}

function presetPanel(ctx, pattern) {
  const controls = layerPresets.map(({ id, label }) => {
    const btn = active(button(label, '', () => {
      ctx.go({ zonePattern: { id }, zoneErase: false })
    }), pattern?.id === id)
    btn.dataset.zonePreset = id
    return btn
  })
  const mode = active(button('Переход в режим', 'flag', () => ctx.go({ zonePattern: null })), !pattern)
  mode.dataset.zonePreset = 'mode'
  return stack(box('mk-zone-presets', controls), mode)
}

export function zoneInspector(ctx) {
  const scene = ctx.source.campaign.scene
  const { zone, index, mode, erase, layer } = brushSettings(ctx)
  const selectZone = select([['', 'Новая зона'], ...list(scene.zones).map((z, i) => [i, describe(scene, z, i)])], index ?? '')
  function choose(index) {
    ctx.go({ zoneIndex: index, zonePattern: null, zoneErase: false })
  }
  selectZone.onchange = () => choose(selectZone.value === '' ? null : Number(selectZone.value))
  const target = select(modeOptions(scene), canonical(mode))
  target.onchange = () => ctx.go({ zoneMode: target.value })
  const issue = index == null ? null : ctx.errors.find(e =>
    e.zoneIndex === index && (e.boardKey ?? null) === ctx.state.boardKey)
  const start = canonical(scene.mode)
  const legacy = !layer && stack(index == null ? labeled('Режим зоны', target) : null,
    hint(erase ? 'Стираются только клетки этой зоны. При стирании последней исчезнет сама зона.' :
      'Проведите кистью по проходимым клеткам. Первый мазок создаёт зону. Стрелки и Enter работают с клавиатуры.'),
    index != null && button('Режим и участники', 'people', () => zoneDialog(ctx, index)),
    index != null && hint(policy(scene, mode)),
    index != null && allowFromStart(ctx.world || ctx, mode),
    modeIds(scene).includes(start) && button('Переходы · ' + modeName(scene, start), 'link',
      () => modeDialog(ctx.world || ctx, start), 'mk-subtle'))
  return stack(heading('Зоны', index != null && mini('Новая зона', 'plus', () => choose(null))),
    labeled('Выбор зоны', selectZone),
    index == null ? presetPanel(ctx, ctx.state.zonePattern) : row(
      active(button('Кисть', 'zone', () => ctx.go({ zoneErase: false })), !erase),
      active(button('Ластик', 'erase', () => ctx.go({ zoneErase: true })), erase),
      spacer(), !layer && mini('Удалить зону', 'trash', () => deleteZone(ctx, index))),
    issue && button(issue.message, 'alert', () => zoneDialog(ctx, index, issue), 'mk-error'),
    layer ? layerTools(ctx, index, layer, erase) : legacy,
    graphButton(ctx, isPortalZone(zone) ? zone.id : undefined),
    button('Все режимы и зоны', 'flag', () => ctx.go({ page: 'campaign', tab: 'modes' })))
}
