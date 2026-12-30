import { t } from '../locale.js'
import { knownLine } from '../src/sketches.js'
import { overBoard, pointedCell, sight } from './camera.js'
import { gridSize, isHex } from '../../engine/grid.js'
import { arcLength, boardPoint, curvedSegments, recordPoint, seatColor, strokePoints } from './brush.js'
import { box, button, head, icon, input, span } from './widgets.js'

const colors = [
  ['#FFD166', t('Золотой')], ['#FF786E', t('Коралловый')], ['#83ED99', t('Зелёный')],
  ['#62D9FF', t('Голубой')], ['#D7A2FF', t('Сиреневый')], ['#FFFFFF', t('Белый')],
]
const shapes = { line: t('Линия'), arrow: t('Стрелка'), inward: t('К центру') }
const length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y)

// Учитываем и повторное закрытие карты, например при смене прав в этой партии.
export function visibleInk(tiles, lines = [], map) {
  return lines.filter(line => typeof line?.id === 'string' && typeof line.owner === 'string' &&
    typeof line.shape === 'string' && Object.hasOwn(shapes, line.shape) &&
    typeof line.color === 'string' && /^#[0-9a-f]{6}$/i.test(line.color) &&
    knownLine(tiles, line, map) && arcLength([line.from, ...(line.via ?? []), line.to]) >= .12)
}

// Кисть и ластик используют одну геометрию в клетках. У >—< обе пары
// крыльев начинаются на концах отрезка, а вершины смотрят к его середине.
export function inkSegments({ shape, from, to, via }, unit) {
  if (via?.length) return curvedSegments({ shape, from, via, to }, unit)
  if (shape === 'line') return [[from, to]]
  const d = length(from, to)
  const dx = (to.x - from.x) / d, dy = (to.y - from.y) / d
  const tip = Math.min(d * (shape === 'arrow' ? .55 : .3), Math.max(10 / unit, Math.min(.23, 18 / unit)))
  const point = (x, y = 0) => ({ x: from.x + x * dx - y * dy, y: from.y + x * dy + y * dx })
  const wings = (x, center) => [[point(x, -.65 * tip), center], [center, point(x, .65 * tip)]]
  if (shape === 'arrow') return [[from, to], ...wings(d - tip, to)]
  const a = point(tip), b = point(d - tip)
  return [[a, b], ...wings(0, a), ...wings(d, b)]
}

export function eraseTarget(lines, point, unit, me, gm) {
  let best, radius = 8 / unit
  for (const line of lines) {
    if (!gm && line.owner !== me) continue
    for (const [a, b] of inkSegments(line, unit)) {
      const x = b.x - a.x, y = b.y - a.y
      const k = ((point.x - a.x) * x + (point.y - a.y) * y) / (x * x + y * y)
      const t = Math.max(0, Math.min(1, k))
      const dist = Math.hypot(point.x - a.x - x * t, point.y - a.y - y * t)
      if (dist <= radius) {
        radius = dist
        best = line
      }
    }
  }
  return best
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  return node
}

function path(line, unit) {
  let d = '', last
  for (const [a, b] of inkSegments(line, unit)) {
    if (last !== a) d += 'M' + a.x + ' ' + a.y
    d += 'L' + b.x + ' ' + b.y
    last = b
  }
  return d
}

function stroke(line, unit) {
  const node = svg('g', line.id == null ? { 'data-ink-preview': '' } : { 'data-ink-id': line.id })
  if (line.owner) node.dataset.inkOwner = line.owner
  const d = path(line, unit)
  node.append(svg('path', { d, class: 'rn-ink-edge' }), svg('path', { d, stroke: line.color }))
  return node
}

