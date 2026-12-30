import { boardSource } from './atlas.js'
import { cameraFrame, panCamera, pointAt, revealCamera, zoomCamera } from './camera.js'
import { mapRenderer } from './map-render.js'
import { layerPreview } from './zone-paint.js'
import { check, get, own, referenceType } from './model.js'
import { valueControl, valueField } from './script-controls.js'
import {
  active, badge, box, button, display, el, hint, icon, item, labeled, mini, portrait,
  row, select, spacer, span, stack, toggle,
} from './ui.js'

function firstActor({ turns, entities }) {
  return turns.current ?? turns.participants.find(id => entities[id]?.actions.length) ??
    turns.participants[0] ?? Object.keys(entities)[0]
}

// The bridge owns the Engine and request IDs. Nothing in a trial writes back to the draft.
export function quickSession(initial, dispatch) {
  let view = initial, id = firstActor(view), pending = false, closed = false
  return {
    get view() { return view },
    get actor() { return get(view.entities, id) },
    get busy() { return pending || closed },
    select(next) {
      if (!this.busy && own(view.entities, next)) id = next
    },
    async send(command) {
      if (this.busy) return
      pending = true
      try {
        const { sessionId, revision } = view
        const result = await dispatch({ ...command, actor: id, sessionId, revision })
        if (closed) return
        const next = result.view
        if (next) {
          check(next.sessionId === sessionId && next.revision >= revision, 'Эта проба уже закрыта. Запустите новую.')
          if (!own(next.entities, id) || next.turns.current !== view.turns.current ||
              next.mode.id !== view.mode.id || next.map?.board?.id !== view.map?.board?.id ||
              view.turns.participants.includes(id) && !next.turns.participants.includes(id))
            id = firstActor(next)
          view = next
        }
        return result
      } finally { pending = false }
    },
    async close() {
      if (closed) return
      closed = true
      await dispatch(null)
    },
  }
}

function tag(node, name) {
  node.dataset.quick = name
  return node
}

function stats(entity) {
  const keys = Object.keys(entity.fields).filter(k => !Array.isArray(entity.fields[k]) && entity.fieldInfo[k].compact !== false)
  const show = keys.filter(k => entity.fieldInfo[k]?.compact || entity.fieldInfo[k]?.maxField)
  return (show.length ? show : keys.filter(k => !['x', 'y'].includes(k))).slice(0, 3).map(k => {
    const { label, maxField, signed } = entity.fieldInfo[k]
    return label + ' ' + display(entity.fields[k], signed) + (maxField ? ' / ' + display(entity.fields[maxField]) : '')
  }).join(' · ')
}

// Only summarize the last accepted revision. A route may spend and refill the
// same resource several times. Compare final values instead of adding writes.
export function quickResult(before, result) {
  const { ok, view, code, message } = result
  if (!ok) return [message || 'Команда отклонена', code].filter(Boolean)
  const entry = view.journal.at(-1)
  if (entry?.revision !== view.revision) return ['Выполнено']
  const changes = new Map(), logs = []
  for (const receipt of entry.receipts) {
    for (const line of receipt.log ?? []) if (line) logs.push(line)
    for (const { id, field } of receipt.changes ?? []) {
      const current = view.entities[id], previous = before.entities[id]
      const key = id + '.' + field
      if (!current || !previous || changes.has(key) || changes.size >= 6) continue
      const a = display(previous.fields[field]), b = display(current.fields[field])
      if (a !== b) changes.set(key, current.label + ' · ' + (current.fieldInfo[field]?.label ?? field) + ' ' + a + ' → ' + b)
    }
  }
  const summary = [...changes.values()].filter(line => !logs.length || line.length <= 78)
  return [entry.text, ...logs.slice(-3), ...summary]
}

