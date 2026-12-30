import { t } from '../locale.js'
import { box, el, icon, input, select, span } from './widgets.js'

const kinds = ['type', 'template', 'personal', 'rules', 'campaign', 'pack']
const templates = ['template', 'personal']
const pageSize = 32

export function sourceRows(sources, favorites, recent, query, filter) {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const rows = []
  for (const source of sources) {
    const { id, kind, type, label } = source
    const favorite = favorites.includes(id), last = recent.indexOf(id)
    if (filter === 'pinned' && !favorite || filter === 'recent' && last < 0 ||
        filter === 'types' && kind !== 'type' || filter === 'templates' && !templates.includes(kind) ||
        filter === 'objects' && (kind === 'type' || templates.includes(kind))) continue
    if (tokens.length) {
      const match = [label, type, id].join(' ').toLowerCase()
      if (!tokens.every(token => match.includes(token))) continue
    }
    const group = kinds.indexOf(kind)
    const rank = favorite && filter !== 'recent' ? -2 : last >= 0 ? -1 : group < 0 ? kinds.length : group
    rows.push({ source, favorite, last, rank })
  }
  return rows.sort((a, b) => a.rank - b.rank || (a.rank === -1 ? a.last - b.last : 0))
}

export function newCatalog() {
  return { query: '', filter: '', shown: pageSize, outside: false }
}

function subtitle(source, offMap) {
  const kind = {
    template: t('Шаблон автора'), personal: t('Мой шаблон'), type: t('Тип'),
    rules: t('Правила'), campaign: t('Кампания'), pack: t('Пакет'),
  }[source.kind]
  return [kind, source.type !== source.label && source.type, source.hidden && t('Скрыт'), offMap && t('Вне карты')]
    .filter(Boolean).join(' · ')
}

// The source reference is handed back intact. No default field, hidden
// flag, relation or other workshop data is inferred by the palette.
export function creationPanel({ body, model, map, favorites, recent, tool, choose, pin, reload }) {
  const outside = model.outside || !map
  const blank = t('Создать пустую сущность…')
  body.append(tool('blank', blank, () => choose(null, outside), 'plus', blank, 'rn-primary'))
  if (map) {
    const choices = [false, true].map(off => {
      const label = off ? t('Вне карты') : t('На карте')
      const b = tool(off ? 'add-outside' : 'add-map', label, () => {
        model.outside = off
        reload(false)
      }, null, label)
      b.setAttribute('aria-pressed', String(off === outside))
      return b
    })
    body.append(box('rn-world-segments', ...choices))
  }
  body.append(el('p', 'rn-world-hint', outside ?
    t('Объект появится в списке. Его можно настроить в мастерской.') :
    t('Выберите образец, затем клетку. Объекты без координат создаются вне карты.')))
  if (!model.enabled) return
  if (model.error) {
    body.append(el('p', 'rn-world-hint rn-negative', model.error),
      tool('refresh-sources', t('Повторить'), () => reload(true), 'load', t('Повторить')))
    return
  }
  if (!model.sources) {
    const wait = el('p', 'rn-world-hint', t('Загрузка образцов…'))
    wait.setAttribute('role', 'status')
    body.append(wait)
    return
  }
  if (!model.sources.length) {
    body.append(el('p', 'rn-world-hint', t('Сохраните объект как шаблон в мастерской, чтобы использовать его здесь.')))
    return
  }
  const query = input(model.query, 'search', t('Имя, тип или ID'))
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
    entries.scrollTop = 0
    show()
  }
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
      const pick = tool('use-source', title, () => choose(source, off), null, '', 'rn-flat')
      pick.dataset.id = source.id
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
  }
}
