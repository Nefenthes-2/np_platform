import { t } from '../locale.js'

export function el(tag, cls, ...children) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.append(...children.filter(item => item !== undefined && item !== null && item !== false))
  return node
}

export const box = (cls, ...children) => el('div', cls, ...children)
export const span = (cls, ...children) => el('span', cls, ...children)
export const note = text => el('p', 'rn-note', text)
export const head = text => el('h3', '', text)

const projectSigns = new Set([
  'route','aim','chest','star','compass','crown','book','chat','group','link','eye','map','time','dice','plus','waves',
  'sword','shield','bow','flask','fire','flag','coin','bag','hammer','leaf','stairs',
])

const drawings = {
  import: 'M12 2v12m-5-5 5 5 5-5M4 13v7h16v-7',
  picture: 'M3 4h18v16H3ZM3 17l5-6 4 4 3-3 6 6M16 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15.5 15.5l5 5',
  layers: 'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  labels: 'M2 19 8 5l6 14M4 14h8m3-3c1-3 7-3 7 1v7m0-5c-10-2-8 9 0 3',
  layout: 'M3 4h18v16H3ZM3 8h18M8 8v12M16 8v12M8 16h8',
  grip: 'M8 5h.1M15 5h.1M8 12h.1M15 12h.1M8 19h.1M15 19h.1',
  detach: 'M11 5H4v15h15v-7M14 3h7v7M21 3l-11 11',
  dock: 'M3 4h18v16H3ZM15 4v16M6 12h6m-3-3 3 3-3 3',
  pin: 'M8 3h8l-1 7 4 4v1H5v-1l4-4-1-7ZM12 15v7',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M11 11h1v5m-1 0h3m-2-9v.5',
  sword: 'M8 13 17 4l5-2-2 5-9 9M6 11l7 7M8 16l-4 4m-2 0 2 2M12 12l6-6',
  shield: 'M12 2c3 2 6 3 9 3v6c0 5-4 9-9 11-5-2-9-6-9-11V5c3 0 6-1 9-3Zm0 4v12m-5-8h10',
  bow: 'M3 3q8-2 15 3t3 15L3 3ZM3 21 21 3m-6 0h6v6M4 16v4h4',
  flask: 'M8 2h8m-6 0v7L3 19q-1 3 2 3h14q3 0 2-3L14 9V2M7 14c4-3 6 3 10 0M9 18h.5m4-2h.5',
  fire: 'M9 22a8 8 0 0 1-4-12q0 3 2 4c-1-5 5-7 4-12 5 3 7 7 6 11q2-1 2-4c4 7 1 11-4 13q3-5-3-9c0 4-5 4-3 9Z',
  flag: 'M5 22V2m0 2c6-6 9 5 16 0v10c-7 5-10-6-16 0M2 22h7',
  coin: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6l4 6-4 6-4-6ZM4 12h1m14 0h1',
  bag: 'M9 7 6 2l6 1 6-1-3 5m-8 0h10M9 8C4 11 2 16 4 20c2 3 14 3 16 0 2-4 0-9-5-12m0 0 4 2m-7 3v5m-2-3h4',
  hammer: 'M5 3h8l6 6 2-1 2 2-5 5-2-2 1-2-6-6-4 2ZM11 8 2 18q-1 3 3 4l9-11',
  leaf: 'M4 19C-2 9 9 7 20 2q3 17-11 18l-5-1Zm-2 3L16 8m-7 7v-4m3 1h4',
  stairs: 'M2 20h5v-5h5v-5h5V5h5M3 10l7-7m-6 0h6v6m12 1v10h-9',
  keys: 'M2 5h20v14H2ZM5 9h1m3 0h1m3 0h1m3 0h1M5 12h1m3 0h1m3 0h1m3 0h1M8 15h8',
  place: 'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4',
  'land-grass': 'M5 17 2 12m6 5-1-8m3 7 3-6M16 11l-2-5m4 5 2-6m0 7 2-2',
  'land-forest': 'M9 2l-5 7h3l-5 7h14l-5-7h3ZM9 16v5m8-16 4 6h-2l4 6h-7m1 0v4',
  'land-rock': 'M1 18 9 5l8 13ZM6 10l3 2 2-3m2 2 3-6 7 13h-4',
  'land-water': 'M2 6q3-3 6 0t6 0 6 0M3 12q3-3 6 0t6 0 6 0M2 18q3-3 6 0t6 0 6 0',
  'land-road': 'M4 23C3 13 20 10 11 1M13 23C12 14 26 12 17 1M8 21l1-2m4-4 2-2m1-5V6',
  'land-sand': 'M1 14q8-11 20-1M2 18c4-5 8-7 14-4M3 6h.5m4-2H8m8 14h.5m5 1h.5',
  'land-marsh': 'M7 16 6 5m5 11 2-8m-4 8-6-6m3-5-.5-2m8 5 .5-2M2 17c5-3 9 4 15 0t5 0M6 21h7m3-9h5',
  'land-snow': 'M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4 0-2-4m14 8h-4l2 4',
  'land-floor': 'M2 3h20v18H2ZM2 9h20M2 15h20M9 3v6m6 0v6m-5 0v6',
  'land-wall': 'M1 5h22v14H1ZM1 12h22M8 5v7m8-7v7m-4 0v7',
  'land-bridge': 'M5 1v22M19 1v22M4 4h16M4 8h16M4 12h16M4 16h16M4 20h16',
  'land-ruins': 'M3 20h18M5 17V8h4v9m-5-9h6V5H4Zm11 12v-6l4-3v9M13 5l4-2 2 3-4 2Z',
  dice: 'M12 2 22 8v9l-10 5-10-5V8ZM2 8l10 5 10-5M12 13v9M12 7v.4M6 12v.5M9 16v.5M16 16v.5M19 12v.5',
  open: 'M2 19V5h7l3 3h9v3M2 20l4-9h16l-4 9Z',
  save: 'M3 3h14l4 4v14H3ZM7 3v6h9V3M7 21v-8h10v8M13 5v2',
  load: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l4 2',
  book: 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15M5 8h4M5 12h4M15 8h4M15 12h4',
  group: 'M5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M2 20c0-9 13-9 13 0ZM15 5a3.5 3.5 0 0 1 0 7M16 14q6 .5 6 6h-4',
  chat: 'M3 4h18v13H11l-6 4v-4H3ZM7 9h10M7 13h7',
  back: 'M10 5 3 12l7 7M3 12h18',
  undo: 'M9 3 3 9l6 6M3 9h11a6 6 0 0 1 0 12H9',
  next: 'M14 5l7 7-7 7M21 12H3',
  time: 'M5 3h14M5 21h14M7 3v4l10 10v4M17 3v4L7 17v4M8 6h8M9 19h6',
  map: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16M15 5v16',
  close: 'M5 5l14 14M19 5 5 19',
  plus: 'M4 12h16M12 4v16',
  minus: 'M4 12h16',
  fit: 'M3 9V3h6M15 3h6v6M3 15v6h6M21 15v6h-6M9 9h6v6H9Z',
  edit: 'M4 16 17 3l4 4L8 20l-5 1ZM14 6l4 4M4 16l4 4',
  eye: 'M2 12Q12-3 22 12 12 27 2 12ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  blind: 'M2 12Q6 6 10 6M14 6q5 1 8 6l-3 4M15 18Q8 21 2 12M3 3l18 18',
  check: 'M3 12l6 6L21 5',
  route: 'M5 21a2 2 0 1 0 0-4 2 2 0 1 0 0 4M7 19h10a3.5 3.5 0 0 0 0-7H7a3.5 3.5 0 0 1 0-7h9M13 2l4 3-4 3',
  link: 'M8 8l3-3a5 5 0 1 1 8 8l-3 3M16 16l-3 3a5 5 0 1 1-8-8l3-3M8 16l8-8',
  aim: 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 1v6M12 17v6M1 12h6M17 12h6M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  star: 'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5ZM4 4l2 2m12 0 2-2M6 18l-2 2m14-2 2 2',
  compass: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M17 7l-3 7-7 3 3-7ZM10 10l4 4M12 2v2M12 20v2M2 12h2M20 12h2',
  crown: 'M3 6l5 5 4-8 4 8 5-5-2 11H5ZM6 20h12M12 11v2',
  list: 'M4 4h16v16H4ZM8 9h8M8 13h8M8 17h4M9 2v4M15 2v4',
  help: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M9 9a3 3 0 1 1 5 2l-2 2v1M12 17v.4',
  send: 'M2 9l20-7-7 20-4-9ZM11 13 22 2',
  waves: 'M2 7q3-3 6 0t6 0 6 0M2 12q3-3 6 0t6 0 6 0M2 17q3-3 6 0t6 0 6 0',
  wall: 'M2 5h20v14H2ZM2 10h20M2 15h20M9 5v5M15 10v5M9 15v4',
  chest: 'M2 10q0-6 4-6h12q4 0 4 6v10H2ZM2 11h20M10 11v4h4v-4M6 4v16M18 4v16',
}

