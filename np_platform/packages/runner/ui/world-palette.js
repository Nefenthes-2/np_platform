import { t } from '../locale.js'
import { box, button, el, icon, input, portrait, select as dropdown, span, targets } from './widgets.js'
import {
  batchCommand, brushCommand, fieldsFor, fieldValue, filterObjects,
  limits, materialsOf, paintOptions, stampOptions, toolsOf,
} from './world-tools.js'

const glyphs = {
  pointer: 'M4 3l16 10-7 1-4 7zM13 14l5 7',
  paint: 'M3 16c3-4 6-2 7 0 1 4-4 5-9 5 2-1 2-3 2-5ZM8 12 18 2c2-2 5 1 3 3L11 15M14 6l4 4',
  stamp: 'M5 17v-2c0-3 4-2 5-5 0-2-2-3-2-5C8 0 16 0 16 5c0 2-2 3-2 5 1 3 5 2 5 5v2ZM4 21h16M8 13h8',
  undo: 'M3 9h11a7 7 0 0 1 0 14H8m0-19L3 9l5 5',
}

function describe(node, text) {
  node.dataset.npHint = text
  node.setAttribute('aria-label', text)
}

// Keep the control's accessible name stable when the reason changes.
function availability(node, reason) {
  node.disabled = !!reason
  if (reason) {
    node.dataset.npHint = reason
    node.setAttribute('aria-description', reason)
  } else {
    node.removeAttribute('aria-description')
    if (node.tagName === 'BUTTON') node.dataset.npHint = node.getAttribute('aria-label')
    else delete node.dataset.npHint
  }
}

function tool(name, title, action, glyph, caption = '', cls = '') {
  const b = button(caption, glyph, action, 'rn-world-button ' + cls, '')
  describe(b, title)
  if (Object.hasOwn(glyphs, glyph)) b.querySelector('path').setAttribute('d', glyphs[glyph])
  b.dataset.world = name
  return b
}

function control(name, title, field, write, event = 'change') {
  field.dataset.world = name
  field.setAttribute('aria-label', title)
  field.addEventListener(event, () => write(field.value))
  return field
}

const line = (...children) => box('rn-world-line', ...children)
const hint = text => el('p', 'rn-world-hint', text)
const labeled = (title, field) => el('label', 'rn-world-field', span('', title), field)
const titleOf = e => e.label && e.label !== e.id ? e.label + ' · ' + e.id : e.id
const sectionKey = view => JSON.stringify([view.sessionId, view.scene, view.map?.board?.id, !!view.map])

function operationNames() {
  return { hide: t('Скрыть'), show: t('Показать'), set: t('Изменить поле'), erase: t('Удалить копии') }
}

function initial(view) {
  const tools = toolsOf(view)
  const codes = Object.keys(materialsOf(view))
  const placeable = view.map && tools.stampable.length
  return {
    cost: '1', changeCost: !codes.length && tools.canPaintCost, material: codes[0],
    source: placeable ? tools.stampable[0] : Object.keys(view.entities)[0],
    outside: !placeable, count: '1', visibility: 'inherit', radius: 0,
    search: '', filter: 'all', checked: new Set(), shown: 40,
    list: { op: 'hide' }, pieces: { op: 'hide' },
  }
}

