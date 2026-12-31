import { t } from '../locale.js'
import { box, button, el, head, icon, input, label, matchesTerms, note, searchTerms, span } from './widgets.js'
import { canNote, maxNoteLength, maxNotes, noteScope, noteStore } from './map-notes-store.js'

const cellKey = ({ x, y }) => x + ',' + y
const coords = ({ x, y }) => '(' + x + ', ' + y + ')'
const firstLine = text => {
  const title = Array.from(text.split('\n', 1)[0])
  return title.length > 64 ? title.slice(0, 63).join('') + '…' : title.join('')
}
const control = (key, node) => {
  node.dataset.note = key
  return node
}
const warning = () => t('Заметки этой карты останутся только до закрытия окна.')

// Only public client state is available here. Never read a project, register a
// dispatch handler or place note text in a tile's label, hint or attributes.
export function mapNotes({ screen, board, status, report, start }) {
  const grid = board.surface.board
  const store = noteStore()
  const trigger = button('', 'book', show, 'rn-flat', t('Мои заметки'))
  trigger.dataset.runner = 'mapNotes'
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.hidden = true
  const dialog = el('dialog', 'rn-map-notes')
  dialog.dataset.mapNotes = ''
  screen.append(dialog)
  let current, editing, refreshList, previous, context, profile
  const active = () => dialog.open
  const ready = () => !!store.key() && status()?.view === current
  const can = point => ready() && canNote(current, point)
  const has = point => can(point) && !!store.at(point)
  const visible = () => !!current?.map && !grid.closest('[data-hidden-layers~="notes"]')

  // The board calls this after painting terrain, before the portrait, even
  // when recycling a hit target at minimum zoom. No separate scroll loop.
  function decorate(tile, point) {
    if (!store.size() || !store.at(point)) return
    // A render can begin before update() receives the new revision. Compare
    // the public board identity instead of relying on object identity here.
    const view = status()?.view
    if (!canNote(view, point) || noteScope(view, profile)?.key !== store.key()) return
    const flag = span('rn-personal-marker')
    flag.setAttribute('aria-hidden', 'true')
    tile.append(flag)
  }
  function repaint() {
    for (const flag of grid.querySelectorAll('.rn-personal-marker')) flag.remove()
    if (!store.size() || !ready()) return
    const points = new Map(Array.from(store.values(), row => [cellKey(row), row]))
    for (const tile of grid.querySelectorAll('.rn-cell[data-cell]')) {
      const row = points.get(tile.dataset.cell)
      if (row) decorate(tile, row)
    }
  }

  function list(query = '') {
    if (!ready()) return []
    const result = [], terms = searchTerms(query)
    for (const row of store.values()) {
      if (!can(row) || !matchesTerms(terms, row.text, coords(row), cellKey(row))) continue
      result.push({ ...row, label: firstLine(row.text) })
    }
    return result
  }

  function begin() {
    if (!ready()) return false
    if (active()) return true
    if (start?.() === false) return false
    previous = document.activeElement
    return true
  }
  function close(restore = true) {
    if (dialog.open) dialog.close()
    dialog.replaceChildren()
    dialog.removeAttribute('aria-label')
    editing = refreshList = null
    if (restore && previous && !screen.querySelector('dialog[open], .rn-overlay:not([hidden])')) {
      const back = screen.contains(previous) && previous.getClientRects().length && !previous.disabled
        ? previous : trigger
      back.focus({ preventScroll: true })
    }
    previous = null
  }
  function present(title, focus, ...children) {
    const exit = control('close', button('', 'close', () => close(), 'rn-flat', t('Закрыть (Esc)')))
    const bar = el('header', 'rn-line', icon('book'), head(title), exit)
    const privacy = note(t('Только в этом профиле на устройстве. Заметки не отправляются за стол и не входят в сохранение.'))
    dialog.setAttribute('aria-label', title)
    dialog.replaceChildren(bar, privacy, ...children)
    if (!visible()) dialog.append(note(t('Метки скрыты. Включите «Мои заметки» в слоях карты.')))
    if (store.temporary()) dialog.append(note(warning()))
    if (!active()) dialog.showModal()
    focus.focus({ preventScroll: true })
  }

  function show() {
    if (!begin()) return false
    editing = null
    const search = control('search', input('', 'search', t('Найти по тексту или координатам')))
    search.spellcheck = false
    search.setAttribute('aria-label', search.placeholder)
    const rows = box('rn-personal-list')
    const invalid = el('p', 'rn-personal-error')
    invalid.setAttribute('role', 'alert')
    const cursor = grid.querySelector('.rn-cell[tabindex="0"]')?.dataset.cell?.split(',').map(Number)
    const initial = cursor && can({ x: cursor[0], y: cursor[1] }) ? cursor : []
    const axes = ['x', 'y'].map((axis, i) => {
      const field = control(axis, input(initial[i] ?? '', 'number'))
      field.min = '0'
      field.max = String((i === 0 ? current.map.tiles[0].length : current.map.tiles.length) - 1)
      field.step = '1'
      return field
    })
    function visit() {
      const point = { x: axes[0].valueAsNumber, y: axes[1].valueAsNumber }
      if (!can(point)) {
        invalid.textContent = t('Выберите клетку в пределах видимости.')
        return
      }
      edit(point, true)
    }
    const go = control('open', button(t('Открыть клетку'), 'aim', visit))
    for (const field of axes) {
      field.addEventListener('input', () => { invalid.textContent = '' })
      field.addEventListener('keydown', e => {
        if (e.key !== 'Enter' || e.isComposing) return
        e.preventDefault()
        if (!e.repeat) visit()
      })
    }
    const line = box('rn-note-coords', label('X', axes[0]), label('Y', axes[1]), go)
    let drawn
    refreshList = () => {
      const items = list(search.value)
      const signature = JSON.stringify([search.value, items.map(item => [item.id, item.text])])
      if (drawn === signature) return
      drawn = signature
      const old = rows.contains(document.activeElement) && document.activeElement.dataset.noteId
      const offset = rows.scrollTop
      rows.replaceChildren()
      if (!items.length) rows.append(note(search.value.trim()
        ? t('Подходящих заметок нет.') : t('Сейчас здесь нет заметок на видимых клетках.')))
      for (const item of items) {
        const row = control('row', button('', '', () => open(item.id), 'rn-flat'))
        row.dataset.noteId = item.id
        row.tabIndex = rows.childElementCount ? -1 : 0
        row.append(span('', coords(item)), span('', item.label))
        rows.append(row)
      }
      rows.scrollTop = offset
      if (old) (rows.querySelector('[data-note-id="' + old + '"]') ?? search).focus({ preventScroll: true })
    }
    // Keep coordinates one Tab past the results, even on a board with hundreds of notes.
    rows.addEventListener('focusin', e => {
      if (!e.target.dataset.noteId) return
      const last = rows.querySelector('button[tabindex="0"]')
      if (last) last.tabIndex = -1
      e.target.tabIndex = 0
    })
    rows.addEventListener('keydown', e => {
      if (!e.target.dataset.noteId || e.isComposing) return
      const next = {
        ArrowUp: e.target.previousElementSibling ?? search, ArrowDown: e.target.nextElementSibling,
        Home: rows.firstElementChild, End: rows.lastElementChild,
      }[e.key]
      if (!next?.focus) return
      e.preventDefault()
      next.focus()
    })
    search.addEventListener('input', () => { rows.scrollTop = 0; refreshList() })
    search.addEventListener('keydown', event => {
      if (event.isComposing) return
      if (event.key === 'Enter') {
        event.preventDefault()
        if (!event.repeat) rows.querySelector('button')?.click()
      }
      if (event.key === 'ArrowDown') { event.preventDefault(); rows.querySelector('button')?.focus() }
    })
    refreshList()
    present(t('Мои заметки'), search, search, rows,
      note(t('Введите координаты или откройте меню клетки правой кнопкой мыши.')), line, invalid)
    return true
  }

  function open(id) {
    if (!ready()) return false
    for (const row of store.values()) {
      if (row.id === id && can(row)) return edit(row, true)
    }
    return false
  }
  function edit(point, locate = false) {
    if (!can(point) || !begin()) return false
    refreshList = null
    const target = editing = { x: point.x, y: point.y }
    const original = store.at(target)
    if (locate) board.focus(target, true)
    const field = control('text', el('textarea'))
    field.maxLength = maxNoteLength
    field.placeholder = t('Запишите, что хотите запомнить.')
    field.value = original?.text ?? ''
    field.spellcheck = false
    field.autocomplete = 'off'
    const error = el('p', 'rn-personal-error')
    error.setAttribute('role', 'alert')
    const save = control('save', button(t('Сохранить'), 'check', () => commit(field.value), 'rn-primary'))
    save.setAttribute('aria-keyshortcuts', 'Control+Enter')
    save.dataset.npHint = t('Сохранить') + ' · Ctrl+Enter'
    const cancel = control('cancel', button(t('Отмена'), '', () => close(), 'rn-flat'))
    const actions = box('rn-note-actions', cancel, save)
    const question = box('rn-note-confirm', head(t('Удалить эту заметку?')))
    question.hidden = true
    function confirm(on) {
      question.hidden = !on
      actions.hidden = field.disabled = on
      if (on) question.querySelector('button').focus()
      else field.focus()
    }
    if (original) {
      actions.prepend(control('delete', button(t('Удалить'), '', () => confirm(true), 'rn-flat')))
      question.append(box('rn-note-actions',
        control('keep', button(t('Отмена'), '', () => confirm(false))),
        control('confirm', button(t('Удалить'), '', () => commit(null)))))
    }
    function commit(value) {
      if (editing !== target || !can(target)) return close(false)
      const result = store.change(target, original, value)
      if (result === 'empty' || result === 'full' || result === 'stale') {
        error.textContent = result === 'empty' ? t('Введите текст заметки.') :
          result === 'full' ? t('На карте уже {n} заметок. Удалите ненужную, чтобы добавить новую.', { n: maxNotes }) :
            t('Изменения в другом окне. Откройте заметку заново.')
        confirm(false)
        return
      }
      close()
      repaint()
      report(result === 'temporary' ? warning()
        : value === null ? t('Заметка удалена с устройства.') : t('Заметка сохранена на устройстве.'))
    }
    field.addEventListener('input', () => { error.textContent = '' })
    field.addEventListener('keydown', event => {
      if (event.ctrlKey && event.key === 'Enter' && !event.repeat && !event.isComposing) {
        event.preventDefault()
        commit(field.value)
      }
    })
    present(t('Заметка на клетке ({x}, {y})', target), field, label(t('Заметка'), field), error, actions, question)
    return true
  }

  function update(next, profileKey) {
    current = next?.view
    profile = profileKey
    const changed = store.switchTo(noteScope(current, profile))
    const identity = JSON.stringify([current?.sessionId, next?.me, next?.connectionId])
    trigger.hidden = !store.key()
    if (changed || context !== identity) {
      close(false)
      repaint()
    } else if (active()) {
      if (editing && !can(editing)) {
        close(false)
        report(t('Заметка на этой клетке больше недоступна.'))
      } else refreshList?.()
    }
    context = identity
  }
  function storageEvent(event) {
    if (!store.key() || (event.key !== null && event.key !== store.key())) return
    store.reload()
    repaint()
    refreshList?.()
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault()
    const keep = dialog.querySelector('.rn-note-confirm:not([hidden]) [data-note="keep"]')
    if (keep) keep.click()
    else close()
  })
  dialog.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.key !== 'Tab') return
    const first = dialog.querySelector('[data-note="close"]')
    const last = dialog.querySelector('.rn-note-confirm:not([hidden]) [data-note="confirm"]')
      ?? dialog.querySelector('[data-note="open"], [data-note="save"]')
    if (event.target !== (event.shiftKey ? first : last)) return
    event.preventDefault()
    const next = event.shiftKey ? last : first
    next.focus()
  })
  window.addEventListener('storage', storageEvent)
  function destroy() {
    window.removeEventListener('storage', storageEvent)
    close(false)
    dialog.remove()
    trigger.remove()
    grid.querySelectorAll('.rn-personal-marker').forEach(marker => marker.remove())
  }
  return { button: trigger, active, close, update, decorate, visible, can, has, list, open, show, edit, destroy }
}
