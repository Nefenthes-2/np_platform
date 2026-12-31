import { t } from '../locale.js'
import { box, el, fieldKeywords, head, icon, input, note, select, span } from './widgets.js'
import { action, entityForm, formulaForm, mapForm, marked, objectForm } from './workshop-forms.js'
import { bindWorkshopName } from './workshop-rename.js'
import { findRows, groupLabels } from './workshop-model.js'

const sources = {
  personal: ['Мои шаблоны', 'star'], template: ['Шаблоны автора', 'book'],
  type: ['Типы', 'layout'], rules: ['Правила', 'list'], campaign: ['Кампания', 'flag'], pack: ['Пакеты', 'chest'],
}

function rowOf(item, group, title, detail, glyph, extra = '') {
  return { item, group, title, detail, glyph, search: [title, detail, group, extra].join(' ').toLowerCase() }
}

function catalogue(tab, data) {
  switch (tab) {
    case 'objects':
      return data.entities.map(e => rowOf(e, '', e.label,
        [e.blank ? t('Пустой объект') : e.type, e.id].join(' · '), e.hidden ? 'blind' : e.position ? 'map' : 'chest'))
    case 'formulas':
      return data.formulas.map(f => rowOf(f, '', f.label, f.group,
        f.original === f.expression ? 'dice' : 'edit', f.expression))
    default: {
      const rows = []
      for (const [kind, [title, glyph]] of Object.entries(sources)) {
        const name = t(title)
        for (const s of data.sources) {
          if (s.kind !== kind) continue
          const type = s.blank ? t('Пустой объект') : s.type
          rows.push(rowOf(s, name, s.label, s.label === type ? '' : type, glyph, s.id + ' ' + fieldKeywords(s)))
        }
      }
      return rows
    }
  }
}

function picker(tab, rows, choose, rename) {
  const hasBlank = tab === 'create' || tab === 'convert'
  const title = tab === 'formulas' ? t('Поиск по формулам') :
    tab === 'objects' ? t('Поиск объектов') : t('Поиск образцов')
  const search = marked(input('', 'search', title), 'search')
  search.setAttribute('aria-label', title)
  const filter = marked(select([['', t('Все источники')], ...Object.entries(sources)
    .filter(([kind]) => rows.some(row => row.item.kind === kind))
    .map(([kind, [text]]) => [kind, t(text)])]), 'filter')
  filter.setAttribute('aria-label', t('Источник'))
  const list = box('rn-ws-list')
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', title)
  const empty = box('rn-ws-empty', icon('book', 24), note(t('Источники появятся здесь, когда вы добавите правила или сохраните шаблон.')))
  const blank = action('blank', tab === 'convert' ? t('Свои поля') : t('Пустой объект'), 'plus', () => choose(null), 'rn-ws-blank')
  const count = span('rn-muted')
  count.setAttribute('role', 'status')
  const node = box('rn-ws-shelf', hasBlank && blank,
    rows.length > 0 && search, filter.length > 2 && filter,
    rows.length > 0 && count, rows.length ? list : empty)
  const buttons = new Map()
  let current
  function selectRow(item, reveal = false) {
    current = item
    const active = (item && buttons.get(item)) || list.querySelector('.rn-ws-row')
    for (const [row, b] of buttons) {
      b.setAttribute('aria-pressed', String(row === item))
      b.tabIndex = row === null || b === active ? 0 : -1
    }
    if (reveal) buttons.get(item)?.scrollIntoView({ block: 'nearest' })
  }
  function show() {
    const found = findRows(rows, search.value).filter(row => !filter.value || row.item.kind === filter.value)
    count.hidden = !filter.value && !search.value
    count.textContent = t('Найдено · {n}', { n: found.length })
    list.replaceChildren()
    list.scrollTop = 0
    buttons.clear()
    if (hasBlank) buttons.set(null, blank)
    if (!found.length) list.append(note(t('Ничего не найдено.')))
    let index = 0, group
    function more() {
      const start = index
      for (const row of found.slice(start, start + 60)) {
        if (row.group && group !== row.group) list.append(el('h3', '', row.group))
        group = row.group
        const b = action(hasBlank ? 'source' : tab === 'objects' ? 'entity' : 'formula', '', '',
          () => choose(row.item), 'rn-ws-row')
        b.dataset.id = row.item.id
        if (hasBlank) b.dataset.kind = row.item.kind
        const caption = span('', row.title)
        if (tab === 'objects') bindWorkshopName(row.item, rename, caption, b)
        b.append(icon(row.glyph, 16), box('', caption, row.detail && span('rn-muted', row.detail)))
        b.dataset.npHint = [row.title, row.detail].filter(Boolean).join(' · ')
        buttons.set(row.item, b)
        list.append(b)
        index++
      }
      if (index < found.length) {
        const next = action('more', t('Показать ещё'), 'next', () => { next.remove(); more() }, 'rn-flat')
        list.append(next)
      }
      selectRow(current)
      if (start) buttons.get(found[start].item)?.focus()
    }
    more()
  }
  search.onkeydown = event => {
    if (event.ctrlKey || event.metaKey || event.isComposing || event.repeat) return
    const first = list.querySelector('.rn-ws-row')
    if (!first || !['ArrowDown', 'Enter'].includes(event.key)) return
    event.preventDefault()
    first.focus()
    if (event.key === 'Enter') first.click()
  }
  list.onkeydown = event => {
    const rows = [...list.querySelectorAll('button')]
    const index = rows.indexOf(event.target)
    if (index < 0) return
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (typeof next !== 'number') return
    event.preventDefault()
    if (next < 0) search.focus()
    else rows[next]?.focus()
  }
  search.oninput = filter.onchange = show
  show()
  return { node, selectRow, search }
}

