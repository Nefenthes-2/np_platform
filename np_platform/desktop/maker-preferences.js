import { appearance, displayAppearance, shapes, themes } from '../packages/shared/appearance.js'
import generator from '../packages/shared/generator-en.js'
import { setTemplateTranslator } from '../packages/shared/wording.js'
import blank from '../packages/shared/blank-en.js'
import library from '../packages/shared/library-en.js'
import english from './maker-english.js'
import { mountMakerProfile } from './maker-profile.js'

const key = 'np.maker.preferences.v1'
const words = {
  ...generator, ...english, ...library, ...blank,
  'Настройки': 'Settings', 'Настройки NP Maker': 'NP Maker settings',
  'Быстрые действия': 'Quick actions', 'Полный экран': 'Full screen', 'Выйти из полного экрана': 'Exit full screen',
  'Тема': 'Theme', 'Изумруд': 'Emerald', 'Полночь': 'Midnight', 'Гранат': 'Garnet', 'Дневной свет': 'Daylight',
  'Форма фигур': 'Token shape', 'Квадрат': 'Square', 'Круг': 'Circle', 'Гекс': 'Hex',
  'Яркость': 'Brightness', 'Язык': 'Language', 'Сбросить': 'Reset',
  'Только на этом устройстве': 'Only on this device',
  'Настройки действуют до закрытия окна.': 'These settings will last until you close this window.',
}

export function readMakerPreferences(raw) {
  let data
  try { data = JSON.parse(raw) } catch { /* Start with the built-in appearance. */ }
  return { ...appearance(data), language: data?.language === 'en' ? 'en' : 'ru' }
}

// The independent Maker has its own user directory and does not ship Runner.
// Apply the same translations in place. Never replace an active editor.
export function makerPreferences() {
  let raw
  try { raw = localStorage.getItem(key) } catch { /* Still usable without persistence. */ }
  let saved = readMakerPreferences(raw)
  function t(text, vars) {
    const value = saved.language === 'en' && Object.hasOwn(words, text) ? words[text] : text
    return vars ? value.replace(/\{(\w+)\}/g, (original, name) => Object.hasOwn(vars, name) ? vars[name] : original) : value
  }
  setTemplateTranslator(t)
  return {
    t,
    mountProfile: () => mountMakerProfile({ t, personal: () => saved }),
    async editSettings() {
      const updated = await preferencesDialog(saved, t)
      if (!updated) return
      saved = updated
      try { localStorage.setItem(key, JSON.stringify(saved)) }
      catch { return t('Настройки действуют до закрытия окна.') }
    },
  }
}

function preferencesDialog(saved, t) {
  const parent = document.activeElement
  const root = document.documentElement
  const box = document.createElement('dialog')
  box.className = 'np-maker-settings'
  box.setAttribute('aria-labelledby', 'maker-settings-title')
  const heading = document.createElement('h2')
  heading.id = 'maker-settings-title'
  heading.textContent = t('Настройки NP Maker')
  const note = document.createElement('p')
  note.textContent = t('Только на этом устройстве')
  box.append(heading, note)

  function line(name, key, field) {
    const label = document.createElement('label')
    const caption = document.createElement('span')
    caption.textContent = t(name)
    field.dataset.pref = key
    label.append(caption, field)
    box.append(label)
    return field
  }
  function options(name, key, items) {
    const select = line(name, key, document.createElement('select'))
    for (const [value, label] of items) select.add(new Option(t(label), value))
    return select
  }
  const theme = options('Тема', 'theme', themes)
  const shape = options('Форма фигур', 'shape', shapes)
  const brightness = line('Яркость', 'brightness', document.createElement('input'))
  brightness.type = 'range'
  brightness.min = 60
  brightness.max = 140
  const percent = document.createElement('span')
  percent.setAttribute('aria-hidden', 'true')
  brightness.before(percent)
  const language = options('Язык', 'language', [['ru', 'Русский'], ['en', 'English']])

  function values() {
    return { theme: theme.value, shape: shape.value, brightness: brightness.valueAsNumber, language: language.value }
  }
  function preview() {
    percent.textContent = brightness.value + '%'
    brightness.setAttribute('aria-valuetext', percent.textContent)
    displayAppearance(root, values())
  }
  function fill(data) {
    theme.value = data.theme
    shape.value = data.shape
    brightness.value = data.brightness
    language.value = data.language
    preview()
  }
  const footer = document.createElement('footer')
  function button(id, name, run) {
    const control = document.createElement('button')
    control.type = 'button'
    control.dataset.prefAction = id
    control.textContent = t(name)
    control.onclick = run
    footer.append(control)
    return control
  }
  button('reset', 'Сбросить', () => fill(readMakerPreferences(null)))
  button('cancel', 'Отмена', () => box.close())
  const apply = button('apply', 'Применить', () => box.close('apply'))
  box.append(footer)
  box.oninput = preview
  box.onkeydown = event => {
    event.stopPropagation()
    if (event.key !== 'Tab') return
    const wrap = event.shiftKey ? event.target === theme : event.target === apply
    if (wrap) {
      event.preventDefault()
      const next = event.shiftKey ? apply : theme
      next.focus()
    }
  }
  box.onclick = event => {
    if (event.target !== box) return
    const { left, top, right, bottom } = box.getBoundingClientRect()
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) box.close()
  }
  fill(saved)
  document.body.append(box)
  return new Promise(resolve => {
    box.onclose = () => {
      const updated = box.returnValue === 'apply' ? values() : null
      if (!updated) displayAppearance(root, saved)
      box.remove()
      parent?.focus({ preventScroll: true })
      resolve(updated)
    }
    box.showModal()
  })
}
