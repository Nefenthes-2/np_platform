import { check, copy, get, list, record, set } from './model.js'
import { rectangular, terrainOf } from './board.js'
import { boardPicker } from './atlas-forms.js'
import {
  builtins, canonical, cellKey, checkZone, modeIds, modeName, modeUses, paintZone, removeZone, writeMode, zoneCells,
  zoneInitiativeIssue,
} from './modes.js'
import { modeDialog, modeOptions, rosterChoices } from './mode-forms.js'
import {
  active, box, button, confirmEdit, dialog, heading, hint, labeled, mini, recordRow, row,
  section, select, spacer, stack,
} from './ui.js'

function describe(scene, zone, i) {
  return '№ ' + (i + 1) + ' · ' + modeName(scene, zone?.mode) + ' · клеток ' + list(zone?.cells).length
}

function showZone(ctx, index) {
  const zone = list(ctx.source.campaign.scene?.zones)[index]
  const cell = list(zone?.cells)[0]
  ctx.go({ page: 'map', tool: 'zone', zoneIndex: index, zoneErase: false, cursor: null })
  if (Number.isSafeInteger(cell?.x) && Number.isSafeInteger(cell?.y)) ctx.board?.focusCell(cell.x, cell.y, true)
}

function deleteZone(ctx, index) {
  const scene = ctx.source.campaign.scene
  confirmEdit(ctx, 'Удалить зону?', describe(scene, scene.zones[index], index) +
    '. Сетка, фигуры и разрешения на переход сохранятся.', 'Удалить',
  () => ctx.edit('Удалена зона № ' + (index + 1), s => removeZone(s.campaign.scene, index),
    { zoneIndex: null, zoneErase: false }))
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
    const node = recordRow(describe(scene, zone, i), policy(scene, zone?.mode), 'zone',
      () => zoneDialog(ctx, i), scene.map && mini('Показать зону № ' + (i + 1), 'map', () => showZone(ctx, i)),
      mini('Удалить зону № ' + (i + 1), 'trash', () => deleteZone(ctx, i)))
    node.dataset.zone = i
    return node
  })
  return section('Зоны перехода', scene?.atlas && labeled('Открыть карту', boardPicker(ctx, 'campaign')), rows.length ? rows :
    hint('Когда игрок входит в зону, режим меняется по разрешениям исходного режима.'),
  row(button(scene?.map ? 'Нарисовать зону' : 'К созданию карты', 'zone', () => showZone(ctx, null))))
}

export function zoneDialog(ctx, index, error) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const zone = list(scene?.zones)[index]
  if (!record(zone)) return ctx.sourceJSON()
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
  const tiles = terrainOf(source, inspection)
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
  return { zone, index, mode, erase: index != null && !!zoneErase }
}

export function brushZone(ctx, tiles, points) {
  const { index, mode, erase } = brushSettings(ctx)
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

export function zoneInspector(ctx) {
  const scene = ctx.source.campaign.scene
  const { zone, index, mode, erase } = brushSettings(ctx)
  const selectZone = select([['', 'Новая зона'], ...list(scene.zones).map((z, i) => [i, describe(scene, z, i)])], index ?? '')
  selectZone.onchange = () => ctx.go({ zoneIndex: selectZone.value === '' ? null : Number(selectZone.value), zoneErase: false })
  const target = select(modeOptions(scene), canonical(mode))
  target.onchange = () => ctx.go({ zoneMode: target.value })
  const issue = index == null ? null : ctx.errors.find(e =>
    e.zoneIndex === index && (e.boardKey ?? null) === ctx.state.boardKey)
  const start = canonical(scene.mode)
  return stack(heading('Зоны перехода', index != null && mini('Новая зона', 'plus',
    () => ctx.go({ zoneIndex: null, zoneErase: false }))),
  labeled('Выбор зоны', selectZone),
  index == null ? labeled('Режим зоны', target) : row(
    active(button('Кисть', 'zone', () => ctx.go({ zoneErase: false })), !erase),
    active(button('Ластик', 'erase', () => ctx.go({ zoneErase: true })), erase),
    spacer(), mini('Удалить зону', 'trash', () => deleteZone(ctx, index))),
  hint(erase ? 'Стираются только клетки этой зоны. При стирании последней исчезнет сама зона.' :
    'Проведите кистью по проходимым клеткам. Первый мазок создаёт зону. Стрелки и Enter работают с клавиатуры.'),
  issue && button(issue.message, 'alert', () => zoneDialog(ctx, index, issue), 'mk-error'),
  index != null && button('Режим и участники', 'people', () => zoneDialog(ctx, index)),
  index != null && hint(policy(scene, mode)),
  index != null && allowFromStart(ctx.world || ctx, mode),
  modeIds(scene).includes(start) && button('Переходы · ' + modeName(scene, start), 'link',
    () => modeDialog(ctx.world || ctx, start), 'mk-subtle'),
  button('Все режимы и зоны', 'flag', () => ctx.go({ page: 'campaign', tab: 'modes' })))
}