function groupOffer(data, preview) {
  const names = groupLabels(data)
  if (!names) return
  const add = action('group', t('Добавить связанные образцы'), 'link', () => preview({ kind: 'group' }), 'rn-network')
  const titles = names.slice(0, 3).join(' · ')
  const rest = names.length > 3 && span('rn-good', t('ещё {n}', { n: names.length - 3 }))
  const added = box('rn-ws-group-names', span('', titles), rest)
  added.dataset.npHint = titles
  const title = box('rn-ws-line', add, span('rn-muted', t('Образцов · {n}', { n: names.length })))
  return box('rn-ws-group', title, added,
    note(t('Вся группа появится вне карты. Управление останется у ведущего.')))
}

function split(tab, data, options, { change, preview, inspect, access, clear, rename }, target) {
  const rows = catalogue(tab, data)
  // An object selected on the board may be beyond the first page.
  const wanted = tab === 'objects' ? options.id : tab === 'create' ? options.source : undefined
  const selected = wanted ? rows.findIndex(row => row.item.id === wanted) : -1
  if (selected > 0) rows.unshift(...rows.splice(selected, 1))
  const creating = tab === 'create' || tab === 'convert'
  if (!creating && !rows.length) {
    const empty = tab === 'objects'
      ? [t('На столе ещё нет объектов'), t('Начните с пустого объекта или выберите образец.')]
      : [t('Нет доступных формул'), t('Здесь можно менять существующие выражения NP Script. Формулы задаёт автор правил.')]
    return { node: box('rn-ws-empty', icon(tab === 'objects' ? 'chest' : 'dice', 38), head(empty[0]), note(empty[1]),
      action('go-create', t('Создать объект'), 'plus', () => change('create'))) }
  }
  const main = box('rn-ws-main')
  const offer = tab === 'create' && groupOffer(data, preview)
  const toggle = action('picker', '', '', () => expand(!expanded), 'rn-ws-toggle')
  const shelf = picker(tab, rows, choose, rename)
  const node = box('rn-ws-split', toggle, shelf.node, main)
  const draft = tab === 'create' && options.participant ? { participant: true } : {}, formulas = new Map()
  let editor, expanded = false, current
  const initial = creating && selected < 0 ? null : rows[0].item
  function expand(on) {
    expanded = on
    node.classList.toggle('rn-ws-picking', on)
    toggle.setAttribute('aria-expanded', String(on))
    if (on) {
      shelf.selectRow(current, true)
      ;(shelf.search.isConnected ? shelf.search : shelf.node.querySelector('button'))?.focus()
    } else toggle.focus()
  }
  function choose(item) {
    if (item !== current) {
      editor?.keep?.()
      current = item
      shelf.selectRow(item)
      if (creating) editor = objectForm({ data, options, target, source: item, draft, change, preview })
      else if (tab === 'objects') editor = entityForm({ entity: item, access, rename, refresh: () => { if (main.isConnected && current === item) clear(true) },
        convert: () => change('convert', item), inspect: inspect && (() => inspect(item.id)) })
      else editor = formulaForm(item, formulas)
      main.replaceChildren(editor.node)
      if (main.isConnected) clear(!!editor.read)
      if (offer) main.prepend(offer)
      main.scrollTop = 0
      const text = item?.label ?? (target ? t('Выбрать образец') : t('Пустой объект'))
      toggle.replaceChildren(icon(creating ? 'book' : 'list'), span('rn-caption', text), icon('next'))
      toggle.setAttribute('aria-label', t('Выбрать из списка · {name}', { name: text }))
    }
    if (expanded) expand(false)
  }
  choose(initial)
  toggle.setAttribute('aria-expanded', 'false')
  return {
    node, get read() { return editor.read }, get reason() { return editor.reason?.() },
    back() {
      if (!expanded) return false
      expand(false)
      return true
    },
    mounted: () => shelf.selectRow(current, true),
  }
}

