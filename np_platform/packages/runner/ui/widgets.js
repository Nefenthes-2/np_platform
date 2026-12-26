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

const drawings = {
  dice: 'M12 2 22 8v9l-10 5-10-5V8ZM2 8l10 5 10-5M12 13v9M12 7v.4M6 12v.5M9 16v.5M16 16v.5M19 12v.5',
  open: 'M2 19V5h7l3 3h9v3M2 20l4-9h16l-4 9Z',
  save: 'M3 3h14l4 4v14H3ZM7 3v6h9V3M7 21v-8h10v8M13 5v2',
  load: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l4 2',
  book: 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15M5 8h4M5 12h4M15 8h4M15 12h4',
  group: 'M5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M2 20c0-9 13-9 13 0ZM15 5a3.5 3.5 0 0 1 0 7M16 14q6 .5 6 6h-4',
  chat: 'M3 4h18v13H11l-6 4v-4H3ZM7 9h10M7 13h7',
  back: 'M10 5 3 12l7 7M3 12h18',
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
  if (title) b.title = title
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

export const label = (title, control) => el('label', 'rn-label', span('', title), control)

export function portrait(status, entity, cls = '') {
  const src = status.portraits?.[entity.portrait]
  const frame = span('rn-portrait ' + cls)
  if (typeof src === 'string' && /^data:image\/(?:jpeg|png|gif|webp);base64,/i.test(src)) {
    const pic = el('img')
    pic.alt = ''
    pic.draggable = false
    pic.addEventListener('error', () => frame.replaceChildren(initial()), { once: true })
    pic.src = src
    frame.append(pic)
  } else frame.append(initial())
  return frame

  function initial() {
    return span('rn-initial', Array.from(entity.label || entity.id)[0]?.toUpperCase())
  }
}

export function readable(view, value) {
  if (value == null) return '—'
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  if (typeof value === 'string' && Object.hasOwn(view.entities, value)) return view.entities[value].label
  if (Array.isArray(value)) return value.map(v => readable(view, v)).join(', ') || '—'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export function resources(entity) {
  return Object.entries(entity.fieldInfo).filter(([name, meta]) =>
    meta.maxField && Number.isFinite(entity.fields[name]) && Number.isFinite(entity.fields[meta.maxField]))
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

export function targets(view, type) {
  const key = type?.replace(/\?$/, '')
  return Object.values(view.entities).filter(e => !key || e.type === key || e.ancestors?.includes(key))
}

export function editor(view, type, value) {
  const key = type.replace(/\?$/, '')
  const optional = key !== type
  const refs = targets(view, key)
  let field, read
  if (key === 'Boolean' || refs.length) {
    const choices = key === 'Boolean' ? [['true', 'Да'], ['false', 'Нет']] : refs.map(e => [e.id, e.label])
    if (optional || value === undefined) choices.unshift(['', optional ? 'Нет значения' : 'Выберите…'])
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
      catch { throw Error('Проверьте синтаксис JSON.') }
    }
  } else {
    field = input(value ?? '')
    read = () => (!field.value && optional) || key === 'Null' ? null : field.value
  }
  return { field, read }
}

export function actionIcon(action, index) {
  if (action.input?.kind === 'cell') return action.input.movement ? 'route' : 'aim'
  if (action.input?.kind === 'entity') return action.via?.source && index % 2 ? 'link' : 'aim'
  return action.via?.source ? 'chest' : 'star'
}
