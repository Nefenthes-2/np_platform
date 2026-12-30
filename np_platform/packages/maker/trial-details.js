import { entityLabel } from './model.js'
import { badge, el, hint, input, span } from './ui.js'

// Each list keeps its own receipt order. There is no common timeline across lists.
const sections = [
  ['writes', 'Изменения по шагам'],
  ['recomputed', 'Пересчитанные поля'],
  ['events', 'События'],
  ['warnings', 'Предупреждения'],
  ['suppressed', 'Пропущенные повторы'],
]

function detailRow(source, key, item, index, { diff, fieldLabel }) {
  const li = el('li')
  li.value = index + 1
  if (key === 'warnings') {
    li.append(item)
  } else {
    // NP Script labels recalculations as id.field. Field names are identifiers.
    const dot = key === 'recomputed' ? item.lastIndexOf('.') : -1
    const { id, field } = dot < 0 ? item : { id: item.slice(0, dot), field: item.slice(dot + 1) }
    const label = field ? fieldLabel({ id, field }) : entityLabel(source, id)
    if (id) {
      li.dataset.trialEntity = id
      li.dataset.npHint = field ? id + '.' + field : id
    }
    if (field) li.dataset.trialField = field
    if (key === 'writes') li.append(diff(label, item.before, item.after))
    if (key === 'recomputed') li.append(label || item)
    if (key === 'events') li.append(label, span('mk-muted', ' · ' + item.name))
    if (key === 'suppressed') li.append(label, hint(item.path))
  }
  return { li, text: (li.dataset.npHint + ' ' + li.textContent).toLowerCase() }
}

function group(source, details, key, name, helpers) {
  const rows = details[key].map((item, index) => detailRow(source, key, item, index, helpers))
  const omitted = details.omitted?.[key]
  const total = omitted > 0 ? rows.length + ' из ' + (rows.length + omitted) : String(rows.length)
  const count = badge(total)
  const node = el('details', 'mk-trial-steps', el('summary', '', name, ' ', count),
    el('ol', '', rows.map(r => r.li)), omitted > 0 && hint('Ещё записей за пределами отчёта · ' + omitted))
  node.dataset.trialGroup = key
  return { node, rows, count, total }
}

function filter(groups) {
  const search = input('', 'Герой, поле или событие', 'search')
  search.setAttribute('aria-label', 'Поиск в подробностях')
  const empty = hint('Нет совпадений среди показанных записей.')
  empty.hidden = true
  // Enter in this field must not launch another trial.
  search.onkeydown = event => {
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) event.preventDefault()
  }
  let filtering = false
  search.oninput = () => {
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean)
    for (const g of groups) {
      if (!filtering) g.wasOpen = g.node.open
      let shown = 0
      for (const { li, text } of g.rows) {
        li.hidden = !words.every(word => text.includes(word))
        if (!li.hidden) shown++
      }
      g.count.textContent = words.length ? shown + ' из ' + g.rows.length : g.total
      g.node.hidden = shown === 0
      g.node.open = words.length ? shown > 0 : g.wasOpen
    }
    filtering = words.length > 0
    empty.hidden = groups.some(g => !g.node.hidden)
  }
  return [search, empty]
}

export function trialDetails(source, details, helpers) {
  const groups = sections.filter(([key]) => details[key]?.length)
    .map(([key, name]) => group(source, details, key, name, helpers))
  if (!groups.length) return document.createDocumentFragment()
  groups[0].node.open = true
  const total = groups.reduce((sum, g) => sum + g.rows.length, 0)
  const panel = el('details', 'mk-trial-details', el('summary', '', 'Подробности'),
    groups.length > 1 && hint('В каждом списке свой порядок записей.'),
    total >= 8 && filter(groups), groups.map(g => g.node))
  panel.ontoggle = () => {
    if (!panel.open) return
    const output = panel.closest('.mk-trial-output')
    if (output) output.scrollTop += panel.getBoundingClientRect().top - output.getBoundingClientRect().top - 6
  }
  return panel
}
