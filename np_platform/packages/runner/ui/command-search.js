import { t } from '../locale.js'
import { actionButton } from './action-access.js'
import { favoriteKey, favoriteStore, orderFavorites } from './favorites.js'
import { actionIcon, box, button, el, icon, input, span } from './widgets.js'

const batch = 40
const normalize = text => text.normalize('NFC').trim().toLowerCase().replaceAll('ё', 'е')
const cell = ({ x, y }) => x + ', ' + y
const visible = entity => entity && !entity.anonymous && !entity.hidden
// As in the Objects window, position is optional. Only the GM may
// inspect an object that the current view explicitly marks as hidden.
const readable = (view, entity) => entity && !entity.anonymous && (!entity.hidden || view.role === 'gm')

// The current view and personal map supply all searchable text. Never inspect a
// build, a private field, a brief from a previous turn or a stored action name.
export function searchResults({ view, actor, actions = [], favorites = [], notes = [], query = '', tab = 'all' }) {
  if (!view) return []
  const rows = []
  const phrase = normalize(query)
  const terms = phrase.split(/\s+/u)
  function add(kind, id, label, detail, glyph, item, extra = '') {
    let rank = 0
    if (phrase) {
      const title = normalize(label)
      const haystack = title + ' ' + normalize(detail + ' ' + extra)
      if (!terms.every(term => haystack.includes(term))) return
      rank = title === phrase ? 0 : title.startsWith(phrase) ? 1 : title.includes(phrase) ? 2 : 3
    }
    rows.push({ key: JSON.stringify([kind, id]), kind, label, detail, glyph, item, rank })
  }
  if (actor && ['all', 'actions', 'favorites'].includes(tab)) {
    const pinned = new Set(favorites)
    const who = t('Действие · {hero}', { hero: actor.label })
    for (const [index, action] of orderFavorites(actions, favorites).entries()) {
      if (action.panelOnly || (tab === 'favorites' && !pinned.has(action.name))) continue
      const via = action.via?.source && view.entities[action.via.source]
      if (action.via?.source && !visible(via)) continue
      add('action', action.name, action.label, via ? who + ' · ' + via.label : who, actionIcon(action, index), action)
    }
  }
  if (tab === 'all' || tab === 'objects') {
    for (const entity of Object.values(view.entities)) {
      if (!readable(view, entity)) continue
      const { id, label, type, position, hidden } = entity
      const detail = [position ? t('Фигура на карте') : t('Объект'), type,
        position && cell(position), hidden && t('Скрыт от игроков')].filter(Boolean).join(' · ')
      add(position ? 'figure' : 'object', id, label, detail, position ? 'place' : 'chest', entity, id)
    }
  }
  if (tab === 'all' || tab === 'notes') {
    for (const note of notes) {
      add('note', note.id, note.label || note.text, t('Моя заметка') + ' · ' + cell(note), 'book', note, note.text)
    }
  }
  return phrase ? rows.sort((a, b) => a.rank - b.rank) : rows
}

let serial = 0

