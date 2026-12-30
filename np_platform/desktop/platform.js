import { readLanguage, languagePack, setLanguage, t } from '../packages/runner/locale.js'
import { mountPreferences } from '../packages/runner/ui/preferences.js'
import { mountQuestion } from './question.js'
import { installHints } from './hints.js'
import { freeEscape } from './escape.js'
import { lineIcon } from './launch-icons.js'
import { library } from './catalog.js'

installHints()
const api = window.npMenu
const get = id => document.getElementById(id)
const node = (tag, cls, ...children) => {
  const part = document.createElement(tag)
  if (cls) part.className = cls
  part.append(...children)
  return part
}
const icon = lineIcon
const confirm = mountQuestion(t)
api.onQuestion(confirm)
document.documentElement.lang = readLanguage()
let active = 'main', section = 'play', state, pending = false, preferences
const history = get('recents')
const choices = get('choices')
const note = get('notice')
const smallKey = 'np.platform.recent.v1'
const appearance = 'np.platform.classic.v1'
function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) } catch { return null }
}
function keep(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* usable until closing */ }
}
function message(error) {
  note.textContent = t(error?.message ?? String(error ?? ''))
  note.hidden = !note.textContent
}
async function run(action) {
  if (pending) return
  pending = true
  message()
  try { await action() }
  catch (error) { message(error) }
  finally { pending = false }
}
function button(id, mark, title, handle, label = false) {
  const button = get(id)
  button.replaceChildren(icon(mark))
  if (label) button.append(t(title))
  button.dataset.npHint = t(title)
  button.setAttribute('aria-label', button.dataset.npHint)
  button.onclick = () => run(handle)
}
function changeLanguage(code, pack = languagePack()) {
  if (!setLanguage(code, pack, true)) {
    message('Не удалось сохранить выбор языка. Проверьте доступ к локальному хранилищу.')
    return false
  }
  // Apply the other preferences before refreshing the catalogue.
  setTimeout(() => location.reload(), 0)
  return true
}
function exitLanguages(focus) {
  get('languages').hidden = true
  get('language').setAttribute('aria-expanded', 'false')
  if (focus) get('language').focus()
}
function locales() {
  const pack = languagePack(), lang = readLanguage()
  const items = [['ru','Русский'], ['en','English']]
  if (pack) items.push([pack.language, pack.name])
  const menu = get('languages')
  button('language', 'language', 'Язык', () => {
    if (!menu.hidden) return exitLanguages(true)
    menu.hidden = false
    get('language').setAttribute('aria-expanded', 'true')
    menu.querySelector('[aria-current=true]')?.focus()
  })
  get('language').append(lang.split('-')[0].toUpperCase())
  for (const [key, name] of items) {
    const row = node('button','',name)
    row.lang = key
    row.dataset.language = key
    row.setAttribute('aria-current', String(key === lang))
    row.onclick = () => {
      exitLanguages(true)
      if (key !== lang) changeLanguage(key)
    }
    menu.append(row)
  }
  document.addEventListener('pointerdown', event => {
    if (!menu.hidden && !menu.contains(event.target) && !get('language').contains(event.target)) exitLanguages(false)
  })
}

function navigate(target, action, extras = {}) {
  const request = { target, action, ...extras }
  return api.open(request).then(() => keep(appearance, request.classic ? target : null))
}
function menu(next, focus = true) {
  active = next
  const lines = []
  function add(id, glyph, label, action, detail, arrow = true) {
    const row = node('button', '', icon(glyph))
    row.dataset.action = id
    const copy = node('span','copy', t(label))
    if (detail) copy.append(node('small', '', detail))
    row.append(copy)
    if (arrow) {
      const chevron = icon('arrow')
      chevron.classList.add('arrow')
      row.append(chevron)
    }
    row.onclick = () => run(action)
    lines.push(row)
  }
  const go = target => () => menu(target)
  const runner = (action, extras) => () => navigate('runner',action,extras)
  const back = target => add('back','back','Назад',go(target),null,false)
  if (next === 'main') {
    add('maker','maker','Maker', () => navigate('maker','resume'), state.project)
    add('runner','runner','Runner', go('runner'), state.game)
    add('settings','settings','Настройки', () => preferences.open())
    add('exit','exit','Выход', () => api.quit(),null,false)
  } else if (next === 'runner') {
    if (state.game) add('resume','resume','К партии',runner('resume'),state.game)
    add('new','add','Новая игра',go('new'))
    add('library','library','Библиотека',runner('library'))
    add('load','history','Продолжить из файла',runner('load'))
    back('main')
  } else if (next === 'new') {
    add('local','local','Локально',go('local'))
    add('online','network','По сети',go('online'))
    back('runner')
  } else if (next === 'online') {
    add('player','player','Как игрок',runner('join'))
    add('host','host','Как ведущий',go('host'))
    back('new')
  } else {
    const online = next === 'host'
    if (online && state.game) add('room','network','Текущая партия',runner('room'),state.game)
    add('blank','blank','Пустая кампания',runner('blank',{ online }))
    add('example','library','Выбрать из библиотеки',runner('library',{ online }))
    add('open','file','Открыть проект',runner('open',{ online }))
    back(online ? 'online' : 'new')
  }
  const title = { main:'Главное меню',runner:'Runner',new:'Новая игра',local:'Локально',online:'По сети',host:'Как ведущий' }[next]
  get('heading').textContent = t(title)
  choices.replaceChildren(...lines)
  choices.dataset.page = next
  choices.scrollTop = 0
  if (focus) lines[0].focus({ preventScroll: true })
}

