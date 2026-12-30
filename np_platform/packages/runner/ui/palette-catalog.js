import { t } from '../locale.js'
import { box, el, icon, input, matchesSource, searchTerms, select, span } from './widgets.js'

const kinds = ['type', 'template', 'personal', 'rules', 'campaign', 'pack']
const templates = ['template', 'personal']
const pageSize = 32

export function sourceRows(sources, favorites, recent, query, filter) {
  const tokens = searchTerms(query)
  const rows = []
  for (const source of sources) {
    const { id, kind } = source
    const favorite = favorites.includes(id), last = recent.indexOf(id)
    if (filter === 'pinned' && !favorite || filter === 'recent' && last < 0 ||
        filter === 'types' && kind !== 'type' || filter === 'templates' && !templates.includes(kind) ||
        filter === 'objects' && (kind === 'type' || templates.includes(kind))) continue
    if (!matchesSource(tokens, source)) continue
    const group = kinds.indexOf(kind)
    const rank = favorite && filter !== 'recent' ? -2 : last >= 0 ? -1 : group < 0 ? kinds.length : group
    rows.push({ source, favorite, last, rank })
  }
  return rows.sort((a, b) => a.rank - b.rank || (a.rank === -1 ? a.last - b.last : 0))
}

export function newCatalog() {
  return { query: '', filter: '', shown: pageSize, outside: false, repeat: false, count: '1' }
}

function subtitle(source, offMap) {
  const kind = {
    template: t('Шаблон автора'), personal: t('Мой шаблон'), type: t('Тип'),
    rules: t('Правила'), campaign: t('Кампания'), pack: t('Пакет'),
  }[source.kind]
  return [kind, source.type !== source.label && source.type, source.hidden && t('Скрыт'), offMap && t('Вне карты')]
    .filter(Boolean).join(' · ')
}

// Pointer capture stays inside the same table. No DataTransfer, serialized
// source or native drag into a different tab, and no new global listeners
// outside an actual press. The original source still goes to Workshop.
export function sourceDrag({ panel, placement, ready, commit, message }) {
  let stop
  function cancel() {
    if (!stop) return false
    stop()
    return true
  }
  function bind(pick, source) {
    pick.dataset.worldDraggable = ''
    const help = t('Перетащите на карту или выберите образец и щёлкните по клетке.')
    pick.dataset.npHint += ' · ' + help
    pick.setAttribute('aria-description', help)
    let suppress = false
    pick.addEventListener('dragstart', e => e.preventDefault())
    pick.addEventListener('click', event => {
      if (suppress && event.detail) {
        event.stopImmediatePropagation()
        event.preventDefault()
      }
      suppress = false
    }, true)
    pick.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || stop) return
      suppress = false
      if (!ready() || !placement.ready()) return
      const { pointerId, clientX, clientY } = event
      const scope = new AbortController()
      const listen = (element, type, cb) => element.addEventListener(type, cb,
        { capture: true, signal: scope.signal })
      let ghost, hint, marked, previous
      const valid = () => pick.isConnected && !panel.hidden && ready() && placement.ready()
      const clearCell = () => marked?.classList.remove('rn-drop-ok', 'rn-drop-no')
      function cleanup() {
        scope.abort()
        stop = undefined
        clearCell()
        ghost?.remove()
        panel.classList.remove('rn-world-folded')
        if (pick.hasPointerCapture(pointerId)) pick.releasePointerCapture(pointerId)
      }
      function abort() { suppress = true; cleanup() }
      function move(e) {
        if (e.pointerId !== pointerId) return
        if (!valid() || !(e.buttons & 1)) return abort()
        if (!ghost) {
          if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 6) return
          suppress = true
          try { pick.setPointerCapture(pointerId) } catch { return abort() }
          panel.classList.add('rn-world-folded')
          placement.begin()
          if (!valid()) return abort()
          hint = span('rn-muted')
          ghost = box('rn-source-drag', span('', source?.label || t('Пустая сущность')), hint)
          ghost.setAttribute('aria-hidden', 'true')
          placement.screen.append(ghost)
        }
        e.preventDefault()
        e.stopPropagation()
        const target = placement.cell(e)
        const id = target && target.x + ',' + target.y
        if (id !== previous || previous === undefined) {
          previous = id
          clearCell()
          marked = target && placement.board.querySelector('[data-cell="' + id + '"]')
          marked?.classList.add(target.cost ? 'rn-drop-ok' : 'rn-drop-no')
          hint.textContent = !target ? t('На карту · Esc') : target.cost ? id : t('Непроходимая клетка')
          ghost.classList.toggle('rn-negative', !!target && !target.cost)
        }
        const rect = placement.screen.getBoundingClientRect()
        const x = (e.clientX - rect.left) * placement.screen.offsetWidth / rect.width
        const y = (e.clientY - rect.top) * placement.screen.offsetHeight / rect.height
        const left = Math.max(0, Math.min(placement.screen.offsetWidth - ghost.offsetWidth, x + 14))
        const top = y - ghost.offsetHeight - 14
        ghost.style.transform = 'translate(' + left + 'px,' + Math.max(0, top < 0 ? y + 16 : top) + 'px)'
      }
      function up(e) {
        if (e.pointerId !== pointerId) return
        if (!ghost) return cleanup()
        e.preventDefault()
        e.stopPropagation()
        const target = valid() && e.button === 0 && placement.cell(e)
        cleanup()
        if (!target) return
        if (!target.cost) return message(t('Клетка непроходима. Выберите пол или освободите клетку кистью.'), true)
        commit(source, { x: target.x, y: target.y })
      }
      stop = abort
      listen(window, 'pointermove', move)
      listen(window, 'pointerup', up)
      listen(window, 'pointercancel', e => { if (e.pointerId === pointerId) abort() })
      listen(pick, 'lostpointercapture', abort)
      // A press on a different row also blurs the previous search input.
      // Only leaving the actual window should cancel that new press.
      listen(window, 'blur', e => { if (e.target === window) abort() })
      listen(window, 'resize', abort)
      listen(document, 'visibilitychange', abort)
      listen(window, 'keydown', e => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopImmediatePropagation()
          abort()
        } else if (ghost) {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
      })
    })
  }
  return { bind, cancel }
}

