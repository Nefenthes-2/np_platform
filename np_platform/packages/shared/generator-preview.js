// An author/GM view. Preview uses the same seed, grid and unmodified
// generator as the host. No world, player data or network is needed.
import { generateLocation } from '../engine/wilderness.js'
import { cellAt, cellCenter, gridSize, hexHeight } from '../engine/grid.js'
import { effectiveGrid } from './generator-model.js'
import { templateIssue, templateTranslator } from './wording.js'

export function imageURL(asset) {
  return /^image\/(?:png|jpeg|webp|gif)$/.test(asset?.mime) && typeof asset?.data === 'string'
    ? 'data:' + asset.mime + ';base64,' + asset.data : ''
}

const step = 36

function paint(canvas, map, area, image) {
  const { rows, legend } = area.landscape
  const size = gridSize(map, area.terrain[0].length, rows.length, step)
  canvas.width = Math.ceil(size.width)
  canvas.height = Math.ceil(size.height)
  const g = canvas.getContext('2d')
  const hex = map.grid === 'hex'
  const half = step / 2, h = half * hexHeight
  const corners = [[0, -h], [half, -h / 2], [half, h / 2], [0, h], [-half, h / 2], [-half, -h / 2]]
  const underlay = image?.complete && image.naturalWidth > 0
  // Clip the backdrop to the actual edge cells, including staggered rows.
  const path = new Path2D()
  const cells = []
  for (let y = 0; y < rows.length; y++) for (let x = 0; x < area.terrain[y].length; x++) {
    const p = cellCenter(map, { x, y }, step)
    const cell = new Path2D()
    if (hex) {
      for (const [dx, dy] of corners) cell.lineTo(p.x + dx, p.y + dy)
      cell.closePath()
    } else cell.rect(p.x - half, p.y - half, step, step)
    if (underlay) path.addPath(cell)
    cells.push({ cell, color: legend[rows[y][x]].color, cost: area.terrain[y][x] })
  }
  if (underlay) {
    g.save()
    g.clip(path)
    g.drawImage(image, 0, 0, size.width, size.height)
    g.restore()
  }
  for (const { cell, color, cost } of cells) {
    g.fillStyle = color
    g.globalAlpha = underlay ? cost === 0 ? 0.75 : 0.12 : 1
    g.fill(cell)
    g.globalAlpha = 1
    if (cost === 0) {
      g.fillStyle = '#0513116b'
      g.fill(cell)
    }
    g.strokeStyle = '#061d225c'
    g.stroke(cell)
  }
  g.lineWidth = 4
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = 'bold 29px "Segoe UI", sans-serif'
  for (const [index, site] of area.sites.entries()) {
    const { x, y } = cellCenter(map, site, step)
    g.beginPath()
    g.arc(x, y, 18, 0, 2 * Math.PI)
    g.fillStyle = '#231e13'
    g.strokeStyle = '#ffcb65'
    g.fill()
    g.stroke()
    g.fillStyle = '#fff2bf'
    g.fillText(String(index + 1), x, y + 1)
  }
  g.strokeStyle = '#0a2423'
  for (const spawn of area.spawns) {
    const { x, y } = cellCenter(map, spawn, step)
    g.beginPath()
    g.moveTo(x, y - 18)
    g.lineTo(x + 18, y)
    g.lineTo(x, y + 18)
    g.lineTo(x - 18, y)
    g.closePath()
    g.fillStyle = '#ff9f91'
    g.fill()
    g.stroke()
  }
  for (const start of area.starts) {
    const { x, y } = cellCenter(map, start, step)
    g.beginPath()
    g.arc(x, y, 15, 0, 2 * Math.PI)
    g.fillStyle = '#96ffe4'
    g.fill()
    g.stroke()
  }
}

// A site has no stable row ID. Only offer a jump when exactly one enabled
// row matches it. Object placements already carry an explicit row index.
function siteRow(template, point) {
  const rows = template.sites.map((row, i) => row.weight > 0 && row.label === point.label &&
    (row.secret ?? '') === (point.secret ?? '') ? i : -1).filter(i => i >= 0)
  return rows.length === 1 ? rows[0] : -1
}

