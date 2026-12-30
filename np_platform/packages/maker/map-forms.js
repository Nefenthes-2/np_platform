import {
  catalogue, check, copy, entityLabel, entries, fieldUI, fieldsOf, get, list, names, numeric, own, record, same, set,
  updateList, valuesOf,
} from './model.js'
import {
  badgeProblem, checkEntry, checkFog, deleteMaterial, ensureLandscape, layerErrors, makeLandscape, materialAt, materialColor, materials,
  nextCode, opaqueAt, palette, resizeLandscape, selectedMaterial, validColor,
} from './landscape.js'
import { place, placeable, positions, presenceFields, rectangular, setPresence, terrainOf } from './board.js'
import { checkOtherPositions } from './atlas.js'
import { resolvedMap } from './grid-settings.js'
import { isHex } from '../engine/grid.js'
import { prepareNumbers } from './numbers.js'
import { obstacleDialog } from './obstacle-forms.js'
import {
  active, badge, box, button, confirmEdit, dialog, el, heading, hint, input, labeled, mini, pair, row, select,
  spacer, stack, toggle,
} from './ui.js'

const opacityChoices = [['auto', 'По цене клетки'], ['block', 'Перекрывает'], ['clear', 'Пропускает']]
const opacityOf = entry => entry?.opaque == null ? 'auto' : entry.opaque ? 'block' : 'clear'
const materialLabel = (code, entry) => code + ' · ' + (entry?.label || '?') +
  (entry?.badge ? ' · «' + entry.badge + '»' : '') +
  (entry?.opaque === true ? ' · закрыто' : entry?.opaque === false ? ' · прозрачно' : '')

export function jumpDialog(ctx) {
  const tiles = terrainOf(ctx.source, ctx.inspection)
  if (!rectangular(tiles)) return
  const p = ctx.board?.focusPoint() ?? ctx.state.cursor
  const x = input(p?.x ?? 0, '', 'number'), y = input(p?.y ?? 0, '', 'number')
  const width = tiles[0].length, height = tiles.length
  for (const [field, size] of [[x, width], [y, height]]) {
    field.required = true
    field.min = 0
    field.max = size - 1
    field.step = 1
  }
  const modal = dialog(ctx, 'Перейти к клетке', stack(pair(labeled('X', x), labeled('Y', y)),
    hint('X от 0 до ' + (width - 1) + ', Y от 0 до ' + (height - 1) + '. Переход не меняет карту.')),
  () => {
    const cursor = { x: Number(x.value), y: Number(y.value) }
    modal.close()
    ctx.go({ cursor, id: null, mapFocus: cursor, layer: null, readyToPlace: null })
    ctx.board?.focusCell(cursor.x, cursor.y, true)
  }, { cls: 'mk-narrow', ok: 'Перейти' })
  x.select()
}

