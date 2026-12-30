import { openPortalGraph } from './portal-graph.js'
import { catalogue, get, list, names, own, record, sceneBoards } from './model.js'
import { positions, terrainOf } from './board.js'
import { shapeControl } from './grid-forms.js'
import { createPassage, passageName, passageOptions } from './passages.js'
import {
  addBoard, boardPatch, labelBoard, maxBoards, removeBoard, selectors, serviceNames, setSelector,
} from './atlas.js'
import {
  box, button, confirmEdit, dialog, display, heading, hint, input, labeled, mini, pair, recordRow,
  select, stack, toggle,
} from './ui.js'

function boardName(source, key, board) {
  return key == null ? source.name : board?.label || key
}

export function boardPicker(ctx, page = 'map') {
  const { source, state } = ctx.world || ctx
  const scene = source.campaign.scene
  const options = sceneBoards(scene).map(([key, board]) => {
    const label = boardName(source, key, board)
    return [key ?? '', (key == null ? 'Старт · ' : '') + label + (key && key !== label ? ' · ' + key : '')]
  })
  const pick = select(options, state.boardKey ?? '')
  pick.dataset.maker = 'board-picker'
  pick.setAttribute('aria-label', 'Открыть карту')
  pick.dataset.npHint = pick.selectedOptions[0]?.text + ' · Выбор карты для редактирования'
  pick.onchange = () => {
    ctx.go({ ...boardPatch(state, pick.value || null), page })
    if (page === 'map') ctx.board?.restoreFocus()
  }
  return pick
}

function selectorForm(ctx) {
  const { source, inspection } = ctx
  const { id: home, atlas } = source.campaign.scene
  const choices = selectors(source, inspection)
  const service = serviceNames(source)
  const options = choices.map(({ id, field, writable }, i) => [String(i), id + '.' + field +
    (writable ? '' : ' · только чтение')])
  const index = choices.findIndex(item => item.id === atlas?.id && item.field === atlas?.field)
  const picker = select([['-1', 'Создать скрытый объект · ' + service.id + '.' + service.field], ...options],
    String(index))
  const explanation = hint('')
  const replace = toggle('Записать «' + home + '» в слой кампании', false)
  const selection = () => choices[Number(picker.value)]
  function update() {
    const chosen = selection()
    const mismatch = chosen && chosen.value !== home
    replace.control.checked = false
    replace.node.hidden = !mismatch || !chosen.writable
    explanation.textContent = !chosen ?
      'Появятся тип «' + service.type + '» и объект «' + service.id + '». В поле String «место» будет «' + home + '».' :
      'Сейчас в поле «' + display(chosen.value) + '». ' + (mismatch ?
        'На старте нужно «' + home + '».' : 'Совпадает со стартовой картой.') +
      (chosen.writable ? '' : ' Значение задают правила.')
  }
  picker.onchange = update
  update()
  return { node: stack(labeled('Поле переключения карт', picker), explanation, replace.node),
    options: () => ({ choice: selection(), replace: replace.value }) }
}

export function selectorDialog(ctx, message) {
  const current = ctx.source.campaign.scene.atlas
  if (!record(current)) return ctx.sourceJSON()
  const form = selectorForm(ctx)
  dialog(ctx, 'Переключение карт', stack(message && box('mk-alert', message),
    hint('Сейчас используется ' + current.id + '.' + current.field + '. Замена сохранит прежний объект и правила.'),
    form.node, hint('В партии поле меняет действие NP Script или ведущий. Укажите ID карты, без её названия.')),
  () => {
    const { choice, replace } = form.options()
    ctx.edit('Настроено переключение карт', s => setSelector(s, ctx.inspection, choice, replace))
  })
}