// Only built-in paths enter the terrain renderer.
export const symbolPath = name => drawings[name] ?? drawings.star

export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', 'stroke-width': 1.65, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true', focusable: false })) svg.setAttribute(k, v)
  path.setAttribute('d', drawings[name] ?? drawings.star)
  svg.append(path)
  return svg
}

export function button(text, glyph, click, cls = '', title = text) {
  const b = el('button', cls, glyph && icon(glyph), text && span('rn-caption', text))
  b.type = 'button'
  if (title) b.dataset.npHint = title
  if (!text && title) b.setAttribute('aria-label', title)
  if (click) b.addEventListener('click', click)
  return b
}

export function input(value = '', type = 'text', placeholder = '') {
  const field = el('input')
  field.type = type
  field.value = value
  field.placeholder = placeholder
  field.autocomplete = 'off'
  return field
}

export function select(items, value) {
  const field = el('select')
  for (const [id, label] of items) {
    const option = el('option', '', label)
    option.value = id
    field.append(option)
  }
  if (value !== undefined) field.value = value
  return field
}

const minFilterRows = 8

// Each term may match a different visible part of a name or value.
export const searchTerms = text => text.trim().toLowerCase().split(/\s+/).filter(Boolean)
export function matchesTerms(terms, ...parts) {
  if (!terms.length) return true
  const text = parts.join(' ').toLowerCase()
  return terms.every(part => text.includes(part))
}

