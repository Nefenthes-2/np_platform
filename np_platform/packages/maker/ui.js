import { check, get, own, readJSON } from './model.js'

// All icons use local SVG paths. All author data goes through textContent/value.
const paths = {
  book: 'M12 6Q7 2 2 5v15q5-3 10 0 5-3 10 0V5q-5-3-10 1v14M5 8l4 1m-4 3 4 1m6-4 4-1m-4 5 4-1',
  route: 'M7 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm0 0h9a3 3 0 0 1 0 6H8a3 3 0 0 0 0 6h13m-4-4 4 4-4 4',
  aim: 'M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM2 12h6m8 0h6M12 2v6m0 8v6m0-10h.1',
  chest: 'M3 19V9q0-5 5-5h8q5 0 5 5v10zM3 10h18M7 4v15M17 4v15M11 10h2v4h-2Z',
  star: 'm12 2 3 7 7 .5-5.5 5 2 7-6.5-4-6.5 4 2-7-5.5-5L9 9Z',
  crown: 'M3 7l5 4 4-7 4 7 5-4-2 12H5zM5 16h14',
  chat: 'M5 4h14q3 0 3 3v7q0 3-3 3h-7l-6 4v-4H5q-3 0-3-3V7q0-3 3-3ZM7 9h10M7 13h6',
  group: 'M9 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm12 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM1 19v-2q5-8 10 0v2Zm12 0v-2q5-8 10 0v2Z',
  time: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 6v6l4 3',
  dice: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM7 7h1m8 0h1m-6 5h2m-6 5h1m8 0h1',
  sword: 'M5 16 17 4l4-1-1 4L8 19zm-2-2 7 7M6 18l-3 3',
  shield: 'M12 2q4 4 9 4 0 11-9 16Q3 17 3 6q5 0 9-4ZM12 6v11',
  bow: 'M3 3q18 1 18 18Zm1 17L20 4m-6 0h6v6M4 16v4h4',
  flask: 'M8 3h8m-6 0v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 15h8',
  fire: 'M12 22Q1 19 6 8l3 4q4-6 1-10 9 4 7 11l2-3q4 10-7 12Zm0 0q-4-3 1-9 4 6-1 9Z',
  coin: 'M19 7q0-4-8-4T3 7q0 4 8 4t8-4ZM3 7v9q0 4 8 4t8-4V7M3 12q0 4 8 4t8-4',
  bag: 'M8 4h8l-2 5q12 11 2 12H8Q-2 20 10 9zM8 9h8m-5 4 2 4',
  hammer: 'm5 7 5-5 10 10-5 5-4-4-8 8-2-2 8-8Zm10 8 3-3',
  leaf: 'M5 19Q-1 7 21 3q-3 22-16 16ZM3 21 16 9m-6 6h5',
  stairs: 'M2 19h5v-5h5V9h5V4h5M4 9l5-5H4m5 0v5',
  people: 'M4 20v-2a6 6 0 0 1 12 0v2ZM6 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M17 5a3 3 0 0 1 0 6m1 3q4 1 4 5h-3',
  map: 'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17M15 5v17',
  flag: 'M5 22V3m0 1c6-4 9 4 16 0l-3 5 3 4c-7 4-10-4-16 0M2 22h7',
  zone: 'M4 8V4h4m8 0h4v4M4 16v4h4m8 0h4v-4M7 12l5-5 5 5-5 5zM10 12h4m-2-2v4',
  numbers: 'M7 2 3 22M16 2l-4 20M2 8h19M1 15h19M19 18v4m-2-2h4',
  land: 'M9 3 3 12h3l-4 5h14l-4-5h3ZM9 17v4m9-14 3 5h-2l3 5h-4m0 0v4',
  sight: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 21 21 3',
  fog: 'M3 9h11q6 0 6-4t-4-2M6 13h15M3 17h12q4 0 3 4M2 13h1',
  center: 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M2 12h5m5-10v5m5 5h5m-10 5v5M11 12h2',
  pipette: 'M14 8l5-5 2 2-5 5m-5-4 7 7M13 8 4 17l-1 4 4-1 9-9',
  save: 'M3 3h14l4 4v14H3ZM7 3v6h9V3M7 21v-8h10v8M13 5v2',
  open: 'M2 18V4h7l3 3h8v3M2 20l4-9h17l-4 9Z',
  file: 'M4 2h10l6 6v14H4ZM14 2v6h6M8 13h8m-8 4h6',
  export: 'M4 12v9h16v-9M12 16V2m-5 5 5-5 5 5',
  play: 'M6 3l15 9-15 9Z',
  undo: 'M9 5 3 11l6 6M3 11h11q7 0 7 8',
  redo: 'M15 5l6 6-6 6m6-6H10q-7 0-7 8',
  down: 'M6 9l6 6 6-6', up: 'M6 15l6-6 6 6', right: 'M9 6l6 6-6 6',
  check: 'M3 13l6 6L21 5',
  alert: 'M12 2 1 21h22ZM12 9v5m0 3v.4',
  plus: 'M4 12h16M12 4v16', minus: 'M4 12h16', close: 'M5 5l14 14m0-14L5 19',
  edit: 'M4 15 16 3l5 5L9 20l-7 2ZM13 6l5 5M4 15l5 5',
  code: 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  cube: 'M12 2 2 7v10l10 5 10-5V7ZM2 7l10 5 10-5M12 12v10M7 4.5l10 5',
  image: 'M2 4h20v16H2ZM2 17l6-6 5 5 4-4 5 5M13 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  user: 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21l1-5 5-3 2 4 2-4 5 3 1 5Z',
  select: 'M4 2l16 11-7 1-4 7Z',
  floor: 'M3 4h18v16H3ZM3 9h18M3 15h18M11 4v5m5 0v6m-8 0v5',
  wall: 'M2 4h20v16H2ZM2 9h20M2 15h20M7 4v5m10-5v5m-5 0v6m-5 0v5m10-5v5',
  waves: 'M2 6q2 3 5 0t5 0 5 0 5 0M2 12q2 3 5 0t5 0 5 0 5 0M2 18q2 3 5 0t5 0 5 0 5 0',
  place: 'M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM9 9a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  erase: 'M10 20H7l-5-5L14 3l7 7-10 10ZM7 10l7 7m-4 3h12',
  grid: 'M2 2h20v20H2ZM9 2v20M15 2v20M2 9h20M2 15h20',
  fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  eye: 'M1 12q11-16 22 0-11 16-22 0ZM8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  trash: 'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  link: 'M10 7l3-3a5 5 0 0 1 7 7l-3 3M7 10l-3 3a5 5 0 0 0 7 7l3-3M8 16l8-8',
  formula: 'M19 4q-5-4-7 3L9 18q-2 6-6 2M6 10h10m-1 5 6 6m0-6-6 6',
  spark: 'M13 2 4 14h7l-1 8 10-13h-8Z',
  compass: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M17 6l-3 8-7 4 3-8Zm-7 4 4 4',
  settings: 'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8M7 4h4v4H7ZM14 10h4v4h-4ZM9 16h4v4H9Z',
  copy: 'M8 8h13v13H8ZM4 16H3V3h13v1',
  help: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M9 9a3 3 0 1 1 5 2l-2 2v1m0 3v.3',
}

