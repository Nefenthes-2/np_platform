import { generateLocation } from '../../engine/wilderness.js'
import { gridSize, cellCenter, hexHeight } from '../../engine/grid.js'
import { box, button, el, head, input, label, note, select, span } from './widgets.js'

const grids = [['square', 'Квадраты'], ['hex', 'Шестиугольники']]
const biomes = [['forest', 'Лес'], ['ruins', 'Руины'], ['cave', 'Пещера']]
const sizes = [['small', '17 × 11'], ['medium', '27 × 17'], ['large', '41 × 25']]
const randomSeed = () => crypto.randomUUID().slice(0, 8).toUpperCase()
const check = (text, control) => el('label', 'rn-trip-check', control, span('', text))

// The preview and the host use the same generator and grid coordinates.
// There is no canvas on the wire, and previewing never touches the session.
function paint(canvas, map, area) {
  const { rows, legend } = area.landscape
  const size = 40, hex = map.grid === 'hex'
  const { width, height } = gridSize(map, rows[0].length, rows.length, size)
  canvas.width = Math.ceil(width)
  canvas.height = Math.ceil(height)
  const ctx = canvas.getContext('2d')
  const h = size * hexHeight / 2
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      const p = cellCenter(map, { x, y }, size)
      ctx.fillStyle = legend[rows[y][x]].color
      ctx.beginPath()
      if (hex) {
        for (const [dx, dy] of [[0,-1],[.5,-.5],[.5,.5],[0,1],[-.5,.5],[-.5,-.5]])
          ctx.lineTo(p.x + dx * size, p.y + dy * h)
        ctx.closePath()
      } else ctx.rect(p.x - 20, p.y - 20, size, size)
      ctx.fill()
      ctx.strokeStyle = '#061d2260'
      ctx.stroke()
    }
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 34px sans-serif'
  for (const [i, site] of area.sites.entries()) {
    const { x, y } = cellCenter(map, site, size)
    ctx.beginPath()
    ctx.arc(x, y, 23, 0, Math.PI * 2)
    ctx.fillStyle = '#172423'
    ctx.fill()
    ctx.strokeStyle = '#ffd588'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.fillStyle = '#ffeabb'
    ctx.fillText(String(i + 1), x, y + 2)
  }
  for (const start of area.starts) {
    const p = cellCenter(map, start, size)
    ctx.fillStyle = '#afffe5'
    ctx.strokeStyle = '#0a2423'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(p.x, p.y, 14, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  canvas.setAttribute('aria-label', area.title + '. Места на карте по порядку. ' + area.sites.map(s => s.label).join(', '))
}

function describe(area) {
  return area.sites.map(({ x, y, label, secret }, i) =>
    box('rn-trip-site', span('rn-trip-index', String(i + 1)),
      box('', el('strong', '', label), span('rn-muted', ' · ' + x + ', ' + y), note(secret))))
}

export function showExcursion({ show, dispatch, status, back }) {
  const { view, excursion, gridPolicy = 'square' } = status()
  const canvas = el('canvas', 'rn-trip-canvas')
  const mapName = head('')
  const sites = box('rn-trip-sites')
  const summary = span('rn-muted', '')
  const problem = box('rn-trip-error')
  problem.setAttribute('role', 'alert')
  const preview = box('rn-trip-preview', mapName, canvas, summary)
  const cancel = button('К инструментам', 'back', back, 'rn-flat')
  const params = box('rn-trip-config')
  const contents = box('rn-trip-body', params, preview)
  const actions = box('rn-trip-actions', cancel)
  let sending = false
  async function commit(control, command) {
    if (sending) return
    sending = control.disabled = true
    try {
      const result = await dispatch(command)
      if (control.isConnected && !result?.ok) problem.textContent = result?.message || 'Проверьте состояние стола.'
    } finally { sending = control.disabled = false }
  }

  if (excursion) {
    const { options, origin } = excursion
    const area = generateLocation({ ...options, count: options.actors.length })
    mapName.textContent = area.title
    paint(canvas, options, area)
    summary.textContent = 'Код карты · ' + options.seed + ' · бирюзовым отмечен старт'
    params.append(head('Только ведущему'), ...describe(area))
    const confirm = box('rn-trip-return', head('Вернуться в «' + origin + '»?'),
      note('Снова будут действовать прежние позиции, ход и назначения. Результаты вылазки внесите в кампанию вручную. Чат останется, рисунки и временная карта закроются. Чтобы сохранить вылазку, сначала сохраните партию.'))
    confirm.hidden = true
    const leave = button('Завершить вылазку', 'check', () => commit(leave, { kind: 'returnTrip' }), 'rn-primary')
    const first = button('К кампании', 'back', () => {
      confirm.hidden = false
      first.hidden = true
      leave.focus()
    }, 'rn-primary')
    const stay = button('Остаться', null, () => {
      confirm.hidden = true
      first.hidden = false
      first.focus()
    })
    confirm.append(box('rn-trip-actions', stay, leave))
    actions.append(first)
    show('trip', 'Вылазка · ' + origin, contents, problem, actions, confirm)
    return
  }

  const choices = grids.filter(([key]) => gridPolicy === 'both' || key === gridPolicy)
  const grid = select(choices, view.map?.grid === 'hex' ? 'hex' : choices[0][0])
  grid.disabled = choices.length === 1
  const biome = select(biomes), size = select(sizes, 'medium')
  grid.setAttribute('aria-label', 'Сетка')
  biome.setAttribute('aria-label', 'Местность')
  size.setAttribute('aria-label', 'Размер')
  const density = input(45, 'range')
  density.min = 0
  density.max = 100
  const densityText = span('')
  const fog = input('yes', 'checkbox')
  fog.checked = true
  const seed = input(randomSeed())
  seed.setAttribute('aria-label', 'Код карты')
  seed.maxLength = 64
  seed.spellcheck = false
  const reroll = button('', 'dice', () => {
    seed.value = randomSeed()
    refresh()
  }, '', 'Другой вариант')
  reroll.dataset.runner = 'reroll'
  const people = box('rn-trip-people')
  const party = new Map()
  const heading = head('')
  const start = button('Открыть вылазку', 'check', () => {
    refresh()
    if (!start.disabled) commit(start, { kind: 'excursion', options: options() })
  }, 'rn-primary')
  start.dataset.runner = 'openTrip'
  const invited = () => [...party].filter(([, field]) => field.checked).map(([id]) => id)
  const options = () => ({
    grid: grid.value, size: size.value, biome: biome.value, density: density.valueAsNumber,
    seed: seed.value.trim(), actors: invited(), fog: fog.checked,
  })
  let lastParty
  function synchronize() {
    const next = status().view
    const available = next.roster.map(id => next.entities[id]).filter(e => e && !e.hidden && (!next.map || e.position))
    const ids = available.map(e => e.id)
    const active = id => next.assignments[id] && !next.pending.includes(id)
    const signature = JSON.stringify(available.map(e => [e.id, e.label, active(e.id)]))
    if (signature === lastParty) return
    const assigned = ids.filter(active)
    const selected = lastParty ? invited() : (assigned.length ? assigned : ids.slice(0, 2)).slice(0, 8)
    lastParty = signature
    party.clear()
    people.replaceChildren()
    for (const { id, label: name } of available) {
      const field = input(id, 'checkbox')
      field.checked = selected.includes(id)
      field.dataset.tripActor = id
      party.set(id, field)
      people.append(check(name + (active(id) ? ' · игрок' : ''), field))
    }
    refresh()
  }
  function refresh() {
    const opts = options()
    heading.textContent = 'Группа · ' + opts.actors.length + ' из 8'
    densityText.textContent = 'Преграды · ' + opts.density + ' %'
    problem.textContent = ''
    try {
      if (!party.size) throw Error('Нет открытых участников. Вернитесь к кампании и выберите сцену с героями.')
      const area = generateLocation({ ...opts, count: opts.actors.length })
      mapName.textContent = area.title
      paint(canvas, opts, area)
      sites.replaceChildren(...describe(area))
      summary.textContent = 'Бирюзовым отмечен старт. Описания трёх мест видите только вы.'
      start.disabled = sending
    } catch (error) {
      start.disabled = true
      mapName.textContent = 'Предпросмотр'
      sites.replaceChildren()
      summary.textContent = ''
      problem.textContent = error.message
    }
    canvas.hidden = start.disabled && !sending
  }
  params.append(box('rn-trip-pair', label('Местность', biome), label('Размер', size)),
    label('Сетка', grid), label(densityText, density),
    box('rn-form-row', label('Код карты', seed), reroll), check('Туман войны с памятью', fog), heading, people)
  params.addEventListener('input', refresh)
  params.addEventListener('change', refresh)
  actions.append(start)
  synchronize()
  const details = el('details', 'rn-trip-notes', el('summary', '', 'Зацепки для ведущего'), sites)
  show('trip', 'Вне плана', contents, details,
    note('Основная партия останется на паузе. Перейдут имена, портреты и подтверждённое управление. На временной карте доступны разведка и осмотр. При смене карты рисунки стираются.'),
    problem, actions)
  return synchronize
}
