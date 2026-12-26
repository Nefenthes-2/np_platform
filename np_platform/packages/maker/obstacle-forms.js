import { check, numeric } from './model.js'
import { applyObstacles, maxSeed, planObstacles } from './obstacles.js'
import { box, button, dialog, el, hint, input, labeled, mini, pair, row, stack } from './ui.js'

function illustrate(canvas, plan, n) {
  const { width, height, keep, open, order } = plan
  canvas.width = Math.min(1200, width)
  canvas.height = Math.min(720, height)
  const g = canvas.getContext('2d')
  const pixels = g.createImageData(canvas.width, canvas.height)
  const proposed = new Uint8Array(open.length)
  for (let i = 0; i < n; i++) proposed[order[i]] = 1
  const colors = [[22, 32, 34, 255], [87, 118, 89, 255], [80, 203, 202, 255], [255, 246, 209, 255], [255, 148, 84, 255]]
  for (let y = 0; y < canvas.height; y++) {
    const base = Math.floor(y * height / canvas.height) * width
    for (let x = 0; x < canvas.width; x++) {
      const key = base + Math.floor(x * width / canvas.width)
      const marker = proposed[key] ? 4 : keep[key] || open[key]
      pixels.data.set(colors[marker], 4 * (y * canvas.width + x))
    }
  }
  g.putImageData(pixels, 0, 0)
}

export function obstacleDialog(ctx) {
  const { source, inspection, state } = ctx
  const world = ctx.world?.source ?? source
  const generate = seed => planObstacles(source, inspection, seed, world)
  let plan
  try { plan = generate(state.obstacleSeed ?? 1) }
  catch (error) { return ctx.message(error.message, true) }
  const maximum = () => plan.order.length
  const amount = input(Math.min(maximum(), state.obstacleCount ?? Math.max(1, Math.round(plan.available * .08))), '', 'number')
  const seed = input(plan.seed, '', 'number')
  amount.min = 1
  seed.min = 0
  seed.max = maxSeed
  amount.step = seed.step = 1
  amount.required = seed.required = true
  const graphic = el('canvas', 'mk-obstacles')
  const note = hint('')
  note.setAttribute('aria-live', 'polite')
  const tip = hint('')
  const footer = hint('Оранжевый — новые преграды, тёмный — прежние. Зоны отмечены бирюзовым, фигуры — белым.')
  function refresh() {
    try {
      const next = numeric(seed.value, 'Seed')
      if (next !== plan.seed) plan = generate(next)
      const count = Number(amount.value)
      const valid = Number.isSafeInteger(count) && count >= 1 && count <= maximum()
      const text = !maximum() ? 'Свободного места нет. Проходы, фигуры и зоны защищены.' :
        !valid ? 'Укажите целое число от 1 до ' + maximum() + '.' :
          'Будет добавлено · ' + count + ' из ' + maximum() + ' возможных. Останется проходов · ' + (plan.available - count) + '.'
      note.textContent = text
      note.classList.toggle('mk-alert', !valid)
      tip.textContent = 'Проходимых областей · ' + plan.components + '. В каждой сохраняются пути между оставшимися клетками.'
      graphic.setAttribute('aria-label', text)
      graphic.hidden = false
      illustrate(graphic, plan, valid ? count : 0)
    } catch (e) {
      graphic.hidden = true
      note.textContent = e.message
      note.classList.add('mk-alert')
      tip.textContent = ''
    }
  }
  const variant = mini('Следующий вариант', 'spark', () => {
    seed.value = (plan.seed + 1) >>> 0
    refresh()
  })
  const limit = button('Взять максимум', '', () => { amount.value = maximum(); refresh() }, 'mk-subtle')
  const body = stack(pair(labeled('Количество преград', amount),
    row(labeled('Seed', seed), variant)), row(note, limit),
    box('mk-obstacle-preview', graphic), footer, tip,
    plan.boards > 1 && hint('Общая сетка на картах · ' + plan.boards + '. Защищены фигуры и зоны каждой из них.'),
    hint('У выбранных клеток цена станет нулевой. Покрытия и заданная вручную прозрачность сохранятся. Один шаг отмены вернёт все цены.'))
  amount.oninput = seed.oninput = refresh
  refresh()
  const modal = dialog(ctx, 'Расставить преграды', body, () => {
    check(ctx.source === source, 'Карта изменилась. Откройте генератор ещё раз.')
    const count = numeric(amount.value, 'Количество преград')
    const actualSeed = numeric(seed.value, 'Seed')
    if (actualSeed !== plan.seed) plan = generate(actualSeed)
    check(maximum() > 0, 'Нет места для новых преград без разрыва проходов.')
    ctx.edit('Преграды · ' + count + ' · seed ' + plan.seed,
      s => applyObstacles(s, inspection, plan, count),
      { obstacleSeed: plan.seed, obstacleCount: count, tool: 'select' })
  }, { focus: amount, ok: 'Расставить' })
  amount.select()
  return modal
}