export function presenceDialog(ctx, id, issue) {
  const { source, inspection, state } = ctx
  const { scene } = source.campaign
  const { map } = scene
  const all = catalogue(source)
  const entity = all.get(id)?.entity
  const values = valuesOf(source, inspection, id, entity)
  const original = get(map.presence, id)
  const positioned = list(map.pieces).includes(id)
  const fields = list(scene.participants).includes(id) ? [] : presenceFields(source, inspection, entity?.type)
  const field = select([['', positioned ? 'Всегда на карте' : 'Без условия'], ...fields.map(([name, def]) => {
    const label = fieldUI(source, entity.type, name).label
    return [name, (label && label !== name ? label + ' · ' : '') + name + (def.computed ? ' · формула' : '')]
  })], original ?? '')
  const tiles = terrainOf(source, inspection)
  const axis = (key, prop, size) => {
    const value = get(values, key)
    const control = input(positioned ? value ?? '' : (state.cursor?.[prop] ?? value ?? 0), '', 'number')
    control.min = 0
    control.max = size - 1
    control.step = 1
    control.readOnly = !placeable(source, inspection, entity?.type)
    return control
  }
  const x = axis(map.x, 'x', tiles[0]?.length ?? 0), y = axis(map.y, 'y', tiles.length)
  const point = pair(labeled('X появления', x), labeled('Y появления', y))
  const status = box('mk-preview')
  const note = hint('')
  const cleanup = !positioned && own(map.presence, id)
  function update() {
    const active = !field.value || get(values, field.value)
    const clear = cleanup && !field.value
    point.hidden = clear || !entity
    x.disabled = y.disabled = point.hidden
    x.required = y.required = !point.hidden
    status.textContent = clear ? 'Лишняя привязка будет удалена.' :
      active === false ? 'Нет · в начале партии фигура в резерве. Она не занимает клетку.' :
        active === true ? 'Фигура занимает клетку с начала партии.' : 'Проверьте значение логического поля.'
    const occupants = positions(source, inspection, all).cells.get(x.value + ',' + y.value)
    const blocker = occupants?.find(key => key !== id)
    const condition = active !== false
    note.textContent = point.hidden ? '' : blocker ? 'Здесь находится ' + entityLabel(source, blocker) + '. ' +
      (condition ? 'Выберите другую клетку.' : 'До появления резерва освободите клетку.') :
      tiles[y.value]?.[x.value] === 0 ? 'Перед появлением откройте проход на этой клетке.' : ''
  }
  field.onchange = x.oninput = y.oninput = update
  update()
  return dialog(ctx, 'Появление · ' + entityLabel(source, id), stack(issue && box('mk-alert', issue.message),
    labeled('Поле появления', field), status, point, note,
    hint('Условие действует только на этой карте. Координаты общие для всех карт фигуры.'),
    hint('Пока поле равно «Нет», игроки не видят фигуру. Автор видит метку «Р». При значении «Да» нужна свободная проходимая клетка. Иначе действие отменится.'),
    fields.length ? hint('Поле меняют правила. Начальное значение обычного поля настраивается у сущности.') :
      hint('Для условия нужна фигура вне состава участников с полем Boolean.')),
  () => {
    const key = field.value || undefined
    const cursor = { x: Number(x.value), y: Number(y.value) }
    const clear = cleanup && !key
    const move = !positioned || cursor.x !== get(values, map.x) || cursor.y !== get(values, map.y)
    if (!clear && move) checkOtherPositions((ctx.world || ctx).source, inspection, state.boardKey, id, cursor.x, cursor.y)
    ctx.edit('Появление · ' + id, s => {
      const current = s.campaign.scene.map
      if (!clear && !positioned) current.pieces = updateList(current.pieces, id, true)
      setPresence(s, inspection, id, key)
      if (clear) return
      if (move) place(s, inspection, id, cursor.x, cursor.y)
      else if (key !== original && !issue) {
        const { cells, reserve } = positions(s, inspection)
        if (!reserve.has(id)) {
          check(tiles[cursor.y]?.[cursor.x] > 0, 'Укажите проходимую клетку.')
          check(!cells.get(cursor.x + ',' + cursor.y)?.some(other => other !== id),
            'Для активной фигуры выберите свободную клетку.')
        }
      }
    }, { id, tool: 'select', cursor: clear ? null : cursor, visionId: state.visionId === id ? null : state.visionId })
    if (!clear) ctx.board?.focusCell(cursor.x, cursor.y, true)
  }, { focus: field, ok: positioned || cleanup ? 'Применить' : 'Разместить' })
}