function toolIcon(tool) {
  const symbol = svg('svg', { viewBox: '0 0 42 20', width: 42, height: 20, 'aria-hidden': true,
    fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  const d = tool === 'eraser' ? 'M17 17l-5-5L23 1l7 7-9 9H17m0-10 7 7m-3 3h10'
    : path({ shape: tool, from: { x: 4, y: 10 }, to: { x: 38, y: 10 } }, 1)
  symbol.append(svg('path', { d }))
  return symbol
}

function control(key, label, title, action, glyph) {
  const item = button(label, glyph, action, '', title)
  item.dataset.ink = key
  return item
}

const pressed = (element, value) => element.setAttribute('aria-pressed', String(value))

export function createInk({ stage, board, scroller, windows, send, report, begin }) {
  const toggle = button('', 'edit', open, 'rn-flat', t('Рисование на карте'))
  toggle.dataset.runner = 'draw'
  toggle.setAttribute('aria-haspopup', 'dialog')
  toggle.hidden = true
  pressed(toggle, false)

  const layer = svg('svg', { class: 'rn-ink-layer', 'aria-hidden': true, preserveAspectRatio: 'none' })
  const marks = svg('g'), preview = svg('g')
  layer.append(marks, preview)
  let scope, surface, tiles, lines = [], unit, hover, drag, pending = 0, question, space, usedSpace, ignoreClick, ignoreMenu
  let tool = 'line', brush = tool, color = colors[0][0], destroyed = false
  let freehand = true, assigned, paletteOwner, rosterKey, authors = new Map()
  const active = () => !destroyed && !panel.hidden
  const mine = () => lines.findLast(line => line.owner === scope?.me)
  const free = control('freehand', t('От руки'), t('Рисовать по движению указателя'), () => setMode(true))
  const straight = control('straight', t('Прямая'), t('Соединить любые две точки'), () => setMode(false))
  const strokeMode = box('rn-ink-modes', free, straight)
  pressed(free, true)
  pressed(straight, false)
  const tools = Object.entries({ ...shapes, eraser: t('Ластик') }).map(([key, label]) => {
    const item = control(key, label, key === 'inward' ? t('Два наконечника внутрь') : label, () => choose(key, color))
    item.prepend(toolIcon(key))
    return item
  })
  const swatches = colors.map(([value, name]) => {
    const item = button('', 'check', () => choose(brush, value), 'rn-ink-color', name)
    item.dataset.inkColor = value
    item.style.setProperty('--swatch', value)
    return item
  })
  const custom = input(color, 'color')
  custom.dataset.ink = 'color'
  custom.dataset.npHint = t('Свой цвет')
  custom.setAttribute('aria-label', custom.dataset.npHint)
  custom.addEventListener('input', () => choose(brush, custom.value.toUpperCase()))
  const palette = box('rn-ink-palette', ...swatches, box('rn-ink-custom', custom, icon('edit', 14)))
  const personal = control('mine', t('Мой цвет'), t('Вернуть цвет, назначенный за этим столом'), () => choose(brush, assigned))
  const author = span('rn-ink-author')
  const identity = box('rn-ink-id', personal, author)
  const undo = control('undo', t('Отменить'), t('Убрать свой последний штрих'), () => remove(mine()), 'back')
  const clear = control('clear', t('Стереть свои'), t('Стереть все свои рисунки на этой карте'), () => ask('clear'))
  const all = control('clearAll', t('Все'), t('Очистить карту от рисунков всех участников'), () => ask('clearAll'))
  all.setAttribute('aria-label', t('Стереть все рисунки на карте'))
  const actions = box('rn-ink-actions', undo, clear, all)
  const help = box('rn-ink-hint')
  help.setAttribute('role', 'status')
  const prompt = box('rn-ink-prompt')
  const keep = control('cancel', t('Оставить'), t('Отмена очистки'), () => ask())
  const accept = control('confirm', t('Стереть'), t('Подтвердить очистку'), () => {
    const op = question
    ask()
    if ((op === 'clear' && !clear.disabled) || (op === 'clearAll' && scope?.gm)) submit({ op })
  })
  const confirm = box('rn-ink-confirm', prompt, box('rn-ink-actions', keep, accept))
  const panel = box('rn-ink', box('rn-ink-body', strokeMode, box('rn-ink-tools', ...tools), palette, identity, actions, help, confirm))
  const frame = windows.create(panel, { name: 'ink', glyph: 'edit', caption: head(t('Рисование')),
    label: t('Рисование на карте'), close: cancel, min: { w: 256, h: 150 },
    defaults: area => {
      // Начальная подгонка учитывает и зеркальную раскладку стола.
      const map = stage.getBoundingClientRect()
      const left = map.left - area.left, right = area.right - map.right
      const w = Math.max(256, Math.min(284, Math.max(left, right) - 16))
      const rail = stage.closest('.np-runner')?.querySelector('.rn-world-rail')?.getBoundingClientRect()
      const leftRoom = rail?.width ? rail.left - area.left : left
      // The palette itself is never usable space for a floating window.
      const x = leftRoom >= w + 12 && leftRoom > right ? 8 : area.width - w - 8
      return { w, h: 310, x, y: 10 }
    },
    onLayout: rect => { if (!rect) reset() },
  })

  function open(event) {
    if (active()) return cancel()
    if (!scope || destroyed || begin() === false) return
    frame.show()
    pressed(toggle, true)
    choose(tool, color)
    if (!event.detail) tools.find(item => item.dataset.ink === tool).focus({ preventScroll: true })
  }

  function setMode(value) {
    freehand = value
    pressed(free, freehand)
    pressed(straight, !freehand)
    choose(brush, color)
  }

  function who(line) {
    const me = line?.owner == null || scope?.me === line.owner
    const name = me ? t('Вы') : authors.get(line.owner) ?? t('Бывший участник')
    author.textContent = name
    author.dataset.npHint = t('Автор штриха · {name}', { name })
    author.style.setProperty('--swatch', line?.color ?? color)
  }

  function seat(status) {
    const members = status.members ?? []
    const key = JSON.stringify(members.map(m => [m.id, m.name, m.inkSlot]))
    const owner = JSON.stringify([scope.session, scope.me])
    if (rosterKey === key && paletteOwner === owner) return
    rosterKey = key
    authors = new Map(members.map(m => [m.id, m.name]))
    const index = members.findIndex(m => m.id === scope.me)
    const fallback = seatColor(members[index] ?? { id: scope.me }, index)
    if (paletteOwner !== owner || color === assigned) color = fallback
    assigned = fallback
    paletteOwner = owner
    personal.style.setProperty('--swatch', assigned)
    personal.dataset.inkDefault = assigned
    swatches.forEach((swatch, i) => {
      const owner = members.findIndex((member, n) => seatColor(member, n) === colors[i][0])
      const text = colors[i][1] + (owner < 0 ? '' : ' · ' + members[owner].name)
      swatch.dataset.npHint = text
      swatch.setAttribute('aria-label', text)
    })
    showColor()
  }

  function showColor() {
    for (const item of swatches) pressed(item, item.dataset.inkColor === color)
    pressed(personal, color === assigned)
    custom.value = color
    who()
  }

  function choose(key, value) {
    stop()
    tool = key
    if (key !== 'eraser') brush = key
    color = value
    scroller.dataset.inkTool = tool
    for (const item of tools) pressed(item, item.dataset.ink === tool)
    showColor()
    ask()
  }

  function hint(text) {
    const tip = tool === 'eraser' ? (scope?.gm ? t('Нажмите на штрих.') : t('Нажмите на свой штрих.'))
      : freehand ? t('Ведите по карте. Shift — прямая.') : t('От любой точки до любой другой.')
    const message = text || tip + '\n' + t('Пробел + мышь — сдвиг. ПКМ — выход.')
    if (help.textContent === message) return
    help.textContent = message
    help.classList.toggle('rn-negative', !!text)
  }

  function ask(op) {
    question = op
    actions.hidden = help.hidden = !!op
    confirm.hidden = !op
    if (op) {
      prompt.textContent = op === 'clearAll' ? t('Стереть рисунки всех на этой карте?') : t('Стереть свои рисунки на этой карте?')
      keep.focus({ preventScroll: true })
    } else hint()
  }

  function buttons() {
    const own = !!mine()
    undo.disabled = !!pending || !own
    // У игрока могли остаться свои рисунки за туманом. Очистка работает
    // и без видимых штрихов, не выдавая, есть ли они на самом деле.
    clear.disabled = !!pending || (!own && scope?.gm)
    all.hidden = !scope?.gm
    all.disabled = !!pending || !lines.length
    if (question && (question === 'clear' ? clear.disabled : all.disabled || all.hidden)) ask()
  }

  async function submit(command) {
    if (!scope || !active() || (pending && command.op !== 'add')) return
    // Быстрые штрихи можно отправлять подряд. Для удаления ждём ответа,
    // чтобы не отменить предпоследний штрих вместо только что нарисованного.
    const current = scope
    pending++
    buttons()
    try {
      const reply = await send({ kind: 'sketch', board: current.board, ...command })
      if (scope === current && !reply.ok) report(reply.message || t('Не удалось изменить рисунок.'), true)
    } catch (error) {
      if (scope === current) report(error?.message || t('Не удалось изменить рисунок.'), true)
    } finally {
      if (scope === current) {
        pending--
        buttons()
      }
    }
  }

  function remove(line) {
    if (line && (scope.gm || line.owner === scope.me)) submit({ op: 'remove', id: line.id })
  }

  function highlight(line) {
    if (hover?.dataset.inkId === line?.id) {
      if (!line) who()
      return
    }
    hover?.classList.remove('rn-ink-hit')
    hover = line && marks.children[lines.indexOf(line)]
    hover?.classList.add('rn-ink-hit')
    who(line)
  }

  function paint() {
    hover = null
    who()
    marks.replaceChildren(...lines.map(line => stroke(line, unit)))
  }

  // Координаты SVG совпадают с сеткой, поэтому прокрутка не требует
  // пересборки рисунков. При масштабе меняется только размер наконечников.
  function layout() {
    if (!scope) return
    const size = board.getBoundingClientRect().width / scope.width
    if (size && size !== unit) {
      unit = size
      paint()
    }
    if (drag && !drag.pan) aim(drag)
  }

  function update(status) {
    if (destroyed) return
    const view = status?.view, map = view?.map
    const id = map?.board?.id ?? view?.scene
    const next = map?.tiles?.[0]?.length && id != null ? { board: id, session: view.sessionId, me: status.me,
      gm: view.role === 'gm', connection: status.connection, hex: isHex(map),
      ...gridSize(map, map.tiles[0].length, map.tiles.length) } : null
    if (!next || Object.keys(next).some(key => next[key] !== scope?.[key])) {
      cancel()
      scope = next
      pending = 0
      surface = tiles = null
      lines = []
      marks.replaceChildren()
      layer.remove()
      toggle.hidden = !next
      if (!next) return
      layer.setAttribute('viewBox', '0 0 ' + next.width + ' ' + next.height)
      unit = board.getBoundingClientRect().width / next.width || 52
    }
    surface = map
    tiles = map.tiles
    seat(status)
    if (layer.parentNode !== board) board.append(layer)
    const fresh = visibleInk(tiles, status.sketches, surface)
    if (fresh.length !== lines.length || fresh.some((line, i) => line.id !== lines[i].id ||
      line.shape !== lines[i].shape || line.color !== lines[i].color || line.owner !== lines[i].owner ||
      length(line.from, lines[i].from) || length(line.to, lines[i].to) ||
      line.via?.length !== lines[i].via?.length || line.via?.some((p, n) => length(p, lines[i].via[n])))) {
      lines = fresh
      paint()
    }
    buttons()
    if (drag && !drag.pan) aim(drag)
  }

  function point({ clientX: x, clientY: y }) {
    const rect = board.getBoundingClientRect(), area = scroller.getBoundingClientRect()
    if (x < area.left || x >= area.left + scroller.clientWidth ||
        y < area.top || y >= area.top + scroller.clientHeight) return
    if (!rect.width || !rect.height) return
    const p = boardPoint((x - rect.left) * scope.width / rect.width, (y - rect.top) * scope.height / rect.height,
      scope.width, scope.height)
    return p && pointedCell(surface, p) ? p : undefined
  }

  function target(p) {
    return p && eraseTarget(lines, p, unit, scope.me, scope.gm)
  }

  function aim(event, finish = false) {
    const to = point(event)
    if (tool === 'eraser') {
      const hit = target(to)
      const same = hit && hit.id === drag.id
      highlight(same ? hit : null)
      if (finish && same) remove(hit)
      return
    }
    const { from, trace } = drag
    preview.replaceChildren()
    if (!to) return hint()
    const points = strokePoints(trace, to, unit, freehand && !event.shiftKey)
    if (arcLength(points) < .12) return hint()
    const line = { shape: tool, color, from, to }
    if (points.length > 2) line.via = points.slice(1, -1)
    if (!knownLine(tiles, line, surface)) {
      const message = t('Весь штрих должен проходить по разведанным клеткам.')
      if (finish) report(message, true)
      else hint(message)
      return
    }
    if (finish) submit({ op: 'add', line })
    else {
      hint()
      preview.append(stroke(line, unit))
    }
  }

  function stop() {
    const last = drag
    drag = null
    if (last && scroller.hasPointerCapture(last.pointerId)) scroller.releasePointerCapture(last.pointerId)
    scroller.classList.remove('rn-ink-panning')
    preview.replaceChildren()
    highlight()
    hint()
  }

  function block(event) {
    event.preventDefault()
    event.stopPropagation()
  }

  function down(event) {
    ignoreMenu = ignoreClick = false
    if (!active()) return
    if (event.button === 2) {
      block(event)
      ignoreMenu = true
      return cancel()
    }
    if (event.button > 1) return
    const rect = scroller.getBoundingClientRect()
    if (event.clientX >= rect.left + scroller.clientWidth || event.clientY >= rect.top + scroller.clientHeight) return
    block(event)
    ignoreClick = true
    if (drag || !event.isPrimary) return
    ask()
    const pan = event.button === 1 || space || scroller.classList.contains('rn-pan-key')
    const from = point(event)
    if (!pan && (!from || (pending && tool === 'eraser'))) return
    if (!pan) {
      const cell = pointedCell(surface, from)
      if (!cell || !sight(surface, cell.x, cell.y)) return report(t('Выберите разведанную клетку.'), true)
    }
    const { clientX, clientY, pointerId } = event
    try { scroller.setPointerCapture(pointerId) } catch { return }
    drag = { pointerId, clientX, clientY, pan, from, trace: [from], shiftKey: event.shiftKey }
    if (pan) {
      if (space) usedSpace = true
      highlight()
      drag.left = scroller.scrollLeft + clientX
      drag.top = scroller.scrollTop + clientY
      scroller.classList.add('rn-ink-panning')
    } else if (tool === 'eraser') {
      const hit = target(from)
      drag.id = hit?.id
      highlight(hit)
    } else highlight()
  }

  function move(event) {
    if (!drag) {
      if (active() && !space) {
        const p = point(event)
        const hovered = p && eraseTarget(lines, p, unit, scope.me, true)
        if (tool === 'eraser') highlight(target(p))
        else highlight(hovered)
        who(hovered)
      }
      return
    }
    if (drag.pointerId !== event.pointerId) return
    block(event)
    if (!event.buttons) return stop()
    if (drag.pan) return scroller.scrollTo(drag.left - event.clientX, drag.top - event.clientY)
    drag.clientX = event.clientX
    drag.clientY = event.clientY
    drag.shiftKey = event.shiftKey
    if (freehand && tool !== 'eraser') {
      for (const sample of event.getCoalescedEvents?.() ?? []) recordPoint(drag.trace, point(sample), unit)
      recordPoint(drag.trace, point(event), unit)
    }
    aim(event)
  }

  function up(event) {
    if (drag?.pointerId !== event.pointerId) return
    block(event)
    if (!drag.pan && event.button === 0 && overBoard(board, event)) aim(event, true)
    stop()
  }

  function release() {
    space = false
    scroller.classList.remove('rn-ink-space')
  }

  function reset() {
    release()
    stop()
    ask()
    delete scroller.dataset.inkTool
    pressed(toggle, false)
  }

  function cancel() {
    if (!active()) return false
    const focus = panel.contains(document.activeElement)
    frame.hide()
    if (focus) toggle.focus({ preventScroll: true })
    return true
  }

  const observer = new ResizeObserver(layout)
  observer.observe(stage)
  observer.observe(board)
  const handlers = new AbortController()
  const listen = (node, type, fn) => node.addEventListener(type, fn, { capture: true, signal: handlers.signal })
  listen(scroller, 'pointerdown', down)
  listen(scroller, 'pointermove', move)
  listen(scroller, 'pointerup', up)
  listen(scroller, 'pointerleave', event => { if (event.target === scroller && !drag) highlight() })
  for (const name of ['pointercancel', 'lostpointercapture'])
    listen(scroller, name, event => { if (event.pointerId === drag?.pointerId) stop() })
  listen(scroller, 'scroll', () => { if (drag && !drag.pan) aim(drag) })
  listen(scroller, 'click', event => {
    if (active() || (ignoreClick && event.detail)) block(event)
    ignoreClick = false
  })
  listen(scroller, 'contextmenu', event => {
    if (active() || ignoreMenu) {
      block(event)
      ignoreMenu = false
      cancel()
    }
  })
  listen(window, 'keydown', event => {
    if (!active() || event.code !== 'Space' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
    const node = event.target
    if (node !== document && node !== document.body && node !== toggle &&
        !stage.contains(node) && !panel.contains(node)) return
    space = true
    usedSpace = false
    scroller.classList.add('rn-ink-space')
  })
  listen(window, 'keyup', event => {
    if (event.code !== 'Space') return
    if (usedSpace) event.preventDefault()
    usedSpace = false
    release()
  })
  listen(window, 'blur', event => {
    if (event.target === window) { release(); stop() }
  })

  return {
    button: toggle, update, active, cancel,
    pick(mode) {
      if (!active()) open({ detail: 1 })
      if (!active()) return false
      if (mode !== 'erase') setMode(mode === 'pen')
      choose(mode === 'erase' ? 'eraser' : mode === 'arrow' ? 'arrow' : 'line', color)
      return true
    },
    destroy() {
      if (destroyed) return
      cancel()
      destroyed = true
      scope = null
      handlers.abort()
      observer.disconnect()
      layer.remove()
      panel.remove()
      toggle.remove()
    },
  }
}