function targets(view, name, type, actor) {
  const target = referenceType(type)
  const candidates = Object.values(view.entities).filter(e => e.type === target || e.ancestors.includes(target))
  const options = candidates.map(e => [e.id, e.label === e.id ? e.label : e.label + ' · ' + e.id])
  const optional = type.endsWith('?')
  if (!type.startsWith('Set<')) {
    if (optional) options.unshift(['', 'Нет значения'])
    const control = select(options, optional ? '' : candidates.find(e => e.id !== actor)?.id)
    control.dataset.quickParam = name
    return {
      node: labeled(name, control),
      pick(id) {
        if (!candidates.some(e => e.id === id)) return false
        control.value = id
        return true
      },
      read() {
        check(optional || control.value, 'Выберите цель · ' + name)
        return control.value || null
      },
    }
  }
  const picked = new Set(), choices = new Map()
  const none = optional && toggle('Нет значения', false)
  const group = box('mk-quick-targets')
  group.dataset.quickParam = name
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', name)
  for (const [id, label] of options) {
    const choice = toggle(label, false)
    choice.control.value = id
    choice.control.onchange = () => {
      if (none) none.control.checked = false
      if (choice.value) picked.add(id)
      else picked.delete(id)
    }
    choices.set(id, choice.control)
    group.append(choice.node)
  }
  if (none) none.control.onchange = () => {
    if (none.value) {
      picked.clear()
      for (const control of choices.values()) control.checked = false
    }
  }
  return {
    node: box('mk-field', span('', name), none && none.node, options.length ? group : hint('Нет подходящих целей.')),
    pick(id) {
      if (!choices.has(id)) return false
      choices.get(id).click()
      return true
    },
    read: () => none && none.value ? null : [...picked],
  }
}

function parameters(source, view, actor, action) {
  const { input, params } = action
  const fields = new Map(), node = box('mk-quick-params')
  const coords = input?.kind === 'cell' ? [input.x, input.y] : []
  const pair = box('mk-pair')
  if (coords.length) node.append(pair)
  for (const [key, type] of Object.entries(params)) {
    let field
    const ref = referenceType(type)
    if (!type.startsWith('List<') && (own(source.rules.types, ref) || action.groupParams?.includes(key))) {
      field = targets(view, key, type, actor)
    } else {
      const editor = valueControl(source, type, type === 'Number' && !coords.includes(key) ? 0 : undefined)
      editor.control.dataset.quickParam = key
      if (coords.includes(key)) editor.control.placeholder = '—'
      field = { ...editor, node: valueField(key, editor) }
    }
    fields.set(key, field)
    const container = coords.includes(key) ? pair : node
    container.append(field.node)
  }
  const refs = [...fields.values()].filter(f => f.pick)
  const target = input?.kind === 'entity' ? fields.get(input.param) : refs.length === 1 && refs[0]
  const route = input?.movement && toggle('Пройти по маршруту', false)
  if (route) node.append(route.node)
  return {
    node,
    prompt: coords.length ? 'Нажмите клетку или введите координаты.' : target ? 'Цель можно выбрать на карте.' : '',
    pick(point, id) {
      if (point && coords.length) {
        fields.get(input.x).control.value = point.x
        fields.get(input.y).control.value = point.y
        return true
      }
      return target?.pick?.(id)
    },
    command() {
      if (coords.some(k => !fields.get(k).control.value)) throw new Error('Укажите клетку на карте или введите обе координаты.')
      const args = Object.fromEntries([...fields].map(([key, field]) => [key, field.read()]))
      return { kind: route && route.value ? 'route' : 'action', action: action.name, args }
    },
  }
}