export function newBoardDialog(ctx) {
  const { source, state, inspection } = ctx
  const scene = source.campaign.scene
  const useSelector = !own(scene, 'atlas') && selectorForm(ctx)
  const from = state.boardKey
  const original = from == null ? scene : get(scene.atlas.boards, from)
  const tiles = terrainOf(source, inspection, original?.map)
  const options = names(scene.atlas?.boards)
  let n = 2
  while (options.includes('map' + n) || scene.id === 'map' + n) n++
  const key = input('map' + n), label = input('', 'Например, Подземелье')
  label.maxLength = 120
  const method = select([['blank', 'Чистая сетка'], ['copy', 'Копия · ' + boardName(source, from, original)]])
  const width = input(tiles[0]?.length || 8, '', 'number'), height = input(tiles.length || 5, '', 'number')
  const size = pair(labeled('Ширина', width), labeled('Высота', height))
  const shape = shapeControl(source)
  const pieces = select([['none', 'Без фигур'], ['party', 'Только участники'], ['all', 'Все фигуры']],
    list(original?.map?.pieces).some(id => list(scene.participants).includes(id)) ? 'party' : 'none')
  const include = toggle('Копировать зоны перехода', false)
  const note = hint('')
  method.onchange = () => {
    const clone = method.value === 'copy'
    shape.reset(clone ? original?.map : undefined)
    size.hidden = clone
    for (const control of [width, height]) {
      control.disabled = clone
      control.required = !clone
      control.min = control.step = 1
    }
    include.node.hidden = !clone || !list(original?.zones).length
    note.textContent = clone ? 'Цены копируются в отдельную сетку вместе с оформлением и туманом. Правила движения остаются общими.' :
      'Все клетки проходимы, цена 1. Затем можно настроить оформление, туман и цены.'
  }
  method.onchange()
  dialog(ctx, 'Добавить карту', stack(pair(labeled('Название карты', label), labeled('ID карты', key)),
    pair(labeled('Основа', method), labeled('Фигуры с текущей карты', pieces)), size, shape.node, include.node, note,
    hint('У общей фигуры одни координаты на всех картах. Сменить их при переходе можно в действии NP Script.'),
    useSelector && stack(heading('Переход между картами'), useSelector.node)),
  () => {
    const id = key.value.trim()
    const opts = { key: id, label: label.value.trim(), from, width: Number(width.value), height: Number(height.value),
      clone: method.value === 'copy', pieces: pieces.value, zones: include.value, ...(useSelector && useSelector.options()) }
    ctx.edit('Добавлена карта · ' + id, s => {
      addBoard(s, inspection, opts)
      shape.write(s, s.campaign.scene.atlas.boards[id].map)
    },
      { ...boardPatch(state, id, true), page: 'map' })
  }, { focus: label, ok: 'Создать карту' })
}

export function boardLabelDialog(ctx, key, message) {
  const board = get(ctx.source.campaign.scene?.atlas?.boards, key)
  if (!record(board)) return ctx.sourceJSON()
  const label = input(board.label || '')
  label.maxLength = 120
  dialog(ctx, 'Название карты', stack(message && box('mk-alert', message), labeled('Название карты', label),
    hint('ID «' + key + '» остаётся прежним. Он может использоваться в действиях и условиях NP Script.')),
  () => {
    const value = label.value === board.label ? label.value : label.value.trim()
    ctx.edit('Название карты · ' + key, s => labelBoard(s.campaign.scene, key, value))
  })
}

function endpoints(title, suffix) {
  const x = input('', '', 'number'), y = input('', '', 'number')
  for (const field of [x, y]) {
    field.required = true
    field.min = 0
    field.step = 1
  }
  const note = hint('')
  return {
    node: stack(heading(title), pair(labeled('X ' + suffix, x), labeled('Y ' + suffix, y)), note),
    show(tiles, point) {
      x.max = (tiles[0]?.length ?? 0) - 1
      y.max = tiles.length - 1
      x.value = point?.x ?? 0
      y.value = point?.y ?? 0
      note.textContent = 'X от 0 до ' + x.max + ' · Y от 0 до ' + y.max
    },
    read: () => ({ x: Number(x.value), y: Number(y.value) }),
  }
}

function passageDialog(ctx) {
  const { source, inspection, state } = ctx
  const scene = source.campaign.scene, from = state.boardKey
  const start = from == null ? scene : scene.atlas.boards[from]
  const options = passageOptions(source, inspection, from)
  const writable = selectors(source, inspection).some(item =>
    item.id === scene.atlas.id && item.field === scene.atlas.field && item.writable)
  if (!writable || !options.length) {
    const help = writable ? 'Разместите одну и ту же фигуру с изменяемыми координатами на обеих картах.' :
      'Для команды нужен изменяемый переключатель типа String. Проверьте поле в разделе «Карты мира».'
    return dialog(ctx, 'Переход между картами', hint(help))
  }
  const all = catalogue(source)
  const target = select(options.map(({ key, board }) =>
    [key ?? '', boardName(source, key, board) + ' · ' + (key ?? scene.id)]))
  const type = select([]), name = input(passageName(source)), label = input('Пройти')
  const both = toggle('Разрешить обратный проход на той же клетке', true)
  const origin = endpoints('Откуда', 'отправления'), destination = endpoints('Куда', 'прибытия')
  const current = () => options[target.selectedIndex]
  function setPoints() {
    const { board, key, types } = current()
    const ids = types.get(type.value)
    const id = ids.includes(state.id) ? state.id : ids[0]
    const at = b => positions(source, inspection, all, b.map).pieces.get(id)
    origin.show(terrainOf(source, inspection, start.map), state.cursor || at(start))
    destination.show(terrainOf(source, inspection, board.map), state.boardViews.get(key)?.cursor || at(board))
  }
  target.onchange = () => {
    const { types } = current()
    const previous = type.value || all.get(state.id)?.entity?.type
    type.replaceChildren(...[...types.keys()].map(value => new Option(value, value)))
    if (types.has(previous)) type.value = previous
    setPoints()
  }
  type.onchange = setPoints
  target.onchange()
  const body = stack(hint('Сейчас открыта карта «' + boardName(source, from, start) + '». ' +
    'Для подсказки координат заранее щёлкните нужную клетку на каждой карте.'),
  pair(labeled('Карта назначения', target), labeled('Тип фигуры', type)), pair(origin.node, destination.node),
  both.node, pair(labeled('Имя действия', name), labeled('Подпись действия', label)),
  hint('У типа появится действие NP Script для выбранной клетки. При необходимости добавится скрытая связь с переключателем у всех экземпляров типа.'),
  hint('Карта сменится у всей группы. Новые координаты получит только действующая фигура. Проверьте свободное место и списки разрешённых действий в режимах.'))
  dialog(ctx, 'Переход между картами', body, () => {
    const key = name.value.trim()
    ctx.edit('Добавлен переход · ' + key, s => createPassage(s, inspection, {
      type: type.value, name: key, label: label.value.trim(), from, to: current().key,
      origin: origin.read(), destination: destination.read(), both: both.value,
    }))
    ctx.message('Действие «' + key + '» создано. Изменить его можно в правилах типа «' + type.value + '».')
  }, { ok: 'Создать переход' })
}