// The source reference is handed back intact. No default field, hidden
// flag, relation or other workshop data is inferred by the palette.
export function creationPanel({ body, model, map, favorites, recent, tool, choose, pin, drag, reload }) {
  const outside = model.outside || !map
  const blank = t('Создать пустую сущность…')
  const empty = tool('blank', blank, event => choose(null, outside, event.detail === 0), 'plus', blank, 'rn-primary')
  if (!outside) drag?.(empty, null)
  body.append(empty)
  if (map) {
    const choices = [false, true].map(off => {
      const label = off ? t('Вне карты') : t('На карте')
      const b = tool(off ? 'add-outside' : 'add-map', label, () => {
        model.outside = off
        model.repeat = false
        reload(false)
      }, null, label)
      b.setAttribute('aria-pressed', String(off === outside))
      return b
    })
    body.append(box('rn-world-segments', ...choices))
  }
  if (outside) {
    const count = input(model.count, 'number')
    count.min = '1'
    count.max = '64'
    count.step = '1'
    count.required = true
    count.dataset.world = 'create-count'
    count.addEventListener('input', () => { model.count = count.value })
    body.append(el('label', 'rn-world-amount', span('', t('Экземпляров · 1–64')), count))
  } else {
    const repeat = input('', 'checkbox')
    repeat.checked = model.repeat
    repeat.dataset.world = 'repeat'
    repeat.addEventListener('change', () => { model.repeat = repeat.checked })
    body.append(el('label', 'rn-world-repeat', repeat, t('Повторять до Esc')))
  }
  body.append(el('p', 'rn-world-hint', outside ?
    t('Выберите образец. Несколько экземпляров потребуют подтверждения.') :
    t('Перетащите образец или выберите клетку мышью либо стрелками и Enter.')))
  if (!model.enabled) return
  // The host can finish loading the catalog in the middle of a drag on
  // the always-available blank button. Replace only the progress message.
  const show = () => sourceList({ body, model, outside, favorites, recent, tool, choose, pin, drag, reload })
  if (!model.sources && !model.error) {
    const wait = el('p', 'rn-world-hint', t('Загрузка образцов…'))
    wait.setAttribute('role', 'status')
    body.append(wait)
    return () => {
      if (wait.parentNode !== body) return
      wait.remove()
      show()
    }
  }
  show()
}