export function fogDialog(ctx) {
  const { source, inspection } = ctx
  const map = source.campaign.scene?.map
  if (!map) return
  const before = map.fog
  const enabled = toggle('Включить туман для игроков', own(map, 'fog'))
  const radius = input(before?.radius ?? 7, '', 'number')
  radius.min = 1
  radius.max = 64
  radius.step = 1
  const memory = toggle('Запоминать разведанную местность', before?.memory !== false)
  const fields = new Map(), conflicts = new Set(), all = catalogue(source)
  for (const id of list(map.pieces)) {
    const entity = all.get(id)?.entity
    for (const [key, spec] of entries(fieldsOf(source, inspection, entity?.type))) {
      if (!['Number', 'Number?'].includes(spec.type)) { conflicts.add(key); continue }
      if (!fields.has(key)) fields.set(key, [])
      fields.get(key).push(id)
    }
  }
  for (const key of conflicts) fields.delete(key)
  const field = select([['', 'Одинаковый радиус'], ...[...fields].map(([key, ids]) =>
    [key, key + ' · фигур ' + ids.length])], before?.field || '')
  const sample = hint('')
  function update() {
    const ids = fields.get(field.value)
    if (!field.value) sample.textContent = 'Для всех фигур используется общий радиус.'
    else if (!ids) sample.textContent = 'У размещённых фигур нет этого числового поля. Проверьте правила.'
    else {
      const examples = ids.slice(0, 3).map(id => {
        const value = get(valuesOf(source, inspection, id, all.get(id)?.entity), field.value)
        return entityLabel(source, id) + ' · ' + (Number.isFinite(value) ? Math.min(64, Math.max(0, value)) : '—')
      })
      sample.textContent = examples.join(', ') + '. При отсутствии поля действует общий радиус.'
    }
  }
  field.onchange = update
  update()
  const settings = stack(pair(labeled('Радиус зрения', radius, 'Целое число от 1 до 64.'),
    labeled('Поле зрения фигуры', field, 'Числовое поле, в том числе формула.')), sample, memory.node,
  hint('Память следует за фигурой и хранит местность. Положения скрывшихся за туманом фигур в памяти нет.'))
  enabled.control.onchange = () => {
    settings.hidden = !enabled.value
    radius.disabled = !enabled.value
  }
  enabled.control.onchange()
  dialog(ctx, 'Зрение и туман', stack(enabled.node, settings,
    hint('Игрок видит объединённый обзор своих назначенных и подтверждённых фигур. Ведущий и автор видят карту целиком.'),
    hint('Кисть «Зрение» меняет препятствия для взгляда. Само препятствие видно.')),
  () => ctx.edit('Зрение и туман', s => {
    const target = s.campaign.scene.map
    if (!enabled.value) { delete target.fog; return }
    check(!conflicts.has(field.value), 'Это поле должно быть числовым у всех фигур, у которых оно есть.')
    const fog = record(before) ? copy(before) : {}
    fog.radius = numeric(radius.value, 'Радиус')
    set(fog, 'field', field.value || undefined)
    if (!memory.value || own(fog, 'memory')) fog.memory = memory.value
    checkFog(fog)
    target.fog = fog
  }, { visionId: null }), { focus: enabled.control })
}

export function sightPicker(ctx, pieces) {
  const { state, source } = ctx
  const options = [['', 'Вся карта'], ...[...pieces].map(([key]) => {
    const name = entityLabel(source, key)
    return [key, name === key ? name : name + ' · ' + key]
  })]
  const selected = pieces.has(state.visionId) ? state.visionId : ''
  const picker = select(options, selected)
  picker.onchange = () => {
    const pos = pieces.get(picker.value)
    ctx.go({ visionId: picker.value || null,
      ...(picker.value && state.inspectedZone != null ? { inspectedZone: null } : {}) })
    if (pos) ctx.board?.focusCell(pos.x, pos.y, true)
  }
  return stack(labeled('Обзор от фигуры', picker), selected &&
    hint('Показана прямая видимость одной фигуры. Права и память игрока проверяются в партии.'))
}

