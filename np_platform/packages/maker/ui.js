import { assetOf, check, entityInfo, get, own, readJSON, visibleAssets } from './model.js'
import { formatSource } from './matrix-json.js'
import { hasImageData, previewURL } from './asset-registry.js'
import { gameIcons, gamePaths, lineIcon } from '../shared/game-symbols.js'

// All icons use local SVG paths. All author data goes through textContent/value.
const paths = {
  ...gamePaths,
  people: 'M4 20v-2a6 6 0 0 1 12 0v2ZM6 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M17 5a3 3 0 0 1 0 6m1 3q4 1 4 5h-3',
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
  minus: 'M4 12h16', close: 'M5 5l14 14m0-14L5 19',
  edit: 'M4 15 16 3l5 5L9 20l-7 2ZM13 6l5 5M4 15l5 5',
  code: 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  cube: 'M12 2 2 7v10l10 5 10-5V7ZM2 7l10 5 10-5M12 12v10M7 4.5l10 5',
  image: 'M2 4h20v16H2ZM2 17l6-6 5 5 4-4 5 5M13 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  user: 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21l1-5 5-3 2 4 2-4 5 3 1 5Z',
  select: 'M4 2l16 11-7 1-4 7Z',
  floor: 'M3 4h18v16H3ZM3 9h18M3 15h18M11 4v5m5 0v6m-8 0v5',
  wall: 'M2 4h20v16H2ZM2 9h20M2 15h20M7 4v5m10-5v5m-5 0v6m-5 0v5m10-5v5',
  place: 'M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM9 9a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  erase: 'M10 20H7l-5-5L14 3l7 7-10 10ZM7 10l7 7m-4 3h12',
  grid: 'M2 2h20v20H2ZM9 2v20M15 2v20M2 9h20M2 15h20',
  fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  trash: 'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  formula: 'M19 4q-5-4-7 3L9 18q-2 6-6 2M6 10h10m-1 5 6 6m0-6-6 6',
  spark: 'M13 2 4 14h7l-1 8 10-13h-8Z',
  settings: 'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8M7 4h4v4H7ZM14 10h4v4h-4ZM9 16h4v4H9Z',
  frame: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M3 12h.2M12 3h.2M21 12h.2M12 21h.2',
  move: 'M12 2v20M2 12h20M8 6l4-4 4 4M6 8l-4 4 4 4M18 8l4 4-4 4M8 18l4 4 4-4',
  paste: 'M8 5H4v16h16V5h-4M8 3h8v4H8ZM8 12h8m-8 4h6',
  duplicate: 'M8 8h13v13H8ZM4 16H3V3h13v1M11 14.5h7m-3.5-3.5v7',
  copy: 'M8 8h13v13H8ZM4 16H3V3h13v1',
  help: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M9 9a3 3 0 1 1 5 2l-2 2v1m0 3v.3',
}

