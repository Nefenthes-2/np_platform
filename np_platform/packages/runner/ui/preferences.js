import { t, languagePack } from '../locale.js'
import { maxLanguageBytes, parseLanguage } from '../locales/files.js'
import { box, el, icon, select, span } from './widgets.js'

const key = 'np.runner.preferences.v1'
const defaults = { shape: 'square', theme: 'emerald', brightness: 100, volume: 40, muted: false }

// Keep source labels here. Resolve them when mounting, after the shell has
// selected a locale. Language names stay in their own languages.
const text = {
  title: 'Настройки NP Runner',
  local: 'Только на этом устройстве',
  session: 'Настройки действуют только до закрытия вкладки.',
  shape: 'Форма фигур',
  shapes: [['square', 'Квадрат'], ['circle', 'Круг'], ['hex', 'Гекс']],
  theme: 'Тема',
  themes: [['emerald', 'Изумруд'], ['night', 'Полночь'], ['garnet', 'Гранат'], ['daylight', 'Дневной свет']],
  turn: 'Ваш ход',
  brightness: 'Яркость',
  volume: 'Громкость',
  muted: 'Без звука',
  language: 'Язык',
  languages: [['ru', 'Русский'], ['en', 'English']],
  reset: 'Сбросить',
  cancel: 'Отмена',
  close: 'Закрыть без изменений',
  apply: 'Применить',
}

export function readPreferences(raw) {
  let data
  try { data = JSON.parse(raw) } catch { /* Missing or damaged local settings. */ }
  const value = { ...defaults }
  if (text.shapes.some(([id]) => id === data?.shape)) value.shape = data.shape
  if (text.themes.some(([id]) => id === data?.theme)) value.theme = data.theme
  if (typeof data?.muted === 'boolean') value.muted = data.muted
  for (const [field, min, max] of [['brightness', 60, 140], ['volume', 0, 100]]) {
    if (Number.isFinite(data?.[field])) value[field] = Math.min(max, Math.max(min, Math.round(data[field])))
  }
  return value
}

function action(id, caption, handler) {
  const b = el('button', '', caption)
  b.type = 'button'
  b.dataset.prefAction = id
  b.onclick = handler
  return b
}

function choices(field, caption, items) {
  const row = box('np-pref-choices')
  for (const [id, label] of items) {
    const radio = el('input')
    radio.type = 'radio'
    radio.name = 'np-' + field
    radio.value = id
    radio.dataset.pref = field
    const option = el('label', '', radio, span('np-pref-sample'), span('', t(label)))
    option.dataset.prefOption = id
    row.append(option)
  }
  return el('fieldset', 'np-pref-' + field, el('legend', '', t(caption)), row)
}

function slider(field, caption, min, max) {
  const range = el('input')
  range.type = 'range'
  range.min = min
  range.max = max
  range.id = 'np-pref-' + field
  range.dataset.pref = field
  const label = el('label', '', t(caption))
  label.htmlFor = range.id
  const value = el('output')
  value.htmlFor.add(range.id)
  value.dataset.prefValue = field
  return box('np-pref-slider', label, range, value)
}

// Static artwork; the sample never reads a character or a private portrait.
function preview() {
  const face = span('np-pref-portrait')
  face.innerHTML = '<svg aria-hidden="true" viewBox="0 0 96 96" fill="currentColor">' +
    '<path d="M48 4 89 46 48 88 7 46Z" opacity=".15"/><path d="m18 27 2 6 6 2-6 2-2 6-2-6-6-2 6-2ZM74 13l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z"/>' +
    '<path d="M10 90q3-13 22-18l3-7C22 53 24 24 48 13c24 11 26 40 13 52l3 7q19 5 22 18Z" fill="var(--np-bg)"/>' +
    '<path d="M23 63Q18 32 48 10q30 22 25 53L64 47Q54 36 48 24 42 36 32 47Z"/>' +
    '<path d="M23 63 48 23l25 40-6 7Q63 43 48 39 33 43 29 70Z" opacity=".55"/>' +
    '<path d="m35 50 10 3-3 2-5-1Zm26 0-10 3 3 2 5-1Z"/>' +
    '<path d="M8 96q3-18 17-28l23 13 23-13q14 10 17 28Z" fill="var(--np-surface)"/>' +
    '<path d="m23 66 25 14 25-14-5 8-20 9-20-9Z"/><path d="m48 75 6 7-6 8-6-8Z" fill="var(--np-accent)"/></svg>'
  const sample = box('np-pref-board', icon('land-forest', 30), icon('land-forest', 24), face, span('', t(text.turn)))
  sample.dataset.prefPreview = ''
  sample.setAttribute('aria-hidden', 'true')
  return sample
}

