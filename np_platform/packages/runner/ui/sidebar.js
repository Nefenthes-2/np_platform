import { box, button, el, span } from './widgets.js'

let counter = 0

// Each tab owns exactly one live panel. Moving chat or the journal to the
// floating layer keeps the same controls, drafts and disclosure state.
export function sideTabs(side, sheet, orders, picker, onSelect) {
  const instance = 'rn-side-' + ++counter
  const strip = box('rn-side-tabs')
  strip.setAttribute('role', 'tablist')
  strip.setAttribute('aria-label', 'Правая панель')
  const names = { sheet: 'Лист', actions: 'Действия', journal: 'Журнал', chat: 'Чат' }
  const ids = Object.keys(names)
  const buttons = {}, pages = {}, docks = {}
  let active, primary = 'sheet', beforeChoice
  side.append(strip)
  for (const [index, id] of ids.entries()) {
    const page = pages[id] = el('section', 'rn-side-page rn-page-' + id)
    const tab = buttons[id] = button(names[id], '', () => select(id), 'rn-side-tab', null)
    tab.id = instance + '-' + id
    tab.dataset.tab = id
    tab.setAttribute('role', 'tab')
    page.id = tab.id + '-view'
    page.setAttribute('role', 'tabpanel')
    page.setAttribute('aria-labelledby', tab.id)
    tab.setAttribute('aria-controls', page.id)
    page.hidden = true
    strip.append(tab)
    side.append(page)
    tab.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: ids.length - 1 }[event.key]
      if (next === undefined) return
      event.stopPropagation()
      event.preventDefault()
      const key = ids[(next + ids.length) % ids.length]
      select(key)
      buttons[key].focus({ preventScroll: true })
    })
  }
  pages.sheet.append(sheet)
  pages.actions.append(picker, orders)
  const transcript = span('rn-tab-badge')
  buttons.chat.append(transcript)

  function select(id) {
    if (active === id) return
    const old = active
    active = id
    if (old) {
      docks[old]?.hide()
      pages[old].hidden = true
    }
    if (!docks[id]) primary = id
    for (const key of ids) {
      buttons[key].setAttribute('aria-selected', String(key === id))
      buttons[key].tabIndex = key === id ? 0 : -1
    }
    pages[id].hidden = false
    side.dataset.section = id
    buttons[id].classList.remove('rn-has-news')
    docks[id]?.show(pages[id])
    onSelect?.(id)
  }
  // An active form is retained if the user checks the sheet or the chat.
  // Merely changing tabs never confirms an action or changes its target.
  function begin() {
    if (!beforeChoice) beforeChoice = active
    select('actions')
    pages.actions.scrollTop = 0
    buttons.actions.classList.add('rn-choosing')
  }
  function finish() {
    const key = beforeChoice
    beforeChoice = null
    buttons.actions.classList.remove('rn-choosing')
    if (key && active === 'actions') select(key)
  }
  function reset() {
    beforeChoice = null
    buttons.actions.classList.remove('rn-choosing')
    for (const key of ids) {
      buttons[key].classList.remove('rn-has-news')
      pages[key].scrollTop = 0
    }
    select('sheet')
  }
  return {
    select, begin, finish, reset, pages,
    current: () => active,
    register(id, hooks) { docks[id] = hooks },
    leave(id) { if (id === active) select(primary) },
    flash(id) { if (id !== active) buttons[id].classList.add('rn-has-news') },
    chatCount(n) {
      transcript.textContent = n ? n > 99 ? '99+' : String(n) : ''
      buttons.chat.setAttribute('aria-label', n ? 'Чат · новых сообщений ' + n : 'Чат')
    },
  }
}