// Reuse Maker's read-only drawing code with positions from this GM view. The
// editing tools, the draft's camera and the original starting cells stay out.
function showBoard(container, source, view, actor, choose, camera, note) {
  const { map, entities } = view
  const scene = source.campaign.scene
  const key = map.board?.id
  const board = boardSource(source, key && key !== scene.id ? key : null)
  const markers = new Map(), dispose = []
  for (const { id, position } of Object.values(entities))
    if (position) markers.set(position.x + ',' + position.y, [id])
  // A valid shared position is not a placement conflict in the editor.
  for (const { x, y, ids } of map.stacks ?? [])
    markers.set(x + ',' + y, [ids.includes(actor?.id) ? actor.id : ids.at(-1)])
  const ctx = { source: board, state: { id: actor?.id, tool: 'select' }, dispose, message: note }
  const viewport = tag(box('mk-chart'), 'map')
  viewport.dataset.grid = map.grid ?? 'square'
  const rows = map.tiles.length, cols = map.tiles[0].length
  viewport.setAttribute('role', 'group')
  viewport.setAttribute('aria-label', 'Карта · ' + cols + ' × ' + rows)
  const caption = span('mk-quick-map-name', map.board?.label || (map.grid === 'hex' ? 'Гексы' : 'Карта'),
    ' · ', cols, ' × ', rows)
  const focus = actor?.position ?? { x: 0, y: 0 }
  let frame, cursor, drag
  // The host has already combined layer costs and filtered the GM view.
  const areas = layerPreview({ zones: map.zones }, map.tiles)
  const renderer = mapRenderer(ctx, map.tiles, { markers, reserve: new Set(), areas }, viewport, null, map, draw)

  function draw() {
    if (!viewport.clientWidth || !viewport.clientHeight) return
    const calc = () => cameraFrame(viewport.clientWidth, viewport.clientHeight, cols, rows, camera.value, map)
    const first = !frame
    frame = calc()
    if (first && actor?.position) {
      if (!camera.value && frame.step < 24)
        camera.value = revealCamera(frame, focus.x, focus.y, true)
      else if (camera.value?.zoom)
        camera.value = revealCamera(frame, focus.x, focus.y)
      frame = calc()
    }
    Object.assign(viewport.dataset, { step: frame.step, left: frame.left, top: frame.top })
    renderer.draw(frame, focus)
    renderer.preview(frame, null, cursor)
    for (const { x, y, ids } of map.stacks ?? []) {
      const tile = viewport.querySelector('[data-cell="' + x + ',' + y + '"]')
      if (tile) {
        tile.dataset.quickStack = ids.length
        tile.dataset.npHint = ids.map(id => entities[id].label).join(', ')
      }
    }
  }
  function change(next) {
    camera.value = next
    draw()
  }
  function zoom(factor) {
    if (frame) change(zoomCamera(frame, factor))
  }
  const center = mini('Найти фигуру', 'center', () => change(revealCamera(frame, focus.x, focus.y, true)))
  center.disabled = !actor?.position
  const tools = box('mk-quick-map-tools', caption, renderer.notice, spacer(),
    mini('Отдалить', 'minus', () => zoom(0.75)), mini('Приблизить', 'plus', () => zoom(1.33)),
    mini('Вписать карту', 'fit', () => zoom(0)), center)
  container.replaceChildren(tools, viewport)

  function local(event) {
    const rect = viewport.getBoundingClientRect()
    return [event.clientX - rect.left, event.clientY - rect.top]
  }
  viewport.onwheel = event => {
    event.preventDefault()
    if (frame) change(zoomCamera(frame, event.deltaY < 0 ? 1.2 : 1 / 1.2, ...local(event)))
  }
  viewport.onpointerdown = event => {
    if (frame && event.button === 0) drag = { frame, x: event.clientX, y: event.clientY }
  }
  viewport.onpointermove = event => {
    if (!drag || !event.buttons) return
    const x = event.clientX - drag.x, y = event.clientY - drag.y
    if (!drag.moved && Math.hypot(x, y) < 6) return
    drag.moved = true
    viewport.setPointerCapture(event.pointerId)
    change(panCamera(drag.frame, x, y))
  }
  viewport.onpointercancel = () => { drag = null }
  viewport.onclick = event => {
    if (!frame || drag?.moved) { drag = null; return }
    const point = event.detail ? pointAt(frame, ...local(event)) : pointAtTile(event.target.dataset.cell)
    if (!point) return
    const id = markers.get(point.x + ',' + point.y)?.[0]
    if (choose(id, point)) {
      cursor = point
      renderer.preview(frame, null, cursor)
    }
  }
  function pointAtTile(cell) {
    if (!cell) return null
    const [x, y] = cell.split(',').map(Number)
    return { x, y }
  }
  const observer = new ResizeObserver(draw)
  draw()
  observer.observe(viewport)
  return {
    clear() {
      if (!cursor) return
      cursor = null
      renderer.preview(frame, null, null)
    },
    dispose() {
      observer.disconnect()
      for (const release of dispose) release()
    },
  }
}

