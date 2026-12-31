import { nameGesture } from '../../shared/inline-name.js'
import { languagePack, readLanguage, t } from '../locale.js'
import { profileName } from './bindings.js'
import { multipleNames } from './workshop-names.js'
import { changeNumber, numberNotice, numberPreview, numberRow } from './workshop-number.js'
import { creationPanel, newCatalog, sourceDrag } from './palette-catalog.js'
import { defaultOrder, pinLimit, preferences } from './palette-preferences.js'
import { brushName, terrainPanel, visibilityPanel } from './palette-terrain.js'
import { box, button, el, icon, input, optionFinder, portrait, select as dropdown, span, targets } from './widgets.js'
import {
  batchCommand, brushCommand, chosenCell, fieldsFor, fieldValue, filterObjects,
  limits, materialsOf, stampOptions, toolsOf,
} from './world-tools.js'

const glyphs = {
  shapes: 'M3 9 10 2M4 13h8v8H4zM15 5h6v6h-6zM15 20l3-6 4 6z',
  settings: 'M3 5h4m4 0h10M3 12h10m4 0h4M3 19h4m4 0h10M7 3h4v4H7zM13 10h4v4h-4zM7 17h4v4H7z',
  up: 'M5 15l7-7 7 7', down: 'M5 9l7 7 7-7',
  arrow: 'M3 19 20 4M10 4h10v10', line: 'M4 20 20 4M3 18h3v3H3zM18 3h3v3h-3z',
  rect: 'M3 5h18v14H3z', area: 'M3 5h18v14H3zM3 11l6-6M3 17 15 5M7 19 21 5M13 19l8-8M19 19l2-2',
  erase: 'M3 14 14 3l7 7-11 11H9zM8 9l7 7M10 21h11',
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
    list: { op: 'hide' }, pieces: { op: 'hide' }, catalog: newCatalog(), shape: 'line',
    sight: 'hide', cells: !!view.map && !Object.values(view.entities).some(e => e.position),
  }
}