// The host draws the preview and submits one complete stroke on pointer-up.
// Never arm on opening a tab, and keep the palette's drafts out of the save.
export function worldPalette({ status, dispatch, report, change, select }) {
  const node = el('aside', 'rn-world-palette')
  node.dataset.runner = 'world-palette'
  const rail = box('rn-world-rail')
  const panel = el('section', 'rn-world-panel')
  const title = el('h3')
  const body = box('rn-world-body')
  const feedback = box('rn-world-feedback')
  feedback.setAttribute('role', 'status')
  const footer = box('rn-world-footer')
  const back = tool('collapse', t('Свернуть'), cancel, 'back')
  // Do not move a character while the GM is choosing settings. Escape is
  // still owned by the table so it can also stop an in-progress gesture.
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') return
    if (event.repeat && event.key === 'Enter' && event.target.closest('button')) event.preventDefault()
    event.stopPropagation()
  })
  panel.append(box('rn-world-heading', title, back), body, feedback, footer)
  panel.hidden = node.hidden = true
  node.append(rail, panel)
  let context, view, draft, pending, armed, confirmation, tab, language
  let buttons, labels, sizeObserver, revision, footerReason
  const getView = () => status()?.view
  const available = now => !!toolsOf(now) && context === sectionKey(now)

  function createRail() {
    language = t('Инструменты ведущего')
    node.setAttribute('aria-label', language)
    describe(back, t('Свернуть'))
    labels = {
      paint: t('Покрытие и цена'), stamp: t('Копии объектов'),
      pieces: t('Кисть по фигурам'), list: t('Список объектов'),
    }
    const pointer = tool('pointer', t('Отключить кисть') + ' · Esc', cancel, 'pointer')
    const undo = tool('undo', t('Отменить последнюю правку'), undoLast, 'undo')
    buttons = { pointer, undo }
    const tabs = Object.keys(labels).map(key => {
      const glyph = { list: 'group', pieces: 'aim' }[key] || key
      const b = tool(key, labels[key], () => open(key), glyph)
      b.append(span('rn-world-badge'))
      buttons[key] = b
      return b
    })
    rail.replaceChildren(pointer, box('rn-world-rule'), ...tabs, box('rn-world-rule'), undo)
  }

  function refreshFooter() {
    const reason = pending ? t('Дождитесь завершения правки.') : footerReason
    for (const b of footer.children) availability(b, reason)
  }

  function refreshRail() {
    const tools = toolsOf(view)
    buttons.paint.hidden = !view.map || (!tools.canPaintCost && !Object.keys(materialsOf(view)).length)
    buttons.pieces.hidden = !view.map
    availability(buttons.undo, pending ? t('Дождитесь завершения правки.') :
      confirmation ? t('Сначала подтвердите или отмените удаление.') :
      !tools.canUndo && t('Отмена доступна сразу после правки ведущего.'))
    refreshFooter()
    buttons.pointer.setAttribute('aria-pressed', String(!armed && !tab))
    for (const [key, label] of Object.entries(labels)) {
      const b = buttons[key], on = armed?.tab === key
      b.setAttribute('aria-expanded', String(tab === key))
      b.setAttribute('aria-pressed', String(on))
      b.querySelector('.rn-world-badge').textContent = on ? String(armed.radius) : ''
      describe(b, on ? armed.label + ' · ' + t('Радиус {n}', { n: armed.radius }) + ' · Esc' : label)
    }
    node.dataset.mode = armed?.mode ?? ''
    node.setAttribute('aria-busy', String(!!pending))
  }

  function message(text, error = false) {
    feedback.textContent = text
    feedback.classList.toggle('rn-negative', error)
    if (text && panel.hidden) report(text, error)
  }

  function measure() {
    if (panel.hidden || !node.isConnected) return
    const rail = node.getBoundingClientRect()
    let owner = node.parentElement
    while (owner && owner.clientWidth <= node.offsetWidth + 2) owner = owner.parentElement
    // Some layouts give the rail a 40px slot of its own. Track the board
    // container too when resizing the sidebar changes only the board width.
    if (owner) sizeObserver.observe(owner)
    // On a short table the map can be just a strip between the docks. Let
    // the flyout cover a dock without changing the map size or moving the rail.
    const table = node.closest('.rn-game')
    if (table) sizeObserver.observe(table)
    const bounds = (table ?? owner ?? node.parentElement).getBoundingClientRect()
    const top = Math.max(0, bounds.top)
    const bottom = Math.min(innerHeight, bounds.bottom)
    const height = Math.max(0, Math.min(Math.max(bottom - rail.top, 320), bottom - top))
    const width = Math.max(256, (owner?.clientWidth ?? 0) - node.offsetWidth)
    const room = Math.min(width, Math.min(innerWidth, bounds.right) - rail.right)
    panel.style.setProperty('--world-room', Math.max(0, room) + 'px')
    panel.style.setProperty('--world-height', height + 'px')
    const y = Math.max(top, Math.min(rail.top, bottom - panel.offsetHeight))
    panel.style.setProperty('--world-top', y - rail.top + 'px')
  }

  function closePanel() {
    const previous = tab
    const giveBack = panel.contains(document.activeElement)
    tab = confirmation = null
    sizeObserver?.disconnect()
    panel.hidden = true
    if (giveBack) buttons[previous]?.focus({ preventScroll: true })
    body.replaceChildren()
    footer.replaceChildren()
    feedback.textContent = ''
  }

  function cancel() {
    if (!tab && !armed) return false
    const wasActive = !!armed
    armed = null
    closePanel()
    refreshRail()
    if (wasActive) change()
    return true
  }

  function open(key) {
    if (!available(getView())) return
    if (tab === key) return cancel()
    const wasActive = !!armed
    armed = confirmation = null
    tab = key
    panel.hidden = false
    feedback.textContent = ''
    sizeObserver ??= new ResizeObserver(measure)
    sizeObserver.observe(node.parentElement)
    sizeObserver.observe(panel)
    refreshRail()
    redraw(true)
    measure()
    if (key === 'list') body.querySelector('[data-world=search]').focus({ preventScroll: true })
    else back.focus({ preventScroll: true })
    if (wasActive) change()
  }

  function arm(options, label) {
    armed = { ...options, tab, radius: draft.radius, label }
    closePanel()
    refreshRail()
    change()
    report(label + ' · ' + t('Ведите по карте. Esc отключает кисть.'))
  }

  function update() {
    const now = getView()
    const next = toolsOf(now) ? sectionKey(now) : null
    const reset = context !== next
    const differentLanguage = language !== t('Инструменты ведущего')
    const wasActive = !!armed
    if (reset) {
      closePanel()
      armed = pending = null
      draft = next && initial(now)
      context = next
    }
    node.hidden = !next
    view = next ? now : null
    if (!view) {
      rail.replaceChildren()
      title.textContent = ''
      language = buttons = null
      node.dataset.mode = ''
      node.removeAttribute('aria-busy')
      if (wasActive) change()
      return
    }
    if (!buttons || differentLanguage) createRail()
    const changed = reset || revision !== now.revision
    revision = now.revision
    if (changed) {
      const tools = toolsOf(now)
      for (const id of draft.checked) if (!Object.hasOwn(now.entities, id)) draft.checked.delete(id)
      if (!Object.hasOwn(now.entities, draft.source)) draft.source = undefined
      if (armed?.mode === 'stamp' && !tools.stampable.includes(armed.source) ||
          armed?.mode === 'paint' && (armed.cost !== undefined && !tools.canPaintCost ||
            armed.material !== undefined && !Object.hasOwn(materialsOf(now), armed.material))) armed = null
      if (confirmation) {
        confirmation = null
        message(t('Партия изменилась. Проверьте выбор заново.'), true)
      }
    }
    if (changed || differentLanguage) {
      refreshRail()
      if (tab) redraw()
    }
    if (wasActive && !armed) change()
  }

  function attempt(fn) {
    try { return fn() }
    catch (error) {
      message(error.message, true)
      return false
    }
  }

  async function send(command) {
    if (pending || !available(getView())) return false
    const marker = pending = {}
    refreshRail()
    try {
      const result = await dispatch(command)
      if (pending !== marker || !available(getView())) return false
      if (result?.ok) {
        update()
        const text = command.kind === 'undoBrush' ? t('Последняя правка отменена.') :
          command.kind === 'stamp' ? t('Создано копий · {n}', { n: command.count ?? command.cells.length }) :
          command.kind === 'paint' ? t('Изменено клеток · {n}', { n: command.cells.length }) :
          t('Обработано объектов · {n}', { n: command.actors.length })
        message(text)
        return true
      }
      // Runner already reports a refused command to the table.
      if (result?.message && !panel.hidden) message(result.message, true)
      return false
    } catch (error) {
      if (pending === marker && available(getView())) message(error.message, true)
      return false
    } finally {
      if (pending === marker) {
        pending = null
        refreshRail()
      }
    }
  }

  function undoLast() {
    if (!toolsOf(getView())?.canUndo || confirmation) return
    return send({ kind: 'undoBrush' })
  }

  function submit(command) {
    if (command.op !== 'erase') return send(command)
    if (!tab) open('pieces')
    confirmation = { command, revision: getView().revision }
    message('')
    refreshRail()
    redraw(true)
    footer.firstElementChild.focus({ preventScroll: true })
    return false
  }

  async function apply(cells) {
    if (!armed || pending || !available(getView())) return false
    return attempt(() => submit(brushCommand(getView(), armed, cells)))
  }

  function redraw(fresh = false) {
    const focus = document.activeElement
    const old = !fresh && panel.contains(focus) && focus.dataset.world
    const scroll = fresh ? 0 : body.scrollTop
    const listTop = fresh ? 0 : body.querySelector('.rn-world-rows')?.scrollTop
    title.textContent = confirmation ? t('Удаление копий') : labels[tab]
    panel.setAttribute('aria-label', title.textContent)
    panel.dataset.section = confirmation ? 'confirm' : tab
    if (fresh) panel.scrollTop = 0
    body.replaceChildren()
    footer.replaceChildren()
    footerReason = ''
    if (confirmation) confirmRemoval()
    else if (tab === 'paint') paintPanel()
    else if (tab === 'stamp') stampPanel()
    else if (tab === 'list') objectPanel()
    else operationPanel(true)
    refreshFooter()
    body.scrollTop = scroll
    const rows = body.querySelector('.rn-world-rows')
    if (rows && listTop) rows.scrollTop = listTop
    if (old) {
      const replacement = [...panel.querySelectorAll('[data-world]')].find(item =>
        item.dataset.world === old && item.dataset.id === focus.dataset.id)
      replacement?.focus({ preventScroll: true })
      if (replacement && typeof focus.selectionStart === 'number')
        replacement.setSelectionRange(focus.selectionStart, focus.selectionEnd)
    }
  }

  function confirmRemoval() {
    const { command, revision } = confirmation
    body.append(hint(t('Удалить копии из партии? Объекты со входящими связями защищены.')))
    const names = el('ul', 'rn-world-removal')
    for (const id of command.actors) names.append(el('li', '', titleOf(view.entities[id])))
    body.append(names)
    const reject = () => {
      confirmation = null
      refreshRail()
      redraw(true)
    }
    const accept = () => {
      if (pending) return
      reject()
      if (getView()?.revision !== revision || !available(getView()))
        return message(t('Партия изменилась. Проверьте выбор заново.'), true)
      return send(command)
    }
    footer.append(
      tool('keep', t('Отмена'), reject, null, t('Отмена')),
      tool('confirm', t('Удалить копии'), accept, null, t('Удалить · {n}', { n: command.actors.length }), 'rn-world-danger'))
  }

  function brushFooter(action, caption = t('Включить кисть')) {
    const options = [0, 1, 2, 3].map(n => {
      const b = tool('radius', n ? t('Радиус {n}', { n }) : t('Одна клетка'), () => {
        draft.radius = n
        for (const item of options) item.setAttribute('aria-pressed', String(item === b))
      }, null, String(n))
      b.dataset.id = String(n)
      b.setAttribute('aria-pressed', String(draft.radius === n))
      return b
    })
    body.append(box('rn-world-radius', span('', t('Радиус кисти')), line(...options)))
    footer.append(tool('arm', caption, () => attempt(action), 'aim', caption, 'rn-primary'))
  }

  function paintPanel() {
    const materials = Object.entries(materialsOf(view))
    if (materials.length) {
      const tiles = box('rn-world-materials')
      const reset = tool('keep-material', t('Не менять'), () => {
        draft.material = undefined
        message('')
        redraw()
      }, null, t('Не менять'), 'rn-flat')
      reset.setAttribute('aria-pressed', String(draft.material === undefined))
      body.append(line(span('rn-world-label', t('Покрытие')), reset), tiles)
      for (const [code, material] of materials) {
        const name = material.label || code
        const title = name + ' · ' + code
        const b = tool('material', title, () => {
          draft.material = code
          message('')
          redraw()
        }, 'land-' + material.kind, name)
        b.setAttribute('aria-pressed', String(draft.material === code))
        b.dataset.id = code
        if (/^#[0-9a-f]{6}$/i.test(material.color)) b.style.setProperty('--swatch', material.color)
        tiles.append(b)
      }
    }
    if (toolsOf(view).canPaintCost) {
      const enabled = control('change-cost', t('Цена шага'), input('', 'checkbox'), () => {
        draft.changeCost = enabled.checked
        updateCost()
        message('')
        if (draft.changeCost) cost.focus()
      })
      enabled.checked = draft.changeCost
      const cost = control('cost', t('Цена шага'), input(draft.cost, 'number'), value => {
        draft.cost = value
        message('')
      }, 'input')
      cost.min = '0'
      cost.step = 'any'
      function updateCost() {
        availability(cost, !draft.changeCost && t('Включите «Цена шага», чтобы изменить стоимость.'))
      }
      updateCost()
      body.append(box('rn-world-cost', el('label', '', enabled, t('Цена шага')), cost),
        hint(t('Ноль закрывает проход. Покрытие само по себе цену не меняет.')))
    } else body.append(hint(t('Эта карта не поддерживает изменение цены.')))
    brushFooter(() => {
      const cost = draft.changeCost ? (draft.cost.trim() ? Number(draft.cost) : NaN) : undefined
      const options = paintOptions(getView(), cost, draft.material)
      const name = [materialsOf(view)[draft.material]?.label,
        cost !== undefined && t('Цена {n}', { n: cost })].filter(Boolean).join(' · ')
      arm({ mode: 'paint', ...options }, name || labels.paint)
    })
  }

  function stampPanel() {
    const stampable = toolsOf(view).stampable
    const map = !!view.map && stampable.length > 0
    const outside = draft.outside || !map
    if (map) {
      const tabs = [false, true].map(off => {
        const name = off ? t('Вне карты') : t('На карте')
        const b = tool(off ? 'outside' : 'on-map', name, () => {
          draft.outside = off
          if (!off && !stampable.includes(draft.source)) draft.source = stampable[0]
          message('')
          redraw()
        }, null, name)
        b.setAttribute('aria-pressed', String(outside === off))
        return b
      })
      body.append(box('rn-world-segments', ...tabs))
    }
    const ids = outside ? Object.keys(view.entities) : stampable
    const options = ids.map(id => [id, titleOf(view.entities[id])])
    const sample = ids.includes(draft.source) ? view.entities[draft.source] : undefined
    if (!sample) {
      footerReason = ids.length ? t('Выберите образец.') : t('В партии нет объектов для копирования.')
      options.unshift(['', t('Выберите образец.')])
    }
    const source = control('source', t('Образец'), dropdown(options, draft.source ?? ''), value => {
      draft.source = value
      message('')
      redraw()
    })
    body.append(labeled(t('Образец'), source))
    if (!ids.length) {
      availability(source, footerReason)
      body.append(hint(footerReason))
    }
    if (sample) {
      const meta = [sample.type, sample.hidden ? t('Скрыт') : t('Открыт')]
      if (sample.position) meta.push(sample.position.x + ', ' + sample.position.y)
      body.append(box('rn-world-sample', portrait(status(), sample), span('', meta.join(' · '))))
    }
    const visibility = dropdown([
      ['inherit', t('Как у образца')], ['hidden', t('Скрыть')], ['visible', t('Показать')],
    ], draft.visibility)
    body.append(labeled(t('Видимость копий'),
      control('visibility', t('Видимость копий'), visibility, value => { draft.visibility = value })))
    if (outside) {
      const count = control('count', t('Количество'), input(draft.count, 'number'), value => {
        draft.count = value
        message('')
      }, 'input')
      count.min = '1'
      count.max = String(limits.stamp)
      body.append(labeled(t('Количество вне карты · 1–{n}', { n: limits.stamp }), count),
        hint(t('Копии появятся в списке объектов без позиции.')),
        hint(t('Вне карты образцы из тумана, резерва и с других карт по умолчанию скрыты. «Показать» откроет их игрокам.')))
      footer.append(tool('create', t('Создать вне карты'), () => attempt(() => {
        const options = stampOptions(getView(), draft.source, draft.visibility, Number(draft.count))
        return send({ kind: 'stamp', ...options })
      }), 'stamp', t('Создать вне карты'), 'rn-primary'))
    } else {
      body.append(hint(t('Одна копия на каждую свободную клетку. До {n} за один штрих.', { n: limits.stamp })))
      brushFooter(() => {
        stampOptions(getView(), draft.source, draft.visibility)
        arm({ mode: 'stamp', source: draft.source, visibility: draft.visibility }, t('Копии · {name}', { name: titleOf(sample) }))
      }, t('Размещать копии'))
    }
  }

  function objectPanel() {
    const checked = draft.checked
    const created = new Set(toolsOf(view).created)
    const search = control('search', t('Поиск объектов'), input(draft.search, 'search', t('Имя, тип или ID')), value => {
      draft.search = value
      draft.shown = 40
      message('')
      results()
    }, 'input')
    const filters = [['all', t('Все')], ['selected', t('Выбранные')], ['copies', t('Копии')],
      ['hidden', t('Скрытые')], ['visible', t('Открытые')]]
    if (view.map) filters.push(['map', t('На карте')], ['outside', t('Вне карты')])
    const filter = control('filter', t('Фильтр объектов'), dropdown(filters, draft.filter), value => {
      draft.filter = value
      draft.shown = 40
      message('')
      results()
    })
    const summary = box('rn-world-summary')
    const rows = box('rn-world-rows')
    const count = hint('')
    body.append(box('rn-world-query', search, filter), summary, rows, count)
    results()
    operationPanel(false)

    function setChecked(ids) {
      if (ids.size > limits.batch) {
        message(t('За раз можно изменить до {limit} объектов.', { limit: limits.batch }), true)
      } else {
        draft.checked = ids
        message('')
      }
      redraw()
    }

    function results() {
      const matches = filterObjects(view, draft.search, draft.filter, checked)
      const found = matches.filter(e => checked.has(e.id)).length
      const all = found === matches.length && !!found
      const label = all ? t('Снять у найденных') : t('Выбрать найденные')
      const toggle = tool('all', label, () => {
        const ids = new Set(checked)
        for (const e of matches) all ? ids.delete(e.id) : ids.add(e.id)
        setChecked(ids)
      }, all ? 'minus' : 'check', t('Все · {n}', { n: matches.length }), 'rn-flat')
      availability(toggle, !matches.length && t('Ничего не найдено.'))
      toggle.setAttribute('aria-pressed', String(all))
      const clear = tool('clear', t('Снять выбор'), () => setChecked(new Set()), null, t('Снять выбор'), 'rn-flat')
      availability(clear, !checked.size && t('Нет выбранных объектов.'))
      summary.replaceChildren(toggle, clear)
      const outside = checked.size - found
      count.textContent = t('Выбрано · {n}', { n: checked.size }) +
        (outside ? ' · ' + t('вне фильтра · {n}', { n: outside }) : '')
      count.classList.toggle('rn-world-warning', outside > 0)
      rows.replaceChildren()
      if (!matches.length) rows.append(hint(t('Ничего не найдено.')))
      for (const entity of matches.slice(0, draft.shown)) {
        const { id, label, type, hidden, position } = entity
        const check = control('check', titleOf(entity), input('', 'checkbox'), () => {
          const ids = new Set(checked)
          check.checked ? ids.add(id) : ids.delete(id)
          setChecked(ids)
        })
        check.checked = checked.has(id)
        check.dataset.id = id
        const locate = tool('locate', t('Открыть объект'), () => {
          cancel()
          select(id)
        }, position ? 'aim' : 'book', '', 'rn-flat')
        const copy = tool('sample', t('Взять за образец'), () => {
          draft.source = id
          draft.outside = !view.map || !toolsOf(view).stampable.includes(id)
          open('stamp')
        }, 'stamp', '', 'rn-flat')
        locate.dataset.id = copy.dataset.id = id
        const detail = [id, label === id && type, position && (position.x + ', ' + position.y),
          created.has(id) && t('Копия')].filter(Boolean).join(' · ')
        const text = span('rn-world-name', span('', hidden && icon('blind', 15), label || id), span('', detail))
        const caption = el('label', '', check, text)
        describe(caption, [titleOf(entity), type, hidden && t('Скрыт'), created.has(id) && t('Копия')].filter(Boolean).join(' · '))
        rows.append(box('rn-world-row', caption, locate, copy))
      }
      if (matches.length > draft.shown) {
        rows.append(tool('more', t('Показать ещё'), () => {
          draft.shown += 40
          redraw()
        }, 'plus', t('Показать ещё'), 'rn-flat'))
      }
    }
  }

  function operationPanel(onMap) {
    const data = onMap ? draft.pieces : draft.list
    const names = operationNames()
    const op = control('operation', t('Действие'), dropdown(Object.entries(names), data.op), value => {
      data.op = value
      message('')
      redraw()
    })
    body.append(labeled(t('Действие'), op))
    const entities = onMap ? Object.values(view.entities).filter(e => e.position) :
      [...draft.checked].map(id => view.entities[id])
    let current
    if (!entities.length) {
      footerReason = onMap ? t('На карте нет фигур.') : t('Выберите объекты.')
      if (onMap || data.op === 'set') body.append(hint(footerReason))
    } else if (data.op === 'set') {
      const fields = fieldsFor(entities, !onMap, toolsOf(view).coordinates)
      if (fields.length) {
        current = fieldPanel(entities, data, fields)
        if (!current) footerReason = t('Выберите поле.')
      } else {
        footerReason = t('Нет общих изменяемых полей.')
        body.append(hint(footerReason))
      }
    }
    if (data.op === 'erase') body.append(hint(onMap ?
      t('Кисть выберет только копии. Перед удалением проверьте список.') :
      t('Удалять можно только копии, созданные в партии.')))
    else if (onMap) body.append(hint(data.op === 'set' ?
      t('Изменятся только фигуры с выбранным полем и типом.') :
      t('Действие затронет все фигуры на отмеченных клетках.')))
    const submitOperation = () => {
      const options = { op: data.op }
      if (data.op === 'set') {
        options.field = current
        options.value = fieldValue(current, data.raw ?? '', data.clear)
      }
      if (onMap) {
        const label = [names[data.op], current?.label].filter(Boolean).join(' · ')
        arm({ mode: data.op, ...options }, label)
      } else return submit(batchCommand(getView(), draft.checked, options))
    }
    if (onMap) brushFooter(submitOperation)
    else {
      const caption = names[data.op] + ' · ' + draft.checked.size
      footer.append(tool('batch', caption, () => attempt(submitOperation), 'check', caption,
        data.op === 'erase' ? 'rn-world-danger' : 'rn-primary'))
    }
  }

  function fieldPanel(entities, data, fields) {
    const choices = fields.map(f => [f.key, [...new Set([f.label, f.name, f.type])].join(' · ')])
    const field = fields.find(f => f.key === data.key)
    choices.unshift(['', t('Выберите поле.')])
    body.append(labeled(t('Поле'), control('field', t('Поле'), dropdown(choices, field?.key ?? ''), value => {
      data.key = value
      data.raw = ''
      data.clear = false
      message('')
      redraw()
    })))
    if (!field) return
    const type = field.type.replace(/\?$/, '')
    const refs = targets(view, type)
    const sample = entities.find(e => e.fields[field.name] != null)?.fields[field.name]
    field.structured = !!sample && typeof sample === 'object'
    let edit
    if (type === 'Boolean' || refs.length) {
      const values = type === 'Boolean' ? [['true', t('Да')], ['false', t('Нет')]] :
        refs.map(e => [e.id, titleOf(e)])
      edit = dropdown([['', t('Выберите значение.')], ...values], data.raw)
      if (!edit.value) data.raw = ''
    } else if (field.structured || /^(List|Map|Set)</.test(type)) {
      edit = el('textarea')
      edit.rows = 3
      edit.placeholder = 'JSON'
      edit.value = data.raw
    } else {
      edit = input(data.raw, type === 'Number' ? 'number' : 'text')
      if (type === 'Number') edit.step = 'any'
    }
    const name = t('Новое значение')
    body.append(labeled(name, control('value', name, edit, value => {
      data.raw = value
      message('')
    }, 'input')))
    if (field.type !== type) {
      const clear = control('unset', t('Сбросить значение'), input('', 'checkbox'), () => {
        data.clear = clear.checked
        updateValue()
        message('')
      })
      function updateValue() {
        availability(edit, data.clear && t('Снимите отметку «Сбросить значение», чтобы ввести новое.'))
      }
      clear.checked = data.clear
      updateValue()
      body.append(el('label', 'rn-world-line', clear, t('Сбросить значение')))
    }
    return field
  }

  update()
  return {
    node, update, cancel, apply,
    get active() { return !!armed && available(getView()) },
    get mode() { return armed && available(getView()) ? armed.mode : null },
    get radius() { return armed?.radius ?? 0 },
  }
}