export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', size)
  svg.setAttribute('height', size)
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', paths[name] || paths.cube)
  svg.append(path)
  return svg
}

export function el(tag, cls, ...parts) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.append(...parts.flat(Infinity).filter(x => x != null && x !== false)
    .map(x => x instanceof Node ? x : String(x)))
  return node
}

export const box = (cls, ...parts) => el('div', cls, ...parts)
export const span = (cls, ...parts) => el('span', cls, ...parts)
export const hint = text => el('p', 'mk-hint', text)
export const title = text => el('h2', '', text)
export const row = (...parts) => box('mk-row', ...parts)
export const stack = (...parts) => box('mk-stack', ...parts)
export const pair = (...parts) => box('mk-pair', ...parts)
export const spacer = () => span('mk-spacer')
export const heading = (name, ...actions) => box('mk-heading', title(name), spacer(), ...actions)
export const section = (text, ...parts) => el('section', 'mk-section', heading(text), ...parts)
export const badge = text => span('mk-badge', text)

export function library(label, add, items, footer, extra) {
  const search = input('', 'Найти…', 'search')
  search.setAttribute('aria-label', 'Поиск · ' + label)
  const region = box('mk-list', items)
  const none = hint('Нет совпадений')
  none.hidden = true
  search.oninput = () => {
    const text = search.value.toLowerCase().trim()
    for (const child of items) child.hidden = !child.textContent.toLowerCase().includes(text)
    none.hidden = items.some(child => !child.hidden)
  }
  return stack(heading(label, add), search, extra, region, none, footer)
}