// Search only the actual values supplied by the current role. Including the
// candidate lists here would make every reference match every possible owner.
export function fieldKeywords(entry) {
  const values = []
  const add = (name, label, value) => {
    values.push(name, label)
    if (value != null && typeof value !== 'object') values.push(value)
    else if (Array.isArray(value)) {
      for (const item of value) if (item != null && typeof item !== 'object') values.push(item)
    }
  }
  if (Array.isArray(entry.fields)) {
    for (const field of entry.fields) add(field.name, field.label, field.value)
  } else {
    for (const [name, value] of Object.entries(entry.fields ?? {})) add(name, entry.fieldInfo?.[name]?.label, value)
  }
  return values.join(' ')
}

export function matchesSource(terms, source) {
  if (matchesTerms(terms, source.id, source.type, source.label)) return true
  return matchesTerms(terms, source.id, source.type, source.label, fieldKeywords(source))
}

function finder(title, update, choose) {
  const field = input('', 'search', title)
  field.setAttribute('aria-label', title)
  const count = span('rn-muted')
  count.setAttribute('role', 'status')
  const node = box('rn-finder', field, count)
  const refresh = (reset = false) => {
    if (reset) field.value = ''
    const terms = searchTerms(field.value)
    const n = update(terms)
    count.hidden = !terms.length
    count.textContent = !terms.length ? '' : n ? t('Найдено · {n}', { n }) : t('Ничего не найдено.')
  }
  field.addEventListener('input', e => { e.stopPropagation(); refresh() })
  field.addEventListener('keydown', e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Escape' && field.value) {
      e.stopPropagation()
      e.preventDefault()
      refresh(true)
    } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) choose(e.key === 'Enter')
    }
  })
  return { node, field, refresh }
}