function cellBadge(value) {
  // A text input silently strips pasted line breaks. A one-row textarea lets
  // us report them and count Unicode code points instead of UTF-16 units.
  const field = el('textarea', 'mk-cell-badge')
  field.dataset.maker = 'material-badge'
  field.rows = 1
  field.wrap = 'off'
  field.spellcheck = false
  field.placeholder = 'Например, Лес'
  field.value = typeof value === 'string' ? value : ''
  const note = el('span')
  function validate() {
    const problem = field.value && badgeProblem(field.value)
    field.setAttribute('aria-invalid', String(!!problem))
    note.classList.toggle('mk-alert', !!problem)
    note.setAttribute('role', problem ? 'alert' : 'status')
    note.textContent = problem || [...field.value].length + ' из 6. Пустое поле убирает подпись.'
    return !problem
  }
  field.oninput = validate
  field.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    field.form.requestSubmit()
  }
  validate()
  return { node: labeled('Подпись на клетке', field, note), field, validate }
}

function materialDialog(ctx, code, repairBadge = false) {
  const map = ctx.source.campaign.scene.map
  const tiles = terrainOf(ctx.source, ctx.inspection)
  const legend = palette(map)
  const original = get(legend, code)
  const id = code ?? nextCode(legend)
  if (!id) return ctx.message('Все 62 кода заняты. Уберите одно из покрытий.', true)
  // Imported labels can contain line breaks. Display a one-line version, but
  // keep the exact original when only the badge or other properties change.
  const initialName = typeof original?.label === 'string' ? original.label.replace(/\r\n?|\n/g, ' ') : ''
  const name = input(initialName, 'Название покрытия')
  name.maxLength = 120
  const caption = cellBadge(original?.badge)
  const kind = select(materials.map(([, kind, title]) => [kind, title]), original?.kind || 'grass')
  const opacity = select(opacityChoices, opacityOf(original))
  const custom = toggle('Свой цвет', own(original, 'color'))
  const swatch = input(materialColor(original, 1), '', 'color')
  const color = input(original?.color || swatch.value, '#RRGGBB')
  swatch.setAttribute('aria-label', 'Выбрать цвет')
  swatch.oninput = () => { color.value = swatch.value.toUpperCase() }
  color.oninput = () => { if (validColor(color.value)) swatch.value = color.value }
  const controls = row(swatch, labeled('Цвет покрытия', color))
  custom.control.onchange = () => { controls.hidden = !custom.value }
  custom.control.onchange()
  kind.onchange = () => {
    if (!custom.value) {
      swatch.value = materialColor({ kind: kind.value }, 1)
      color.value = swatch.value
    }
  }
  dialog(ctx, (original ? 'Покрытие' : 'Новое покрытие') + ' · ' + id,
    stack(repairBadge && hint('Исправьте подпись из проекта или оставьте поле пустым, чтобы её убрать.'),
      pair(labeled('Название покрытия', name), caption.node),
      pair(labeled('Вид местности', kind), labeled('Препятствие для взгляда', opacity)),
      custom.node, controls, hint('По цене клетки взгляд перекрывают только клетки с нулевой ценой. Для отдельной клетки есть кисть «Зрение».'),
      hint(original ? 'Изменения затронут все клетки с кодом «' + id + '». Чтобы подписать одну клетку, создайте отдельное покрытие.' :
        'Нанесите новое покрытие на нужные клетки кистью «Рельеф».')),
  () => {
    if (!caption.validate()) { caption.field.focus(); return false }
    const entry = record(original) ? copy(original) : {}
    if (!original || name.value !== initialName) entry.label = name.value.trim()
    entry.kind = kind.value
    set(entry, 'color', custom.value ? color.value.trim() : undefined)
    set(entry, 'opaque', opacity.value === 'auto' ? undefined : opacity.value === 'block')
    set(entry, 'badge', caption.field.value || undefined)
    checkEntry(entry)
    if (same(entry, original)) return
    ctx.edit('Покрытие · ' + entry.label, s => {
      const current = s.campaign.scene.map
      // Validate the edited entry above. A second bad badge in an imported
      // draft must not prevent fixing the first one.
      const target = current.landscape ?? ensureLandscape(current, tiles)
      set(target.legend, id, entry)
    }, { material: id })
  }, { focus: repairBadge ? caption.field : name })
}

