import { gridSize, rowStep } from '../engine/grid.js'
import { check } from './model.js'
import { gridOverImage, measureGrid, storeFit, countCells } from './map-calibration.js'
import { printedGrid } from './grid-lines.js'
import { planResize } from './map-resize.js'
import { calibrationStage, decodeBackdrop } from './calibration-stage.js'
import { word as w } from './map-words.js'
import { active, box, button, el, hint, input, labeled, mini, pair, row, select, spacer, span, toggle } from './ui.js'

const fmt = value => String(Math.round(value * 1000) / 1000)
const dimensions = model => model.width + ' × ' + model.height
const tag = (key, node) => { node.dataset.fit = key; return node }
const position = p => '(' + p.x + ', ' + p.y + ')'

export function resizeSummary(plan, basis) {
  const size = dimensions(plan)
  return [basis.width && plan.resizing ? dimensions(basis) + ' → ' + size : size,
    !!plan.altered && w('Позиции', 'Positions') + ' ' + plan.altered,
    !!plan.zones.length && w('Зоны', 'Zones') + ' ' + plan.zones.length].filter(Boolean).join(' · ')
}

export function changeNotes(plan) {
  const items = []
  if (plan.adjusted) items.push(w('Сдвиг к свободному месту', 'Moved to free spaces') + ' · ' + plan.adjusted)
  const shared = new Set()
  for (const p of [...plan.pieces, ...plan.doors]) {
    if (!p.moved && !p.adjusted) continue
    if (p.moved) for (const name of p.shared || []) shared.add(name)
    items.push(p.label + '  ' + position(p.before) + ' → ' + position(p) +
      (p.limited ? w(' · границы координат', ' · coordinate limits') :
        p.adjusted ? w(' · ближайшая свободная', ' · nearest free space') : ''))
  }
  if (shared.size) items.unshift(w('Общие координаты с картами', 'Coordinates shared with') + ' · ' + [...shared].join(', '))
  if (plan.numbers.length) items.push(w('Числовые слои', 'Number layers') + ' · ' + plan.numbers.map(v => v.field).join(', '))
  if (plan.changed) items.push(w('Проверьте координаты в авторских формулах. Текст правил сохраняется.',
    'Review coordinates in custom formulas. The rules text stays unchanged.'))
  return items
}