function recentsWindow() {
  const saved = read(smallKey)
  const bar = history.querySelector('header')
  let location = Array.isArray(saved?.at) && saved.at.length === 2 && saved.at.every(Number.isFinite) ? saved.at : null
  let drag
  const clamp = (x, max) => Math.min(Math.max(12, max - 12), Math.max(12, Math.round(x)))
  function arrange() {
    if (history.hidden) return
    const rect = history.getBoundingClientRect()
    if (location) {
      history.dataset.moved = 'yes'
      history.style.left = clamp(location[0], innerWidth - rect.width) + 'px'
      history.style.top = Math.min(innerHeight - rect.height - 70, Math.max(71, location[1])) + 'px'
    } else {
      history.removeAttribute('data-moved')
      history.style.left = history.style.top = ''
    }
    get('pin').hidden = !location
  }
  function save() { keep(smallKey, { section, at: location, hidden: history.hidden }) }
  function position(hidden) {
    history.hidden = hidden
    get('recent-toggle').hidden = !hidden
    get('recent-toggle').setAttribute('aria-expanded', String(!hidden))
    arrange()
    save()
  }
  function home() { location = null; arrange(); save() }
  button('recent-toggle','history','Недавние', () => position(false), true)
  button('pin','reset','Вернуть окно на место',home)
  button('minimize','close','Свернуть', () => position(true))
  get('recent-heading').textContent = t('Недавние')
  section = saved?.section === 'edit' ? 'edit' : 'play'
  bar.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return
    const rect = history.getBoundingClientRect()
    drag = { id: event.pointerId, x: event.clientX - rect.x, y: event.clientY - rect.y }
    bar.setPointerCapture(event.pointerId)
  })
  bar.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return
    location = [event.clientX - drag.x, event.clientY - drag.y]
    arrange()
  })
  bar.addEventListener('lostpointercapture', () => { drag = null; save() })
  bar.ondblclick = home
  window.addEventListener('resize', arrange)
  new ResizeObserver(arrange).observe(history)
  for (const [key, label] of [['play','Игры'],['edit','Проекты']]) {
    const tab = get(key)
    tab.textContent = t(label)
    tab.onclick = () => { section = key; recentList(); save() }
    tab.onkeydown = event => {
      if (!['ArrowLeft','ArrowRight'].includes(event.key)) return
      event.preventDefault()
      const other = get(key === 'play' ? 'edit' : 'play')
      other.click()
      other.focus()
    }
  }
  get('clear').textContent = t('Очистить список')
  get('clear').onclick = () => run(async () => {
    const group = section
    if (!await confirm({ message: 'Очистить список?', detail: 'Все файлы останутся на диске.', action: 'Очистить' })) return
    await api.clear(group)
    await refresh()
  })
  position(saved?.hidden === true)
}
function recentList() {
  const list = get('recent-list')
  for (const tab of get('tabs').children) {
    tab.setAttribute('aria-selected', String(tab.id === section))
    tab.tabIndex = tab.id === section ? 0 : -1
  }
  list.setAttribute('aria-labelledby',section)
  const rows = state[section] || []
  get('clear').hidden = !rows.length
  list.replaceChildren()
  if (!rows.length) {
    list.append(node('p','empty',t(section === 'play'
      ? 'Здесь появятся игры, которые вы запустите в Runner.'
      : 'Здесь появятся проекты, которые вы откроете в Maker.')))
  }
  const format = new Intl.DateTimeFormat(t('ru-RU'), { dateStyle:'medium',timeStyle:'short' })
  for (const item of rows) {
    const group = section
    const line = node('div','row')
    const entry = node('button','entry')
    entry.dataset.recent = item.id
    const sample = library.find(row => row.key === item.key)
    if (sample) {
      const cover = node('img')
      cover.src = new URL('../examples/art/' + sample.cover,import.meta.url).href
      cover.alt = ''
      entry.append(cover)
    } else entry.append(node('span','stamp',icon(item.missing ? 'missing' : item.hasSave ? 'history' : 'file')))
    const name = item.key ? t(item.name) : item.name
    const changed = new Date(item.updatedAt)
    const time = node('time','',item.missing ? t('Файл недоступен') : format.format(changed))
    time.dateTime = changed.toISOString()
    const kind = group === 'play' && !item.missing ? t(item.hasSave ? 'Сохранение' : 'С начала') : ''
    entry.dataset.npHint = [name, kind, item.hint, t('Изменено') + ' · ' + format.format(changed),t('Открыто') + ' · ' + format.format(item.recentAt)].filter(Boolean).join('\n')
    const title = node('span','recent-title',node('strong','',name))
    if (kind) title.append(node('small',item.hasSave ? 'saved' : '',kind))
    entry.append(node('span','copy',title,time))
    entry.disabled = item.missing === true
    entry.onclick = () => run(() => navigate(group === 'play' ? 'runner' : 'maker', 'recent', { id: item.id }))
    const remove = node('button','',icon('close'))
    remove.dataset.npHint = t('Убрать из списка') + ' · ' + name
    remove.setAttribute('aria-label',remove.dataset.npHint)
    remove.dataset.remove = item.id
    remove.onclick = () => run(async () => { await api.forget(group,item.id); await refresh() })
    line.append(entry,remove)
    list.append(line)
  }
  list.scrollTop = 0
}
function fullscreen(value) {
  button('full',value ? 'restore' : 'full',value ? 'Выйти из полного экрана' : 'Полный экран',async () => {
    fullscreen(await api.fullscreen())
  })
  get('full').setAttribute('aria-pressed', String(!!value))
}
api.onFullscreen?.(fullscreen)
let sequence = 0
async function refresh() {
  const request = ++sequence
  const fresh = await api.state()
  if (request !== sequence) return
  state = fresh
  get('release').textContent = 'NP Platform · ' + state.version
  fullscreen(state.full)
  recentList()
}
function profileKey() {
  try { return [localStorage.getItem('np.runner.language.v1'),localStorage.getItem('np.runner.preferences.v1')].join('|') }
  catch { return '' }
}
const initial = profileKey()
async function show(data) {
  if (data?.menu && profileKey() !== initial) {
    keep(appearance,null)
    if (data.settings) sessionStorage.setItem('np.platform.openSettings', '1')
    location.reload()
    return
  }
  if (data?.menu && state) {
    // A slow disk check for recent files must not return a user who has
    // already chosen a submenu to the first page.
    keep(appearance,null)
    message()
    for (const key of ['last','game','project']) if (Object.hasOwn(data, key)) state[key] = data[key]
    menu('main',false)
  }
  if (data?.settings) preferences.open()
  await refresh()
}
preferences = mountPreferences(get('options'), { heading: 'Настройки NP Platform', language: readLanguage(), onLanguage: changeLanguage })
locales()
button('guides','library','Руководства',() => api.guide(),true)
button('classic','classic','Прежний вид',() => navigate(state.last || 'runner','resume',{classic:true}),true)
recentsWindow()
api.onShow(data => show(data).catch(message))
freeEscape(() => {
  if (!get('languages').hidden) return exitLanguages(true)
  if (get('full').getAttribute('aria-pressed') === 'true') api.fullscreen(false).then(fullscreen).catch(message)
  else choices.querySelector('[data-action=back]')?.click()
})
window.addEventListener('unhandledrejection', event => message(event.reason))
await refresh()
menu('main',false)
document.body.dataset.ready = 'true'
if (sessionStorage.getItem('np.platform.openSettings')) {
  sessionStorage.removeItem('np.platform.openSettings')
  preferences.open()
}
const classic = read(appearance)
if (['maker','runner'].includes(classic) && !state.last) run(() => navigate(classic,'resume',{classic:true}))