function removeMaterial(ctx, code) {
  const map = ctx.source.campaign.scene.map
  const { legend, rows } = map.landscape
  const usage = rows.reduce((count, row) => count + row.split(code).length - 1, 0)
  const other = entries(legend).filter(([id]) => id !== code).map(([id, entry]) => [id, materialLabel(id, entry)])
  const replacement = select([['', 'Выберите покрытие'], ...other])
  confirmEdit(ctx, 'Убрать «' + legend[code].label + '»?', stack(hint('Клеток с этим покрытием · ' + usage),
    usage > 0 && labeled('Покрытие на замену', replacement),
    hint('Цены останутся прежними. Проверьте прозрачность нового покрытия.')), 'Убрать', () =>
    ctx.edit('Убрано покрытие · ' + code, s => deleteMaterial(s.campaign.scene.map, code, replacement.value),
      { material: replacement.value || other[0][0] }))
}

function resetButton(ctx) {
  return button('Убрать ландшафт', 'trash', () =>
    confirmEdit(ctx, 'Убрать ландшафт?', 'Исчезнут палитра и индивидуальные настройки обзора. Останутся цены, фигуры и настройки тумана.',
      'Убрать', () => ctx.edit('Убран ландшафт', s => { delete s.campaign.scene.map.landscape },
        { material: null })), 'mk-subtle')
}

export function repairDialog(ctx, reason) {
  const tiles = terrainOf(ctx.source, ctx.inspection)
  if (!rectangular(tiles)) return ctx.sourceJSON()
  const invalid = entries(ctx.source.campaign.scene.map?.landscape?.legend).find(([key, entry]) =>
    /^[a-zA-Z0-9]$/.test(key) && record(entry) && own(entry, 'badge') && badgeProblem(entry.badge))
  if (invalid) return materialDialog(ctx, invalid[0], true)
  const modal = dialog(ctx, 'Проверка ландшафта',
    stack(box('mk-alert', reason), hint('При восстановлении карта сохранит известные покрытия. Неизвестные коды и новые клетки получат базовое покрытие.'),
      button('Восстановить по размеру карты', 'fit', () => {
        try {
          ctx.edit('Восстановлен ландшафт', s => resizeLandscape(s.campaign.scene.map, tiles, true))
          modal.close()
        } catch (e) { alert.textContent = e.message }
      }),
      button('Начать с базовой палитры', 'land', () => confirmEdit(ctx, 'Заменить ландшафт?',
        'Текущая палитра и разметка обзора будут заменены. Сетка цен останется прежней.', 'Заменить', () => {
          ctx.edit('Заменён ландшафт', s => { s.campaign.scene.map.landscape = makeLandscape(tiles) }, { material: null })
          modal.close()
        })), button('Открыть исходник', 'code', () => { modal.close(); ctx.sourceJSON() })))
  const alert = modal.querySelector('[role=alert]')
}

function priceInput(ctx, key, title, zero) {
  const price = input(ctx.state[key], '', 'number')
  price.min = 0
  price.onchange = () => {
    try {
      const value = numeric(price.value, 'Цена')
      check(zero ? value >= 0 : value > 0, zero ? 'Укажите неотрицательную цену.' : 'Укажите цену больше нуля. Для 0 есть инструмент «Стена».')
      ctx.state[key] = value
    } catch (e) { price.value = ctx.state[key]; ctx.message(e.message, true) }
  }
  return labeled(title, price)
}