// Filtering never changes the selected value, even if it is not among the
// matches. Only an explicit Enter or a choice in the native list commits it.
export function optionFinder(control, name, title, child = control) {
  if (!control.options || control.options.length < minFilterRows) return child
  let first
  const search = finder(t('Поиск · {name}', { name: title }), terms => {
    first = undefined
    let count = 0
    for (const option of control.options) {
      option.hidden = !matchesTerms(terms, option.text, option.value)
      if (!option.hidden && !option.disabled && option.value) {
        count++
        first ??= option
      }
    }
    return count
  }, enter => {
    if (control.disabled || search.field.value.trim() && !first) return
    if (enter && first && search.field.value.trim()) {
      control.value = first.value
      search.refresh(true)
      control.focus()
      control.dispatchEvent(new Event('input', { bubbles: true }))
      control.dispatchEvent(new Event('change', { bubbles: true }))
    } else control.focus()
  })
  search.field.dataset.findOptions = name
  search.field.setAttribute('aria-description', t('Enter выбирает первое совпадение. Esc очищает поиск.'))
  control.addEventListener('change', () => search.refresh(true))
  return box('rn-search-options', search.node, child)
}

// A field filtered from the screen is still part of the edit. The "hidden"
// attribute keeps its separate meaning for position fields supplied by the map.
export function fieldFinder(name, rows) {
  let first
  const search = finder(t('Поле или значение'), terms => {
    first = undefined
    let count = 0
    const entries = rows().filter(row => !row.node.hidden)
    search.node.hidden = entries.length < minFilterRows
    if (search.node.hidden) search.field.value = ''
    for (const row of entries) {
      const match = search.node.hidden || !terms.length || matchesTerms(terms, row.key, row.text())
      row.node.classList.toggle('rn-filtered-field', !match)
      if (match) {
        count++
        first ??= row.node
      }
    }
    return count
  }, () => {
    const edit = first?.querySelector('input:enabled, select:enabled, textarea:enabled')
    if (edit) edit.focus()
    else first?.scrollIntoView({ block: 'nearest' })
  })
  search.field.dataset.findFields = name
  search.refresh()
  return search
}

export const label = (title, control) => el('label', 'rn-label', span('', title), control)

// During a handoff, the role changes before large images finish crossing
// the wire. Retain only the visible entity ID, never a copy of the old view.
const waitingForArt = new WeakMap()

export function portrait(status, entity, cls = '') {
  const frame = span('rn-portrait ' + cls)
  paintPortrait(frame, status, entity)
  return frame
}

export function completePortraits(root, status) {
  for (const frame of root.querySelectorAll('.rn-portrait')) {
    if (!waitingForArt.has(frame)) continue
    // A nested player preview receives its own filtered portrait set.
    if (status.view.role === 'gm' && frame.closest('.rn-player-view')) continue
    const id = waitingForArt.get(frame)
    const entity = status.view.entities[id]
    if (entity && Object.hasOwn(status.portraits, entity.portrait)) paintPortrait(frame, status, entity)
  }
}

function paintPortrait(frame, status, entity) {
  const src = entity.portrait && Object.hasOwn(status.portraits ?? {}, entity.portrait)
    ? status.portraits[entity.portrait] : null
  if (typeof src === 'string' && /^data:image\/(?:jpeg|png|gif|webp);base64,/i.test(src)) {
    waitingForArt.delete(frame)
    const pic = el('img')
    pic.alt = ''
    pic.draggable = false
    pic.addEventListener('error', () => frame.replaceChildren(initial()), { once: true })
    pic.src = src
    frame.replaceChildren(pic)
  } else {
    if (entity.portrait) waitingForArt.set(frame, entity.id)
    frame.replaceChildren(initial())
  }

  function initial() {
    if (entity.anonymous) return span('rn-initial', '?')
    if (projectSigns.has(entity.icon)) return span('rn-initial rn-emblem', icon(entity.icon, 24))
    return span('rn-initial', Array.from(entity.label || entity.id)[0]?.toUpperCase())
  }
}

