import { check, copy, own, record } from './model.js'
import { box, el, hint, input, labeled, pair, select, stack } from './ui.js'

export const shapes = { square: 'Квадрат', diamond: 'Ромб', circle: 'Круг' }

// Author's geometry preview only. A real hit, the cost and any targets
// (including a piece under fog) are decided by the NP Script action.
export function areaCells(shape, radius) {
  check(own(shapes, shape), 'Выберите квадрат, ромб или круг.')
  check(Number.isInteger(radius) && radius >= 1 && radius <= 32, 'Укажите целый радиус от 1 до 32 клеток.')
  const cells = []
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      if (shape === 'diamond' && Math.abs(x) + Math.abs(y) > radius) continue
      if (shape === 'circle' && x * x + y * y > radius * radius) continue
      cells.push({ x, y })
    }
  }
  return cells
}

export function areaControls(previous) {
  const shape = select([['', 'Одна клетка'], ...Object.entries(shapes)], previous?.shape || '')
  const radius = input(previous?.radius ?? 1, '', 'number')
  radius.min = radius.step = 1
  radius.max = 32
  const size = labeled('Радиус области', radius)
  const canvas = el('canvas', 'mk-action-area')
  canvas.setAttribute('aria-hidden', 'true')
  const description = hint('')
  description.setAttribute('role', 'status')
  const preview = box('mk-area-preview', canvas, description)
  function draw() {
    const distance = Number(radius.value)
    const enabled = shape.value && cell
    preview.hidden = size.hidden = radius.disabled = !enabled
    radius.required = !!enabled
    if (!enabled) return
    let cells
    try { cells = areaCells(shape.value, distance) }
    catch (e) { canvas.hidden = true; description.textContent = e.message; return }
    canvas.hidden = false
    const unit = Math.floor(200 / (2 * distance + 1))
    canvas.width = canvas.height = unit * (2 * distance + 1)
    const g = canvas.getContext('2d')
    for (const { x, y } of cells) {
      g.fillStyle = x || y ? '#76c6ae' : '#f5bb64'
      const gap = unit < 8 ? 0 : Math.round(unit * 0.1)
      g.fillRect((x + distance) * unit, (y + distance) * unit, unit - gap, unit - gap)
    }
    description.textContent = 'Клеток в образце · ' + cells.length +
      '. Отсчёт от центра. Область служит подсказкой при выборе цели и скрывается при движении. Попадания определяют правила.'
  }
  let cell = false
  shape.onchange = radius.oninput = draw
  return {
    node: stack(pair(labeled('Область', shape), size), preview),
    sync(enabled) { cell = enabled; draw() },
    read() {
      if (!cell || !shape.value) return undefined
      const value = Number(radius.value)
      areaCells(shape.value, value)
      const area = record(previous) ? copy(previous) : {}
      area.shape = shape.value
      area.radius = value
      return area
    },
  }
}
