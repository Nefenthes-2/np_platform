// Shared by Maker, Runner and Web. The caller owns the project and any native
// file picker. In the browser the File stays local until the caller uses it.
function node(tag, className, ...children) {
  const element = document.createElement(tag)
  if (className) element.className = className
  element.append(...children)
  return element
}

const paths = {
  compass: 'M12 1v3m0 16v3M1 12h3m16 0h3M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM17 7l-3 7-7 3 3-7ZM10 10l4 4',
  open: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14M5 9h4m-4 4h3m7-4h4m-4 4h2',
  empty: 'M14 2H5v20h14V7Zm0 0v5h5m-7 4v6m-3-3h6',
  example: 'M3 4h4v16H3ZM7 6h4v14H7Zm6 0 4-1 4 14-4 1Zm-9 9h2m2-6h2m6 7 4-1',
  current: 'M4 20h4L21 7l-4-4L4 16ZM14 6l4 4M4 16l4 4m5 0h8',
  file: 'M3 19V5h7l3 3h7v3M3 19l3-8h16l-3 8Z',
  square: 'M3 3h18v18H3Zm0 9h18M12 3v18',
  hex: 'M12 2l9 5v10l-9 5-9-5V7Zm0 20V12l9-5M3 7l9 5',
  auto: 'M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3ZM9 3v15m6-12v15',
  close: 'M6 6l12 12M18 6 6 18',
}

function glyph(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}

function control(tag, key, props = {}) {
  const element = node(tag)
  element.dataset.blank = key
  return Object.assign(element, props)
}

function field(title, input) {
  return node('label', 'np-blank-field', node('span', '', title), input)
}

function option(value, label) {
  return Object.assign(node('option', '', label), { value })
}

function keys(event) {
  event.stopPropagation()
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS' ||
      event.repeat && ['Enter', ' ', 'Escape'].includes(event.key)) event.preventDefault()
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
  // Edge can otherwise move focus to browser chrome at the dialog boundary.
  const first = event.currentTarget.querySelector('[data-blank=close]')
  const last = event.currentTarget.querySelector('[data-blank=create]')
  if (event.target === (event.shiftKey ? first : last)) {
    event.preventDefault()
    const next = event.shiftKey ? last : first
    next.focus()
  }
}