function sourceList({ body, model, outside, favorites, recent, tool, choose, pin, drag, reload }) {
  if (model.error) {
    body.append(el('p', 'rn-world-hint rn-negative', model.error),
      tool('refresh-sources', t('Повторить'), () => reload(true), 'load', t('Повторить')))
    return
  }
  if (!model.sources.length) {
    body.append(el('p', 'rn-world-hint', t('Сохраните объект как шаблон в мастерской, чтобы использовать его здесь.')))
    return
  }
  const query = input(model.query, 'search', t('Имя, тип, ID, поле или значение'))
  query.dataset.world = 'find-source'
  query.setAttribute('aria-label', t('Поиск образцов'))
  const filter = select([['', t('Все')], ['pinned', t('Избранное')], ['recent', t('Недавние')],
    ['types', t('Типы')], ['templates', t('Шаблоны')], ['objects', t('Объекты')]], model.filter)
  filter.dataset.world = 'source-filter'
  filter.setAttribute('aria-label', t('Группа образцов'))
  const entries = box('rn-world-rows rn-world-catalog')
  entries.setAttribute('role', 'group')
  entries.setAttribute('aria-label', t('Образцы'))
  body.append(box('rn-world-query', query, filter), entries)
  const search = () => {
    model.query = query.value
    model.filter = filter.value
    model.shown = pageSize
    model.listTop = entries.scrollTop = 0
    show()
  }
  entries.addEventListener('scroll', () => {
    if (entries.isConnected) model.listTop = entries.scrollTop
  })
  query.addEventListener('input', search)
  filter.addEventListener('change', search)
  show()

  function show() {
    const rows = sourceRows(model.sources, favorites, recent, model.query, model.filter)
    if (!rows.length) {
      const empty = model.query ? t('Ничего не найдено.') : model.filter === 'pinned' ?
        t('Звезда рядом с образцом добавит его в избранное.') : model.filter === 'templates' ?
          t('Сохраните объект как шаблон в мастерской, чтобы использовать его здесь.') : t('Ничего не найдено.')
      entries.replaceChildren(el('p', 'rn-world-hint', empty))
      return
    }
    const items = []
    for (const { source, favorite, last } of rows.slice(0, model.shown)) {
      const off = outside || source.canPlace === false
      const name = source.label || source.id
      const detail = subtitle(source, off && !outside)
      const title = [name, detail, source.id].filter(Boolean).join(' · ')
      const pick = tool('use-source', title, event => choose(source, off, event.detail === 0), null, '', 'rn-flat')
      pick.dataset.id = source.id
      if (!off) drag?.(pick, source)
      const glyph = source.hidden ? 'blind' : last >= 0 ? 'time' : off ? 'chest' : 'place'
      pick.append(icon(glyph, 16), box('rn-world-name', span('', name), span('', detail)))
      const label = favorite ? t('Открепить {name}', { name }) : t('Закрепить {name}', { name })
      const star = tool('pin-source', label, () => pin(source.id), 'star', '', 'rn-flat')
      star.dataset.id = source.id
      star.setAttribute('aria-pressed', String(favorite))
      items.push(box('rn-world-candidate', pick, star))
    }
    if (rows.length > model.shown) {
      const title = t('Ещё {n}', { n: Math.min(pageSize, rows.length - model.shown) })
      const more = tool('more-sources', title, () => {
        const first = model.shown
        model.shown += pageSize
        show()
        entries.children[first]?.firstElementChild?.focus()
      }, null, title)
      items.push(more)
    }
    entries.replaceChildren(...items)
    if (model.listTop) entries.scrollTop = model.listTop
  }
}