export function item(name, detail, glyph, click, selected = false) {
  const b = button('', '', click, 'mk-item')
  b.append(typeof glyph === 'string' ? icon(glyph, 21) : glyph,
    span('mk-item-text', el('strong', '', name), detail && el('small', '', detail)))
  b.title = String(name)
  return active(b, selected)
}

export function recordRow(name, detail, glyph, click, ...actions) {
  return box('mk-record', item(name, detail, glyph, click), actions)
}
export const empty = (glyph, name, note, ...actions) =>
  box('mk-empty', icon(glyph, 42), title(name), note && hint(note), row(...actions))
export const pretty = value => JSON.stringify(value, null, 2)
export function display(value, signed = false) {
  if (signed === true && typeof value === 'number' && value > 0) return '+' + value
  if (value === undefined) return '—'
  if (value === null) return 'Пусто'
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  if (Array.isArray(value) && Array.isArray(value[0])) return value[0].length + ' × ' + value.length
  if (value === '') return '«»'
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return text.length > 120 ? text.slice(0, 119) + '…' : text
}

export function button(text, glyph, click, cls = '', tip = '') {
  const b = el('button', 'mk-button ' + cls, glyph && icon(glyph), text && span('', text))
  b.type = 'button'
  if (tip) b.title = tip
  if (!text && tip) b.setAttribute('aria-label', tip)
  if (click) b.addEventListener('click', click)
  return b
}

export const mini = (tip, glyph, onClick, cls = '') => button('', glyph, onClick, 'mk-mini ' + cls, tip)
export function active(b, on) {
  b.setAttribute('aria-pressed', !!on)
  return b
}

export function input(value = '', placeholder = '', type = 'text') {
  const node = el('input')
  node.type = type
  if (type === 'number') node.step = 'any'
  node.value = value ?? ''
  node.placeholder = placeholder
  node.autocomplete = 'off'
  return node
}

export function area(value = '', rows = 4) {
  const node = el('textarea', 'mk-code')
  node.rows = rows
  node.spellcheck = false
  node.value = value
  return node
}

export function select(options, current, keep = true) {
  const node = el('select')
  for (const opt of options) {
    const [value, label] = Array.isArray(opt) ? opt : [opt, opt]
    node.add(new Option(String(label), String(value)))
  }
  if (current != null) {
    node.value = current
    if (node.selectedIndex < 0 && keep) node.add(new Option('Нет · ' + current, current, false, true))
  }
  return node
}

export function labeled(text, control, help) {
  control.setAttribute('aria-label', text)
  const label = el('label', 'mk-field', span('', text), control, help && el('small', '', help))
  return label
}

export function toggle(text, checked) {
  const control = input('', '', 'checkbox')
  control.checked = !!checked
  const node = el('label', 'mk-toggle', control, text)
  return { node, control, get value() { return control.checked } }
}