export function mountPreferences(parent, { sound, language = 'ru', onLanguage, heading = text.title } = {}) {
  const trigger = action('open', '', open)
  trigger.id = 'np-preferences'
  trigger.dataset.npHint = t(heading)
  trigger.setAttribute('aria-label', trigger.dataset.npHint)
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.setAttribute('aria-controls', 'np-preferences-panel')
  trigger.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m10 2-.6 2.5L7 5.9 4.5 5 2.4 8.6l2 1.8v3.2l-2 1.8L4.5 19l2.5-.9 2.4 1.4L10 22h4l.6-2.5 2.4-1.4 2.5.9 2.1-3.6-2-1.8v-3.2l2-1.8L19.5 5l-2.5.9-2.4-1.4L14 2Z"/><circle cx="12" cy="12" r="3.5"/></svg>'
  parent.append(trigger)

  const dismiss = action('close', icon('close', 21), close)
  dismiss.autofocus = true
  dismiss.setAttribute('aria-label', t(text.close))
  const title = el('h2', '', trigger.dataset.npHint)
  title.id = 'np-preferences-title'
  const note = el('p', '', t(text.local))
  const header = el('header', '', box('', title, note), dismiss)
  const looks = box('np-pref-looks', preview(), box('np-pref-options',
    choices('shape', text.shape, text.shapes), choices('theme', text.theme, text.themes)))
  const mute = el('input')
  mute.type = 'checkbox'
  mute.dataset.pref = 'muted'
  const locale = select(text.languages, language)
  for (const option of locale.options) option.lang = option.value
  locale.dataset.pref = 'language'
  const body = box('np-pref-body', looks, slider('brightness', text.brightness, 60, 140),
    slider('volume', text.volume, 0, 100), box('np-pref-extra',
      el('label', '', mute, span('', t(text.muted))), el('label', '', t(text.language), locale)))
  const apply = action('apply', t(text.apply), commit)
  const files = el('details', 'np-pref-languages', el('summary', '', t('Свой перевод')))
  const input = el('input')
  input.type = 'file'
  input.accept = '.json,application/json'
  input.hidden = true
  input.dataset.languageFile = ''
  const fileHint = el('p')
  fileHint.setAttribute('role', 'status')
  const load = action('import-language', t('Загрузить JSON'), () => input.click())
  const remove = action('remove-language', t('Убрать перевод'), () => {
    const next = locale.value === pending?.language ? 'ru' : locale.value
    setPack(null)
    locale.value = next
  })
  let pending = null, reading = 0
  function setPack(pack) {
    reading++
    pending = pack
    remove.hidden = !pack
    locale.querySelector('[data-imported]')?.remove()
    if (pack) {
      const option = new Option(pack.name, pack.language)
      option.lang = pack.language
      option.dataset.imported = ''
      locale.append(option)
    }
    fileHint.textContent = ''
    load.disabled = apply.disabled = false
  }
  input.addEventListener('change', async () => {
    const file = input.files[0]
    input.value = ''
    if (!file) return
    const id = ++reading
    load.disabled = apply.disabled = true
    try {
      if (file.size > maxLanguageBytes) throw Error('SIZE')
      const pack = parseLanguage(await file.text())
      if (!panel.open || id !== reading) return
      setPack(pack)
      locale.value = pack.language
      fileHint.textContent = t('Перевод загружен · {language}', { language: pack.name })
    } catch (error) {
      if (id !== reading || !panel.open) return
      fileHint.textContent = ({
        SIZE: t('Файл перевода больше 1 МиБ.'),
        LANGUAGE: t('Укажите код языка, например es или en-GB. Коды ru и en встроены.'),
        EMPTY: t('В словаре нет знакомых подписей.'),
        VALUE: t('Проверьте текст и переменные в строке «{source}».', { source: error.source }),
      })[error.message] || t('Нужен файл перевода NP в формате JSON.')
      load.disabled = apply.disabled = false
    }
  })
  files.append(el('p', '', t('Образец в папке languages. Новый файл заменит пользовательский перевод после применения.')),
    box('np-pref-import', load, remove, input), fileHint)
  const reload = el('p', '', t('Смена языка обновит окно. Партия продолжится.'))
  body.append(files, reload)
  const footer = el('footer', '', action('reset', t(text.reset), () => fill(defaults, 'ru')),
    action('cancel', t(text.cancel), close), apply)
  const panel = el('dialog', '', header, body, footer)
  panel.id = 'np-preferences-panel'
  panel.setAttribute('aria-labelledby', title.id)
  const warning = el('div', 'np-pref-warning')
  warning.setAttribute('role', 'status')
  document.body.append(panel, warning)

  let raw
  try { raw = localStorage.getItem(key) } catch { note.textContent = t(text.session) }
  let saved = readPreferences(raw)
  if (raw == null && sound) Object.assign(saved, sound.getLevels())
  let draft, warningTimer
  const controls = panel.querySelectorAll('[data-pref]')
  const root = document.documentElement
  function display(values) {
    if (root.dataset.npShape !== values.shape) root.dataset.npShape = values.shape
    if (root.dataset.npTheme !== values.theme) root.dataset.npTheme = values.theme
    if (root.dataset.npBrightness !== String(values.brightness)) {
      root.dataset.npBrightness = values.brightness
      root.style.setProperty('--np-brightness', values.brightness + '%')
    }
    sound?.setLevels(values, { preview: true })
  }
  function persist() {
    clearTimeout(warningTimer)
    try {
      localStorage.setItem(key, JSON.stringify(saved))
      note.textContent = t(text.local)
      warning.textContent = ''
    } catch {
      note.textContent = warning.textContent = t(text.session)
      warningTimer = setTimeout(() => { warning.textContent = '' }, 6000)
    }
  }
  display(saved)
  sound?.onLevels(({ volume, muted }) => {
    saved = { ...saved, volume, muted }
    persist()
    if (panel.open) fill({ ...draft, volume, muted }, locale.value)
  })

  function fill(values, code) {
    draft = { ...values }
    for (const input of controls) {
      const field = input.dataset.pref
      if (input.type === 'radio') input.checked = input.value === draft[field]
      else if (input === locale) input.value = code
      else if (input === mute) input.checked = draft.muted
      else {
        input.value = draft[field]
        const percent = input.value + '%'
        input.setAttribute('aria-valuetext', percent)
        panel.querySelector('[data-pref-value="' + field + '"]').value = percent
      }
    }
    display(draft)
  }
  body.addEventListener('input', ({ target }) => {
    const field = target.dataset.pref
    if (!field || target === locale) return
    const value = target === mute ? target.checked : target.type === 'range' ? target.valueAsNumber : target.value
    fill({ ...draft, [field]: value }, locale.value)
  })
  let origin
  function open() {
    if (panel.open) return
    origin = document.activeElement
    setPack(languagePack())
    files.open = false
    fill(saved, language)
    panel.showModal()
    body.scrollTop = 0
  }
  function close() {
    if (!panel.open) return
    display(saved)
    panel.close()
    const restore = origin?.isConnected && origin !== document.body ? origin : trigger
    restore.focus({ preventScroll: true })
  }
  function commit() {
    if (!panel.open) return
    if (apply.disabled) return
    if (locale.value !== language || pending !== languagePack()) {
      if (onLanguage?.(locale.value, pending) === false) {
        note.textContent = t('Не удалось сохранить выбор языка. Проверьте доступ к локальному хранилищу.')
        return
      }
      language = locale.value
    }
    saved = draft
    persist()
    close()
  }
  panel.addEventListener('cancel', e => { e.preventDefault(); close() })
  panel.addEventListener('close', () => { if (!panel.open) display(saved) })
  panel.addEventListener('keydown', e => {
    e.stopPropagation()
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') e.preventDefault()
    if (e.key === 'Tab' && e.target === (e.shiftKey ? dismiss : apply)) {
      e.preventDefault()
      const next = e.shiftKey ? apply : dismiss
      next.focus()
    }
  })
  function refresh() {
    if (panel.open) return
    try { saved = readPreferences(localStorage.getItem(key)) } catch { return }
    display(saved)
  }
  return { open, close, refresh }
}