export async function calibrate(ctx, options) {
  const { basis, asset, existing, locked, parent, apply } = options
  const image = await decodeBackdrop(asset)
  if (!parent.open) return
  const size = image ? { width: image.naturalWidth, height: image.naturalHeight } :
    { width: options.width * 50, height: options.height * 50 }
  const initial = gridOverImage(size, options, existing)
  const model = { ...initial }
  const state = { model, content: true, axes: !ctx.state.hiddenMapLayers?.has('coordinates'), sample: false,
    result: !image, opacity: .63 }
  const modal = el('dialog', 'mk-fit-dialog')
  modal.setAttribute('translate', 'no')
  modal.dataset.maker = 'grid-fit'
  const title = w('Подгонка сетки', 'Align grid')
  modal.setAttribute('aria-label', title)
  const canvas = tag('canvas', el('canvas', 'mk-fit-canvas'))
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', w('Карта. Стрелки сдвигают сетку, Alt уменьшает шаг, Shift увеличивает.',
    'Map. Arrow keys move the grid, Alt for fine steps, Shift for large steps.'))
  let stage, pending = false, disposed = false, key, redraw, scaleBase = initial
  const zoomLevel = tag('zoom', span('mk-fit-zoom'))
  const fit = tag('full', mini(w('Вписать рисунок · 0', 'Fit artwork · 0'), 'fit', () => stage.fit()))
  const content = tag('content', active(button(w('Объекты', 'Objects'), 'people', () => {
    state.content = !state.content
    active(content, state.content)
    stage.draw()
  }, '', w('Фигуры, зоны и стены поверх рисунка', 'Show pieces, zones and walls')), true))
  const result = tag('result', button(w('Результат', 'Result'), 'eye', () => {
    showResult(!state.result)
  }))
  const toolbar = box('mk-fit-tools',
    tag('minus', mini(w('Отдалить', 'Zoom out'), 'minus', () => stage.zoom(.8))),
    zoomLevel, tag('plus', mini(w('Приблизить', 'Zoom in'), 'plus', () => stage.zoom(1.25))),
    fit, image && content, image && result)
  const message = tag('message', box('mk-fit-help'))
  const close = tag('close', mini(w('Закрыть · Esc', 'Close · Esc'), 'close', () => modal.close()))
  const head = box('mk-fit-handle', el('strong', '', title), spacer(),
    tag('dock', mini(w('Вернуть панель вправо', 'Dock panel on the right'), 'right', () => stage.dock())), close)
  head.dataset.npHint = w('Перетащите заголовок или нажимайте стрелки. Двойной щелчок вернёт панель.',
    'Drag the title or press the arrow keys. Double-click to dock.')
  head.tabIndex = 0
  const summary = tag('summary', span('mk-fit-summary'))
  const details = el('details', 'mk-fit-notes', el('summary', '', w('Что изменится', 'Review changes')))
  const notes = box('mk-fit-notes-list')
  details.append(notes)
  const error = tag('error', box('mk-fit-error'))
  error.setAttribute('role', 'alert')
  const confirm = tag('apply', button(w('Применить', 'Apply'), 'check', submit, 'mk-primary', 'Ctrl + Enter'))
  const footer = box('mk-fit-foot', summary, error,
    row(tag('reset', mini(w('Исходные значения', 'Reset'), 'undo', reset)), spacer(),
      tag('cancel', button(w('Отмена', 'Cancel'), '', () => modal.close())), confirm))
  const grid = tag('grid', select([['square', w('Квадраты', 'Squares')], ['hex', w('Гексы', 'Hexes')]], model.grid))
  const inputNumber = (name, value, min, max, step = 'any') => {
    const field = tag(name, input(value, '', 'number'))
    Object.assign(field, { required: true, min, max, step })
    return field
  }
  const width = inputNumber('width', model.width, 1, 490000, 1)
  const height = inputNumber('height', model.height, 1, 490000, 1)
  width.readOnly = height.readOnly = locked
  const dimensionsRow = box('mk-fit-dimensions', labeled(w('Форма', 'Shape'), grid),
    labeled(w('Ширина', 'Width'), width), labeled(w('Высота', 'Height'), height))
  const newRule = hint(w('Эта карта получит свою сетку. В правилах будут разрешены обе формы.',
    'This board gets its own grid. The rules will allow both shapes.'))
  newRule.classList.add('mk-fit-emphasis')
  const auto = toggle(w('Число клеток по рисунку', 'Count cells from artwork'), !locked)
  tag('auto', auto.control)
  auto.control.disabled = locked
  const reposition = toggle(w('Пересчитать позиции и зоны', 'Reposition pieces and zones'), options.reposition)
  tag('reposition', reposition.control)
  const numbers = toggle(w('Пересчитать числовые слои', 'Resize numeric layers'), options.numbers)
  tag('numbers', numbers.control)
  const sampleX = inputNumber('sample-width', 5, 1, 490000, 1)
  const sampleY = inputNumber('sample-height', 5, 1, 490000, 1)
  const measure = tag('sample', button(w('По образцу', 'Measure'), 'frame', () => {
    if (state.result) showResult(false)
    sampleMode(!state.sample)
    canvas.focus({ preventScroll: true })
  }))
  const sampleFields = box('mk-fit-sample', measure, labeled(w('Шагов X', 'Steps X'), sampleX),
    labeled(w('Шагов Y', 'Steps Y'), sampleY))
  const refine = toggle(w('Уточнять замер по линиям', 'Refine samples using printed lines'), true)
  tag('refine', refine.control)
  const sampleNote = hint('')
  const sx = inputNumber('pitch-x', '', .0001, size.width * 64)
  const sy = inputNumber('pitch-y', '', .0001, size.height * 64)
  const x = inputNumber('x', '', -64 * size.width, 64 * size.width)
  const y = inputNumber('y', '', -64 * size.height, 64 * size.height)
  const angle = inputNumber('angle', model.angle, -180, 180)
  function slider(id, name, value, min, max, step = 1) {
    const control = tag(id, input('', '', 'range'))
    Object.assign(control, { min, max, step, value })
    control.setAttribute('aria-label', name)
    const valueLabel = el('output', '', value + '%')
    const node = box('mk-fit-slider', span('', name), control, valueLabel)
    return { control, node, valueLabel }
  }
  const scale = slider('scale', w('Масштаб', 'Scale'), 100, 10, 300, .1)
  const opacity = slider('opacity', w('Линии', 'Grid opacity'), 63, 0, 100)
  const pitchY = labeled(w('Шаг Y · px', 'Pitch Y · px'), sy)
  const dimensionsTools = box('mk-fit-block', dimensionsRow, image && !locked && auto.node,
    locked && hint(w('Размер задаёт вычисляемое поле.', 'A computed field controls the size.')), newRule,
    reposition.node, numbers.node)
  const angles = slider('rotate', w('Угол', 'Rotation'), model.angle, -180, 180, .1)
  angles.node.replaceChild(angle, angles.valueLabel)
  angle.setAttribute('aria-label', w('Поворот, градусы', 'Rotation in degrees'))
  const settings = box('mk-fit-settings', dimensionsTools,
    image && box('mk-fit-block', sampleFields, refine.node, sampleNote),
    image && box('mk-fit-block', scale.node, pair(labeled(w('Шаг X · px', 'Pitch X · px'), sx), pitchY),
      pair(labeled(w('Сдвиг X · px', 'Offset X · px'), x), labeled(w('Сдвиг Y · px', 'Offset Y · px'), y)),
      angles.node), opacity.node, details)
  const panel = box('mk-fit-panel', head, settings, footer)
  panel.dataset.fit = 'panel'
  modal.append(canvas, toolbar, message, panel)
  ctx.root.append(modal)

  function sampleMode(value) {
    state.sample = value
    confirm.disabled = pending || value || !!redraw || !state.plan
    stage?.cancelSample()
    active(measure, value)
    canvas.dataset.mode = value ? 'measure' : state.result ? 'pan' : 'move'
    const hex = model.grid === 'hex'
    sampleNote.textContent = hex ?
      w('Считайте шаги между центрами гексов по столбцам и рядам.',
        'Count column and row steps between hex centres.') :
      w('Отметьте два пересечения на противоположных углах участка.',
        'Mark intersections at opposite corners of the sample.')
    message.textContent = value ?
      w('Протяните от точки до точки или щёлкните дважды по разным точкам. Esc отменяет замер.',
        'Drag between the two points or click each one. Esc cancels measuring.') : state.result ?
      w('Результат · Колесо меняет масштаб, мышь сдвигает карту.',
        'Result · Wheel to zoom, drag to pan.') :
      w('Тяните сетку. Колесо приближает, зажатое колесо сдвигает рисунок.',
        'Drag the grid. Scroll to zoom, middle-drag to pan.')
  }
  function showResult(value) {
    state.result = value
    active(result, value)
    sampleMode(false)
    stage?.fit()
  }
  function sync(rebase = true) {
    grid.value = model.grid
    width.value = model.width
    height.value = model.height
    sx.value = fmt(model.sx)
    sy.value = fmt(model.sy * (model.grid === 'hex' ? rowStep : 1))
    x.value = fmt(model.x)
    y.value = fmt(model.y)
    angle.value = fmt(model.angle)
    angles.control.value = model.angle
    if (rebase) {
      scaleBase = { ...model }
      scale.control.value = 100
      scale.valueLabel.textContent = '100%'
    }
  }
  function changed(count = false, rebase = true) {
    if (count && auto.value && image) Object.assign(model, countCells(size, model))
    sync(rebase)
    request()
  }
  function request() {
    confirm.disabled = true
    if (!redraw && !disposed) redraw = requestAnimationFrame(refresh)
  }
  function refresh() {
    redraw = 0
    if (!modal.open) return
    refine.node.hidden = model.grid !== 'square' || model.angle !== 0
    try {
      check([width, height, ...image ? [sx, sy, x, y, angle] : []].every(n => n.validity.valid),
        w('Проверьте значения полей.', 'Check the input values.'))
      const next = [model.grid, model.width, model.height, reposition.value, numbers.value].join(',')
      if (key !== next || !state.plan) {
        const plan = planResize(basis, { ...model, reposition: reposition.value, numbers: numbers.value })
        key = next
        state.plan = plan
        summary.textContent = resizeSummary(plan, basis)
        const notices = changeNotes(plan)
        notes.replaceChildren(...notices.map(note => el('p', '', note)))
        details.hidden = !notices.length
        details.open = plan.adjusted > 0 || plan.pieces.some(p => p.shared.length && p.moved)
        reposition.node.hidden = !basis.width || !plan.resizing
        numbers.node.hidden = !basis.numbers.length || !plan.resizing
        newRule.hidden = options.policy === 'both' || options.policy === plan.grid
        modal.dataset.updated = String(plan.altered)
        modal.dataset.adjusted = String(plan.adjusted)
        if (state.result) stage?.fit()
      }
      state.fit = image ? storeFit(size, model) : null
      if (image) {
        const { width: w0, height: h0 } = gridSize(model, model.width, model.height)
        const t = model.angle * Math.PI / 180
        const dx = model.sx * w0, dy = model.sy * h0
        const left = model.x + Math.min(0, Math.cos(t) * dx) + Math.min(0, -Math.sin(t) * dy)
        const top = model.y + Math.min(0, Math.sin(t) * dx) + Math.min(0, Math.cos(t) * dy)
        check(left < size.width && top < size.height &&
          left + Math.abs(Math.cos(t) * dx) + Math.abs(Math.sin(t) * dy) > 0 &&
          top + Math.abs(Math.sin(t) * dx) + Math.abs(Math.cos(t) * dy) > 0,
        w('Сетка за пределами рисунка. Измените сдвиг.', 'Grid is outside the artwork. Adjust the offsets.'))
      }
      error.textContent = ''
      confirm.disabled = pending || state.sample
    } catch (reason) {
      state.plan = null
      summary.textContent = ''
      error.textContent = reason.message
      details.hidden = true
      reposition.node.hidden = !basis.width
      confirm.disabled = true
    }
    stage?.draw()
  }
  function reset() {
    if (pending) return
    Object.assign(model, initial)
    auto.control.checked = !locked
    refine.control.checked = true
    reposition.control.checked = options.reposition
    numbers.control.checked = options.numbers
    sampleX.value = sampleY.value = '5'
    opacity.control.value = '63'
    opacity.valueLabel.textContent = '63%'
    state.opacity = .63
    active(content, state.content = true)
    showResult(!image)
    changed()
  }
  for (const [field, name] of [[width, 'width'], [height, 'height'], [sx, 'sx'], [sy, 'sy'],
    [x, 'x'], [y, 'y'], [angle, 'angle']]) {
    field.oninput = () => {
      if (!field.validity.valid) return request()
      model[name] = field.valueAsNumber / (field === sy && model.grid === 'hex' ? rowStep : 1)
      if (field === width || field === height) auto.control.checked = false
      if (field === sx || field === sy) {
        if (auto.value) Object.assign(model, countCells(size, model))
        width.value = model.width
        height.value = model.height
        scaleBase = { ...model }
        scale.control.value = 100
        scale.valueLabel.textContent = '100%'
      }
      if (field === angle) angles.control.value = model.angle
      request()
    }
  }
  grid.onchange = () => {
    model.grid = grid.value
    if (model.grid === 'hex' && sampleX.value === '5' && sampleY.value === '5') sampleX.value = sampleY.value = '4'
    sampleMode(false)
    changed(true)
  }
  auto.control.onchange = () => changed(auto.value)
  reposition.control.onchange = numbers.control.onchange = () => request()
  opacity.control.oninput = () => {
    state.opacity = opacity.control.valueAsNumber / 100
    opacity.valueLabel.textContent = opacity.control.value + '%'
    stage.draw()
  }
  angles.control.oninput = () => {
    model.angle = angles.control.valueAsNumber
    angle.value = fmt(model.angle)
    request()
  }
  scale.control.oninput = () => {
    const factor = scale.control.valueAsNumber / 100
    model.sx = scaleBase.sx * factor
    model.sy = scaleBase.sy * factor
    scale.valueLabel.textContent = scale.control.value + '%'
    changed(true, false)
  }
  async function submit() {
    if (pending || !modal.open || state.sample) return
    if (redraw) {
      cancelAnimationFrame(redraw)
      refresh()
    }
    if (confirm.disabled || !state.plan) return
    pending = confirm.disabled = true
    settings.inert = toolbar.inert = canvas.inert = true
    try {
      const current = () => modal.open && parent.open && !disposed
      const success = await apply(state.plan, state.fit, current)
      if (success && current()) {
        modal.close()
        parent.close()
        ctx.board?.restoreFocus()
      }
    } catch (e) {
      error.textContent = e.message || String(e)
    } finally {
      settings.inert = toolbar.inert = canvas.inert = false
      pending = confirm.disabled = false
    }
  }
  modal.onkeydown = e => {
    if (e.key === 'Escape' && state.sample) {
      e.preventDefault()
      sampleMode(false)
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      if (!e.repeat) submit()
    }
  }
  modal.onclose = () => {
    disposed = true
    if (redraw) cancelAnimationFrame(redraw)
    stage.dispose()
    parent.classList.remove('mk-fit-parent')
    modal.remove()
    if (parent.open) parent.querySelector('[data-maker=align-grid]')?.focus({ preventScroll: true })
  }
  parent.classList.add('mk-fit-parent')
  modal.showModal()
  sync()
  sampleMode(false)
  refresh()
  stage = calibrationStage(modal, canvas, panel, image, size, state, {
    zoom: k => { zoomLevel.textContent = fmt(k * 100).replace(/[.](\d)\d+$/, '.$1') + '%' },
    measure(a, b) {
      try {
        const columns = sampleX.valueAsNumber, rows = sampleY.valueAsNumber
        const exact = measureGrid(size, model, a, b, columns, rows, false)
        const printed = refine.value && exact.grid === 'square' && exact.angle === 0 &&
          printedGrid(image, a, b, columns, rows)
        Object.assign(model, exact, printed || {})
        sampleMode(false)
        changed(true)
        message.textContent = printed ? w('Замер уточнён по линиям. Проверьте дальний край.',
          'Matched the printed lines. Check the far edge.') :
          w('По двум точкам. Проверьте дальний край.', 'Measured between the two points. Check the far edge.')
      } catch (e) { error.textContent = e.message }
    },
    move(left, top) {
      model.x = left
      model.y = top
      x.value = fmt(model.x)
      y.value = fmt(model.y)
      request()
    },
  })
  modal.dataset.ready = 'true'
  canvas.focus({ preventScroll: true })
  return modal
}