function ring(canvas, map, cell, color) {
  const g = canvas.getContext('2d')
  const { x, y } = cellCenter(map, cell, step)
  g.beginPath()
  g.arc(x, y, 22, 0, 2 * Math.PI)
  g.lineWidth = 9
  g.strokeStyle = '#061d22'
  g.stroke()
  g.lineWidth = 5
  g.strokeStyle = color
  g.stroke()
}

export function previewPane(context, choose) {
  const t = templateTranslator
  const node = document.createElement('aside')
  node.className = 'gen-preview'
  node.dataset.genPreview = 'pending'
  const title = document.createElement('strong')
  const canvas = document.createElement('canvas')
  canvas.tabIndex = 0
  canvas.setAttribute('role', 'img')
  const message = document.createElement('p')
  message.setAttribute('role', 'status')
  const keys = document.createElement('div')
  keys.className = 'gen-legend'
  const categories = [t('Герои'), t('Точки'), t('Объекты')]
  const counters = categories.map(() => document.createElement('span'))
  keys.append(...counters)
  const selected = document.createElement('p')
  selected.className = 'gen-placed'
  selected.setAttribute('role', 'status')
  const hint = document.createElement('p')
  const notes = document.createElement('details')
  const summary = document.createElement('summary')
  summary.textContent = t('Где что появилось')
  const places = document.createElement('div')
  notes.append(summary, places)
  node.append(title, message, canvas, keys, selected, hint, notes)

  let frame, view, background, image, mirror
  let cursor, selection, keyboard
  function highlight() {
    const { page, index } = selection
    const entry = ['entities', 'sites'].includes(page) && view.template[page][index]
    selected.textContent = ''
    if (!entry) return
    if (page === 'sites' && entry.weight && siteRow(view.template, entry) < 0) return
    let matches = 0
    for (const mark of view.labels.values()) {
      if (mark.tab !== page || mark.index !== index) continue
      matches++
      ring(canvas, view.map, mark.point, '#fff7cf')
    }
    const result = entry.weight === 0 ? t('Выключено') : matches ? t('На карте · {count}', { count: matches }) : t('В этом примере нет')
    selected.textContent = entry.label + ' · ' + result
  }
  function redraw() {
    if (!view) return
    paint(canvas, view.map, view.area, image)
    highlight()
    if (mirror) {
      mirror.hidden = false
      mirror.width = canvas.width
      mirror.height = canvas.height
      mirror.getContext('2d').drawImage(canvas, 0, 0)
    }
    if (cursor && keyboard) ring(canvas, view.map, cursor, '#79e9fe')
    describe(cursor)
  }
  function backdrop(key) {
    if (background === key) return
    if (image) image.onload = image.onerror = null
    background = key
    image = null
    if (!key) return
    const url = imageURL(context.assets[key])
    if (!url) return
    image = new Image()
    image.decoding = 'async'
    image.onload = image.onerror = redraw
    image.src = url
  }
  function describe(cell) {
    if (!view) return
    const { area, template } = view
    if (cell && area.terrain[cell.y]?.[cell.x] !== undefined) {
      const { x, y } = cell
      const tile = area.landscape.legend[area.landscape.rows[y][x]]
      const cost = area.terrain[y][x]
      const mark = view.labels.get(x + ',' + y)
      hint.textContent = [x + ', ' + y, mark?.label || tile.label, cost ? t('Цена {cost}', { cost }) : t('Преграда'),
        mark?.tab && (keyboard ? t('Enter для правки') : t('Щёлкните для правки'))].filter(Boolean).join(' · ')
      canvas.style.cursor = mark?.tab ? 'pointer' : 'crosshair'
    } else {
      const art = !background ? '' : !image || image.complete && !image.naturalWidth
        ? t('Фон не загружен') : t('Фон · {name}', { name: context.assets[background]?.name || background })
      hint.textContent = [template.fog ? t('Туман · радиус {radius}', { radius: template.radius }) : t('Без тумана'), art].filter(Boolean).join(' · ')
    }
  }
  function aim(event) {
    if (!view) return
    const b = canvas.getBoundingClientRect()
    cursor = cellAt(view.map, { x: (event.clientX - b.left) * canvas.width / b.width,
      y: (event.clientY - b.top) * canvas.height / b.height }, step)
    if (keyboard) { keyboard = false; redraw() } else describe(cursor)
  }
  function openMark() {
    const mark = cursor && view?.labels.get(cursor.x + ',' + cursor.y)
    if (mark?.tab) choose(mark.tab, mark.index)
  }
  canvas.onpointermove = aim
  canvas.onclick = event => { aim(event); openMark() }
  canvas.onpointerleave = canvas.onblur = () => {
    cursor = null
    if (keyboard) { keyboard = false; redraw() } else describe()
  }
  canvas.onfocus = () => {
    if (!cursor && view) { cursor = view.area.starts[0]; keyboard = true; redraw() }
  }
  canvas.onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); openMark(); return }
    if (!view || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const { terrain, starts } = view.area
    const { x, y } = cursor || starts[0]
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
    cursor = { x: Math.max(0, Math.min(terrain[0].length - 1, x + dx)),
      y: Math.max(0, Math.min(terrain.length - 1, y + dy)) }
    keyboard = true
    redraw()
  }

  function show(template, count, seed, grid) {
    const signature = JSON.stringify([template, count, seed, grid])
    if (view?.signature === signature) {
      view.template = template
      redraw()
      node.dataset.genPreview = 'ready'
      return
    }
    const area = generateLocation({ template, count, seed, grid })
    const labels = new Map()
    const add = (point, label, tab, index) => labels.set(point.x + ',' + point.y, { point, label, tab, index })
    area.starts.forEach((point, i) => add(point, t('Герой {number}', { number: i + 1 })))
    area.sites.forEach((point, i) => {
      const index = siteRow(template, point)
      add(point, t('№ {number} · {name}', { number: i + 1, name: point.label }), index >= 0 ? 'sites' : null, index)
    })
    for (const point of area.spawns) add(point, template.entities[point.index].label, 'entities', point.index)
    view = { area, map: { grid }, labels, template, signature }
    title.textContent = t('Вид ведущего · {width} × {height} · {grid}', {
      width: area.terrain[0].length, height: area.terrain.length, grid: grid === 'hex' ? t('гексы') : t('квадраты'),
    })
    const counts = [area.starts.length, area.sites.length, area.spawns.length]
    counters.forEach((span, i) => { span.textContent = categories[i] + ' ' + counts[i] })
    canvas.setAttribute('aria-label', t('{name}. {title}. Стрелки перемещают курсор по клеткам.', {
      name: template.name, title: title.textContent,
    }))
    places.replaceChildren(...Array.from(labels, ([xy, { label, tab, index }]) => {
      const p = document.createElement(tab ? 'button' : 'p')
      if (tab) {
        p.type = 'button'
        p.dataset.genPlace = tab + '-' + index
        p.onclick = () => choose(tab, index)
      }
      p.textContent = '(' + xy.replace(',', ', ') + ') ' + label
      return p
    }))
    backdrop(area.background)
    redraw()
    node.dataset.genPreview = 'ready'
    message.textContent = ''
    keys.hidden = canvas.hidden = hint.hidden = notes.hidden = false
  }
  function issue(text) {
    view = null
    if (mirror) mirror.hidden = true
    selected.textContent = ''
    title.textContent = t('Предпросмотр')
    message.textContent = text
    node.dataset.genPreview = 'error'
    keys.hidden = canvas.hidden = hint.hidden = notes.hidden = true
  }
  return {
    node,
    update(template, count, seed, error, heatCanvas, position) {
      cancelAnimationFrame(frame)
      selection = position
      mirror = heatCanvas
      if (error) return issue(t('Исправьте указанное поле, чтобы увидеть карту.'))
      node.dataset.genPreview = 'pending'
      frame = requestAnimationFrame(() => {
        try { show(template, count, seed, effectiveGrid(template, context)) }
        catch (err) { issue(templateIssue(t, err.message) || t('Не удалось разместить объекты на карте.')) }
      })
    },
    destroy() {
      cancelAnimationFrame(frame)
      backdrop(null)
      view = mirror = null
    },
  }
}