let panelNumber = 0

export function workshopCatalog(data, options, { preview, inspect, access, clear, rename }) {
  const tabs = el('div', 'rn-ws-tabs'), panel = box('rn-ws-panel')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', t('Разделы мастерской'))
  panel.setAttribute('role', 'tabpanel')
  panel.id = 'rn-workshop-' + ++panelNumber
  const pages = new Map(), buttons = new Map()
  let active, current
  function change(tab, target) {
    active = tab
    const key = tab === 'convert' ? 'objects' : tab
    for (const [name, b] of buttons) {
      b.setAttribute('aria-selected', String(name === key))
      b.tabIndex = name === key ? 0 : -1
    }
    if (!pages.has(tab) || target) {
      const page = tab === 'map' ? mapForm(data.grids) :
        split(tab, data, options, { change, preview, inspect, access, clear, rename }, target)
      pages.set(tab, page)
    }
    current = pages.get(tab)
    panel.dataset.workshopPage = tab
    panel.setAttribute('aria-labelledby', buttons.get(key).id)
    panel.replaceChildren(current.node)
    current.mounted?.()
    clear(!!current.read)
    if (tabs.isConnected) buttons.get(key).focus({ preventScroll: true })
  }
  function tab(name, caption, glyph, count) {
    const b = action(name, caption, glyph, () => change(name))
    b.id = panel.id + '-' + name
    b.setAttribute('role', 'tab')
    b.setAttribute('aria-controls', panel.id)
    if (count != null) b.append(span('rn-ws-count', count))
    tabs.append(b)
    buttons.set(name, b)
  }
  tab('create', t('Создать'), 'plus')
  tab('objects', t('Объекты'), 'chest', data.entities.length)
  tab('formulas', t('Формулы'), 'dice', data.formulas.length)
  if (data.canAddMap && !data.map) tab('map', t('Создать карту'), 'map')
  tabs.onkeydown = event => {
    const keys = [...buttons.keys()]
    const i = keys.indexOf(active === 'convert' ? 'objects' : active)
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: keys.length - 1 }[event.key]
    if (typeof next !== 'number') return
    event.preventDefault()
    change(keys[(next + keys.length) % keys.length])
  }
  const node = box('rn-ws-editor', tabs, panel)
  change(options.id && data.entities.some(e => e.id === options.id) ? 'objects' : 'create')
  return {
    node,
    read: () => current.read?.(),
    get reason() { return current.reason },
    back() {
      if (current.back?.()) return true
      if (active !== 'convert') return false
      change('objects')
      return true
    },
    mounted: () => current.mounted?.(),
  }
}