export async function chooseBlank({ t = x => x, examples = [], current = false, web = false, language = 'ru' } = {}) {
  if (document.querySelector('dialog.np-blank')) return null
  const previous = document.activeElement
  const dialog = node('dialog', 'np-blank')
  dialog.id = 'np-blank'
  const title = node('h2', '', t('Пустая кампания'))
  title.id = 'np-blank-title'
  const intro = node('p', '', t('Выберите правила. Фигуры вы добавите сами.'))
  intro.id = 'np-blank-intro'
  dialog.setAttribute('aria-labelledby', title.id)
  dialog.setAttribute('aria-describedby', intro.id)
  const close = control('button', 'close', { type: 'button' })
  close.setAttribute('aria-label', t('Закрыть без изменений'))
  close.append(glyph('close'))
  const header = node('header', 'np-blank-head', glyph('compass'), node('div', '', title, intro), close)

  const choices = node('fieldset', 'np-blank-sources', node('legend', '', t('Источник правил')))
  const sources = new Map()
  function choice(id, label, description, extra, external = false) {
    const radio = control('input', 'source', { type: 'radio', name: 'source', value: id, checked: id === 'open' })
    const hint = node('small', '', description)
    hint.id = 'np-blank-' + id
    radio.setAttribute('aria-label', label)
    radio.setAttribute('aria-describedby', hint.id)
    radio.onchange = () => select(id)
    const row = node('label', 'np-blank-choice', glyph(id), node('span', '', node('strong', '', label), hint), radio)
    row.dataset.blankSource = id
    choices.append(row)
    sources.set(id, { radio, hint, extra, external, map: id !== 'empty', grid: external ? 'auto' : 'square' })
  }

  const name = control('input', 'name', { type: 'text', placeholder: t('Необязательно'), maxLength: 256, autocomplete: 'off' })
  const nameField = field(t('Название кампании'), name)
  const labels = control('select', 'language')
  labels.append(option('ru', 'Русский'), option('en', 'English'))
  const locale = language === 'en' ? 'en' : 'ru'
  labels.value = locale
  choice('open', t('Открытые правила'), '', field(t('Язык подписей'), labels))
  choice('empty', t('Без правил'), t('Все действия вы задаёте сами.'),
    node('p', 'np-blank-note', t('Готовых шаблонов нет. Для расстановки фигур можно включить карту.')))

  const example = control('select', 'example')
  if (examples.length) {
    for (const item of examples) example.append(option(item.key, item.name))
    choice('example', t('Из библиотеки'), t('Правила и шаблоны одной из игр.'), field(t('Игра из библиотеки'), example), true)
  }
  if (current) choice('current', t('Из открытого проекта'), t('Включая правки в редакторе.'),
    node('p', 'np-blank-note', t('Объекты открытого проекта станут шаблонами. Сцена и расстановка останутся в исходном проекте.')), true)

  let file, fileField
  if (web) {
    file = control('input', 'file', { type: 'file', accept: '.npprj,.json,.npscript' })
    const filename = node('span', '', t('Выбрать файл'))
    file.onchange = () => {
      filename.textContent = file.files[0]?.name || t('Выбрать файл')
      filename.dataset.npHint = filename.textContent
    }
    file.setAttribute('aria-label', t('Файл с правилами'))
    fileField = node('label', 'np-blank-field', t('Файл с правилами'),
      node('span', 'np-blank-file', glyph('file'), filename, file))
  } else {
    fileField = node('p', 'np-blank-note', t('На следующем шаге выберите проект или файл NP Script на компьютере.'))
  }
  choice('file', t('Из файла'), '.npprj, .json, .npscript', fileField, true)

  const details = node('div', 'np-blank-details')
  const map = control('input', 'map', { type: 'checkbox' })
  const dimensions = node('small', '')
  dimensions.setAttribute('aria-hidden', 'true')
  const toggle = node('label', 'np-blank-toggle', map, t('Создать карту'), dimensions)
  const grid = control('select', 'grid')
  const shape = node('span', 'np-blank-shape')
  const width = control('input', 'width', { type: 'number', required: true, min: 2, max: 128, step: 1, value: 24 })
  const height = control('input', 'height', { type: 'number', required: true, min: 2, max: 96, step: 1, value: 16 })
  const size = node('div', 'np-blank-size',
    field(t('Ширина · 2–128'), width), field(t('Высота · 2–96'), height))
  const board = node('div', 'np-blank-board', field(t('Сетка'), node('span', 'np-blank-grid', shape, grid)), size)
  board.id = 'np-blank-board'
  map.setAttribute('aria-controls', board.id)
  const error = node('p', 'np-blank-error')
  error.id = 'np-blank-error'
  error.setAttribute('role', 'alert')
  const options = node('div', 'np-blank-options', nameField, details, toggle, board, error)
  const cancel = control('button', 'cancel', { type: 'button', textContent: t('Отмена') })
  const create = control('button', 'create', { type: 'submit' })
  const footer = node('footer', 'np-blank-actions', cancel, create)
  const form = node('form', '', header, node('div', 'np-blank-body', choices, options), footer)
  form.noValidate = true
  dialog.append(form)
  let source, result = null

  function clearError() {
    error.textContent = ''
    for (const input of dialog.querySelectorAll('[aria-invalid]')) {
      input.removeAttribute('aria-invalid')
      input.removeAttribute('aria-describedby')
    }
  }
  function invalid(input, message) {
    const section = input === name ? nameField : input === file ? details : board
    section.after(error)
    error.textContent = message
    input.setAttribute('aria-invalid', 'true')
    input.setAttribute('aria-describedby', error.id)
    input.focus()
    error.scrollIntoView({ block: 'nearest' })
    input.scrollIntoView({ block: 'nearest' })
  }
  function showSize() {
    dimensions.textContent = map.checked && width.validity.valid && height.validity.valid
      ? width.valueAsNumber + ' × ' + height.valueAsNumber : ''
  }
  function refreshBoard() {
    board.hidden = !map.checked
    showSize()
    shape.replaceChildren(glyph(grid.value))
    if (source === 'open') sources.get(source).hint.textContent = map.checked
      ? t('Четыре шаблона, шаг и атака.') : t('Четыре шаблона и атака без карты.')
  }
  function select(id) {
    clearError()
    if (source) Object.assign(sources.get(source), { map: map.checked, grid: grid.value })
    source = id
    const next = sources.get(id)
    details.replaceChildren(next.extra)
    grid.replaceChildren(option('square', t('Квадраты')), option('hex', t('Гексы')))
    if (next.external) grid.prepend(option('auto', t('Как в правилах')))
    grid.value = next.grid
    map.checked = next.map
    create.textContent = id === 'file' && !web ? t('Выбрать файл…') : t('Создать')
    refreshBoard()
  }

  form.oninput = clearError
  width.oninput = height.oninput = showSize
  map.onchange = grid.onchange = refreshBoard
  form.onsubmit = event => {
    event.preventDefault()
    if (!dialog.open) return
    clearError()
    const title = name.value.trim()
    if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(title))
      return invalid(name, t('Введите название в одну строку без управляющих символов.'))
    if (source === 'file' && web && !/\.(npprj|json|npscript)$/i.test(file.files[0]?.name ?? ''))
      return invalid(file, t('Выберите файл .npprj, .json или .npscript.'))
    if (map.checked && !width.validity.valid) return invalid(width, t('Укажите целую ширину от 2 до 128.'))
    if (map.checked && !height.validity.valid) return invalid(height, t('Укажите целую высоту от 2 до 96.'))
    result = {
      source, ...(source === 'example' && { key: example.value }), ...(title && { name: title }),
      map: map.checked, grid: !map.checked && sources.get(source).external ? 'auto' : grid.value,
      width: width.validity.valid ? width.valueAsNumber : 24,
      height: height.validity.valid ? height.valueAsNumber : 16,
      language: source === 'open' ? labels.value : locale,
      ...(source === 'file' && web && { file: file.files[0] }),
    }
    dialog.close()
  }
  close.onclick = cancel.onclick = () => dialog.close()
  dialog.onkeydown = keys
  dialog.onkeyup = event => event.stopPropagation()
  select('open')
  sources.get('open').radio.autofocus = true
  document.body.append(dialog)
  try {
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }))
    dialog.showModal()
    await closed
    return result
  } finally {
    dialog.remove()
    if (document.activeElement === document.body && previous?.isConnected) previous.focus({ preventScroll: true })
  }
}