export function icon(name, size = 18) {
  return lineIcon(get(paths, name) || paths.cube, size)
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

// Filter in place. Rebuilding editors on each keystroke discards pending
// values, the relationship order and the caret in a long field name.
export function fieldSearch(rows, more, state, scope) {
  if (rows.length < 7) return
  const filter = input(state?.fieldFilter?.scope === scope ? state?.fieldFilter?.query : '',
    'Найти поле или связь…', 'search')
  filter.setAttribute('aria-label', 'Поиск полей')
  filter.dataset.fieldSearch = ''
  const index = rows.map(node => {
    const key = node.dataset.field || node.dataset.initial || ''
    const label = node.dataset.fieldText ?? node.querySelector('.mk-item-text')?.textContent ?? ''
    return { node, text: (key + ' ' + label).toLowerCase(), extra: !!more?.contains(node) }
  })
  const note = hint('')
  note.setAttribute('role', 'status')
  let previousOpen
  filter.oninput = () => {
    const query = filter.value.trim().toLowerCase()
    const terms = query.split(/\s+/)
    let count = 0, optional = 0
    for (const { node, text, extra } of index) {
      node.hidden = !terms.every(term => text.includes(term))
      if (node.hidden) continue
      count++
      if (extra) optional++
    }
    note.textContent = !query ? '' : count ? 'Найдено · ' + count + ' из ' + rows.length : 'Нет совпадений'
    if (more) {
      if (query && previousOpen === undefined) previousOpen = more.open
      more.hidden = !!query && !optional
      if (query && optional) more.open = true
      if (!query && previousOpen !== undefined) { more.open = previousOpen; previousOpen = undefined }
    }
    if (state) state.fieldFilter = { scope, query: filter.value }
  }
  filter.onkeydown = event => {
    if (event.key === 'Enter') event.preventDefault()
    if (event.key !== 'Escape' || !filter.value) return
    event.preventDefault()
    filter.value = ''
    filter.oninput()
  }
  filter.oninput()
  return box('mk-field-search', filter, note)
}

export function revealField(node) {
  if (node.hidden) {
    const filter = node.closest('form')?.querySelector('[data-field-search]')
    if (filter) { filter.value = ''; filter.oninput() }
  }
  const group = node.closest('details')
  if (group) group.open = true
  node.scrollIntoView({ block: 'nearest' })
}

export function item(name, detail, glyph, click, selected = false) {
  const b = button('', '', click, 'mk-item')
  b.append(typeof glyph === 'string' ? icon(glyph, 21) : glyph,
    span('mk-item-text', el('strong', '', name), detail && el('small', '', detail)))
  b.dataset.npHint = String(name)
  return active(b, selected)
}

export function recordRow(name, detail, glyph, click, ...actions) {
  return box('mk-record', item(name, detail, glyph, click), actions)
}
export const empty = (glyph, name, note, ...actions) =>
  box('mk-empty', icon(glyph, 42), title(name), note && hint(note), row(...actions))
export const pretty = formatSource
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
  if (tip) b.dataset.npHint = tip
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

export function iconPicker(current) {
  const field = select([['', 'Автоматически'], ...gameIcons], current || '')
  const sample = span('')
  field.onchange = () => sample.replaceChildren(icon(field.value || 'spark', 25))
  field.onchange()
  return { node: row(sample, labeled('Значок', field)), get value() { return field.value } }
}

export function portrait(source, id, label) {
  const info = entityInfo(source, id)
  const fallback = source.campaign?.scene?.participants?.includes?.(id) ? 'user' : 'cube'
  return picture(assetOf(source, info?.portrait), label, info?.icon || fallback, true)
}

const waiting = new WeakMap()
let visible
function whenVisible(frame, load) {
  if (!globalThis.IntersectionObserver) return load()
  visible ??= new IntersectionObserver(rows => {
    for (const { target, isIntersecting } of rows) {
      if (!isIntersecting && target.isConnected) continue
      visible.unobserve(target)
      const render = waiting.get(target)
      waiting.delete(target)
      if (isIntersecting && target.isConnected) render?.()
    }
  })
  waiting.set(frame, load)
  visible.observe(frame)
}

export function picture(asset, label = '', fallback = 'user', lazy = false) {
  const frame = span('mk-portrait', icon(fallback, 32))
  if (!asset || asset.missing) return frame
  // Keep the slot in the list even below the fold. Nothing is decoded and
  // no data URL is constructed until this row actually enters the viewport.
  const img = el('img')
  img.decoding = 'async'
  img.alt = String(label)
  img.hidden = true
  frame.append(img)
  function load() {
    const url = previewURL(asset)
    if (!url) return img.remove()
    img.onerror = () => frame.replaceChildren(icon(fallback, 32))
    img.src = url
    img.hidden = false
    frame.replaceChildren(img)
  }
  if (lazy) whenVisible(frame, load)
  else load()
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
  modal.addEventListener('close', () => {
    modal.remove()
    if (!ctx.root.querySelector('dialog[open]')) ctx.draft?.registry?.collect(ctx.draft)
  }, { once: true })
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
  code.wrap = 'off'
  code.classList.add('mk-source-json')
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
      const parsed = await parse(text)
      check(!hasImageData(parsed), 'Файл с изображениями откройте через «Проект → Открыть проект».')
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
  const assets = visibleAssets(ctx.source)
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
      if (!file || !add.isConnected) return
      check(/^image\/(?:png|jpeg|webp|gif)$/.test(file.mime), 'Поддерживаются PNG, JPEG, WebP и GIF.')
      if (pending) selectImage.remove(selectImage.length - 1)
      let n = 1
      while (own(assets, 'image' + n)) n++
      pending = { id: 'image' + n, file }
      selectImage.add(new Option(file.name, pending.id, false, true))
      preview.replaceChildren(picture(file))
      error.textContent = ''
      if (background) await choice.onPick?.()
    } catch (e) { error.textContent = e.message }
    finally { add.disabled = false }
  })
  const choice = {
    control: selectImage,
    get id() { return selectImage.value },
    get asset() { return selectImage.value === pending?.id ? pending.file : get(assets, selectImage.value) },
    node: stack(row(preview, labeled(background ? 'Подложка карты' : 'Изображение', selectImage), add), error),
    write(source, meta, field) {
      const id = selectImage.value
      if (background && meta[field] !== id) delete meta.backgroundFit
      if (id && id === pending?.id) (source.assets ??= {})[id] = pending.file
      if (id) meta[field] = id
      else delete meta[field]
    },
  }
  return choice
}