// The selected object's sheet is secondary to its action. Only simple fields
// declared editable by the GM view are offered for a temporary adjustment.
function sheet(source, actor, send) {
  const values = box('mk-quick-values')
  for (const [k, value] of Object.entries(actor.fields)) {
    const { label, signed } = actor.fieldInfo[k]
    values.append(span('mk-muted', label), span('', display(value, signed)))
  }
  for (const [name, status] of Object.entries(actor.statuses ?? {}))
    values.append(span('mk-ok', name), span('', status.remaining == null ? 'Активен' : 'Осталось ' + status.remaining))
  const details = el('details', 'mk-quick-sheet', el('summary', '', 'Поля и статусы'), values)
  const fields = actor.editable.filter(k => /^(Number|Boolean|String)\??$/.test(actor.fieldInfo[k].type))
  if (fields.length) {
    const field = tag(select(fields.map(k => [k, actor.fieldInfo[k].label])), 'field')
    const value = box('')
    let editor
    field.onchange = () => {
      editor = valueControl(source, actor.fieldInfo[field.value].type, actor.fields[field.value])
      editor.control.dataset.quick = 'value'
      value.replaceChildren(valueField('Новое значение', editor))
    }
    field.onchange()
    const set = tag(button('Изменить в пробе', 'edit', () => send(() =>
      ({ kind: 'set', field: field.value, value: editor.read() }))), 'set')
    details.append(labeled('Изменить поле', field), value, set)
  }
  return details
}