function palettePanel(ctx, map, tiles) {
  const { state } = ctx
  const legend = palette(map)
  const code = selectedMaterial(map, state)
  const picker = select(entries(legend).map(([key, entry]) => [key, materialLabel(key, entry)]), code)
  picker.onchange = () => ctx.go({ material: picker.value })
  const chips = box('mk-palette', entries(legend).map(([key, entry]) => {
    const chip = active(button(key, '', () => ctx.go({ material: key }), 'mk-chip', materialLabel(key, entry)), key === code)
    chip.style.setProperty('--swatch', materialColor(entry, 1))
    chip.setAttribute('aria-label', 'Покрытие · ' + materialLabel(key, entry))
    return chip
  }))
  const changeCost = toggle('Также менять цену', state.landCost)
  const price = priceInput(ctx, 'landPrice', 'Цена покрытия', true)
  changeCost.control.onchange = () => { state.landCost = changeCost.value; price.hidden = !changeCost.value }
  changeCost.control.onchange()
  return stack(heading('Ландшафт', mini('Изменить покрытие', 'edit', () => materialDialog(ctx, code)),
    mini('Новое покрытие', 'plus', () => materialDialog(ctx)),
    map.landscape && names(legend).length > 1 && mini('Убрать покрытие', 'trash', () => removeMaterial(ctx, code))),
  labeled('Покрытие', picker), chips, changeCost.node, price)
}

function numbersPanel(ctx, layer, settings, openMap) {
  const world = ctx.world || ctx
  const { state, source, inspection } = ctx
  const key = state.boardKey
  const field = select([['', 'Выберите поле'], ...layer.fields.map(name => {
    const label = fieldUI(source, layer.type, name).label
    return [name, label && label !== name ? name + ' · ' + label : name]
  })], layer.field || '')
  field.dataset.npHint = field.selectedOptions[0]?.textContent || ''
  field.onchange = () => ctx.go({ numberField: field.value, numberErase: false })
  const title = heading('Числа', layer.id && badge(layer.id))
  const picker = layer.fields.length > 0 && labeled('Поле правил', field)
  const shared = layer.shared.length > 0 && hint('Тот же объект используется на картах «' + layer.shared.join('», «') +
    '». Значения этого поля общие.')
  if (!layer.ready) {
    const extend = layer.init === 'extend'
    const caption = extend ? 'Дополнить нулями' : 'Создать сетку нулей'
    const create = layer.init && button(caption, 'grid', () => dialog(ctx, caption + '?',
      stack(hint('В кампании изменится только поле «' + layer.id + '.' + layer.field + '». Размер ' +
        layer.width + ' × ' + layer.height + '. ' + (extend ? 'Существующие значения сохранятся.' : 'Во всех клетках будет 0.')),
      shared && hint(shared.textContent)),
      () => world.edit(caption + ' · ' + layer.field, s => prepareNumbers(s, inspection, key, layer),
        { numberField: layer.field }), { ok: caption }), 'mk-primary')
    return stack(title, picker, hint(layer.reason), create, shared,
      layer.id ? row(button('К объекту', 'cube', () => ctx.go({ page: 'entities', id: layer.id, layer: null })),
        button('К типу', 'book', () => ctx.go({ page: 'rules', type: layer.type }))) :
        button('Выбрать сетку', 'grid', openMap),
      hint('Числа читает авторская формула. Сама кисть не меняет цены и не создаёт события.'))
  }
  const value = input(state.numberValue, '', 'number')
  const erase = active(button('Ластик · 0', 'erase', () => ctx.go({ numberErase: !state.numberErase })), state.numberErase)
  const sample = hint('')
  function update() {
    const invalid = !state.numberErase && !Number.isFinite(state.numberValue)
    value.setAttribute('aria-invalid', invalid ? 'true' : 'false')
    sample.textContent = state.numberErase ? 'Ластик заменяет значения нулями.' :
      invalid ? 'Укажите число для кисти или выберите ластик.' : 'Запись · ' + state.numberValue + '. Цены и зоны сохраняются.'
  }
  value.oninput = () => {
    // Blurring an empty or incomplete number must never paint the old value.
    state.numberValue = Number.isFinite(value.valueAsNumber) ? value.valueAsNumber : null
    state.numberErase = false
    active(erase, false)
    update()
  }
  value.onkeydown = event => {
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      if (state.numberErase || Number.isFinite(state.numberValue)) ctx.board?.restoreFocus()
    }
  }
  update()
  return stack(title, picker, row(labeled('Число кисти', value), erase), sample, settings,
    hint('Ненулевых клеток · ' + layer.filled + '. Положительные значения выделены оранжевым, отрицательные голубым.'),
    shared, hint('Назначение чисел определяют формулы NP Script.'))
}