function deleteDialog(ctx, key, board, last) {
  const info = 'Будут удалены сетка, оформление и зоны этой карты. Сущности и правила сохранятся. ' +
    (last ? 'Останется только стартовая карта. Объект переключения сохранится. ' : '') +
    'Проверьте действия перехода с ID «' + key + '».'
  confirmEdit(ctx, 'Удалить карту «' + (board?.label || key) + '»?', info, 'Удалить карту', () =>
    ctx.edit('Удалена карта · ' + key, s => removeBoard(s.campaign.scene, key),
      ctx.state.boardKey === key ? boardPatch(ctx.state, null) : {}))
}

export async function showGraph(context, zone) {
  const ctx = context.world || context
  const { source, state } = ctx
  const { page, boardKey } = state
  const board = boardKey ?? source.campaign.scene?.id
  try {
    // The paint command starts an inspection. The atlas needs that result
    // for package fields, computed prices and the actual piece positions.
    if (ctx.checking) await ctx.inspected?.()
    if (source !== ctx.source || state.page !== page || state.boardKey !== boardKey ||
      ctx.root.closest('[hidden]') || ctx.root.querySelector('dialog[open]')) return
    await openPortalGraph(ctx, zone == null ? { board } : { board, zone })
  } catch (error) { ctx.message(error.message, true) }
}

export function graphButton(ctx, zone, close) {
  const btn = button('Граф порталов', 'link', () => {
    close?.()
    showGraph(ctx, zone)
  })
  btn.dataset.maker = 'portal-graph'
  return btn
}

export function atlasDialog(context, message) {
  const ctx = context.world || context
  const { source, state, inspection } = ctx
  const scene = source.campaign.scene, atlas = scene?.atlas
  if (!own(scene, 'atlas')) return newBoardDialog(ctx)
  if (!record(atlas) || !record(atlas.boards)) return ctx.sourceJSON()
  const boards = sceneBoards(scene)
  function next(action) {
    return () => { modal.close(); action() }
  }
  const lines = boards.map(([key, board]) => {
    const terrain = board?.map ? terrainOf(source, inspection, board.map) : []
    const caption = boardName(source, key, board)
    const details = (key ?? scene.id) + ' · ' + (terrain[0]?.length || 0) + ' × ' + terrain.length +
      ' · фигур ' + list(board?.map?.pieces).length + ' · зон ' + list(board?.zones).length
    const node = recordRow((key == null ? 'Старт · ' : '') + caption, details, key === state.boardKey ? 'eye' : 'map',
      next(() => {
        if (!record(board)) return ctx.sourceJSON()
        ctx.go({ ...boardPatch(state, key), page: 'map' })
        ctx.board?.restoreFocus()
      }),
      key != null && mini('Название карты · ' + key, 'edit', next(() => boardLabelDialog(ctx, key))),
      key != null && mini('Удалить карту · ' + key, 'trash', next(() => deleteDialog(ctx, key, board, boards.length === 2))))
    node.dataset.board = key ?? ''
    return node
  })
  const modal = dialog(ctx, 'Карты мира', stack(message && box('mk-alert', message),
    hint('Здесь вы выбираете карту для редактирования. Партия начнётся на карте «' + scene.id + '».'),
    recordRow('Переключатель · ' + atlas.id + '.' + atlas.field, 'Меняет всю карту для группы', 'link',
      next(() => selectorDialog(ctx))), graphButton(ctx, undefined, () => modal.close()), lines,
    hint('Для перехода в партии запишите ID карты в поле переключателя отдельным действием или через ведущего. ' +
      'Цены и проходимость в правилах должны учитывать активную карту.')),
  null, { extra: [boards.length <= maxBoards ? button('Добавить карту', 'plus', next(() => newBoardDialog(ctx)),
    'mk-primary') : hint('Достигнут предел в 32 дополнительные карты.'),
  boards.length > 1 && button('Создать переход', 'stairs', next(() => passageDialog(ctx)))] })
}
