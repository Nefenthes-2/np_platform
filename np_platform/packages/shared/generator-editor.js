// Standalone editor shared with NP Runner. The surrounding window owns
// the project, party selectors, validation on commit and Save / Cancel.
import { validateGenerator } from '../project/generators.js'
import { GeneratorDraft, changeRows, effectiveGrid, generatorChoices, quota, sectorLine } from './generator-model.js'
import { imageURL, previewPane } from './generator-preview.js'
import { gameIconChoices, gamePaths, lineIcon } from './game-symbols.js'
import { templateIssue, templateTranslator } from './wording.js'

const glyphs = {
  undo: 'M9 5 3 11l6 6M3 11h11q7 0 7 8',
  redo: 'M15 5l6 6-6 6m6-6H10q-7 0-7 8',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  copy: 'M8 8h13v13H8ZM4 16H3V3h13v1',
  remove: 'M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7',
}
const get = (obj, id) => id != null && Object.hasOwn(obj, id) ? obj[id] : undefined
const optionLabel = (options, value) => options.find(([key]) => key === value)?.[1]

function el(tag, cls, ...children) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.append(...children.flat().filter(child => child != null && child !== false))
  return node
}
const box = (cls, ...children) => el('div', cls, ...children)
const row = (...children) => box('gen-row', ...children)
const pair = (...children) => box('gen-pair', ...children)
const hint = value => el('p', 'gen-hint', value)
const label = (name, control) => el('label', 'gen-field', el('span', '', name), control)

function button(name, action, fn, cls) {
  const control = el('button', cls)
  control.type = 'button'
  control.dataset.genAction = action
  control.onclick = fn
  if (glyphs[action]) {
    control.append(lineIcon(glyphs[action], 18))
    control.classList.add('gen-mini')
    control.dataset.npHint = name
    control.setAttribute('aria-label', name)
  } else control.textContent = name
  return control
}

function input(type, key, initial, min, max) {
  const field = el('input')
  field.type = type
  field.autocomplete = 'off'
  if (key) field.dataset.genField = key
  if (min != null) field.min = min
  if (max != null) field.max = max
  field.value = initial ?? ''
  return field
}

