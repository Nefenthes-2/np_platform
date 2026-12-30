import { t } from '../locale.js'
import { box, button, head, icon, input, matchesSource, note, searchTerms, span } from './widgets.js'

const origins = {
  pinned: ['Закреплённые', 'star'], personal: ['Мои шаблоны', 'star'],
  template: ['Шаблоны автора', 'book'], type: ['Типы', 'layout'],
  rules: ['Правила', 'list'], campaign: ['Кампания', 'flag'], pack: ['Пакеты', 'chest'],
}

// Keep the pointer path continuous when the submenu opens to the left.
// On narrow displays the same card becomes a drill-down with a back button.
export function creationMenu({ screen, parent, target, create, catalog, favorites, run, valid, signal, locate }) {
  const title = t('Добавить сущность')
  const trigger = button(title, 'plus', () => expand(true), 'rn-context-item rn-primary', '')
  trigger.append(span('rn-push', icon('next', 16)))
  trigger.dataset.contextAdd = ''
  trigger.setAttribute('role', 'menuitem')
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.tabIndex = -1
  let panel, timer, keyboard
  const contains = node => panel?.contains(node) || trigger.contains(node)
  function hide(focus = false) {
    clearTimeout(timer)
    panel?.remove()
    panel = null
    trigger.setAttribute('aria-expanded', 'false')
    if (focus && trigger.isConnected) trigger.focus({ preventScroll: true })
  }
  function position() {
    const screenBox = screen.getBoundingClientRect()
    const anchor = trigger.getBoundingClientRect(), main = parent.getBoundingClientRect()
    const w = panel.offsetWidth
    const right = main.right - screenBox.left - 4, left = main.left - screenBox.left - w + 4
    const x = right + w <= screenBox.width - 6 ? right : left >= 6 ? left : main.left - screenBox.left
    panel.style.left = Math.max(6, Math.min(screenBox.width - w - 6, x)) + 'px'
    const y = anchor.top - screenBox.top - 48
    panel.style.top = Math.max(6, Math.min(y, screenBox.height - panel.offsetHeight - 6)) + 'px'
  }
  function choice(source, quick = false) {
    const outside = source?.canPlace === false
    const label = source ? source.label : t('Создать пустую сущность…')
    const glyph = !source ? 'plus' : quick ? 'star' : origins[source.kind]?.[1] ?? 'chest'
    const b = button(label, glyph, run(() => create(source, outside ? undefined : { x: target.x, y: target.y })),
      'rn-context-item', '')
    b.dataset[quick ? 'contextQuick' : 'contextSource'] = source?.id ?? ''
    b.setAttribute('role', 'menuitem')
    b.tabIndex = -1
    const detail = [source?.hidden && t('Скрыт'), outside ? t('Вне карты') : source?.type !== label && source?.type]
      .filter(Boolean).join(' · ')
    if (detail) b.append(span('rn-context-cost', detail))
    if (!outside && !target.cost) {
      b.disabled = true
      b.dataset.npHint = t('Клетка непроходима. Выберите пол или освободите клетку кистью.')
      b.setAttribute('aria-description', b.dataset.npHint)
    } else if (outside) {
      b.dataset.npHint = t('Этот образец доступен только вне карты.')
      b.setAttribute('aria-description', b.dataset.npHint)
    } else if (source) b.dataset.npHint = [label, detail, source.id].filter(Boolean).join(' · ')
    return b
  }
  function focusFirst() {
    const row = panel.querySelector('[data-context-source]:enabled')
    ;(row ?? panel.querySelector('input,button')).focus({ preventScroll: true })
  }
  async function expand(focus) {
    clearTimeout(timer)
    if (!valid()) return
    if (panel) {
      if (focus) { keyboard = true; focusFirst() }
      return
    }
    keyboard = focus
    const back = button('', 'back', () => hide(true), 'rn-flat', t('Назад'))
    const items = box('rn-create-items', note(t('Загружаем мастерскую…')))
    const draft = panel = box('rn-target-menu rn-create-menu', box('rn-line', back, head(title)),
      choice(null), items)
    draft.setAttribute('role', 'menu')
    draft.setAttribute('aria-label', title)
    trigger.setAttribute('aria-expanded', 'true')
    screen.append(draft)
    position()
    if (focus) focusFirst()
    draft.addEventListener('keydown', e => {
      e.stopPropagation()
      if (['Tab','Escape','ArrowLeft'].includes(e.key) && !(e.key === 'ArrowLeft' && e.target.tagName === 'INPUT')) {
        e.preventDefault()
        return hide(true)
      }
      if (!['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return
      if (e.target.tagName === 'INPUT' && !e.key.startsWith('Arrow')) return
      e.preventDefault()
      const rows = [...draft.querySelectorAll('input,[role=menuitem]:enabled')]
      const index = rows.indexOf(document.activeElement)
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : index + (e.key === 'ArrowDown' ? 1 : -1)
      rows[(next + rows.length) % rows.length]?.focus()
    })
    draft.addEventListener('contextmenu', event => event.preventDefault())
    try {
      const { sources } = await catalog()
      if (!valid() || draft !== panel) return
      const search = input('', 'search', t('Имя, тип, ID, поле или значение'))
      if (sources.length > 10) {
        items.before(search)
        search.setAttribute('aria-label', search.placeholder)
      }
      function filter() {
        const words = searchTerms(search.value)
        const matches = sources.filter(s => matchesSource(words, s))
        items.replaceChildren()
        for (const [kind, [label]] of Object.entries(origins)) {
          const group = matches.filter(s => (favorites.has(s.id) ? 'pinned' : s.kind) === kind)
          if (group.length) items.append(box('rn-create-category', t(label)), ...group.map(source => choice(source)))
        }
        if (!matches.length && words[0]) items.append(note(t('Ничего не найдено.')))
      }
      search.addEventListener('input', filter)
      filter()
      position()
    } catch (reason) {
      if (draft === panel && valid()) { items.replaceChildren(note(reason.message)); position() }
    }
  }
  trigger.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse' && screen.clientWidth > 640) timer = setTimeout(() => expand(false), 80)
  })
  function openBranch(event) {
    if (event.key === 'ArrowRight') { event.preventDefault(); expand(true) }
  }
  trigger.addEventListener('keydown', openBranch)
  const items = [trigger]
  if (!target.entity && !target.stack?.length) {
    // The first click on an empty cell never requires a catalog round trip.
    const empty = choice(null, true)
    empty.classList.add('rn-primary')
    empty.addEventListener('keydown', openBranch)
    trigger.classList.remove('rn-primary')
    items.unshift(empty)
    if (favorites.size && target.cost) {
      // Reserve the rows before positioning the menu. A slow lookup must
      // not put a different command under the pointer.
      const slots = Array.from({ length: Math.min(favorites.size, 3) }, () => {
        const loading = button(t('Загружаем мастерскую…'), 'star', null, 'rn-context-item', '')
        loading.disabled = true
        loading.setAttribute('aria-busy', 'true')
        return loading
      })
      items.splice(1, 0, ...slots)
      void pins(slots)
    }
  }
  async function pins(slots) {
    let pinned = []
    try {
      const { sources } = await catalog()
      const available = new Map(sources.filter(s => s.canPlace !== false).map(s => [s.id, s]))
      pinned = [...favorites].map(id => available.get(id)).filter(Boolean)
    } catch {
      // The full creation menu shows the host's error and remains available.
    }
    if (signal.aborted || !valid() || !parent.contains(trigger)) return
    slots.forEach((slot, i) => {
      if (pinned[i]) slot.replaceWith(choice(pinned[i], true))
      else slot.remove()
    })
    locate?.()
    if (panel) position()
  }
  parent.addEventListener('pointerover', e => { if (!contains(e.target) && !keyboard) hide() }, { signal })
  parent.addEventListener('scroll', () => { if (panel) hide() }, { signal })
  signal.addEventListener('abort', () => hide(), { once: true })
  // A single fragment also works with a menu that mounts just the branch.
  const entries = document.createDocumentFragment()
  entries.append(...items)
  return { trigger: entries, items, contains, hide }
}