export function brushPanel(ctx, tiles, layer, openMap) {
  const { state } = ctx
  const map = ctx.source.campaign.scene.map
  const problem = layerErrors(map, tiles).find(e => e.path.endsWith('landscape'))
  const land = state.tool === 'land', sight = state.tool === 'sight'
  if ((land || sight) && problem) return stack(heading('Ландшафт'),
    button(problem.message, 'alert', () => repairDialog(ctx, problem.message), 'mk-error'), resetButton(ctx))
  const method = select([['brush', 'Кисть'], ['rect', 'Прямоугольник'], ['fill', 'Заливка']], state.method)
  const hex = isHex(resolvedMap(ctx.source))
  const size = select([1, 3, 5, 9, 15].map(n => {
    const r = Math.floor(n / 2)
    return [n, !hex ? n + ' × ' + n : !r ? '1 клетка' : 'Радиус ' + r + ' · ' + (1 + 3 * r * (r + 1))]
  }), state.brushSize)
  const sizeLabel = labeled('Размер кисти', size)
  const guidance = hint('')
  method.onchange = () => {
    state.method = method.value
    sizeLabel.hidden = state.method !== 'brush'
    guidance.textContent = state.method === 'fill' ? 'Заливка меняет соседние по стороне клетки с тем же ' +
      (land ? 'покрытием.' : sight ? 'обзором.' : layer ? 'числом.' : 'значением цены.') :
      (hex && state.method === 'rect' ? 'Прямоугольник включает все ряды и столбцы между двумя клетками. ' :
        hex ? 'Радиус в шагах, рядом указано число клеток. ' : '') +
      'Левая кнопка рисует. Пробел с мышью сдвигает карту. Esc отменяет мазок.'
  }
  method.onchange()
  size.onchange = () => { state.brushSize = Number(size.value) }
  const opacity = select(opacityChoices, state.opacity)
  opacity.onchange = () => { state.opacity = opacity.value }
  const title = sight ? 'Зрение' : state.tool === 'floor' ? 'Пол · цена 1' : state.tool === 'wall' ? 'Стена · цена 0' : 'Стоимость'
  const settings = pair(labeled('Способ рисования', method), sizeLabel)
  const gestures = hint('Alt + щелчок берёт образец. Shift + мазок рисует прямоугольник.')
  if (layer) return numbersPanel(ctx, layer, stack(settings, guidance, gestures), openMap)
  return stack(settings,
    land ? palettePanel(ctx, map, tiles) : heading(title),
    state.tool === 'wall' && button('Расставить преграды', 'wall', () => obstacleDialog(ctx),
      '', 'Предпросмотр по количеству и seed. Защищает фигуры и зоны.'),
    state.tool === 'waves' && priceInput(ctx, 'price', 'Цена кисти', false),
    sight && stack(labeled('Прохождение взгляда', opacity),
      hint('Штриховка отмечает клетки, за которыми ничего не видно. Препятствие само видно. Цена остаётся прежней.'),
      button('Зрение и туман', 'fog', () => fogDialog(ctx))),
    guidance,
    gestures,
    land && !map.landscape && hint('Первый мазок добавит палитру. До этого проект не изменится.'),
    land && map.landscape && resetButton(ctx))
}

export function cellDescription(map, tiles, x, y, layer) {
  const cost = tiles[y]?.[x]
  const entry = materialAt(map, x, y)
  return [x + ', ' + y, layer?.ready && layer.field + ' = ' + layer.values[y][x], entry?.label,
    cost === 0 ? 'Закрыто для движения' : 'Цена ' + cost,
    opaqueAt(entry, cost) ? 'Перекрывает обзор' : 'Пропускает взгляд'].filter(Boolean).join(' · ')
}