export function generatorEditor({ template, context, seed = '1', count = 1, onChange, pickImage }) {
  const t = templateTranslator
  const { groups, interactions, layouts, surfaces, zones } = generatorChoices(t)
  const gameIcons = gameIconChoices(t)
  const tabs = [['general', t('Карта')], ...Object.entries(groups).map(([id, group]) => [id, group.label])]
  const labels = {
    name: t('Название шаблона'), layout: t('Планировка'), size: t('Размер карты'), grid: t('Сетка'), density: t('Плотность преград'),
    fog: t('Туман войны'), radius: t('Радиус обзора'), siteCount: t('Точек на карте'), entityCount: t('Объектов на карте'),
    asset: t('Изображение фона'), label: t('Название'), kind: t('Вид покрытия'), color: t('Цвет'), cost: t('Цена клетки'),
    opaque: t('Обзор'), badge: t('Подпись на клетке'), weight: t('Вес'), zone: t('Предпочтительная область'), heat: t('Теплота'),
    min: t('Минимум'), max: t('Максимум'), icon: t('Значок'), portrait: t('Портрет'),
    interaction: t('Действие{object}', { object: '' }),
    source: t('Облик из проекта'), description: t('Текст для игрока'), secret: t('Заметка ведущему'),
  }
  const grids = [['square', t('Квадраты')], ['hex', t('Шестиугольники')]]
  const sizes = [['small', t('Малая · 17 × 11')], ['medium', t('Средняя · 27 × 17')], ['large', t('Большая · 41 × 25')]]

  // The host may freeze its input. Only the local asset table gains entries.
  const data = { ...context, assets: { ...context.assets }, entities: { ...context.entities } }
  const draft = new GeneratorDraft(template)
  const node = el('section', 'np-generator')
  node.setAttribute('aria-label', t('Шаблон вылазки'))
  const preview = previewPane(data, (tab, selected) => {
    switchTo(tab, selected)
    body.querySelector('.gen-rows [aria-pressed=true]')?.focus()
  })
  const nav = box('gen-tabs')
  nav.setAttribute('role', 'tablist')
  nav.setAttribute('aria-label', t('Настройки вылазки'))
  const body = box('gen-body')
  body.setAttribute('role', 'tabpanel')
  const errorInfo = el('span')
  const locate = button(t('Показать'), 'locate', () => reveal(issue))
  const errors = box('gen-errors', errorInfo, locate)
  errors.setAttribute('role', 'status')
  const fileError = box('gen-file-error')
  fileError.setAttribute('role', 'status')
  const undo = button(t('Отменить правку'), 'undo', () => travel(false))
  const redo = button(t('Повторить правку'), 'redo', () => travel(true))
  const reset = button(t('К исходному'), 'reset', () => {
    if (!draft.reset(position())) return
    page = 'general'
    indices = {}
    section = 'properties'
    render(true)
  })
  reset.dataset.npHint = t('Вернуть исходный шаблон. Сброс тоже можно отменить.')
  node.append(box('gen-top', nav, row(undo, redo, reset)), box('gen-main', body, preview.node), errors, fileError)
  let page = 'general', indices = {}, section = 'properties', brush = 0
  let issue, disposed = false, picking = false, heatCanvas, cancelStroke
  let updates = []
  const index = () => indices[page] ?? 0
  const position = () => ({ page, index: index(), section })
  const current = () => draft.value[page]?.[index()]
  const navButtons = tabs.map(([id, title], i) => {
    const tab = button(title, 'tab', () => switchTo(id))
    tab.setAttribute('role', 'tab')
    tab.dataset.genTab = id
    tab.onkeydown = event => {
      const cursor = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[event.key]
      if (!Number.isInteger(cursor)) return
      event.preventDefault()
      const next = navButtons[(cursor + tabs.length) % tabs.length]
      next.focus()
      next.click()
    }
    nav.append(tab)
    return tab
  })
  function switchTo(tab, selected = indices[tab] || 0, part = 'properties') {
    page = tab
    indices[page] = selected
    section = part
    render()
  }
  function reveal(error) {
    if (!error) return
    switchTo(error.tab, error.index, error.section)
    const control = [...body.querySelectorAll('[data-gen-field]')].find(field => field.dataset.genField === error.field)
    const focus = control?.querySelector('[data-gen-heat]') || control || body.querySelector('input, select, button')
    focus?.focus()
  }
  function problem(error) {
    const parts = (error.path || '').replace(/^generator\.?/, '').split(/[.[\]]+/).filter(Boolean)
    const [key, index, name] = parts
    const tab = key === 'siteCount' ? 'sites' : key === 'entityCount' ? 'entities' : groups[key] ? key : 'general'
    const field = name || key
    const section = ['heat', 'zone'].includes(name) ? 'area' :
      ['icon', 'portrait', 'source'].includes(name) ? 'look' : 'properties'
    const where = Number.isInteger(+index) ? t('{group} · № {number}', { group: groups[tab].label, number: +index + 1 }) : ''
    let reason = templateIssue(t, error.detail || error.message)
    if (field === 'grid') reason = t('выберите сетку текущей карты или разрешённую правилами форму')
    if (field === 'asset' && !draft.value.backgrounds[index]?.asset) reason = t('выберите изображение или удалите строку')
    const message = [where, labels[field] || groups[field]?.label, reason].filter(Boolean).join(' · ')
    return Object.assign(new Error(message), { code: error.code, path: error.path, field, tab, index: +index || 0, section })
  }
  function read() {
    try { return structuredClone(validateGenerator(draft.value, data)) }
    catch (err) { throw problem(err) }
  }
  function refresh(changed = false) {
    if (disposed) return
    for (const update of updates) update()
    let snapshot
    issue = null
    try { snapshot = read() } catch (error) { issue = error }
    for (const field of body.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid')
    errors.hidden = !issue
    errorInfo.textContent = issue?.message || ''
    if (issue && issue.tab === page && (!groups[page] || issue.index === index() || issue.field === groups[page].count)) {
      for (const control of body.querySelectorAll('[data-gen-field]'))
        if (control.dataset.genField === issue.field) control.setAttribute('aria-invalid', 'true')
    }
    undo.disabled = !draft.past.length
    redo.disabled = !draft.future.length
    reset.disabled = JSON.stringify(draft.original) === JSON.stringify(draft.value)
    preview.update(draft.value, count, seed, issue, heatCanvas, position())
    if (changed) onChange?.(snapshot || structuredClone(draft.value), issue)
  }
  function travel(forward) {
    const pos = draft.travel(position(), forward)
    if (pos) {
      page = pos.page
      indices[page] = pos.index
      section = pos.section
      render(true)
    }
  }
  function mutate(fn, token) {
    if (!disposed && draft.edit(position(), fn, token)) refresh(true)
  }
  function write(object, key, value, token) {
    mutate(() => {
      if (value === undefined) delete object[key]
      else object[key] = value
    }, token)
  }
  function bind(control, change) {
    let token
    control.oninput = () => change(token ??= {})
    control.onblur = () => { token = null }
    control.onchange = () => { token = null }
    return control
  }
  function text(object, key, multiline = false, required = false) {
    const control = multiline ? el('textarea') : input('text', key, object[key])
    if (multiline) {
      control.rows = 3
      control.dataset.genField = key
      control.value = object[key] ?? ''
    }
    bind(control, token => write(object, key, control.value.trim() || (required ? '' : undefined), token))
    control.addEventListener('blur', () => { control.value = object[key] ?? '' })
    return label(labels[key], control)
  }
  function select(object, key, values, from = value => value, initial = object[key]) {
    const field = el('select')
    field.dataset.genField = key
    for (const [value, name] of values) field.add(new Option(name, String(value)))
    field.value = initial ?? ''
    if (field.selectedIndex < 0) {
      const missing = key === 'grid' ? optionLabel(grids, initial) || initial : initial
      field.add(new Option(initial ? t('Недоступно · {name}', { name: missing }) : t('Выберите…'), initial ?? '', false, true))
      field.lastElementChild.disabled = true
    }
    field.onchange = () => write(object, key, from(field.value), null)
    return label(labels[key], field)
  }
  function number(object, key, min, max, slider = false) {
    const field = input('number', key, object[key], min, max)
    const range = slider && input('range', null, object[key], min, max)
    bind(field, token => {
      if (slider) range.value = field.value
      write(object, key, field.value === '' ? null : field.valueAsNumber, token)
    })
    if (!slider) return label(labels[key], field)
    field.setAttribute('aria-label', labels[key])
    range.setAttribute('aria-label', t('{label} · ползунок', { label: labels[key] }))
    bind(range, token => {
      field.value = range.value
      write(object, key, range.valueAsNumber, token)
    })
    return box('gen-range', el('span', '', labels[key]), range, field)
  }

  function general() {
    const doc = draft.value
    const auto = effectiveGrid({ grid: 'auto' }, data)
    const shape = [['auto', auto === 'hex' ? t('Как на карте · гексы') : t('Как на карте · квадраты')],
      ...grids.filter(([key]) => !data.policy || data.policy === 'both' || key === data.policy)]
    const fog = input('checkbox', 'fog')
    fog.checked = doc.fog
    fog.onchange = () => write(doc, 'fog', fog.checked)
    const radius = number(doc, 'radius', 1, 32)
    const explanation = hint('')
    updates.push(() => {
      radius.lastElementChild.disabled = !doc.fog && Number.isInteger(doc.radius) && doc.radius >= 1 && doc.radius <= 32
      explanation.textContent = {
        river: t('Два берега, мост и брод. Плотность меняет густоту зарослей.'),
        rooms: t('Комнаты с проходами. Плотность меняет количество преград.'),
        tunnels: t('Ходы и залы в скалах. Чем выше плотность, тем теснее пещеры.'),
        open: t('При нулевой плотности вся площадка проходима. Увеличьте значение, чтобы добавить преграды.'),
      }[doc.layout] || t('Выберите планировку.')
    })
    return box('gen-general', text(doc, 'name', false, true),
      pair(select(doc, 'layout', layouts), select(doc, 'size', sizes)),
      number(doc, 'density', 0, 100, true), explanation,
      select(doc, 'grid', shape),
      pair(el('label', 'gen-check', fog, labels.fog), radius),
      hint(t('Сначала выберите планировку. Рельеф задаёт вид и цену клеток. Во вкладках «Точки» и «Объекты» можно добавить встречи и находки.')))
  }

  function weighted(entry) {
    const note = hint('')
    updates.push(() => {
      const both = page === 'palette'
      note.textContent = entry.weight === 0 ? t('Выключено. Чтобы вернуть, задайте вес больше нуля.') :
        both ? t('Вес сравнивается отдельно для проходов и преград. При 0 покрытие выключено.') :
          t('Вес 60 даёт вдвое больше шансов, чем 30 при равных условиях. Ноль отключает строку.')
    })
    return box('gen-spacing', number(entry, 'weight', 0, 100, true), note)
  }

  function tile(entry) {
    const tint = input('color', null, entry.color)
    tint.setAttribute('aria-label', t('Выбрать цвет'))
    const hex = input('text', 'color', entry.color)
    hex.setAttribute('aria-label', t('Цвет'))
    hex.spellcheck = false
    bind(tint, token => {
      hex.value = tint.value
      write(entry, 'color', tint.value, token)
    })
    bind(hex, token => {
      const value = hex.value.trim()
      if (/^#[0-9a-f]{6}$/i.test(value)) tint.value = value
      write(entry, 'color', value, token)
    })
    const sight = select(entry, 'opaque', [['', t('По цене')], ['yes', t('Закрывает')], ['no', t('Пропускает')]],
      value => value ? value === 'yes' : undefined, entry.opaque === undefined ? '' : entry.opaque ? 'yes' : 'no')
    return [pair(text(entry, 'label', false, true), select(entry, 'kind', surfaces)), weighted(entry),
      pair(box('gen-field', el('span', '', t('Цвет')), box('gen-color', tint, hex)), number(entry, 'cost', 0, 9)),
      pair(text(entry, 'badge'), sight),
      hint(t('Цена 0 означает преграду, 1–9 — проход. По умолчанию преграда закрывает обзор. Подпись до 6 символов.'))]
  }

  function thumbnail(id, cls = '') {
    const asset = get(data.assets, id)
    if (!asset) return null
    const img = el('img', cls)
    img.alt = String(asset.name || id)
    img.decoding = 'async'
    img.src = imageURL(asset)
    return img
  }

  function artFields(entry, key) {
    const gallery = box('gen-gallery')
    function build() {
      const options = Object.entries(data.assets).map(([id, asset]) => [id, (asset.name || id) + ' · ' + id])
      if (key === 'portrait') options.unshift(['', t('Без портрета')])
      const chooser = select(entry, key, options, value => value || undefined)
      const add = pickImage && button(t('Выбрать файл'), 'pick-image', async () => {
        if (picking) return
        picking = add.disabled = true
        fileError.textContent = ''
        try {
          const picked = await pickImage()
          if (!picked || disposed) return
          const { id, asset } = picked
          if (!id || id === '__proto__' || Object.hasOwn(data.assets, id) || !imageURL(asset))
            throw Error(t('Выберите новое изображение PNG, JPEG, WebP или GIF.'))
          data.assets[id] = asset
          if (current() === entry && node.contains(gallery)) {
            write(entry, key, id)
            build()
            gallery.querySelector('select')?.focus()
          }
        } catch (error) {
          if (!disposed) fileError.textContent = error.message || t('Не удалось прочитать изображение.')
        } finally { picking = add.disabled = false }
      })
      gallery.replaceChildren(row(chooser, ...(add ? [add] : [])))
    }
    build()
    return gallery
  }

  function backdrop(entry) {
    const frame = box('gen-backdrop')
    let last
    updates.push(() => {
      if (last === entry.asset && frame.childNodes.length) return
      last = entry.asset
      frame.replaceChildren(thumbnail(last) || hint(t('Выберите изображение для подложки.')))
    })
    return [artFields(entry, 'asset'), frame, weighted(entry),
      hint(t('На карту выбирается один фон. При всех нулевых весах фона нет. Под туманом фон видит только ведущий.'))]
  }

  function look(entry) {
    const source = get(data.entities, entry.source)
    if (entry.portrait || entry.icon || !source || source.hidden) return entry
    return source
  }

  function appearance(entry) {
    const faces = Object.entries(data.entities).filter(([, info]) => !info.hidden)
      .map(([id, info]) => [id, info.label && info.label !== id ? info.label + ' · ' + id : id])
    const frame = box('gen-appearance')
    let prior
    updates.push(() => {
      const source = get(data.entities, entry.source)
      const { portrait: id, icon: symbol } = look(entry)
      const key = JSON.stringify([id, symbol, entry.source])
      if (prior === key) return
      prior = key
      const path = get(gamePaths, symbol)
      const mark = el('span', 'gen-sign', path && lineIcon(path, 34), optionLabel(gameIcons, symbol) || t('Авто'))
      frame.replaceChildren(thumbnail(id) || mark,
        hint(entry.source && source?.hidden ? t('Источник скрыт или находится на другой карте. Его облик сейчас недоступен.') :
          t('Свои портрет и значок заменяют облик из проекта. Если есть оба, показывается портрет.')))
    })
    return [select(entry, 'source', [['', t('Свой облик')], ...faces], value => value || undefined),
      select(entry, 'icon', [['', t('Автоматически')], ...gameIcons], value => value || undefined),
      artFields(entry, 'portrait'), frame,
      hint(t('Для фигуры на карте облик доступен, пока она видна на текущей доске. Для постоянного вида назначьте свой значок или портрет.'))]
  }

  function properties(entry) {
    if (page === 'palette') return tile(entry)
    if (page === 'backgrounds') return backdrop(entry)
    if (page === 'sites') return [text(entry, 'label', false, true), weighted(entry), text(entry, 'secret', true),
      hint(t('Точка появляется не более одного раза. Заметку видит только ведущий.'))]
    const description = hint('')
    updates.push(() => {
      description.textContent = {
        inspect: t('Игрок может изучить объект рядом с собой.'),
        talk: t('Игрок может поговорить с персонажем рядом с собой.'),
        take: t('После подбора объект исчезает с карты вылазки.'),
        toggle: t('Игрок может переключать состояние объекта.'),
      }[entry.interaction] || t('Выберите действие.')
    })
    return [pair(text(entry, 'label', false, true), select(entry, 'interaction', interactions)),
      description, weighted(entry), pair(number(entry, 'min', 0, 24), number(entry, 'max', 0, 24)),
      hint(t('Сначала размещается минимум каждого вида. Остальные выбираются по весу до заданного максимума.')),
      text(entry, 'description', true), text(entry, 'secret', true)]
  }

  function area(entry) {
    const zone = select(entry, 'zone', zones, value => value === 'any' ? undefined : value, entry.zone || 'any')
    const range = input('range', null, brush, 0, 100)
    range.setAttribute('aria-label', t('Теплота кисти · ползунок'))
    const field = input('number', 'brush', brush, 0, 100)
    field.setAttribute('aria-label', t('Теплота кисти'))
    const level = box('gen-field', el('span', '', t('Теплота кисти')), box('gen-level', range, field))
    const grid = box('gen-heat-grid')
    grid.dataset.genField = 'heat'
    grid.setAttribute('role', 'group')
    grid.setAttribute('aria-label', t('Области карты 5 × 5'))
    heatCanvas = el('canvas')
    heatCanvas.setAttribute('aria-hidden', 'true')
    grid.append(heatCanvas)
    const uniform = button(t('Равномерно'), 'heat-reset', () => write(entry, 'heat', undefined))
    const fill = button(t('Залить'), 'heat-fill', () => write(entry, 'heat', Array(25).fill(brush)))
    const quick = [0, 50, 100].map(n => button(String(n), 'brush-' + n, () => setBrush(n)))
    const valid = () => field.value !== '' && field.validity.valid
    function setBrush(v) {
      brush = v
      field.value = range.value = v
      field.removeAttribute('aria-invalid')
      fill.disabled = false
      quick.forEach((b, i) => b.setAttribute('aria-pressed', 50 * i === v))
    }
    field.oninput = () => {
      if (valid()) setBrush(field.valueAsNumber)
      else {
        field.setAttribute('aria-invalid', 'true')
        fill.disabled = true
      }
    }
    field.onblur = () => setBrush(brush)
    range.oninput = () => setBrush(range.valueAsNumber)
    setBrush(brush)

    let stroke
    const values = () => Array.from({ length: 25 }, (_, i) => entry.heat?.[i] ?? 100)
    const paint = (index, sample) => {
      const levels = values()
      if (sample) return setBrush(levels[index])
      levels[index] = brush
      write(entry, 'heat', levels)
    }
    const cells = Array.from({ length: 25 }, (_, i) => {
      const cell = button('', 'paint', event => {
        if (event.detail === 0) paint(i, event.altKey)
      })
      cell.dataset.genHeat = i
      cell.tabIndex = i === 0 ? 0 : -1
      cell.onfocus = () => cells.forEach(other => { other.tabIndex = other === cell ? 0 : -1 })
      cell.onkeydown = event => {
        const col = i % 5
        const next = {
          ArrowLeft: col ? i - 1 : i, ArrowRight: col < 4 ? i + 1 : i,
          ArrowUp: i >= 5 ? i - 5 : i, ArrowDown: i < 20 ? i + 5 : i,
          Home: i - col, End: i - col + 4,
        }[event.key]
        if (Number.isInteger(next)) {
          event.preventDefault()
          cells[next].focus()
        }
      }
      grid.append(cell)
      return cell
    })
    function show(levels) {
      cells.forEach((cell, i) => {
        const value = levels[i]
        cell.textContent = value
        cell.dataset.empty = String(value === 0)
        cell.style.setProperty('--gen-heat', (value * .008).toFixed(3))
        cell.dataset.npHint = t('Ряд {row}, столбец {col} · {value}', { row: Math.floor(i / 5) + 1, col: i % 5 + 1, value })
        cell.setAttribute('aria-label', cell.dataset.npHint)
      })
    }
    updates.push(() => {
      uniform.disabled = entry.heat === undefined
      show(values())
    })
    function draw(event) {
      if (event.pointerId !== stroke?.pointerId) return
      const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-gen-heat]')
      if (!cell || !grid.contains(cell)) return
      const i = Number(cell.dataset.genHeat)
      if (stroke.last === i) return
      for (const k of sectorLine(stroke.last ?? i, i)) stroke.levels[k] = brush
      stroke.last = i
      show(stroke.levels)
    }
    grid.onpointerdown = event => {
      const cell = event.target.closest('[data-gen-heat]')
      if (!cell || event.button !== 0 || stroke) return
      event.preventDefault()
      cell.focus({ preventScroll: true })
      if (event.altKey) return paint(Number(cell.dataset.genHeat), true)
      stroke = { pointerId: event.pointerId, levels: values() }
      grid.setPointerCapture(event.pointerId)
      draw(event)
    }
    grid.onpointermove = draw
    grid.onpointerup = event => {
      if (event.pointerId !== stroke?.pointerId) return
      draw(event)
      const levels = stroke.levels
      stroke = null
      write(entry, 'heat', levels)
    }
    cancelStroke = () => {
      if (!stroke) return false
      const { pointerId } = stroke
      stroke = null
      if (grid.hasPointerCapture(pointerId)) grid.releasePointerCapture(pointerId)
      show(values())
      return true
    }
    grid.onlostpointercapture = grid.onpointercancel = cancelStroke
    return [pair(zone, level),
      box('gen-heat', grid, box('gen-tools', row(...quick), fill, uniform, hint(t('0 исключает сектор. 100 даёт ему наибольший вес.')))),
      hint(t('Область повышает шанс. Проведите кистью по карте или используйте стрелки и пробел. Esc отменяет мазок.'))]
  }

  function change(action) {
    const before = position()
    const changed = draft.edit(before, doc => {
      indices[page] = changeRows(doc, page, before.index, action, data.assets)
    })
    // Swapping two identical rows moves the selection but changes no data.
    // Bind controls to the newly selected row without recording an edit.
    if (!changed && before.index === index()) return
    if (action === 'add' || action === 'remove') section = 'properties'
    render(changed)
    if (action === 'add' || action === 'copy') {
      const field = body.querySelector('[data-gen-field=label], [data-gen-field=asset]')
      field?.focus()
      if (field?.type === 'text') field.select()
    } else body.querySelector('.gen-rows [aria-pressed=true]')?.focus()
  }

  function card(entry, i) {
    const chip = el('span', 'gen-chip')
    const name = el('span', 'gen-row-name')
    const info = el('span', 'gen-hint')
    const control = button('', 'select', () => {
      switchTo(page, i, section)
      body.querySelector('.gen-rows [aria-pressed=true]')?.focus({ preventScroll: true })
    }, 'gen-card')
    control.dataset.genRow = i
    control.setAttribute('aria-pressed', i === index())
    control.append(chip, box('gen-summary', name, info))
    let last
    updates.push(() => {
      const background = page === 'backgrounds'
      const title = background ? get(data.assets, entry.asset)?.name || t('Выбрать фон') : entry.label || t('Без названия')
      control.dataset.npHint = String(title)
      name.textContent = title
      control.dataset.off = String(entry.weight === 0)
      let detail = entry.weight === 0 ? t('Выключено') : t('Вес {weight}', { weight: entry.weight ?? '…' })
      if (entry.heat) detail += ' · 5×5'
      info.textContent = detail
      if (page === 'palette') {
        chip.style.backgroundColor = /^#[\da-f]{6}$/i.test(entry.color) ? entry.color : ''
        chip.textContent = entry.cost === 0 ? '×' : entry.cost
      } else {
        const face = page === 'entities' ? look(entry) : {}
        const id = background ? entry.asset : face.portrait
        const path = get(gamePaths, face.icon)
        const key = JSON.stringify([id, face.icon])
        if (last !== key) chip.replaceChildren(thumbnail(id) || (path ? lineIcon(path, 19) : String(i + 1)))
        last = key
      }
    })
    return control
  }

  function totalControl(doc, key) {
    const { count: field, max } = groups[key]
    const note = hint('')
    const fix = button('', 'fit-count', () => {
      const { min, max } = quota(doc, key)
      write(doc, field, Math.min(max, Math.max(min, doc[field] || 0)))
      render()
    })
    const control = input('number', field, doc[field], 0, max)
    bind(control, token => write(doc, field, control.value === '' ? null : control.valueAsNumber, token))
    const total = el('label', 'gen-total', labels[field], control)
    updates.push(() => {
      const { min, max } = quota(doc, key)
      note.textContent = min > max ? t('Снизьте минимумы. Лимит — 24.') : t('Можно {min}–{max}', { min, max })
      fix.hidden = min > max || doc[field] != null && doc[field] >= min && doc[field] <= max
      fix.textContent = t('Поставить {count}', { count: Math.min(max, Math.max(min, doc[field] || 0)) })
    })
    return row(total, note, fix)
  }

  function collection() {
    const doc = draft.value, list = doc[page], group = groups[page]
    if (page === 'backgrounds' && !list.length && !pickImage && !Object.keys(data.assets).length)
      return box('gen-empty', hint(t('В библиотеке нет изображений. Добавьте изображение в проект и снова откройте шаблон.')))
    indices[page] = Math.max(0, Math.min(index(), list.length - 1))
    const add = button(group.add, 'add', () => change('add'), 'gen-highlight')
    add.disabled = list.length >= group.limit
    const count = group.count ? totalControl(doc, page) : hint(page === 'palette' ?
      t('Покрытия для проходов и преград') : t('Один из включённых фонов'))
    const bar = box('gen-bar', count, add)
    if (!list.length) {
      const note = {
        palette: t('По умолчанию используются покрытия планировки. Добавьте своё, чтобы задать цвет, вид и цену клеток.'),
        backgrounds: t('Сейчас используется только рельеф. Добавьте подложку из проекта или выберите изображение с диска.'),
        sites: t('Точки — пронумерованные места с заметками для ведущего. Каждая строка может выпасть один раз.'),
        entities: t('Добавьте первый объект и выберите, что с ним можно сделать. Например, подобрать ключ или поговорить со стражем.'),
      }[page]
      return box('gen-collection', bar, box('gen-empty', hint(note)))
    }
    const items = box('gen-rows', list.map(card))
    const controls = [['up', t('Выше')], ['down', t('Ниже')], ['copy', t('Копировать строку')], ['remove', t('Удалить строку')]]
      .map(([action, name]) => button(name, action, () => change(action)))
    controls[0].disabled = index() === 0
    controls[1].disabled = index() === list.length - 1
    controls[2].disabled = add.disabled
    const sidebar = box('gen-lane', items, box('gen-row-actions', controls))
    const entry = current()
    const sub = [['properties', t('Свойства')]]
    if (page !== 'backgrounds') sub.push(['area', t('Область')])
    if (page === 'entities') sub.push(['look', t('Облик')])
    const parts = sub.length > 1 && box('gen-parts', sub.map(([key, title]) => {
      const pick = button(title, 'part', () => {
        switchTo(page, index(), key)
        body.querySelector('[data-gen-part][aria-pressed=true]')?.focus({ preventScroll: true })
      })
      pick.dataset.genPart = key
      pick.setAttribute('aria-pressed', section === key)
      return pick
    }))
    const fields = section === 'area' ? area(entry) : section === 'look' ? appearance(entry) : properties(entry)
    const panel = box('gen-entry', parts, box('gen-fields', fields))
    return box('gen-collection', bar, box('gen-columns', sidebar, panel))
  }

  function render(changed = false) {
    cancelStroke?.()
    heatCanvas = cancelStroke = null
    updates = []
    const scroll = body.querySelector('.gen-rows')?.scrollTop || 0
    for (const [i, tab] of navButtons.entries()) {
      const selected = tab.dataset.genTab === page
      tab.setAttribute('aria-selected', selected)
      tab.tabIndex = selected ? 0 : -1
      if (selected) body.setAttribute('aria-label', tabs[i][1])
    }
    body.replaceChildren(page === 'general' ? general() : collection())
    body.scrollTop = 0
    fileError.textContent = ''
    refresh(changed)
    const items = body.querySelector('.gen-rows')
    if (items) {
      items.scrollTop = scroll
      const active = items.children[index()]
      const top = active.offsetTop, end = top + active.offsetHeight
      if (top < items.scrollTop) items.scrollTop = top
      else if (end > items.scrollTop + items.clientHeight) items.scrollTop = end - items.clientHeight
    }
  }

  node.onkeydown = event => {
    if (event.key === 'Escape' && cancelStroke?.()) {
      event.preventDefault()
      event.stopPropagation()
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ['KeyZ', 'KeyY'].includes(event.code) &&
      !event.target.matches('input[type=text],textarea')) {
      event.preventDefault()
      event.stopPropagation()
      travel(event.code === 'KeyY' || event.shiftKey)
    }
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && event.target.matches('input')) event.preventDefault()
  }
  render()
  return {
    node, read,
    setParty(nextCount, nextSeed) {
      if (disposed || count === nextCount && seed === nextSeed) return
      count = nextCount
      seed = nextSeed
      preview.update(draft.value, count, seed, issue, heatCanvas, position())
    },
    destroy() {
      disposed = true
      cancelStroke?.()
      preview.destroy()
      node.onkeydown = null
      node.replaceChildren()
    },
  }
}