export function commandSearch({ root, status, acting, offers, reason, invoke, locate, notes, openNote,
  profile, project, report, changed, focusTable }) {
  const store = favoriteStore()
  let modal
  let disposed = false

  function context() {
    const state = status(), view = state?.view
    if (disposed || !view || ['offline', 'disconnected'].includes(state.connection)) return
    const active = acting()
    const candidate = active && view.entities[active.id]
    const actor = candidate?.controlled && visible(candidate) ? candidate : undefined
    const scope = { project: project(), profile: profile(), role: view.role }
    const key = favoriteKey(scope, actor)
    const id = JSON.stringify([scope, state.me, state.connectionId, view.sessionId, view.scene, view.map?.board?.id, actor?.id])
    const actions = actor ? offers(actor).filter(action => !action.panelOnly &&
      (!action.via?.source || visible(view.entities[action.via.source]))) : []
    return { view, actor, actions, key, id, favorites: store.read(key) }
  }

  // Never run an object captured by a button. Re-resolve the exact offer and
  // invoke the same picker as the normal toolbar. A revised target costs a new choice.
  function liveOffer(from, action) {
    const now = context()
    if (!now || now.id !== from.id || now.view.revision !== from.view.revision) return
    const live = now.actions.find(item => item.name === action.name)
    if (live && JSON.stringify(live) === JSON.stringify(action)) return { now, live }
  }

  function stale() {
    update()
    if (modal) modal.say(t('Список изменился. Выберите результат заново.'))
    else report(t('Список изменился. Выберите результат заново.'))
  }

  function run(from, action) {
    const hit = liveOffer(from, action)
    if (!hit) return stale()
    const { now, live } = hit
    const wait = reason(now.actor, live)
    if (wait) return modal ? modal.say(wait) : report(wait)
    modal?.close()
    invoke(now.actor, live)
  }

  function mark(from, action, direction = 0) {
    const hit = liveOffer(from, action)
    if (!hit || hit.now.favorites !== from.favorites) return stale()
    const { now, live } = hit
    const saved = store.change(now.key, now.actions, live.name, direction)
    if (saved === undefined) return
    const next = store.read(now.key)
    let message = next.includes(live.name)
      ? t('Добавлено в избранное · {name}', { name: live.label })
      : t('Убрано из избранного · {name}', { name: live.label })
    if (direction) {
      const shown = orderFavorites(now.actions, next)
      message = t('Новое место · {place}', { place: shown.indexOf(live) + 1 })
    }
    if (!saved) message += ' · ' + t('Избранное сохранится только до закрытия окна.')
    changed()
    if (modal) {
      modal.refresh()
      modal.say(message)
    } else {
      report(message)
      // The action sheet has just been repainted. Return to this same star.
      const star = [...root.querySelectorAll('.rn-offer-row > .rn-fav-pin')]
        .find(node => node.dataset.pin === live.name)
      if (star) star.focus({ preventScroll: true })
      else focusTable()
    }
  }

  function star(from, action) {
    const active = from.favorites.includes(action.name)
    const title = active ? t('Из избранного · {name}', { name: action.label })
      : t('В избранное · {name}', { name: action.label })
    const b = button('', 'star', () => { if (b.isConnected) mark(from, action) }, 'rn-fav-pin', title)
    b.dataset.pin = action.name
    b.setAttribute('aria-pressed', String(active))
    return b
  }

  function pin(actor, action) {
    const from = context()
    if (!from?.key || actor.id !== from.actor?.id || !from.actions.some(a => a.name === action.name)) return null
    return star(from, action)
  }

  function panel(actor, offered) {
    const block = el('section', 'rn-favorites')
    block.hidden = true
    const from = context()
    if (!from?.key || from.actor?.id !== actor.id || !from.favorites.length) return block
    const pinned = new Set(from.favorites)
    const actions = orderFavorites(from.actions, from.favorites)
      .filter(action => pinned.has(action.name) && offered.includes(action))
    if (!actions.length) return block
    block.hidden = false
    block.setAttribute('aria-label', t('Избранное'))
    const all = button(t('Все избранные'), 'next', () => open(all, 'favorites'),
      'rn-fav-all', t('Открыть избранное и изменить порядок'))
    const grid = box('rn-fav-buttons')
    block.append(box('rn-fav-heading', icon('star', 15), el('strong', '', t('Избранное')), all), grid)
    for (const [index, action] of actions.slice(0, 4).entries()) {
      const b = button(action.label, actionIcon(action, index), () => {
        if (b.isConnected) run(from, action)
      }, 'rn-fav-go')
      b.dataset.favorite = action.name
      function paint(wait) {
        actionButton(b, wait)
        b.dataset.npHint = [action.label, wait].filter(Boolean).join(' · ')
      }
      paint(reason(actor, action, paint, 'favorites'))
      grid.append(b)
    }
    return block
  }

  function open(opener = document.activeElement, tab = 'all') {
    const start = context()
    if (!start || modal || document.querySelector('dialog[open]')) return false
    const id = 'rn-find-' + ++serial
    const title = el('h2', '', t('Поиск за столом'))
    const hero = span('rn-find-hero')
    const closeButton = button('', 'close', () => close(), 'rn-find-close', t('Закрыть'))
    const prompt = t('Имя или тип объекта, действие или моя заметка')
    const field = input('', 'search', prompt)
    field.setAttribute('role', 'combobox')
    field.setAttribute('aria-label', prompt)
    field.setAttribute('aria-expanded', 'true')
    field.setAttribute('aria-haspopup', 'grid')
    field.setAttribute('aria-controls', id)
    field.setAttribute('aria-autocomplete', 'list')
    field.spellcheck = false
    field.maxLength = 256
    const filters = box('rn-find-filters')
    filters.setAttribute('role', 'group')
    filters.setAttribute('aria-label', t('Выбор результата'))
    const help = box('rn-find-help')
    const grid = box('rn-find-grid')
    grid.id = id
    grid.setAttribute('role', 'grid')
    grid.setAttribute('aria-label', t('Совпадения'))
    const more = button(t('Показать ещё'), 'plus', extend, 'rn-find-more')
    const empty = box('rn-find-empty')
    const count = span('rn-find-count')
    count.setAttribute('role', 'status')
    const footer = box('rn-find-footer', count, span('', t('↑ ↓ выбрать')), span('', t('Enter открыть')), span('', t('Esc закрыть')))
    const dialog = el('dialog', 'rn-command-search',
      box('rn-find-heading', box('rn-find-title', title, hero), closeButton),
      field, filters, help, box('rn-find-scroll', grid, more, empty), footer)
    title.id = id + '-title'
    dialog.setAttribute('aria-labelledby', title.id)
    const group = [['all', t('Все')], ['actions', t('Действия')], ['objects', t('Объекты')],
      ['notes', t('Мои заметки')], ['favorites', t('Избранное')]]
    for (const [value, label] of group) {
      const filter = button(label, value === 'favorites' ? 'star' : '', () => {
        tab = value
        refresh(true)
        field.focus()
      }, 'rn-find-filter')
      filter.dataset.filter = value
      filters.append(filter)
    }

    let from, rows = [], selected = -1, limit = batch
    function say(text) { count.textContent = text }

    function close() {
      if (modal?.close !== close) return
      modal = null
      if (dialog.open) dialog.close()
      dialog.remove()
      if (disposed || !status()?.view || document.querySelector('dialog[open]')) return
      // The toolbar and the favorites panel may have been repainted in the meantime.
      const back = root.contains(opener) ? opener
        : opener?.matches?.('.rn-fav-all') ? root.querySelector('.rn-fav-all')
        : opener?.dataset?.runner === 'search' ? root.querySelector('[data-runner="search"]') : null
      if (back && !back.disabled && back.getClientRects().length) back.focus({ preventScroll: true })
      else focusTable()
    }

    function select(index, scroll = false) {
      const old = grid.children[selected]
      if (old) {
        old.setAttribute('aria-selected', 'false')
        for (const b of old.querySelectorAll('button')) b.tabIndex = -1
      }
      const node = grid.children[index]
      selected = node ? index : -1
      if (!node) {
        field.removeAttribute('aria-activedescendant')
        return
      }
      node.setAttribute('aria-selected', 'true')
      field.setAttribute('aria-activedescendant', node.id)
      for (const b of node.querySelectorAll('button')) b.tabIndex = 0
      if (scroll) node.scrollIntoView({ block: 'nearest' })
    }

    function activate(row) {
      const now = context()
      if (!now || now.id !== from.id || now.view.revision !== from.view.revision) return stale()
      if (row.kind === 'action') return run(from, row.item)
      if (row.kind === 'note') {
        const current = notes().find(n => n.id === row.item.id)
        if (!current || current.label !== row.item.label || current.text !== row.item.text ||
            current.x !== row.item.x || current.y !== row.item.y) return stale()
        close()
        return openNote(current)
      }
      const current = now.view.entities[row.item.id]
      if (!readable(now.view, current) || current.label !== row.item.label || current.type !== row.item.type ||
          current.hidden !== row.item.hidden || current.position?.x !== row.item.position?.x ||
          current.position?.y !== row.item.position?.y) return stale()
      close()
      locate(current)
    }

    function append(row, index) {
      const { kind, label, detail, glyph, item } = row
      const info = span('rn-find-detail', detail)
      const primary = button('', '', () => { if (node.isConnected) activate(row) }, 'rn-find-open')
      primary.append(icon(glyph, 21), span('rn-find-copy', span('rn-find-name', label), info))
      const node = box('rn-find-row')
      node.id = id + '-' + index
      node.dataset.kind = kind
      node.setAttribute('role', 'row')
      node.setAttribute('aria-selected', 'false')
      function add(b, control) {
        const cell = box('rn-find-cell', b)
        cell.setAttribute('role', 'gridcell')
        b.dataset.control = control
        b.tabIndex = -1
        node.append(cell)
      }
      add(primary, 'open')
      if (kind === 'action') {
        const source = from
        const paint = wait => {
          actionButton(primary, wait, detail)
          info.textContent = wait ? detail + ' · ' + wait : detail
        }
        paint(reason(source.actor, item, paint, 'search'))
        if (source.key) add(star(source, item), 'pin')
        if (tab === 'favorites' && !field.value.trim()) {
          for (const direction of [-1, 1]) {
            const up = direction < 0
            const caption = up ? t('Поднять «{name}»', { name: label }) : t('Опустить «{name}»', { name: label })
            const b = button('', up ? 'back' : 'next', () => {
              if (node.isConnected) mark(source, item, direction)
            }, 'rn-find-move', caption)
            b.disabled = index + direction < 0 || index + direction >= rows.length
            add(b, up ? 'up' : 'down')
          }
        }
      }
      node.addEventListener('focusin', () => select(index))
      node.addEventListener('pointerdown', () => select(index))
      grid.append(node)
    }

    function populate() {
      for (let i = grid.children.length; i < Math.min(rows.length, limit); i++) append(rows[i], i)
      more.hidden = limit >= rows.length
    }

    function extend() {
      const next = grid.children.length
      limit += batch
      populate()
      select(next, true)
      field.focus({ preventScroll: true })
    }

    function emptyText() {
      if (field.value.trim()) return t('Ничего не найдено. Измените запрос.')
      if (tab === 'objects') return t('Здесь пока нет доступных объектов.')
      if (tab === 'notes') return t('Здесь пока нет доступных заметок.')
      if (!from.actor) return t('Выберите своего персонажа, чтобы увидеть его действия.')
      if (tab === 'favorites') return t('Нажмите звезду рядом с действием. Первые четыре появятся вверху панели действий.')
      return t('У персонажа сейчас нет действий.')
    }

    function refresh(reset = false) {
      const now = context()
      if (!now || now.id !== start.id) return close()
      const key = !reset && rows[selected]?.key
      const control = grid.contains(document.activeElement) && document.activeElement.dataset.control
      if (reset) limit = batch
      from = now
      hero.textContent = from.actor ? t('Действует {hero}', { hero: from.actor.label }) : t('Персонаж не выбран')
      for (const filter of filters.children) filter.setAttribute('aria-pressed', String(filter.dataset.filter === tab))
      help.hidden = tab !== 'favorites'
      if (!help.hidden) help.textContent = field.value.trim()
        ? t('Настройте порядок без фильтра.') : t('Для этого героя в текущем профиле и проекте.')
      rows = searchResults({ ...from, notes: notes(), query: field.value, tab })
      grid.replaceChildren()
      empty.hidden = !!rows.length
      if (!rows.length) empty.textContent = emptyText()
      const index = reset ? 0 : rows.findIndex(row => row.key === key)
      if (index >= limit) limit = index + 1
      populate()
      if (reset) grid.parentElement.scrollTop = 0
      // An item that vanished must not silently turn Enter into a different action.
      select(index, !!key)
      say(index < 0 && rows.length ? t('Список изменился. Выберите результат заново.')
        : t('Совпадений · {count}', { count: rows.length }))
      if (control) {
        const node = grid.children[selected]?.querySelector('[data-control="' + control + '"]:enabled')
        const next = node || field
        next.focus({ preventScroll: true })
      }
    }

    field.addEventListener('input', () => refresh(true))
    dialog.addEventListener('keydown', event => {
      event.stopPropagation()
      if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && rows.length) {
        event.preventDefault()
        const index = event.key === 'ArrowDown' ? Math.min(rows.length - 1, selected + 1) : Math.max(0, selected - 1)
        if (index >= limit) return extend()
        select(index, true)
        field.focus({ preventScroll: true })
      } else if (event.key === 'Enter' && event.target === field) {
        event.preventDefault()
        if (!event.repeat && rows[selected]) activate(rows[selected])
      }
    })
    dialog.addEventListener('cancel', event => { event.preventDefault(); close() })
    dialog.addEventListener('close', close)
    modal = { close, refresh, say }
    root.append(dialog)
    refresh(true)
    dialog.showModal()
    field.focus()
    return true
  }

  function update() { modal?.refresh() }
  function destroy() {
    disposed = true
    modal?.close()
  }
  return { open, pin, panel, update, destroy }
}