// The host draws the preview and submits one complete stroke on pointer-up.
// Never arm on opening a tab, and keep the palette's drafts out of the save.
export function worldPalette({ status, dispatch, report, change, select, rename,
  catalog, create, draw, library, importFile, placement, pointer: choosePointer, canCreate = () => true }) {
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
  let context, view, draft, pending, armed, creating, confirmation, tab, language, translation
  let buttons, labels, sizeObserver, revision, footerReason
  const getView = () => status()?.view
  const available = now => !!toolsOf(now) && context === sectionKey(now)

  let owner, scope, prefs, recent = [], request, showSources, enabled, track, tips
  const allowed = () => !!toolsOf(getView()) && canCreate()
  const canAdd = () => !!create && allowed()
  const transfer = placement && sourceDrag({
    panel, placement, message,
    ready: () => tab === 'add' && canAdd() && available(getView()) && !pending && revision === getView().revision,
    commit(source, cell) {
      if (!draft.catalog.repeat) return external(() => create(source, cell), source)
      choose(source, false)
      void apply([cell])
    },
  })

  function createRail() {
    const scroll = track?.scrollTop ?? 0
    const focused = rail.contains(document.activeElement) && document.activeElement.dataset.world
    language = readLanguage()
    translation = languagePack()
    const heading = t('Инструменты ведущего')
    node.setAttribute('aria-label', heading)
    rail.setAttribute('role', 'group')
    rail.setAttribute('aria-label', heading)
    describe(back, t('Свернуть'))
    labels = {
      add: t('Создание'), paint: t('Кисть'), shapes: t('Фигуры'), pieces: t('Видимость'),
      draw: t('Рисование'), stamp: t('Библиотека'), list: t('Список объектов'), settings: t('Настройка панели'),
    }
    tips = {
      add: t('Создание · пустая сущность, типы и шаблоны'),
      paint: t('Кисть · покрытие, стены и цена шага'),
      shapes: t('Фигуры · линия, прямоугольник и область'),
      pieces: t('Видимость · туман и фигуры'),
      draw: t('Рисование · стрелки и пометки'),
      stamp: t('Библиотека · образцы и копии'),
      list: t('Список объектов · массовая правка'),
    }
    const pointer = tool('pointer', t('Курсор') + ' · Esc', () => {
      cancel()
      if (available(getView())) choosePointer?.()
    }, 'pointer')
    const undo = tool('undo', t('Отменить последнюю правку'), undoLast, 'undo')
    buttons = { pointer, undo }
    const icons = { add: 'plus', list: 'group', stamp: 'book', pieces: 'eye', draw: 'edit' }
    for (const [key, name] of Object.entries(labels)) {
      const b = tool(key, name, () => open(key), icons[key] || key)
      b.append(span('rn-world-badge'))
      buttons[key] = b
    }
    track = box('rn-world-track', ...prefs.layout.order.map(key => buttons[key]))
    rail.replaceChildren(pointer, track, buttons.settings)
    refreshRail()
    track.scrollTop = scroll
    if (focused && buttons[focused] && !buttons[focused].hidden) buttons[focused].focus({ preventScroll: true })
  }

  rail.addEventListener('keydown', event => {
    if (event.key === 'Escape') return
    event.stopPropagation()
    if (event.repeat && event.key === 'Enter') event.preventDefault()
    const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    const visible = [...rail.querySelectorAll('button:not([hidden]):enabled')]
    const i = visible.indexOf(event.target)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? visible.length - 1 :
      (i + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length
    visible[next]?.focus()
  })

  function refreshFooter() {
    const reason = pending ? t('Дождитесь завершения правки.') : footerReason
    for (const b of footer.children) availability(b, reason)
  }

  // Ink and markers also have shortcuts outside this rail. Track just the
  // two attributes that describe those modes, never mutations inside the grid.
  let drawingRoot, drawingSurface, drawingObserver
  function reflectDrawing() {
    if (!buttons) return
    const active = drawingRoot?.classList.contains('rn-marking') || drawingSurface?.hasAttribute('data-ink-tool')
    buttons.pointer.setAttribute('aria-pressed', String(!active && !armed && !tab))
    buttons.draw.setAttribute('aria-pressed', String(!!active))
  }

  function observeDrawing() {
    if (!draw || drawingRoot?.contains(node)) return
    drawingRoot = node.closest('.rn-game')
    if (!drawingRoot) return
    drawingSurface = drawingRoot.querySelector('.rn-scroll')
    drawingObserver ??= new MutationObserver(reflectDrawing)
    drawingObserver.disconnect()
    drawingObserver.observe(drawingRoot, { attributeFilter: ['class'] })
    if (drawingSurface) drawingObserver.observe(drawingSurface, { attributeFilter: ['data-ink-tool'] })
    reflectDrawing()
  }

  function refreshRail() {
    const tools = toolsOf(view)
    const canPaint = !!view.map && (tools.canPaintCost || Object.keys(materialsOf(view)).length > 0 || !!view.map.zones?.length)
    const available = { add: canAdd(), paint: canPaint, shapes: canPaint, pieces: !!view.map,
      draw: !!view.map && !!draw, stamp: true, list: true, undo: true }
    for (const key of defaultOrder)
      buttons[key].hidden = !available[key] || prefs.layout.hidden.includes(key)
    availability(buttons.undo, pending || creating ? t('Дождитесь завершения правки.') :
      confirmation?.many ? t('Сначала подтвердите или отмените создание.') :
      confirmation ? t('Сначала подтвердите или отмените удаление.') :
      !tools.canUndo && t('Отмена доступна сразу после правки ведущего.'))
    refreshFooter()
    for (const [key, label] of Object.entries(labels)) {
      const b = buttons[key], on = armed?.tab === key
      b.setAttribute('aria-expanded', String(tab === key))
      b.setAttribute('aria-pressed', String(on))
      const placing = on && armed.mode === 'create'
      b.querySelector('.rn-world-badge').textContent = on ? placing ? armed.repeat ? '×' : '+' : String(armed.radius) : ''
      const action = !on ? '' : placing ? activeTitle() : activeTitle() + ' · ' + t('Радиус {n}', { n: armed.radius })
      describe(b, on ? action + (armed.repeat ? '' : ' · Esc') : tips[key] || label)
    }
    reflectDrawing()
    node.dataset.mode = armed?.mode ?? ''
    node.dataset.shape = armed?.shape ?? 'free'
    node.dataset.repeat = String(!!armed?.repeat)
    node.setAttribute('aria-busy', String(!!pending || !!creating))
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
    const scale = rail.width / node.offsetWidth || 1
    const top = Math.max(0, bounds.top)
    const bottom = Math.min(innerHeight, bounds.bottom)
    const height = Math.max(0, Math.min(Math.max(bottom - rail.top, 320 * scale), bottom - top)) / scale
    const width = Math.max(256, (owner?.clientWidth ?? 0) - node.offsetWidth)
    const room = Math.min(width, (Math.min(innerWidth, bounds.right) - rail.right) / scale)
    panel.style.setProperty('--world-room', Math.max(0, room) + 'px')
    panel.style.setProperty('--world-height', height + 'px')
    const y = Math.max(top, Math.min(rail.top, bottom - panel.offsetHeight * scale))
    panel.style.setProperty('--world-top', (y - rail.top) / scale + 'px')
  }

  function closePanel() {
    transfer?.cancel()
    forgetCatalog()
    const previous = tab
    if (previous === 'list') draft.list.top = body.querySelector('.rn-world-rows')?.scrollTop ?? draft.list.top
    const giveBack = panel.contains(document.activeElement)
    tab = confirmation = null
    if (draft) {
      draft.forgetPins = false
      draft.catalog.repeat = false
    }
    sizeObserver?.disconnect()
    panel.hidden = true
    node.parentElement?.classList.remove('rn-palette-open')
    if (giveBack) buttons[previous]?.focus({ preventScroll: true })
    body.replaceChildren()
    footer.replaceChildren()
    feedback.textContent = ''
  }

  function cancel() {
    if (!tab && !armed && !creating) return false
    const wasActive = !!armed || !!creating
    armed = creating = null
    closePanel()
    refreshRail()
    if (wasActive) change()
    return true
  }

  function open(key) {
    if (!available(getView())) return
    if (tab === key) return cancel()
    if (key === 'add' && !canAdd()) return
    draft.forgetPins = false
    draft.catalog.repeat = false
    creating = null
    forgetCatalog()
    const wasActive = !!armed
    armed = confirmation = null
    tab = key
    panel.hidden = false
    node.parentElement?.classList.add('rn-palette-open')
    feedback.textContent = ''
    sizeObserver ??= new ResizeObserver(measure)
    sizeObserver.observe(node.parentElement)
    sizeObserver.observe(panel)
    refreshRail()
    redraw(true)
    measure()
    if (key === 'list') body.querySelector('[data-world=search]').focus({ preventScroll: true })
    else back.focus({ preventScroll: true })
    if (key === 'add') void fetchSources()
    if (wasActive) change()
  }

  function activeTitle() {
    if (armed.mode === 'create') return [armed.source?.label || t('Пустая сущность'),
      (armed.previous?.hidden ?? armed.source?.hidden) && t('Скрыт'), armed.repeat && t('Повторять до Esc')].filter(Boolean).join(' · ')
    if (armed.mode === 'paint') return brushName(view, armed)
    if (armed.mode === 'zone') {
      const name = view.map.zones?.find(z => z.id === armed.id)?.label ?? armed.id
      return (armed.erase ? t('Стереть') : t('Добавить')) + ' · ' + name
    }
    if (armed.mode === 'stamp') {
      const sample = view.entities[armed.source]
      return t('Копии · {name}', { name: sample ? titleOf(sample) : armed.source })
    }
    return [operationNames()[armed.mode], armed.field?.label, armed.expression].filter(Boolean).join(' · ')
  }

  function arm(options) {
    if (!available(getView()) || pending) return
    armed = { radius: draft.radius, tab, ...options }
    const label = activeTitle()
    closePanel()
    refreshRail()
    change()
    const help = options.repeat ? t('Выберите следующую клетку мышью или стрелками и Enter.') :
      options.mode === 'create' ? t('Щёлкните по клетке. Esc отменяет размещение.') :
      options.shape && options.shape !== 'free' ? t('Протяните от первой клетки до последней. Esc отключает кисть.') :
      t('Ведите по карте. Esc отключает кисть.')
    if (!options.previous) report(label + ' · ' + help)
  }

  function settings() {
    if (!available(getView())) return false
    if (tab !== 'settings') open('settings')
    return true
  }

  function remember(source) {
    if (!available(getView()) || !canAdd() || typeof source?.id !== 'string' || !source.id) return
    recent = [source.id, ...recent.filter(id => id !== source.id)].slice(0, 8)
    if (tab === 'add' || tab === 'stamp') redraw()
  }

  // The host may replace the session while applying a workshop edit. The
  // same local GM keeps recent ids, but roles, projects and live catalogs do
  // not share any source objects, callbacks or in-flight results.
  async function external(action, created) {
    if (!available(getView()) || pending) return false
    cancel()
    const before = owner
    try {
      const result = await action()
      if (before !== owner || !toolsOf(getView())) return false
      if (result === false || result?.ok === false) return false
      if (created && (result === true || result?.ok)) remember(created)
      return true
    } catch (error) {
      if (before === owner && available(getView())) report(error.message, true)
      return false
    }
  }

  function choose(source, outside, keyboard = false) {
    if (!canAdd() || !available(getView()) || pending || creating) return
    if (outside || !getView().map) {
      const field = body.querySelector('[data-world=create-count]')
      const count = field ? field.valueAsNumber : 1
      if (!Number.isInteger(count) || count < 1 || count > limits.stamp) {
        field?.focus()
        return message(t('Укажите целое количество от 1 до 64.'), true)
      }
      if (count === 1) return external(() => create(source), source)
      confirmation = { many: true, source, count, revision }
      message('')
      refreshRail()
      redraw(true)
      footer.firstElementChild.focus({ preventScroll: true })
      return
    }
    const repeat = draft.catalog.repeat
    arm({ mode: 'create', source, radius: 0, repeat })
    if (keyboard) placement?.board.querySelector('.rn-cell[tabindex="0"]')?.focus({ preventScroll: true })
  }

  function confirmCreation() {
    const { source, count } = confirmation
    const names = multipleNames(getView(), source, count)
    body.append(hint(t('Вне карты')), el('strong', '', source?.label || t('Пустая сущность')),
      hint(t('Экземпляров · {n}', { n: count })), names.node,
      hint(source?.hidden ? t('Скрыт от игроков') : t('Видимость определяется правилами стола.')),
      hint(t('Управление выдаётся отдельно в меню «Ведущий» → «Назначить персонажей».')))
    const back = tool('cancel-many', t('Назад'), () => {
      confirmation = null
      refreshRail()
      redraw(true)
      body.querySelector('[data-world=create-count]')?.focus()
    }, 'back', t('Назад'))
    const label = t('Создать · {n}', { n: count })
    footer.append(back, tool('create-many', label, () => {
      if (!confirmation?.many || confirmation.revision !== getView()?.revision || creating) return
      attempt(() => place(source, undefined, count, undefined, names.read()))
    }, 'check', label, 'rn-primary'))
  }

  // Never infer that a changed session is the result of our own click.
  // Workshop hands the continuation back only after the receipt and live
  // view match. Cancel, a new tool, another board or lost access revokes it.
  // A workshop edit replaces the table edition. Capture the camera here so
  // a direct drag from the catalog and a click on the board behave alike.
  function rememberCamera() {
    const board = placement?.board
    const scroller = board?.closest('.rn-scroll')
    if (!scroller) return
    const unit = () => parseFloat(board.style.getPropertyValue('--rn-unit'))
    const size = unit(), left = scroller.scrollLeft, top = scroller.scrollTop
    return () => {
      if (!board.isConnected || !placement.ready() || !size || !unit()) return
      if (size !== unit()) placement.scale?.(size / unit())
      const ratio = unit() / size
      scroller.scrollTo(left * ratio, top * ratio)
    }
  }

  async function place(source, position, count = 1, refocus, labels) {
    if (!available(getView()) || !canAdd() || creating || pending) return false
    const sample = armed
    const restoreCamera = position && rememberCamera()
    const { query, filter, shown, outside, listTop } = draft.catalog
    const request = creating = {
      position, count, previous: sample?.previous, ...(labels && { labels }),
      from: view.sessionId, scene: view.scene, board: view.map?.board?.id,
      current: () => creating === request && available(getView()) && canAdd(),
      editing() { request.inEditor = true },
      stop() { if (creating === request) cancel() },
      resume(edit, id) {
        if (!request.current() || edit.kind !== 'create' || edit.source !== (source?.id ?? null) ||
            !!edit.position !== !!position) return false
        creating = null
        Object.assign(draft.catalog, { query, filter, shown, outside, listTop, count: String(edit.count ?? 1) })
        remember(source)
        if (!position) {
          open('add')
          body.querySelector('[data-world=create-count]')?.focus({ preventScroll: true })
          message(t('Создано экземпляров · {n}', { n: edit.count ?? 1 }))
          return true
        }
        const { position: placed } = edit
        if (!sample?.repeat || !view.entities[id]?.position) return false
        arm({ ...sample, previous: edit, last: placed })
        restoreCamera?.()
        refocus?.(placed)
        return true
      },
    }
    if (!position) closePanel()
    refreshRail()
    try {
      const accepted = await create(source, request)
      if (!accepted && !request.inEditor) request.stop()
      return !!accepted
    } catch (error) {
      if (request.current()) report(error.message, true)
      request.stop()
      return false
    }
  }

  function forgetCatalog() {
    request = showSources = null
    if (draft) draft.catalog.sources = draft.catalog.error = null
  }

  async function fetchSources() {
    if (!catalog || !canAdd() || tab !== 'add') return
    const model = draft.catalog
    const token = request = {}
    try {
      const result = await catalog()
      if (request !== token || !available(getView()) || !canAdd()) return
      if (!Array.isArray(result?.sources)) throw Error(t('Образцы недоступны.'))
      model.sources = result.sources
    } catch (error) {
      if (request !== token || !available(getView()) || !canAdd()) return
      model.error = error.message || t('Образцы недоступны.')
    }
    request = null
    showSources?.()
    showSources = null
  }

  function saveSettings(saved) {
    message(saved ? '' : t('Настройки доступны до закрытия стола. Локальное хранилище недоступно.'), !saved)
  }

  function pin(id) {
    const ids = prefs.pins.ids
    const i = ids.indexOf(id)
    if (i >= 0) ids.splice(i, 1)
    else if (ids.length < pinLimit) ids.unshift(id)
    else return message(t('Уже закреплено {n}. Снимите одну звезду.', { n: pinLimit }), true)
    saveSettings(prefs.savePins())
    redraw()
  }

  function addPanel() {
    draft.catalog.enabled = !!catalog
    showSources = creationPanel({ body, model: draft.catalog, map: view.map, favorites: prefs.pins.ids,
      recent, tool, choose, pin, drag: transfer?.bind, reload: reload => {
        if (reload) forgetCatalog()
        redraw()
        if (reload) void fetchSources()
      } })
  }

  function drawPanel() {
    for (const [id, label, glyph] of [
      ['arrow', t('Стрелка'), 'arrow'], ['line', t('Отрезок'), 'line'], ['pen', t('Перо'), 'edit'],
      ['mark', t('Пометка'), 'pin'], ['erase', t('Ластик'), 'erase'],
    ]) {
      const b = tool('drawing', label, () => external(() => draw(id)), glyph, label)
      b.dataset.id = id
      body.append(b)
    }
    body.append(hint(t('Выберите инструмент и рисуйте на карте. Esc вернёт курсор.')))
  }

  function importTool(kind) {
    if (!allowed() || !importFile) return
    const name = kind === 'image' ? t('Подложка…') : kind === 'map' ? t('Импорт карты…') : t('Импорт…')
    const run = () => allowed() && external(() => kind ? importFile(kind) : importFile())
    return tool(kind ? 'import-' + kind : 'import', name, run, kind ? 'map' : 'open', name)
  }

  function settingsPanel() {
    const { layout } = prefs
    const save = () => {
      saveSettings(prefs.saveLayout())
      createRail()
      redraw()
    }
    body.append(hint(t('Порядок и видимость кнопок сохраняются в вашем профиле.')))
    const list = box('rn-world-settings')
    for (const [index, key] of layout.order.entries()) {
      const label = key === 'undo' ? t('Отмена правки') : labels[key]
      const visible = control('show-tool', label, input('', 'checkbox'), () => {
        layout.hidden = visible.checked ? layout.hidden.filter(item => item !== key) : [...layout.hidden, key]
        save()
      })
      visible.dataset.id = key
      visible.checked = !layout.hidden.includes(key)
      const move = offset => {
        const name = offset < 0 ? t('Выше · {name}', { name: label }) : t('Ниже · {name}', { name: label })
        const id = offset < 0 ? 'up' : 'down'
        const target = index + offset
        const b = tool('move-' + id, name, () => {
          layout.order.splice(index, 1)
          layout.order.splice(target, 0, key)
          save()
          const row = body.querySelector('[data-world=show-tool][data-id=' + key + ']').closest('label').parentElement
          const next = row.querySelector('[data-world=move-' + id + ']')
          const focus = next.disabled ? row.querySelector('button:enabled') : next
          focus.focus()
          row.scrollIntoView({ block: 'nearest' })
        }, id, '', 'rn-flat')
        b.dataset.id = key
        availability(b, (target < 0 || target >= layout.order.length) && t('Край списка.'))
        return b
      }
      list.append(box('rn-world-setting', el('label', '', visible, span('', label)), move(-1), move(1)))
    }
    body.append(list)
    const { brushes, ids } = prefs.pins
    if (brushes.length || ids.length) {
      if (draft.forgetPins) {
        body.append(hint(t('Убрать все звёзды с кистей и образцов этой кампании?')),
          box('rn-world-segments',
            tool('keep-pins', t('Нет'), () => {
              draft.forgetPins = false
              redraw()
            }, null, t('Нет')),
            tool('clear-pins', t('Да'), () => {
              brushes.length = ids.length = 0
              draft.forgetPins = false
              saveSettings(prefs.savePins())
              redraw()
            }, null, t('Да'))))
      } else {
        const label = t('Очистить избранное')
        body.append(tool('forget-pins', label, () => {
          draft.forgetPins = true
          redraw()
          body.querySelector('[data-world=keep-pins]').focus()
        }, 'star', label, 'rn-flat'))
      }
    }
    const reset = t('Вернуть стандартный вид')
    footer.append(tool('reset', reset, () => {
      layout.order = [...defaultOrder]
      layout.hidden = []
      draft.forgetPins = false
      save()
    }, 'undo', reset))
  }

  function update() {
    const state = status() ?? {}
    const now = state.view
    const next = toolsOf(now) ? sectionKey(now) : null
    const profile = next && profileName({ ...state, members: state.members ?? [] })
    const project = state.extras?.workshop?.projectId
    const campaign = next && (project || [now.name, now.scene])
    const key = next && JSON.stringify([profile, campaign, state.me, project ? state.roomId : now.sessionId])
    const access = !!next && canCreate()
    const identity = scope !== key || access !== enabled
    const reset = context !== next || identity
    if (identity) {
      owner = next && {}
      scope = key
      enabled = access
      recent = []
      prefs = next && preferences(profile, campaign)
    }
    const differentLanguage = language !== readLanguage() || translation !== languagePack()
    const wasActive = !!armed
    if (reset) {
      if (creating && (identity || !access || creating.scene !== now.scene ||
          creating.board !== now.map?.board?.id || creating.next && creating.next !== now.sessionId)) creating = null
      if (creating && now.sessionId !== creating.from) creating.next = now.sessionId
      closePanel()
      armed = pending = null
      draft = next && initial(now)
      context = next
    }
    node.hidden = !next
    // Keep the large virtual map out of :has() invalidation on every scroll.
    node.parentElement?.classList.toggle('rn-with-palette', !!next)
    view = next ? now : null
    if (!view) {
      rail.replaceChildren()
      title.textContent = ''
      drawingObserver?.disconnect()
      drawingRoot = drawingSurface = null
      language = translation = buttons = track = null
      node.dataset.mode = ''
      delete node.dataset.repeat
      delete node.dataset.shape
      node.removeAttribute('aria-busy')
      if (wasActive) change()
      return
    }
    if (!buttons || differentLanguage || identity) createRail()
    observeDrawing()
    const changed = reset || revision !== now.revision
    revision = now.revision
    if (changed) {
      const tools = toolsOf(now)
      for (const id of draft.checked) if (!Object.hasOwn(now.entities, id)) draft.checked.delete(id)
      if (!Object.hasOwn(now.entities, draft.source)) draft.source = undefined
      if (armed?.mode === 'zone' && !now.map?.zones?.some(zone => zone.id === armed.id) ||
          armed?.mode === 'stamp' && !tools.stampable.includes(armed.source) ||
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
          ['paint', 'zonePaint'].includes(command.kind) ? t('Изменено клеток · {n}', { n: command.cells.length }) :
          t('Обработано объектов · {n}', { n: command.actors.length })
        message(text)
        return true
      }
      // Runner already reports a refused command to the table.
      if (result?.message && !panel.hidden) message(numberNotice(result.message), true)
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

  function placementReason(point) {
    if (creating) return t('Дождитесь завершения правки.')
    if (getView()?.map?.tiles[point.y]?.[point.x] === 0)
      return t('Клетка непроходима. Выберите пол или освободите клетку кистью.')
    if (armed?.last?.x === point.x && armed.last.y === point.y)
      return t('Здесь уже стоит ваш предыдущий экземпляр. Выберите другую клетку.')
    return ''
  }

  async function apply(cells, refocus) {
    if (!armed || pending || creating || !available(getView())) return false
    if (armed.mode === 'create') {
      if (!canAdd()) return false
      const { source } = armed
      return attempt(() => {
        const current = getView()
        const point = chosenCell(current, cells?.[0])
        const why = placementReason(point)
        if (why) throw Error(why)
        if (armed.repeat) return place(source, point, 1, refocus)
        return external(() => create(source, point), source)
      })
    }
    return attempt(() => submit(brushCommand(getView(), armed, cells)))
  }

  function redraw(fresh = false) {
    transfer?.cancel()
    const focus = document.activeElement
    const old = !fresh && panel.contains(focus) && focus.dataset.world
    const scroll = fresh ? 0 : body.scrollTop
    const listTop = fresh ? tab === 'list' && draft.list.top : body.querySelector('.rn-world-rows')?.scrollTop
    title.textContent = confirmation?.many ? t('Создать вне карты') : confirmation ? t('Удаление копий') : labels[tab]
    panel.setAttribute('aria-label', title.textContent)
    panel.dataset.section = confirmation ? 'confirm' : tab
    if (fresh) panel.scrollTop = 0
    body.replaceChildren()
    footer.replaceChildren()
    footerReason = ''
    if (confirmation?.many) confirmCreation()
    else if (confirmation) confirmRemoval()
    else if (tab === 'paint' || tab === 'shapes') paintPanel()
    else if (tab === 'add') addPanel()
    else if (tab === 'settings') settingsPanel()
    else if (tab === 'draw') drawPanel()
    else if (tab === 'stamp') stampPanel()
    else if (tab === 'list') objectPanel()
    else visibilityPanel({ body, view, draft, tool, arm, redraw, brushFooter, message,
      operations: () => operationPanel(true) })
    refreshFooter()
    body.scrollTop = scroll
    const rows = body.querySelector('.rn-world-rows')
    if (rows && listTop) rows.scrollTop = listTop
    if (old) {
      const replacement = [...panel.querySelectorAll('[data-world]')].find(item =>
        item.dataset.world === old && item.dataset.id === focus.dataset.id)
      if (replacement && !replacement.disabled) replacement.focus({ preventScroll: true })
      else if (tab === 'list') body.querySelector('[data-world=search]')?.focus({ preventScroll: true })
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

  function brushFooter(action, caption = t('Включить кисть'), onRadius, accessory) {
    const options = [0, 1, 2, 3].map(n => {
      const b = tool('radius', n ? t('Радиус {n}', { n }) : t('Одна клетка'), () => {
        draft.radius = n
        onRadius?.()
        for (const item of options) item.setAttribute('aria-pressed', String(item === b))
      }, null, String(n))
      b.dataset.id = String(n)
      b.setAttribute('aria-pressed', String(draft.radius === n))
      return b
    })
    body.append(box('rn-world-radius', span('', t('Радиус кисти')), line(...options), accessory))
    footer.append(tool('arm', caption, () => attempt(action), 'aim', caption, 'rn-primary'))
  }

  function paintPanel() {
    terrainPanel({ body, view, draft, shape: tab === 'shapes' ? draft.shape : 'free',
      tool, control, availability, message, redraw, brushFooter, arm, prefs, saveSettings,
      background: importTool('image') })
  }

  function libraryActions() {
    if (!allowed()) return
    const buttons = [
      importTool(),
      library && tool('library', t('Мастерская'), () => allowed() && external(library), 'hammer', t('Мастерская')),
      !view.map && importTool('map'),
    ].filter(Boolean)
    if (canAdd()) {
      const browse = filter => {
        draft.catalog.query = ''
        draft.catalog.filter = filter
        open('add')
      }
      const showRecent = recent.length && catalog
      const title = showRecent ? t('Недавние') : t('Создать объект')
      buttons.push(tool('recent', title, () => browse(showRecent ? 'recent' : ''), showRecent ? 'time' : 'plus', title))
      if (catalog) buttons.push(tool('templates', t('Шаблоны'), () => browse('templates'), 'book', t('Шаблоны')))
    }
    if (!buttons.length) return
    body.append(box('rn-world-links', ...buttons))
  }

  function stampPanel() {
    libraryActions()
    if (canAdd() && !Object.keys(view.entities).length) {
      body.append(hint(t('Создайте первый объект или импортируйте его. Здесь можно будет размещать копии.')))
      return
    }
    if (body.childElementCount) body.append(span('rn-world-label', t('Копии объектов')))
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
    body.append(optionFinder(source, 'source', t('Образец'), labeled(t('Образец'), source)))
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
        arm({ mode: 'stamp', source: draft.source, visibility: draft.visibility })
      }, t('Размещать копии'))
    }
  }

  function objectPanel() {
    const checked = draft.checked
    const created = new Set(toolsOf(view).created)
    const search = control('search', t('Поиск объектов'), input(draft.search, 'search', t('Имя, тип, ID, поле или значение')), value => {
      draft.search = value
      rows.scrollTop = draft.list.top = 0
      draft.shown = 40
      message('')
      results()
    }, 'input')
    const filters = [['all', t('Все')], ['selected', t('Выбранные')], ['copies', t('Копии')],
      ['hidden', t('Скрытые')], ['visible', t('Открытые')]]
    if (view.map) filters.push(['map', t('На карте')], ['outside', t('Вне карты')])
    const filter = control('filter', t('Фильтр объектов'), dropdown(filters, draft.filter), value => {
      draft.filter = value
      rows.scrollTop = draft.list.top = 0
      draft.shown = 40
      message('')
      results()
    })
    const summary = box('rn-world-summary')
    const rows = box('rn-world-rows')
    const count = hint('')
    count.dataset.world = 'selected'
    count.setAttribute('role', 'status')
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
      const empty = !matches.length && t('Ничего не найдено.')
      const visible = tool('visible', t('Выбрать видимые'), () => {
        // Count actual rows in the list viewport, including partial rows.
        // Object visibility to players is an independent filter.
        const clip = rows.getBoundingClientRect(), box = body.getBoundingClientRect()
        const top = Math.max(clip.top, box.top), bottom = Math.min(clip.bottom, box.bottom)
        const ids = new Set(checked)
        let any = false
        for (const row of rows.querySelectorAll('.rn-world-row')) {
          const bounds = row.getBoundingClientRect()
          if (bounds.top >= bottom) break
          if (bounds.bottom <= top) continue
          ids.add(row.querySelector('[data-world=check]').dataset.id)
          any = true
        }
        if (!any) return message(t('Прокрутите панель до списка объектов.'), true)
        setChecked(ids)
      }, null, t('Выбрать видимые'), 'rn-flat')
      availability(visible, empty)
      if (!empty) {
        visible.dataset.npHint = t('Добавить строки, которые сейчас видны в списке. Скрытие от игроков не влияет.')
        visible.setAttribute('aria-description', visible.dataset.npHint)
      }
      const label = t('Все найденные · {n}', { n: matches.length })
      const all = tool('all', label, () => {
        const ids = new Set(checked)
        for (const e of matches) ids.add(e.id)
        setChecked(ids)
      }, null, label, 'rn-flat')
      availability(all, empty || matches.length + checked.size - found > limits.batch &&
        t('За раз можно изменить до {limit} объектов.', { limit: limits.batch }))
      const clear = tool('clear', t('Снять выбор'), () => setChecked(new Set()), null, t('Снять выбор'), 'rn-flat')
      availability(clear, !checked.size && t('Нет выбранных объектов.'))
      summary.replaceChildren(visible, all, clear)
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
        if (rename && allowed() && !created.has(id) && !entity.anonymous) {
          // A single click still toggles the row. A double-click on its
          // name restores the original set, even after the first redraw.
          nameGesture({ scope: node, key: id, label: text.firstElementChild, control: caption, focus: check, translate: t,
            enabled: () => !pending && allowed() && available(getView()), remember: () => checked,
            open(anchor, before) {
              void rename(id, anchor)
              if (before) setChecked(before)
            },
          })
        }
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
        if (current && !data.clear && /^Number\??$/.test(current.type)) {
          options.expression = (data.raw ?? '').trim()
          // Check the syntax before arming. Values under the brush may change
          // between strokes and are checked together once the targets are known.
          if (onMap) changeNumber(options.expression, { value: 0 })
          else if (data.before && !sameValues(data, entities, current)) {
            data.before = valuesOf(entities, current)
            throw Error(t('Партия изменилась. Проверьте выбор заново.'))
          }
        } else options.value = fieldValue(current, data.raw ?? '', data.clear)
      }
      if (onMap) {
        arm({ mode: data.op, ...options })
      } else {
        const result = submit(batchCommand(getView(), draft.checked, options))
        if (options.expression) result?.then(ok => { if (ok) data.before = undefined })
        return result
      }
    }
    if (onMap) brushFooter(submitOperation)
    else {
      const caption = names[data.op] + ' · ' + draft.checked.size
      footer.append(tool('batch', caption, () => attempt(submitOperation), 'check', caption,
        data.op === 'erase' ? 'rn-world-danger' : 'rn-primary'))
    }
  }

  function valuesOf(entities, field) {
    return new Map(entities.map(e => [e.id, e.fields[field.name]]))
  }

  function sameValues(data, entities, field) {
    return entities.every(e => !data.before.has(e.id) || data.before.get(e.id) === e.fields[field.name])
  }

  function fieldPanel(entities, data, fields) {
    const choices = fields.map(f => [f.key, [...new Set([f.label, f.name, f.type])].join(' · ')])
    const field = fields.find(f => f.key === data.key)
    choices.unshift(['', t('Выберите поле.')])
    const choice = control('field', t('Поле'), dropdown(choices, field?.key ?? ''), value => {
      data.key = value
      data.before = undefined
      data.raw = ''
      data.clear = false
      message('')
      redraw()
    })
    body.append(optionFinder(choice, 'field', t('Поле'), labeled(t('Поле'), choice)))
    if (!field) return
    const type = field.type.replace(/\?$/, '')
    if (entities.length > 1 && data === draft.list) {
      const first = entities[0].fields[field.name]
      const mixed = entities.some(e => JSON.stringify(e.fields[field.name]) !== JSON.stringify(first))
      const status = hint(mixed ? t('Текущие значения различаются.') : t('Текущее значение одинаково.'))
      status.dataset.world = 'field-state'
      body.append(status)
    }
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
      edit = input(data.raw)
    }
    const name = t('Новое значение')
    const number = type === 'Number', sampleOnly = data === draft.pieces
    control('value', name, edit, value => {
      data.raw = value
      if (number && !sampleOnly) data.before = valuesOf(entities, field)
      message('')
    }, 'input')
    const value = optionFinder(edit, 'value', name, labeled(name, edit))
    body.append(value)
    let preview
    if (number) {
      const shown = sampleOnly ? entities.filter(e => e.editable?.includes(field.name) &&
        e.fieldInfo?.[field.name]?.type === field.type).slice(0, 6) : entities
      preview = numberPreview(edit, () => shown.map(entity => numberRow(view, entity, field.name)), { sample: sampleOnly })
      if (data.raw) preview.show()
      body.append(preview.node)
    }
    if (field.type !== type) {
      const clear = control('unset', t('Сбросить значение'), input('', 'checkbox'), () => {
        data.clear = clear.checked
        updateValue()
        message('')
      })
      function updateValue() {
        availability(edit, data.clear && t('Снимите отметку «Сбросить значение», чтобы ввести новое.'))
        preview?.refresh()
        if (preview) preview.node.hidden = !!data.clear
        const finder = value.querySelector('.rn-finder')
        if (finder) finder.hidden = !!data.clear
      }
      clear.checked = data.clear
      updateValue()
      body.append(el('label', 'rn-world-line', clear, t('Сбросить значение')))
    }
    return field
  }

  update()
  return {
    node, update, cancel, apply, settings, remember, placementReason,
    get sample() { return armed?.mode === 'create' && canAdd() ? activeTitle() : '' },
    get waiting() { return !!creating },
    get favorites() { return new Set(available(getView()) && canAdd() ? prefs.pins.ids : []) },
    get shape() { return armed?.shape ?? 'free' },
    get visibility() {
      if (armed?.mode === 'zone') return armed.erase ? 'erase' : 'zone'
      return armed?.mode === 'paint' ? armed.visibility ?? null : null
    },
    get active() { return !!(armed || creating?.position) && available(getView()) },
    get mode() { return available(getView()) ? armed?.mode ?? (creating?.position ? 'create' : null) : null },
    get radius() { return armed?.radius ?? 0 },
  }
}