export function readable(view, value) {
  if (value == null) return '—'
  if (typeof value === 'boolean') return value ? t('Да') : t('Нет')
  if (typeof value === 'string' && Object.hasOwn(view.entities, value)) return view.entities[value].label
  if (Array.isArray(value)) return value.map(v => readable(view, v)).join(', ') || '—'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export function resources(entity) {
  return Object.entries(entity.fieldInfo).filter(([name, meta]) =>
    meta.compact !== false && meta.maxField && Number.isFinite(entity.fields[name]) && Number.isFinite(entity.fields[meta.maxField]))
}

export function meter(entity, [name, meta], index = 0) {
  const amount = entity.fields[name], max = entity.fields[meta.maxField]
  const bar = el('meter', index % 2 ? 'rn-alt' : '')
  bar.min = 0
  bar.max = Math.max(1, max)
  bar.value = amount
  bar.setAttribute('aria-label', meta.label)
  return box('rn-stat', box('rn-statline', span('', meta.label), span('', amount + ' / ' + max)), bar)
}

export function targets(view, type, allowUnknown = false) {
  const key = type?.replace(/\?$/, '')
  // Unknown pieces are candidates only for an entity parameter. Neither the
  // candidate list nor a type filter should reveal the hidden sheet's type.
  const choices = Object.values(view.entities).filter(e => e.anonymous ? allowUnknown :
    !key || e.type === key || e.ancestors?.includes(key)).map(e => e.anonymous
    ? { ...e, label: t('Неизвестная фигура') } : e)
  // Repeated template objects can have the same title. Only use information
  // already in this player's choices, never the number generated by the GM.
  const counts = new Map(), positions = new Map()
  const at = e => e.position ? e.label + ' · ' + e.position.x + ', ' + e.position.y : e.label
  for (const e of choices) {
    counts.set(e.label, (counts.get(e.label) ?? 0) + 1)
    positions.set(at(e), (positions.get(at(e)) ?? 0) + 1)
  }
  const numbers = new Map()
  return choices.map(e => {
    if (!e.anonymous && counts.get(e.label) === 1) return e
    const name = at(e)
    if (positions.get(name) === 1) return { ...e, label: name }
    const index = (numbers.get(name) ?? 0) + 1
    numbers.set(name, index)
    return { ...e, label: t('{name} · №{index}', { name, index }) }
  })
}

export function editor(view, type, value, allowUnknown = false) {
  const key = type.replace(/\?$/, '')
  const optional = key !== type
  const refs = targets(view, key, allowUnknown)
  let field, read
  if (key === 'Boolean' || refs.length) {
    const choices = key === 'Boolean' ? [['true', t('Да')], ['false', t('Нет')]] : refs.map(e => [e.id, e.label])
    if (optional || value === undefined) choices.unshift(['', optional ? t('Нет значения') : t('Выберите…')])
    field = select(choices, value ?? '')
    field.required = !optional
    read = () => field.value === '' ? null : key === 'Boolean' ? field.value === 'true' : field.value
  } else if (key === 'Number') {
    field = input(value ?? '', 'number')
    field.step = 'any'
    field.required = !optional
    read = () => field.value === '' ? null : field.valueAsNumber
  } else if (/^(List|Map|Set)</.test(key) || (value && typeof value === 'object')) {
    field = el('textarea')
    field.rows = 4
    field.value = value == null ? '' : JSON.stringify(value)
    field.placeholder = 'JSON'
    read = () => {
      if (!field.value && optional) return null
      try { return JSON.parse(field.value) }
      catch { throw Error(t('Проверьте синтаксис JSON.')) }
    }
  } else {
    field = input(value ?? '')
    read = () => (!field.value && optional) || key === 'Null' ? null : field.value
  }
  return { field, read }
}

export function actionIcon(action, index) {
  if (projectSigns.has(action.icon)) return action.icon
  if (action.input?.kind === 'cell') return action.input.movement ? 'route' : 'aim'
  if (action.input?.kind === 'entity') return action.via?.source && index % 2 ? 'link' : 'aim'
  return action.via?.source ? 'chest' : 'star'
}
