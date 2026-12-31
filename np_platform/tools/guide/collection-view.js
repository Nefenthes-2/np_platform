// The index and reader share one immutable catalogue. No fetch(), file server,
// dynamic imports, remote fonts or HTML copied from the original documents.
const $ = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const data = JSON.parse($('#data').textContent)
const index = new Map(), topics = new Map(data.menu.map(g => [g.id, g]))
const svgNS = 'http://www.w3.org/2000/svg'

function el(tag, cls, text) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text != null) node.textContent = text
  return node
}
function control(label, click, cls = '') {
  const node = el('button', cls, label)
  node.type = 'button'
  node.onclick = click
  return node
}
function anchor(id, text, cls = '') {
  const node = el('a', cls, text)
  node.href = '#' + id
  return node
}
function vector(tag, attrs) {
  const node = document.createElementNS(svgNS, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  return node
}
function icon(name) {
  const svg = vector('svg', { class: 'icon', 'aria-hidden': 'true' })
  svg.append(vector('use', { href: '#i-' + name }))
  return svg
}
function homeLink() { return anchor('home', '← К оглавлению') }
const pad = n => String(n).padStart(2, '0')
const normalize = text => text.toLowerCase().replaceAll('ё', 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim()
const roleNames = { player: 'Игрок', host: 'Ведущий', author: 'Автор' }
const statusNames = { '': 'Все шаги', open: 'Без отметки', ok: 'Работает', bug: 'Есть проблема', later: 'Позже', note: 'С заметкой' }
const label = c => c.demo || c.role || ''
const versions = c => [...new Set(c.steps.map(s => s.version))].join(' · ')
const chapterID = c => c.steps[0].id
const pictureURL = item => 'images/' + item.image

for (const chapter of data.chapters) {
  const group = topics.get(chapter.topic)
  group.chapters ??= []
  group.chapters.push(chapter)
  chapter.search = normalize([chapter.title, label(chapter), chapter.role,
    ...chapter.roles.map(r => roleNames[r]), group.label, chapter.intro, chapter.start].join(' '))
  for (const [i, item] of chapter.steps.entries()) {
    const title = normalize(item.title + ' ' + item.id)
    const body = normalize([item.context, ...item.actions, item.expect, item.note, item.edge,
      item.code, item.version, ...(item.files ?? []).map(f => data.files[f])].join(' '))
    index.set(item.id, { item, i, chapter, title, body })
  }
}
for (const item of data.checks) {
  index.set('check/' + item.id, { item })
  for (const id of item.links) {
    const row = index.get(id)
    if (row) {
      (row.relatedChecks ??= []).push(item.id)
      row.body += ' ' + normalize(item.id + ' ' + item.title)
    }
  }
}
const journal = notebook(index, data.version)
const lessons = data.chapters.filter(c => !c.buttons)
const appendix = data.chapters.filter(c => c.buttons)
const query = $('#query')
let current, listState, lastStep, focusSearch = false, hideArrows = false
try { lastStep = localStorage.getItem('np.guide.last') } catch {}
$('#edition').textContent = data.version

function setTitle(title) {
  document.title = title + ' · NP ' + data.version
}
function activePage(id) {
  for (const page of all('main')) page.hidden = page.id !== id
}
function part(id, title, count, active) {
  const a = anchor(id, title)
  if (count) a.append(el('small', '', count))
  if (active) a.setAttribute('aria-current', 'page')
  return a
}
function address(state) {
  const id = state.topic ? 'group/' + state.topic : state.buttons ? 'buttons' : 'home'
  const params = new URLSearchParams()
  if (state.q) params.set('q', state.q)
  if (state.role) params.set('role', state.role)
  if (state.score) params.set('score', state.score)
  return id + (params.size ? '?' + params : '')
}
function displayCatalogue(state) {
  listState = state
  const { topic, buttons, role, q } = state
  const chapters = buttons ? appendix : lessons
  const group = topics.get(topic)
  const title = group?.label || (buttons ? 'Проверки интерфейса' : 'С чего начать')
  setTitle(title)
  activePage('library')
  $('#heading').textContent = title
  $('#eyebrow').textContent = buttons ? 'Архив · интерфейс 0.4' : 'NP Runner  /  NP Maker'
  if (query.value !== q) query.value = q
  query.placeholder = buttons ? 'Кнопка, окно или действие' : 'Найти урок, действие или игру'
  const menu = $('#topics'), other = $('#other'), filter = el('select')
  filter.setAttribute('aria-label', 'Раздел оглавления')
  menu.replaceChildren()
  other.replaceChildren()
  function route(id, name, n, selected, root = menu) {
    root.append(part(id, name, n, selected))
    filter.add(new Option(name, id, false, selected))
  }
  route(address({ ...state, topic: '' }), buttons ? 'Все проверки' : 'Все уроки', chapters.length, !group)
  for (const g of data.menu.filter(g => g.buttons === buttons))
    route(address({ ...state, topic: g.id }), g.label, g.chapters.length, g === group)
  if (buttons) route('home', 'К основным урокам', 0, false, other)
  else {
    if (Object.keys(data.files).length) route('files', 'Учебные файлы', Object.keys(data.files).length, false, other)
    if (data.checks.length) route('checks', 'Указатель проверок', data.checks.length, false, other)
    if (appendix.length) route('buttons', 'Архив кнопок', appendix.reduce((n, c) => n + c.steps.length, 0), false, other)
  }
  $('#filters').replaceChildren(filter)
  filter.onchange = () => { location.hash = filter.value }
  const choices = $('#choices')
  choices.replaceChildren()
  for (const [value, name] of Object.entries({ '': 'Все роли', ...roleNames })) {
    const button = control(name, () => { location.hash = address({ ...state, role: value }) })
    button.setAttribute('aria-pressed', role === value)
    choices.append(button)
  }
  if (state.score || journal.entries.size || buttons) {
    const score = el('select')
    score.setAttribute('aria-label', 'Отметка к шагу')
    for (const [key, name] of Object.entries(statusNames)) score.add(new Option(name, key, false, state.score === key))
    score.onchange = () => { location.hash = address({ ...state, score: score.value }) }
    choices.append(score)
  }
  const previous = index.get(lastStep)
  if (previous?.chapter && !!previous.chapter.buttons === buttons) {
    const resume = anchor(lastStep, 'Продолжить →')
    resume.title = previous.item.title
    choices.append(resume)
  }
  const scope = (group?.chapters || chapters).filter(c => !role || c.roles.includes(role))
  const cards = $('#cards')
  cards.replaceChildren()
  if (q.trim() || state.score) return showHits(cards, scope, q)
  const n = scope.reduce((n, c) => n + c.steps.length, 0)
  $('#summary').textContent = group ? group.hint + ' Шагов · ' + n
    : buttons ? 'Сценарии проверки старых окон. Это отдельный архив. Проверок · ' + n
    : 'Глав · ' + scope.length + '     ·     Шагов · ' + n + '     ·     Откройте любой урок и следуйте стрелкам на снимке.'
  if (buttons) cards.append(el('p', 'notice', 'Для проверки берите копию кампании. Действия в старой версии могут отличаться от вашего экрана.'))
  if (!scope.length) return emptyResults(cards)
  const top = !group && !buttons && !role
  const highlights = ['bridge', 'studio-copy', '08a-host'].map(key => scope.find(c => c.key === key)).filter(Boolean)
  const featured = top ? highlights : []
  if (featured.length) {
    const row = el('div', 'featured')
    for (const c of featured) row.append(feature(c))
    cards.append(row)
  }
  for (const g of data.menu) {
    const subset = g.chapters.filter(c => scope.includes(c))
    if (!subset.length) continue
    const section = el('section'), rows = el('div', 'lines')
    const heading = el('div', 'group-title')
    if (!group) {
      heading.append(el('h2', '', g.label), el('small', '', subset.length))
      if (subset.length > 3) heading.append(anchor(address({ ...state, topic: g.id }), 'Все →'))
      section.append(heading)
    }
    for (const c of subset) rows.append(chapterLine(c, g.chapters.indexOf(c) + 1))
    section.append(rows)
    cards.append(section)
  }
}

function feature(chapter) {
  const link = anchor(chapterID(chapter), '', 'feature')
  const art = el('div', 'art')
  const sample = chapter.steps.find(s => ['lesson/bridge/2', 'studio-test', '09-room'].includes(s.id)) || chapter.steps[0]
  if (sample.image) {
    const img = el('img')
    img.alt = ''
    img.src = pictureURL(sample)
    art.append(img)
  }
  const arrow = el('span', 'arrow')
  arrow.append(icon('right'))
  const sub = el('span', 'sub')
  const roles = { bridge: 'Игрок · Мост в тумане', 'studio-copy': 'Автор · NP Maker', '08a-host': 'Ведущий · Комната' }
  const names = { bridge: 'Сыграть первую партию', 'studio-copy': 'Проверить свою игру', '08a-host': 'Передать роль ведущего' }
  sub.append(el('span', 'tag', roles[chapter.key]), el('h3', '', names[chapter.key]),
    el('small', '', 'Шагов · ' + chapter.steps.length + '   /   ' + versions(chapter)))
  art.append(arrow)
  link.append(art, sub)
  return link
}
function chapterLine(c, n) {
  const done = c.steps.filter(s => journal.entries.get(s.id)?.status === 'ok').length
  const link = anchor(chapterID(c), '', 'lesson')
  const text = el('span')
  text.append(el('b', '', c.title), el('small', '', [label(c), versions(c), (done ? done + ' / ' : 'Шагов · ') + c.steps.length].join('  ·  ')))
  link.append(el('span', done === c.steps.length ? 'index done' : 'index', done === c.steps.length ? '✓' : pad(n)), text, icon('right'))
  return link
}
function emptyResults(node) {
  const box = el('div', 'empty')
  box.append(el('h2', '', 'Ничего не найдено'), el('p', '', 'Попробуйте другое слово или снимите фильтры.'),
    anchor(listState.buttons ? 'buttons' : 'home', 'Сбросить фильтры'))
  node.append(box)
}

function matchesStatus(score, mark) {
  if (!score) return true
  if (score === 'note') return !!mark?.text.trim()
  if (score === 'open') return !mark?.status
  return score === mark?.status
}
function showHits(node, scope, text) {
  const tokens = normalize(text).split(' ').filter(Boolean)
  const check = !listState.buttons && !listState.score && data.checks.find(c => normalize(c.id) === tokens.join(''))
  if (check && check.links.some(id => scope.includes(index.get(id).chapter)))
    node.append(anchor('check/' + check.id, check.id + ' · ' + check.title + ' →', 'lesson'))
  const hits = []
  for (const { item, chapter, body, title, i } of index.values()) {
    if (!chapter || !scope.includes(chapter)) continue
    const mark = journal.entries.get(item.id)
    if (!matchesStatus(listState.score, mark)) continue
    const shared = chapter.search
    if (!tokens.every(t => title.includes(t) || body.includes(t) || shared.includes(t))) continue
    const weight = tokens.reduce((sum, t) => sum + (title.includes(t) ? 5 : body.includes(t) ? 2 : 1), 0)
    hits.push({ item, chapter, weight, i, mark })
  }
  hits.sort((a, b) => b.weight - a.weight)
  $('#summary').textContent = 'Найдено шагов · ' + hits.length
  if (!hits.length) return emptyResults(node)
  const rows = el('div', 'search-list')
  let shown = 0
  const showMore = control('', () => add(true))
  function add(next) {
    const first = shown
    for (const { item, chapter, i, mark } of hits.slice(shown, shown + 35)) {
      const row = anchor(item.id, '', 'lesson'), content = el('span')
      const detail = [...item.actions, item.expect, item.note, item.edge].find(t => t && tokens.some(k => normalize(t).includes(k)))
      content.append(el('span', '', [chapter.title, label(chapter), item.version, mark?.status && statusNames[mark.status]].filter(Boolean).join('  ·  ')),
        el('b', '', item.title), el('small', '', detail || item.context || item.actions[0]))
      row.append(el('span', 'index', pad(i + 1)), content, icon('right'))
      rows.append(row)
      shown++
    }
    showMore.hidden = shown === hits.length
    showMore.textContent = 'Показать ещё · осталось ' + (hits.length - shown)
    if (next) rows.children[first]?.focus()
  }
  add()
  node.append(rows, showMore)
}


const zoom = $('#zoom'), stage = $('#stage')
function draw(selector, item, onPin) {
  const box = $(selector), img = box.querySelector('img'), svg = box.querySelector('svg')
  box.style.setProperty('--ratio', item.w + '/' + item.h)
  box.style.setProperty('--actual', item.w + 'px')
  img.src = pictureURL(item)
  img.alt = 'Снимок NP ' + (item.photoVersion || item.version) + ' · ' + item.title
  svg.setAttribute('viewBox', '0 0 ' + item.w + ' ' + item.h)
  svg.replaceChildren()
  item.marks.forEach(([left, top, width, height, x, y, r, tx, ty, x1, y1, x2, y2, x3, y3], i) => {
    const gold = '#ffdb69'
    const g = vector('g', { class: 'target', 'data-marker': i + 1 })
    const text = vector('text', { x, y, 'font-size': r * 1.16, 'font-weight': 800, fill: '#102623',
      'text-anchor': 'middle', 'dominant-baseline': 'central' })
    text.textContent = i + 1
    g.append(vector('rect', { x: left, y: top, width, height, fill: 'transparent', stroke: gold, 'stroke-width': 3, rx: 5 }),
      vector('path', { d: 'M' + x + ' ' + y + ' L' + tx + ' ' + ty, stroke: gold, 'stroke-width': 6 }),
      vector('polygon', { points: [x1, y1, x2, y2, x3, y3].join(' '), fill: gold }),
      vector('circle', { cx: x, cy: y, r, fill: gold, stroke: '#283e39', 'stroke-width': 2 }), text)
    if (onPin) g.onclick = e => { e.stopPropagation(); onPin(i) }
    svg.append(g)
  })
}
function fit() {
  if (!zoom.open) return
  const { w, h } = current.item
  stage.style.setProperty('--fit', Math.floor(Math.min(stage.clientWidth, stage.clientHeight * w / h)) + 'px')
}
function scale(large, x = .5, y = .5) {
  stage.classList.toggle('zoom', large)
  $('#scale').textContent = large ? 'Вписать' : 'Крупнее'
  fit()
  stage.scrollLeft = stage.scrollWidth * x - stage.clientWidth / 2
  stage.scrollTop = stage.scrollHeight * y - stage.clientHeight / 2
}
function openPhoto(pin) {
  const { item } = current
  draw('#enlarge', item)
  $('#picture-title').textContent = item.title
  zoom.showModal()
  if (pin == null) return scale(false)
  const [x, y, w, h] = item.marks[pin]
  scale(true, (x + w / 2) / item.w, (y + h / 2) / item.h)
}
function updateArrows() {
  document.body.classList.toggle('off', hideArrows)
  for (const b of all('[data-show]')) {
    b.textContent = hideArrows ? 'Показать стрелки' : 'Убрать стрелки'
    b.setAttribute('aria-pressed', !hideArrows)
  }
}
$('#picture').onclick = $('#expand').onclick = () => openPhoto()
$('#scale').onclick = () => scale(!stage.classList.contains('zoom'))
$('#enlarge').onclick = e => {
  const { left, top, width, height } = $('#enlarge').getBoundingClientRect()
  if (!e.detail) return scale(!stage.classList.contains('zoom'))
  scale(!stage.classList.contains('zoom'), (e.clientX - left) / width, (e.clientY - top) / height)
}
$('#close').onclick = () => zoom.close()
for (const b of all('[data-show]')) b.onclick = () => { hideArrows = !hideArrows; updateArrows() }
window.addEventListener('resize', fit)
updateArrows()

function photo(item) {
  $('#no-frame').hidden = !!item.image
  $('#picture').hidden = $('#tools').hidden = !item.image
  const v = item.photoVersion || item.version
  const prefix = item.image ? (item.photoVersion || v === data.version ? 'Кадр NP ' : 'Архив NP ') : 'Текст NP '
  $('#vintage').textContent = prefix + v
  $('#difference').textContent = [item.caption, data.changes[item.change]].filter(Boolean).join(' ') ||
    'Нажмите на снимок для увеличения. Цифры указывают порядок действий.'
  if (!item.image) return
  draw('#picture', item, openPhoto)
  const pins = $('#pins')
  pins.replaceChildren(el('small', '', 'Приблизить'))
  item.marks.forEach((_, i) => {
    const pin = control(i + 1, () => openPhoto(i))
    pin.setAttribute('aria-label', 'Приблизить область ' + (i + 1))
    pins.append(pin)
  })
}

function chooseStep({ chapter, i }) {
  const chapters = chapter.buttons ? appendix : lessons
  const selector = $('#mobile')
  const collection = chapter.buttons ? 'buttons' : 'lessons'
  if (selector.dataset.collection !== collection) {
    selector.dataset.collection = collection
    selector.replaceChildren()
    for (const group of data.menu.filter(g => !!chapter.buttons === g.buttons)) {
      const opt = el('optgroup')
      opt.label = group.label
      for (const c of group.chapters) opt.append(new Option(c.title, chapterID(c)))
      selector.append(opt)
    }
  }
  selector.value = chapterID(chapter)
  const list = $('#list')
  list.replaceChildren(...chapter.steps.map((item, k) => new Option(pad(k + 1) + '  ' + item.title, item.id)))
  list.selectedIndex = i
  $('#counter').textContent = (i + 1) + ' / ' + chapter.steps.length
  $('#progress').style.width = (i + 1) / chapter.steps.length * 100 + '%'
  const n = chapters.indexOf(chapter)
  const prev = chapter.steps[i - 1] || chapters[n - 1]?.steps.at(-1)
  const next = chapter.steps[i + 1] || chapters[n + 1]?.steps[0]
  for (const [direction, step, text] of [
    ['prev', prev, i ? '← Назад' : '← К главе'],
    ['next', next, i + 1 < chapter.steps.length ? 'Дальше →' : 'Другая глава →'],
  ]) {
    for (const b of all('[data-' + direction + ']')) {
      const id = step?.id || (chapter.buttons ? 'buttons' : 'home')
      b.textContent = step ? text : 'Оглавление'
      b.title = step?.title || 'К оглавлению'
      b.onclick = () => { location.hash = id }
    }
  }
}

let downloads
const objectURLs = new Map()
function lessonFile(key) {
  if (!objectURLs.has(key)) {
    downloads ??= JSON.parse($('#downloads').textContent)
    const bytes = Uint8Array.from(atob(downloads[key]), ch => ch.charCodeAt(0))
    const type = data.files[key].endsWith('.mp3') ? 'audio/mpeg' : 'application/octet-stream'
    objectURLs.set(key, URL.createObjectURL(new Blob([bytes], { type })))
  }
  return objectURLs.get(key)
}
function downloadFile(key) {
  const name = data.files[key]
  const link = el('a', 'row', name)
  link.href = lessonFile(key)
  link.download = name
  link.prepend(icon('export'))
  return link
}
function listen(key) {
  const audio = el('audio')
  audio.controls = true
  audio.preload = 'none'
  audio.src = lessonFile(key)
  audio.setAttribute('aria-label', data.files[key])
  return audio
}
function extras(item) {
  const holder = $('#extras')
  holder.replaceChildren()
  if (item.code) {
    const pre = el('pre', '', item.code)
    const copy = control('Копировать', async () => {
      try {
        await navigator.clipboard.writeText(item.code)
        copy.textContent = 'Скопировано'
      } catch {
        const range = document.createRange(), selection = getSelection()
        range.selectNodeContents(pre)
        selection.removeAllRanges()
        selection.addRange(range)
        copy.textContent = 'Текст выделен · Ctrl+C'
      }
    })
    holder.append(pre, copy)
  }
  for (const key of item.files || []) holder.append(downloadFile(key))
  if (item.audio) holder.append(listen(item.audio))
}
function links({ item, chapter, relatedChecks }) {
  const holder = $('#links')
  const group = topics.get(chapter.topic)
  const related = chapter.related && index.get(chapter.related)
  holder.replaceChildren()
  function row(prefix, ...content) {
    const p = el('div', 'row wrap-row')
    p.append(el('small', '', prefix), ...content)
    holder.append(p)
  }
  if ((listState?.score || listState?.q) && !!chapter.buttons === listState.buttons)
    row('Поиск', anchor(address(listState), 'Назад к результатам'))
  if (item.jump) row('В уроке', anchor(...item.jump))
  row(chapter.buttons ? 'Архив' : 'Раздел', anchor('group/' + group.id, group.label))
  const newer = item.id.startsWith('travel/') && index.get(item.id.slice(7))
  if (newer?.chapter) row('Более новый кадр', anchor(newer.item.id, newer.item.title))
  else if (related) row('См. также', anchor(chapter.related, related.chapter.title))
  if (relatedChecks?.length) row('Проверки', ...relatedChecks.map(key => anchor('check/' + key, key)))
}
function renderStep(row, previous = false) {
  const { i, chapter } = row
  const item = previous ? { ...row.item, ...row.item.archive, photoVersion: null, change: undefined,
    caption: 'Изначальная инструкция из старого выпуска. Вернитесь к обновлённому шагу, чтобы продолжить.' } : row.item
  current = { ...row, item }
  const compare = $('#compare')
  compare.hidden = !item.archive
  compare.textContent = previous ? 'К обновлённой инструкции' : 'Как было в NP ' + item.version
  compare.setAttribute('aria-pressed', previous)
  compare.onclick = () => renderStep(row, !previous)
  try { localStorage.setItem('np.guide.last', item.id) } catch {}
  lastStep = item.id
  setTitle(item.title)
  activePage('reader')
  chooseStep(row)
  photo(item)
  links(row)
  const client = { windows: 'Windows', web: 'Браузер' }[chapter.client]
  $('#role').textContent = [...new Set([item.role || chapter.role, chapter.demo, client, chapter.time].filter(Boolean))].join(' · ')
  $('#title').textContent = item.title
  $('#title').setAttribute('aria-live', 'polite')
  const context = [item.context, chapter.intro, chapter.start].filter(Boolean).join(' ')
  $('#setup').hidden = !context
  $('#setup').open = !!context && (!i || !!item.context)
  $('#start').textContent = context
  const actions = $('#actions')
  actions.replaceChildren()
  const paired = item.actions.length === item.marks?.length
  for (const [n, text] of item.actions.entries()) {
    const li = el('li')
    if (paired) {
      const number = control(n + 1, () => openPhoto(n), 'num')
      number.setAttribute('aria-label', 'Показать действие ' + (n + 1))
      li.append(number)
    }
    li.append(el('span', '', text))
    actions.append(li)
  }
  extras(item)
  $('#expect').textContent = item.expect
  $('#note').hidden = !item.note
  $('#note').textContent = item.note || ''
  $('#edge').hidden = !item.edge
  $('#edge').open = false
  $('#edge-text').textContent = item.edge || ''
  $('#feedback').replaceChildren(journal.panel(item.id))
}


function showFiles(area) {
  const hints = {
    modifier: 'Проба связи · поправка к проверке',
    printedGrid: 'Переправа · подгонка сетки по рисунку',
    rada: 'Рада · копия с новой дальностью',
    mist: 'Слой тумана · два слоя и триггер',
    decks: 'Две палубы маяка · граф карт',
    doors: 'Две двери · маршрут на выбор',
    traveller: 'Лея · готовый персонаж', torches: 'Факелы · образец предмета',
    shore: 'Припас на берегу · пакет для открытых правил', coast: 'Берег · карта 24 × 16',
    observatory: 'Обсерватория · игра без карты',
    source: 'Обсерватория · исходные правила',
    signal: 'Сигнал · проект для озвучивания',
    every: 'Повторяющийся сигнал',
    bundle: 'Набор звуков для «Сигнала»',
    bank: 'Фон берега', camp: 'Фон лагеря', chime: 'Короткий сигнал',
    badSound: 'Повреждённый архив для проверки отказа',
  }
  area.append(el('h1', '', 'Учебные файлы'), el('p', 'muted',
    'Нажмите на имя файла для скачивания. Карты, проекты и звуки доступны без сети. Сохраните изменения в отдельной копии.'))
  const files = el('div', 'files')
  for (const [key, name] of Object.entries(data.files)) {
    const card = el('section', 'sheet')
    card.append(el('h3', '', hints[key] || name), downloadFile(key))
    if (name.endsWith('.mp3')) card.append(listen(key))
    const row = [...index.values()].find(({ item }) => item.files?.includes(key))
    if (row) card.append(anchor(row.item.id, row.item.title + ' →'))
    files.append(card)
  }
  area.append(files)
}

function showChecks(area) {
  area.append(el('h1', '', 'Указатель проверок'),
    el('p', 'muted', 'Проверки из руководства 0.4 со ссылками на шаги и ожидаемым результатом.'))
  const sections = new Map()
  for (const check of data.checks) {
    if (!sections.has(check.group)) {
      const holder = el('div', 'lines')
      sections.set(check.group, holder)
      area.append(el('h2', '', check.group), holder)
    }
    const link = anchor('check/' + check.id, '', 'lesson')
    link.append(el('span', 'index', check.id), el('span', '', check.title), icon('right'))
    sections.get(check.group).append(link)
  }
}

function showCheck(area, check) {
  area.append(el('span', 'muted', '   /   '), anchor('checks', 'Указатель проверок'), el('p', 'tag', check.group),
    el('h1', '', check.id + ' · ' + check.title), el('p', '', check.actions),
    el('p', 'result', check.expect), el('h2', '', 'Где проверить'))
  const steps = el('div', 'lines')
  for (const id of check.links) {
    const { chapter, i, item } = index.get(id)
    const a = anchor(id, '', 'lesson')
    const body = el('span')
    body.append(el('small', '', chapter.title), el('b', '', item.title))
    a.append(el('span', 'index', pad(i + 1)), body, icon('right'))
    steps.append(a)
  }
  area.append(steps, journal.panel('check/' + check.id))
}

function route() {
  if (zoom.open) zoom.close()
  for (const player of all('audio')) player.pause()
  current = null
  $('#feedback').replaceChildren()
  const area = $('#appendix')
  area.replaceChildren()
  const [raw, queryString] = location.hash.slice(1).split('?')
  const id = Object.hasOwn(data.aliases, raw) ? data.aliases[raw] : raw || 'home'
  const row = index.get(id)
  const topic = id.startsWith('group/') && topics.get(id.slice(6))
  if (row?.chapter) {
    renderStep(row)
  } else if (topic || id === 'buttons' || id === 'home') {
    const params = new URLSearchParams(queryString)
    const role = params.get('role'), score = params.get('score')
    displayCatalogue({ topic: topic?.id || '', buttons: topic?.buttons ?? (id === 'buttons'),
      role: Object.hasOwn(roleNames, role) ? role : '', score: Object.hasOwn(statusNames, score) ? score : '', q: (params.get('q') || '').slice(0, 160) })
  } else {
    activePage('appendix')
    area.append(homeLink())
    if (id === 'notes') journal.render(area)
    else if (id === 'files') showFiles(area)
    else if (id === 'checks') showChecks(area)
    else if (row) showCheck(area, row.item)
    else area.append(el('h1', '', 'Такого шага нет в этой подборке'),
      el('p', 'muted', 'Нажмите «Поиск» и введите название действия или кампании.'))
    setTitle(area.querySelector('h1').textContent)
  }
  window.scrollTo(0, 0)
  if (focusSearch) { query.focus(); query.select() }
  focusSearch = false
}
function search() {
  if (!$('#library').hidden) {
    query.focus()
    query.select()
  } else {
    focusSearch = true
    location.hash = current?.chapter.buttons ? 'buttons' : 'home'
  }
}
$('#find').onclick = search
query.oninput = () => {
  const state = { ...listState, q: query.value }
  history.replaceState(null, '', '#' + address(state))
  displayCatalogue(state)
}
query.onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing && query.value) $('#cards .search-list a')?.click()
}
for (const select of all('#mobile, #list')) select.onchange = () => { location.hash = select.value }
document.addEventListener('keydown', e => {
  if (zoom.open) {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && ['+', '=', '-', '0'].includes(e.key)) {
      e.preventDefault()
      scale(e.key === '+' || e.key === '=')
    }
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); search(); return }
  if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing ||
      e.target.matches('input, textarea, select, audio, [contenteditable]')) return
  if (e.key === '/') { e.preventDefault(); search() }
  if (!current) return
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    $(e.key === 'ArrowLeft' ? '[data-prev]' : '[data-next]').click()
  }
  if (e.key === 'Escape') location.hash = current.chapter.buttons ? 'buttons' : 'home'
})
window.addEventListener('hashchange', route)
route()