export function quickTest(root, view, source, dispatch) {
  const game = quickSession(view, dispatch)
  const modal = el('dialog', 'mk-dialog mk-quick-test')
  modal.setAttribute('aria-label', 'Пробная игра')
  const close = tag(button('В черновик', 'close', () => modal.close(), '', 'Закрыть пробу · Esc'), 'close')
  const name = span('mk-quick-name', view.name)
  name.dataset.npHint = view.name
  const head = box('mk-heading', icon('play'), el('h2', '', 'Пробная игра'), name, spacer(), close)
  const phase = tag(box('mk-quick-phase'), 'turn')
  const board = box('mk-quick-board')
  const queue = tag(box('mk-quick-queue'), 'queue')
  const stage = box('mk-quick-stage', phase, board, queue)
  const controls = box('mk-quick-controls')
  const body = box('mk-quick-body', stage, controls)
  const result = tag(box('mk-quick-result'), 'result')
  result.setAttribute('role', 'status')
  result.setAttribute('aria-live', 'polite')
  modal.append(head, body, result)

  const camera = {}
  let chart, args, offer
  function report(lines, error = false) {
    result.dataset.state = error ? 'error' : 'ok'
    result.replaceChildren(icon(error ? 'alert' : 'check'), box('', el('strong', '', lines[0]),
      lines.length > 1 && el('p', '', lines.slice(1).join(' · '))))
    result.scrollTop = 0
  }
  async function send(read) {
    if (game.busy || !modal.open) return
    const before = game.view
    try {
      const command = read()
      const focus = document.activeElement
      body.inert = true
      modal.focus({ preventScroll: true })
      modal.setAttribute('aria-busy', 'true')
      const answer = await game.send(command)
      if (!modal.open || !answer) return
      if (answer.ok || game.view.revision !== before.revision) {
        if (game.view.map?.board?.id !== before.map?.board?.id || game.view.turns.current !== before.turns.current)
          camera.value = undefined
        render(answer.ok && command.kind !== 'endTurn' && before.mode.id === game.view.mode.id ? command.action : null)
      }
      report(quickResult(before, answer), !answer.ok)
      body.inert = false
      const next = focus?.isConnected ? focus : controls.querySelector('[data-quick="action"]') ?? close
      next.focus({ preventScroll: true })
    } catch (error) {
      if (modal.open) report([error.message || String(error)], true)
    } finally {
      body.inert = false
      modal.removeAttribute('aria-busy')
    }
  }
  function choose(id, point) {
    if (game.busy) return
    // Empty cells fill coordinates. Participants can always be switched in
    // the queue, even when an action expects a friendly target.
    const selecting = id && offer?.input?.movement && game.view.turns.participants.includes(id)
    if (point && !selecting && args?.pick(point, id)) return true
    if (id && game.actor?.id !== id) {
      game.select(id)
      camera.value = undefined
      render()
    }
  }
  function render(preferred) {
    chart?.dispose()
    chart = args = offer = null
    const { actor, view } = game
    const { turns, entities, mode } = view
    const current = entities[turns.current]
    const order = turns.order.length ? turns.order : turns.participants
    const ids = [...new Set([...order, ...turns.participants, ...Object.keys(entities)])]
    phase.replaceChildren(badge(mode.label), ...(!current ? [span('mk-muted', 'Свободный порядок')] : [
      span('mk-muted', 'Раунд ' + turns.round),
      el('strong', '', [turns.team?.label, 'Ходит ' + current.label].filter(Boolean).join(' · ')),
    ]))
    queue.hidden = !order.length
    queue.replaceChildren(span('mk-muted', current ? 'Очередь' : 'Участники'), ...order.map(id => {
      const b = active(button(entities[id].label, '', () => choose(id)), id === actor?.id)
      b.dataset.quickActor = id
      if (id === turns.current) b.setAttribute('aria-current', 'step')
      return b
    }))
    queue.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })

    if (view.map) {
      chart = showBoard(board, source, view, actor, choose, camera, text => report([text], true))
    } else {
      const list = tag(box('mk-quick-list', ids.map(id => {
        const e = entities[id]
        const b = item(e.label, stats(e) || e.type, portrait(source, id, e.label), () => choose(id), id === actor?.id)
        b.dataset.quickEntity = id
        return b
      })), 'objects')
      board.replaceChildren(box('mk-quick-map-tools', el('strong', '', 'Объекты сцены'), badge('Без карты')), list)
    }

    controls.replaceChildren()
    if (!actor) {
      controls.append(hint('Чтобы проверить действие, добавьте участника в черновике.'))
      return
    }
    const picker = tag(select(ids.map(id => [id, entities[id].label + ' · ' + id]), actor.id), 'actor')
    picker.onchange = () => choose(picker.value)
    const p = actor.position
    controls.append(row(portrait(source, actor.id, actor.label), labeled('Персонаж', picker)),
      hint([actor.type, p && '(' + p.x + ', ' + p.y + ')', stats(actor)].filter(Boolean).join(' · ')))
    if (current && actor.id !== current.id) {
      controls.append(hint('Сейчас ход другого персонажа.'),
        tag(button('К ходу · ' + current.label, 'right', () => choose(current.id), 'mk-primary'), 'current'))
    } else if (actor.actions.length) {
      const actions = actor.actions
      const selector = tag(select(actions.map(a => [a.name, a.label]),
        actions.find(a => a.name === preferred)?.name), 'action')
      const form = box('mk-quick-form')
      const run = tag(button('Выполнить', 'play', () => send(() => args.command()), 'mk-primary'), 'run')
      form.oninput = () => chart?.clear()
      selector.onchange = () => {
        chart?.clear()
        offer = actions[selector.selectedIndex]
        args = parameters(source, view, actor.id, offer)
        const extra = offer.via?.source && entities[offer.via.source]?.label || offer.via?.status
        form.replaceChildren(args.node, hint([view.map && args.prompt, offer.hint, extra && 'Источник · ' + extra]
          .filter(Boolean).join(' ')))
      }
      selector.onchange()
      controls.append(labeled('Действие', selector), form, run)
    } else controls.append(hint('Нет доступных действий в этом режиме.'))
    if (current && current.id === actor.id)
      controls.append(tag(button('Завершить ход', 'right', () => send(() => ({ kind: 'endTurn' }))), 'end'))
    controls.append(sheet(source, actor, send))
    controls.scrollTop = 0
  }

  modal.onkeydown = event => {
    event.stopPropagation()
    if (event.key === 'F5' || (event.ctrlKey || event.metaKey) && ['KeyS', 'KeyR', 'KeyO'].includes(event.code))
      event.preventDefault()
  }
  modal.addEventListener('close', () => {
    chart?.dispose()
    modal.remove()
    if (document.activeElement === document.body && !root.querySelector('dialog[open]'))
      root.querySelector('[data-maker="preview"]')?.focus({ preventScroll: true })
    game.close().catch(error => console.error('Ошибка закрытия пробы', error))
  }, { once: true })
  root.append(modal)
  modal.showModal()
  try {
    report(['Черновик останется без изменений.', 'Выберите действие и нажмите «Выполнить».'])
    render()
    modal.querySelector('[data-quick="action"]')?.focus({ preventScroll: true })
  } catch (error) {
    modal.close()
    throw error
  }
  return modal
}