const gameIcons = [
  ['route', 'Маршрут'], ['aim', 'Цель'], ['chest', 'Сундук'], ['star', 'Звезда'],
  ['compass', 'Компас'], ['crown', 'Корона'], ['book', 'Книга'], ['chat', 'Разговор'],
  ['group', 'Группа'], ['link', 'Связь'], ['eye', 'Глаз'], ['map', 'Карта'],
  ['time', 'Часы'], ['dice', 'Кубик'], ['plus', 'Плюс'], ['waves', 'Волны'],
  ['sword', 'Меч'], ['shield', 'Щит'], ['bow', 'Лук'], ['flask', 'Склянка'],
  ['fire', 'Огонь'], ['flag', 'Флаг'], ['coin', 'Монета'], ['bag', 'Мешок'],
  ['hammer', 'Молот'], ['leaf', 'Лист'], ['stairs', 'Ступени'],
]

export function iconPicker(current) {
  const field = select([['', 'Автоматически'], ...gameIcons], current || '')
  const sample = span('')
  field.onchange = () => sample.replaceChildren(icon(field.value || 'spark', 25))
  field.onchange()
  return { node: row(sample, labeled('Значок', field)), get value() { return field.value } }
}

export function portrait(source, id, label) {
  const info = get(source.campaign?.ui?.entities, id)
  const fallback = source.campaign?.scene?.participants?.includes?.(id) ? 'user' : 'cube'
  return picture(get(source.assets, info?.portrait), label, info?.icon || fallback)
}

export function picture(asset, label = '', fallback = 'user') {
  const frame = span('mk-portrait', icon(fallback, 32))
  if (asset && /^image\/(?:png|jpeg|webp|gif)$/.test(asset.mime) && typeof asset.data === 'string') {
    const img = el('img')
    img.alt = String(label)
    img.onerror = () => frame.replaceChildren(icon(fallback, 32))
    img.src = 'data:' + asset.mime + ';base64,' + asset.data
    frame.replaceChildren(img)
  }
  return frame
}

export function dialog(ctx, caption, body, submit, options = {}) {
  const modal = el('dialog', 'mk-dialog ' + (options.cls || ''))
  modal.setAttribute('aria-label', caption)
  const close = () => { if (modal.open) modal.close() }
  const header = heading(caption, mini('Закрыть', 'close', close))
  const alert = box('mk-alert')
  alert.setAttribute('role', 'alert')
  const accept = button(options.ok || 'Применить', options.danger ? 'trash' : 'check', null,
    options.danger ? 'mk-danger' : 'mk-primary', 'Ctrl + Enter')
  accept.type = 'submit'
  const form = el('form', 'mk-form', header, box('mk-modal-body', body), alert,
    box('mk-modal-foot', options.extra, spacer(), button(options.cancel || (submit ? 'Отмена' : 'Закрыть'), '', close), submit && accept))
  modal.append(form)
  ctx.root.append(modal)
  modal.addEventListener('close', () => modal.remove(), { once: true })
  // A past submit error no longer describes the form once its inputs change.
  form.addEventListener('input', () => { alert.textContent = '' }, true)
  form.onsubmit = async event => {
    event.preventDefault()
    if (!submit || accept.disabled) return
    accept.disabled = true
    try {
      if ((await submit()) !== false) close()
    } catch (error) {
      alert.textContent = error.message || String(error)
    } finally { accept.disabled = false }
  }
  modal.onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && submit) {
      event.preventDefault()
      form.requestSubmit()
    }
  }
  modal.showModal()
  const focus = options.focus || body.querySelector('input:not([type=checkbox]),textarea,select,button')
  focus?.focus({ preventScroll: true })
  return modal
}

export function confirmEdit(ctx, caption, content, ok, run) {
  return dialog(ctx, caption, typeof content === 'string' ? hint(content) : content, run, { ok, danger: true })
}

