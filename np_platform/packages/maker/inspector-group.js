import { catalogue, entityLabel } from './model.js'
import { chooseIds, clearSelection, selectionIds, toggleId } from './selection.js'
import { inspectorUI, literal } from './selection-ui.js'
import { clearButton, inspectedPanel } from './inspector-cell.js'
import { propertyList } from './inspector-fields.js'
import { badge, box, button, el, fieldSearch, heading, hint, mini, portrait, row, span, spacer, stack } from './ui.js'

function bulkCommand(id, label, action) {
  const b = button(label, '', action)
  b.dataset.maker = id
  return b
}

// Scope "visible" to the scroll viewport of the actual list, including a
// detached and resized panel. Filtering alone is not a visibility test.
function visibleRows(items, region) {
  const view = region.getBoundingClientRect()
  const parents = [region.closest('.mk-left'), region.closest('.np-maker')].filter(Boolean)
  const limits = [view, ...parents.map(node => node.getBoundingClientRect())]
  const top = Math.max(0, ...limits.map(r => r.top))
  const bottom = Math.min(innerHeight, ...limits.map(r => r.bottom))
  return items.filter(node => {
    const rect = node.getBoundingClientRect()
    return rect.bottom > top && rect.top < bottom && rect.width > 0
  })
}

export function selectionActions(ctx, items) {
  const matching = () => items.filter(node => !node.hidden)
  function pick(all) {
    const rows = matching()
    const targets = all || !rows.length ? rows : visibleRows(rows, rows[0].parentNode)
    if (!targets.length) return
    ctx.go({ ...chooseIds(targets.map(node => node.dataset.entity)), multiple: true })
  }
  return inspectorUI(box('mk-list-selection',
    bulkCommand('select-visible', 'Выбрать видимые', () => pick(false)),
    bulkCommand('select-found', 'Все найденные', () => pick(true)),
    bulkCommand('select-none', 'Снять выбор', () => ctx.go({ ...clearSelection(), multiple: false }))))
}

export function filterEntities(ctx, left, items) {
  const search = left.querySelector('input[type=search]')
  const filter = search.oninput
  const { state } = ctx
  search.value = state.entityQuery || ''
  search.dataset.maker = 'entity-query'
  const note = inspectorUI(button('', '', () => {
    search.value = ''
    search.oninput()
    search.focus()
  }, 'mk-subtle mk-hidden-matches', 'Сбросить фильтр'))
  search.after(note)
  search.oninput = () => {
    state.entityQuery = search.value
    filter()
    const outside = items.filter(item => item.hidden && item.getAttribute('aria-pressed') === 'true').length
    note.hidden = !outside
    note.replaceChildren(span('', 'Выбрано вне фильтра'), badge(outside))
    for (const command of left.querySelectorAll('[data-maker=select-visible],[data-maker=select-found]'))
      command.disabled = !items.some(node => !node.hidden)
  }
  search.oninput()
  search.onkeydown = event => {
    if (event.key === 'Escape' && search.value) {
      event.preventDefault()
      search.value = ''
      search.oninput()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      items.find(item => !item.hidden)?.focus()
    }
  }
}

export function groupPanel(ctx, ...actions) {
  const { state } = ctx
  const ids = selectionIds(state)
  const names = ids.slice(0, 3).map(id => entityLabel(ctx.source, id))
  const summary = button('', 'people', () => ctx.go({ page: 'entities' }), 'mk-subtle mk-group-open',
    'Список выбранных сущностей')
  summary.dataset.maker = 'selected-entities'
  summary.append(literal(names.join(', ') + (ids.length > names.length ? ' …' : '')))
  const panel = inspectedPanel(state,
    heading(['Выбрано', ' · ', literal(ids.length)], ...actions, clearButton(ctx)),
    state.page === 'map' && summary, propertyList(ctx, ids))
  panel.dataset.selectedCount = ids.length
  return panel
}

export function groupPage(ctx, left) {
  const entries = catalogue(ctx.source)
  const ids = selectionIds(ctx.state)
  const rows = ids.map(id => {
    const label = entityLabel(ctx.source, id)
    const type = entries.get(id)?.entity?.type
    const single = button('', '', () => ctx.go({ ...chooseIds([id]), multiple: false }), 'mk-subtle mk-open-member',
      'Выбрать только эту сущность')
    single.append(portrait(ctx.source, id), box('mk-member-name', literal(label, 'strong'),
      literal([type, id].filter(Boolean).join(' · '), 'small')))
    const remove = mini('Убрать из выбора', 'close', () => ctx.go(toggleId(ctx.state, id)))
    const item = row(single, spacer(), remove)
    item.dataset.inspectorMember = id
    item.dataset.fieldText = [label, type, id].join(' ')
    return item
  })
  const find = fieldSearch(rows, null, ctx.state.memberSearch ??= {}, 'members')
  if (find) {
    const control = find.querySelector('input')
    control.placeholder = 'Найти среди выбранных…'
    control.setAttribute('aria-label', 'Поиск среди выбранных')
    control.dataset.maker = 'find-selected'
  }
  const main = inspectorUI(stack(heading('Выбранные сущности', badge(ids.length)),
    hint('Меняйте общие свойства справа. Щелчок по имени оставит одну сущность.'),
    find, el('section', 'mk-member-list', rows)))
  return { left, main, side: groupPanel(ctx) }
}
