import { installHints } from './hints.js'
import { freeEscape } from './escape.js'
import { lineIcon } from './launch-icons.js'
import { library } from './catalog.js'

export function blankChoice(t, current = false, web = false) {
  return import('./blank-dialog.js').then(({ chooseBlank }) => chooseBlank({
    t, current, web, language: document.documentElement.lang === 'en' ? 'en' : 'ru',
    examples: library.map(({ key, title }) => ({ key, name: t(title) })),
  }))
}

// Buttons proxy the current UI action, so disabling a command in the game or
// editor also disables its shortcut. No access to files is granted by a menu.
export function topBar({ bridge, t, ui, maker = false, blank, openSettings }) {
  installHints()
  const head = document.querySelector('.np-head')
  const brand = head.querySelector('.np-brand')
  const context = head.querySelector('.np-context')
  const modern = document.createElement('nav')
  modern.className = 'np-actions'
  modern.setAttribute('aria-label', t('Быстрые действия'))
  head.insertBefore(modern, context)
  const suite = !!bridge.platform
  const to = name => bridge.platform(name)
  const controls = []
  const labels = new Map()
  function label(button, text) {
    button.dataset.npHint = t(text)
    button.setAttribute('aria-label', button.dataset.quick === 'np' ?
      (maker ? 'Maker' : 'Runner') + ' · ' + t(text) : t(text))
    const span = button.querySelector('span')
    if (span && button.dataset.quick !== 'np') span.textContent = t(text)
  }
  function tool(id, icon, text, run, { holder = modern, when, short = false } = {}) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.quick = id
    button.append(lineIcon(icon))
    if (!short) button.append(document.createElement('span'))
    label(button, text)
    labels.set(button, text)
    button.onclick = async () => {
      if (button.disabled || button.hasAttribute('aria-busy')) return
      button.setAttribute('aria-busy','true')
      try { await run() } catch (error) { ui.note(error) }
      finally { button.removeAttribute('aria-busy') }
    }
    holder.append(button)
    if (when) controls.push([button, when])
    return button
  }
  function tap(selector) {
    const element = document.querySelector(selector)
    if (element && !element.disabled && !element.closest('[inert]')) element.click()
  }
  const inLibrary = () => ui.tab === 'library'
  const isGM = s => !inLibrary() && s?.view?.role === 'gm'
  const home = tool('np', 'back', suite ? 'Главное меню' : maker ? 'Проекты' : 'Библиотека',
    () => suite ? to('home') : tap('[data-tab="library"]'), { holder: head })
  home.className = brand.className
  home.replaceChildren(...brand.childNodes)
  brand.replaceWith(home)
  if (suite) {
    tool('classic', maker ? 'runner' : 'maker', maker ? 'Runner' : 'Maker',
      () => to(maker ? 'runner' : 'maker'), { holder: head.querySelector('nav:not(.np-actions)') })
  }
  tool('library', 'library', maker ? 'Проекты' : 'Библиотека',
    () => tap('[data-tab="library"]'), { when: () => !inLibrary() })
  const component = maker ? 'maker' : 'runner'
  tool('resume', component, maker ? 'К проекту' : 'К партии',
    () => tap('[data-tab="' + component + '"]'), { when: state => inLibrary() && (maker ? state?.ready : !!state?.view) })
  tool('blank', 'blank', 'Пустая кампания', blank, { when: inLibrary })
  if (maker) {
    tool('save', 'save', 'Сохранить', () => tap('[data-maker="save"]'), { when: () => !inLibrary() })
    tool('entity', 'add', 'Объекты', () => tap('[data-maker="entities"]'), { when: () => !inLibrary() })
  } else {
    tool('save', 'save', 'Сохранить партию', () => tap('[data-runner="save"]'),
      { when: s => !inLibrary() && !!s?.view && ['host','local'].includes(s.connection) && !s.practice })
    tool('workshop', 'maker', 'Мастерская', () => tap('[data-runner="workshop"]'),
      { when: s => isGM(s) && s.extras?.workshop })
    tool('paper', 'note', 'Листочек', () => tap('[data-runner="paper"]'),
      { when: s => !inLibrary() && !!s?.paper })
  }
  if (maker && (suite || openSettings))
    tool('settings', 'settings', 'Настройки', suite ? () => to('settings') : openSettings, { holder: context, short: true })
  if (suite) {
    tool('guide', 'guide', 'Руководства', () => to('guide'), { holder: context, short: true })
  }
  if (bridge.fullscreen) {
    const full = tool('full', 'full', 'Полный экран', async () => mark(await bridge.fullscreen()),
      { holder: context, short: true })
    function mark(value) {
      const text = value ? 'Выйти из полного экрана' : 'Полный экран'
      labels.set(full, text)
      label(full, text)
      full.setAttribute('aria-pressed', String(!!value))
      full.replaceChildren(lineIcon(value ? 'restore' : 'full'))
    }
    mark(false)
    bridge.onFullscreen?.(mark)
    freeEscape(() => {
      if (full.getAttribute('aria-pressed') === 'true') bridge.fullscreen(false).then(mark).catch(ui.note)
      else if (suite || !inLibrary()) home.click()
    })
  }
  if (suite) tool('new-menu', 'classic', 'Главное меню', () => to('home'), { holder: context, short: true })
  let last
  function update(state = last) {
    last = state
    modern.setAttribute('aria-label', t('Быстрые действия'))
    for (const [button, when] of controls) button.hidden = !when(state)
    for (const [button, text] of labels) {
      if (button.getAttribute('aria-label') !== t(text)) label(button, text)
    }
    document.body.dataset.section = ui.tab
  }
  function style(classic) {
    document.body.classList.toggle('np-compact', suite && !classic)
    document.body.classList.toggle('np-classic', suite && classic)
    document.body.classList.toggle('np-standalone', !suite)
    update()
    window.dispatchEvent(new Event('resize'))
  }
  style(false)
  return { update, style }
}