export function parsePosition(error) {
  const match = /(?:символ|position)\s+(\d+)/i.exec(error.message || '')
  return error.position ?? (match ? Number(match[1]) - (match[0].startsWith('символ') ? 1 : 0) : -1)
}

export function markError(field, error) {
  const pos = parsePosition(error)
  field.setAttribute('aria-invalid', 'true')
  field.focus()
  if (pos >= 0) field.setSelectionRange(Math.min(pos, Math.max(0, field.value.length - 1)), pos + 1)
}

export function jsonDialog(ctx, caption, value, apply, note, allowFile = false) {
  const code = area(pretty(value), 18)
  code.setAttribute('aria-label', 'Исходный JSON')
  const error = box('mk-alert')
  const file = input('', '', 'file')
  const parse = text => ctx.api.readJSON ? ctx.api.readJSON(text) : readJSON(text)
  let reading = false
  file.accept = '.json,.npscript,application/json'
  file.onchange = async () => {
    const source = file.files[0]
    if (!source) return
    reading = true
    file.disabled = true
    code.readOnly = true
    try {
      check(source.size <= 48 * 1024 * 1024, 'Файл превышает 48 МБ.')
      const bytes = await source.arrayBuffer()
      let text
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { throw new Error('Файл содержит некорректный UTF-8. Сохраните его в UTF-8 и повторите выбор.') }
      await parse(text)
      code.value = text
      error.textContent = ''
    } catch (e) {
      error.textContent = e.message
      file.value = ''
    } finally {
      reading = false
      file.disabled = false
      code.readOnly = false
    }
  }
  code.oninput = () => { error.textContent = ''; code.removeAttribute('aria-invalid') }
  const modal = dialog(ctx, caption, stack(note && hint(note), allowFile && labeled('Прочитать файл', file), error, code), async () => {
    check(!reading, 'Дождитесь загрузки файла.')
    check(!error.textContent, 'Выберите другой файл или исправьте текст вручную.')
    const text = code.value
    let next
    try { next = await parse(text) } catch (e) { markError(code, e); throw e }
    if (!modal.open) return false
    check(text === code.value && !reading, 'Текст изменился. Примените ещё раз.')
    return apply(next)
  }, { cls: 'mk-wide', focus: code })
  return modal
}

export function chooseImage(ctx, key, background = false) {
  const assets = ctx.source.assets
  const selectImage = select([['', background ? 'Без подложки' : 'Без изображения'], ...Object.entries(assets ?? {}).map(
    ([id, asset]) => [id, asset?.name || id])], key || '')
  if (background) selectImage.dataset.maker = 'map-background'
  const preview = box(background ? 'mk-backdrop' : '', picture(get(assets, key)))
  const error = box('mk-alert')
  let pending
  selectImage.onchange = () => preview.replaceChildren(picture(
    selectImage.value === pending?.id ? pending.file : get(assets, selectImage.value)))
  const add = button('Выбрать файл', 'image', async () => {
    add.disabled = true
    try {
      const file = await (background ? ctx.api.pickImage('background') : ctx.api.pickImage())
      if (!file) return
      check(/^image\/(?:png|jpeg|webp|gif)$/.test(file.mime), 'Поддерживаются PNG, JPEG, WebP и GIF.')
      if (pending) selectImage.remove(selectImage.length - 1)
      let n = 1
      while (own(assets, 'image' + n)) n++
      pending = { id: 'image' + n, file }
      selectImage.add(new Option(file.name, pending.id, false, true))
      preview.replaceChildren(picture(file))
      error.textContent = ''
    } catch (e) { error.textContent = e.message }
    finally { add.disabled = false }
  })
  return {
    node: stack(row(preview, labeled(background ? 'Подложка карты' : 'Изображение', selectImage), add), error),
    write(source, meta, field) {
      const id = selectImage.value
      if (id && id === pending?.id) (source.assets ??= {})[id] = pending.file
      if (id) meta[field] = id
      else delete meta[field]
    },
  }
}
