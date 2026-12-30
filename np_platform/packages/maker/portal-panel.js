import { list, record } from './model.js'
import { box, button, el, hint, icon, input, labeled, mini, pair, row, select, span, spacer, toggle } from './ui.js'
import { mapDefaults } from './portal-model.js'

const tag = (node, id, run) => {
  node.dataset.portal = id
  if (run) node.onchange = () => run(node.value)
  return node
}

function choice(t, items, value) {
  if (value != null && !items.some(([id]) => id === value))
    items.unshift([value, t('missing', value)])
  return select(items, value, false)
}

function coordinate(value, max) {
  const node = input(value, '', 'number')
  node.step = 1
  node.min = 0
  if (max) node.max = max - 1
  return node
}

const line = (glyph, name) => box('pg-subhead', icon(glyph, 16), span('', name))
const advisory = (text, action) => box('pg-caution', icon('alert', 16), box('', text, action))
const boardOptions = graph => Array.from(graph.boards, ([id, b]) => [id, b.label === id ? id : b.label + ' · ' + id])

// Kept in the footer while the inspector scrolls. A label alone is ambiguous
// when several doors lead to the same floor or a passage has been reversed.
export function passageText(graph, index, t) {
  const link = graph.scene.portals?.[index]
  if (!link) return ''
  function side(end) {
    const board = graph.boards.get(end?.board)
    const door = board?.doors.find(d => d.id === end?.zone)
    return t('tile', board?.label ?? end?.board ?? '…', door?.label ?? end?.zone ?? '…',
      end?.spawn?.x ?? '…', end?.spawn?.y ?? '…')
  }
  const condition = link.when && graph.conditions.find(c => c.id === link.when.id && c.field === link.when.field)
  const value = t(link.when?.equals === false ? 'no' : 'yes')
  const note = link.when ? t('withCondition', (condition?.name ?? link.when.id) + ' · ' +
    (condition?.label ?? link.when.field) + ' = ' + value) : t('always')
  return side(link.from) + (link.twoWay ? ' ↔ ' : ' → ') + side(link.to) + ' · ' + note
}

function issuesPanel(graph, t, actions) {
  const parts = [line('route', t('diagnostics')), hint(t('via'))]
  if (graph.issues.length) parts.push(line('alert', t('errors')))
  for (const issue of graph.issues) {
    const stale = issue.board && !graph.boards.has(issue.board) && issue.path.startsWith('boardLayout.')
    const repair = stale ? button(t('stale'), 'erase', () => actions.prune(issue.board)) :
      issue.index != null ? button(t('repair'), 'edit', () => actions.pick(issue.index)) :
      issue.board && graph.boards.has(issue.board) ? button(t('repair'), 'map', () => actions.board(issue.board)) : null
    parts.push(advisory(box('', t.issue(issue), el('small', '', issue.path)), repair))
  }
  if (graph.unreachable.length) {
    parts.push(line('lock', t('noPath')))
    for (const id of graph.unreachable) {
      parts.push(tag(button(graph.boards.get(id).label, 'map', () => actions.focus(id)), 'unreachable'))
    }
  }
  const closed = graph.edges.filter(edge => edge.valid &&
    (edge.hiddenFrom || edge.hiddenTo || edge.blockedFrom || (edge.twoWay && edge.blockedTo)))
  if (closed.length) parts.push(line('lock', t('blocked')))
  for (const e of closed) parts.push(linkButton(graph, e, t, actions))
  if (!graph.issues.length && !closed.length && !graph.unreachable.length)
    parts.push(box('mk-ok', t('clean')))
  parts.push(line('link', t('links')), graph.edges.length ? graph.edges.map(e => linkButton(graph, e, t, actions)) :
    hint(t('noLink')))
  return parts
}

function linkButton(graph, edge, t, actions) {
  const link = graph.scene.portals[edge.index]
  const blocked = edge.hiddenFrom || edge.hiddenTo || edge.blockedFrom || (edge.twoWay && edge.blockedTo)
  const name = link?.label || edge.id || t('linkName', edge.index + 1)
  const node = button('', !edge.valid ? 'alert' : blocked ? 'lock' : 'link', () => actions.pick(edge.index),
    'pg-link-item', t('inspectLink', name) + ' · ' + passageText(graph, edge.index, t))
  const ends = [link?.from, link?.to].map(end => {
    const b = graph.boards.get(end?.board)
    return [b?.label || end?.board, b?.doors.find(z => z.id === end?.zone)?.label || end?.zone].join(' · ')
  })
  node.append(box('', span('', name), el('small', '', (edge.id || '') + ' · ' + ends.join(edge.twoWay ? ' ↔ ' : ' → '))))
  node.dataset.edge = edge.index
  return node
}

function destinations(graph, state, t, actions) {
  const choices = boardOptions(graph).filter(([id]) => id !== state.board)
  const add = tag(button(t('addAndLink'), 'plus', actions.add, choices.length ? '' : 'mk-primary'), 'add-linked')
  if (!choices.length) return [hint(t('sourceOnly')), add]
  const target = state.destination
  const board = graph.boards.get(target?.board)
  const map = tag(select([['', t('chooseMap')], ...choices], target?.board ?? ''), 'target-map',
    id => actions.destination(id))
  const doors = (board?.doors ?? []).map(d => [d.id, d.label + (d.hidden ? ' · ' + t('hidden') : '') + ' · ' + d.id])
  if (board && !board.locked) doors.push(['', t('fresh')])
  const door = tag(select(doors, target?.zone ?? '', false), 'target-zone',
    zone => actions.destination(board.id, zone))
  const join = tag(button(t('join'), 'link', () => actions.connect(state.origin, target), 'mk-primary'), 'join')
  door.disabled = join.disabled = !doors.length
  const entrance = board?.doors.find(d => d.id === target?.zone)
  return [box('pg-destination', labeled(t('destination'), map), labeled(t('destinationDoor'), door),
    board?.locked && !doors.length && advisory(t('boundEdit', board.label)),
    entrance?.hidden && warning(board, entrance, t, actions), row(join, add))]
}

function cardPanel(graph, state, t, actions) {
  const board = graph.boards.get(state.board)
  if (!board) return [hint(t('noMap')), tag(button(t('first'), 'plus', actions.add, 'mk-primary'), 'first')]
  const { id, doors, layout, label } = board
  const origin = state.origin ?? { board: id, zone: doors[0]?.id }
  const here = doors.find(z => z.id === origin.zone)
  const items = doors.map(d => [d.id, d.label + (d.hidden ? ' · ' + t('hidden') : '') + ' · ' + d.id])
  if (!board.locked) items.push(['', origin.cell ? t('emptySlot', origin.cell.x, origin.cell.y) : t('fresh')])
  const door = tag(choice(t, items, origin.zone ?? ''), 'origin', zone =>
    actions.arm({ board: id, zone: zone || undefined, create: !zone }))
  const start = tag(button(state.armed ? t('cancelLink') : t('link'), state.armed ? 'close' : 'link',
    () => state.armed ? actions.board(id) : actions.arm(origin), state.armed ? '' : 'mk-primary'), 'start')
  start.disabled = !state.armed && (graph.readOnly || (board.locked && !doors.length))
  const parts = [
    line(board.key == null ? 'flag' : 'map', state.armed ? t('sourceLocation', label) : label),
    board.binding && hint(t('bound', board.binding)),
    here?.hidden && warning(board, here, t, actions),
    board.locked && !doors.length && advisory(t('boundEdit', label)),
    graph.readOnly && advisory(t('readOnly')),
    items.length > 0 && labeled(t('source'), door), start,
    state.armed ? destinations(graph, state, t, actions) : hint(t('freshHint')),
  ]
  if (board.key != null) {
    const edit = tag(input(label), 'map-label', value => actions.label(id, value))
    edit.maxLength = 120
    parts.push(labeled(t('name'), edit))
  }
  const fields = ['region', 'floor', 'location'].map(field => {
    const edit = tag(input(layout?.[field] ?? '', t('none')), field, value => actions.group(id, field, value.trim()))
    edit.maxLength = 120
    const values = new Set([...graph.boards.values()].map(item => item.layout?.[field]).filter(Boolean))
    const suggestions = el('datalist')
    suggestions.id = 'pg-' + field
    for (const item of values) suggestions.append(new Option(item, item))
    edit.setAttribute('list', suggestions.id)
    return box('', labeled(t(field), edit), suggestions)
  })
  const links = graph.edges.filter(e => e.from === id || e.to === id)
  parts.push(line('link', t('links')), links.length ? links.map(e => linkButton(graph, e, t, actions)) : hint(t('noLink')),
    line('floor', t('site')), pair(fields[0], fields[1]), fields[2])
  return parts
}

function warning(board, door, t, actions) {
  const show = board.locked ? hint(t('boundEdit', board.label)) :
    tag(button(t('show', door.label), 'eye', () => actions.show(board.id, door.id)), 'reveal')
  return advisory(t('hiddenDoor', board.label, door.label), show)
}

function endPanel(graph, state, side, t, actions) {
  const link = graph.scene.portals[state.index]
  const end = link?.[side]
  const board = graph.boards.get(end?.board)
  const options = boardOptions(graph)
  if (!board) options.unshift(['', t('chooseMap')])
  const selectMap = tag(choice(t, options, end?.board ?? ''), side + '-map',
    id => actions.end(side, { board: id }))
  const other = link[side === 'to' ? 'from' : 'to']?.board
  for (const option of selectMap.options) if (option.value === other) option.disabled = true
  const doors = (board?.doors ?? []).map(d => [d.id, d.label + ' · ' + d.id])
  if (board && !board.locked) doors.push(['', t('fresh')])
  const selectDoor = tag(choice(t, doors, end?.zone), side + '-zone',
    zone => actions.end(side, { board: board.id, zone: zone || undefined, create: !zone }))
  selectDoor.disabled = !board || !doors.length
  const heading = t(side)
  const aim = tag(mini(heading + ' · ' + t('pick'), 'aim', () => actions.aim(side)), side + '-aim')
  aim.disabled = !board
  aim.setAttribute('aria-pressed', String(state.target === side && !state.moving))
  const move = tag(button(t('move'), 'zone', () => actions.aim(side, true), 'mk-subtle'), side + '-move')
  move.setAttribute('aria-label', heading + ' · ' + t('move'))
  move.disabled = !board || board.locked || !board.doors.some(d => d.id === end?.zone)
  move.setAttribute('aria-pressed', String(state.target === side && !!state.moving))
  const x = coordinate(end?.spawn?.x, board?.width), y = coordinate(end?.spawn?.y, board?.height)
  x.disabled = y.disabled = !board
  const update = () => actions.spawn(side, { x: x.value === '' ? null : Number(x.value), y: y.value === '' ? null : Number(y.value) })
  tag(x, side + '-x', update)
  tag(y, side + '-y', update)
  selectMap.setAttribute('aria-label', heading + ' · ' + t('map'))
  selectDoor.setAttribute('aria-label', heading + ' · ' + t('door'))
  const arrival = side === 'from' && !link.twoWay ? t('outOnly') : t('landing')
  const look = board && tag(mini(t('pickMap', board.label), 'map', () => actions.look(board.id),
    'mk-subtle'), side + '-focus')
  const result = box('pg-end', box('pg-end-head', line('place', heading), spacer(), look, move), pair(selectMap, selectDoor),
    box('pg-spawn-fields', span('', arrival), labeled('X', x), labeled('Y', y), aim))
  result.setAttribute('role', 'group')
  result.setAttribute('aria-label', heading)
  for (const [field, axis] of [[x, 'X'], [y, 'Y']]) field.setAttribute('aria-label', heading + ' · ' + arrival + ' · ' + axis)
  if (state.target === side && state.moving && !move.disabled) {
    const anchor = board.doors.find(d => d.id === end.zone)?.cells?.[0]
    const col = tag(coordinate(anchor?.x, board.width), side + '-move-x')
    const rowIndex = tag(coordinate(anchor?.y, board.height), side + '-move-y')
    col.required = rowIndex.required = true
    const send = tag(button(t('setPoint'), null, () => {
      if (col.reportValidity() && rowIndex.reportValidity())
        actions.relocate(end, { x: col.valueAsNumber, y: rowIndex.valueAsNumber })
    }, 'mk-primary'), side + '-move-apply')
    result.append(box('pg-move-fields', span('', t('doorPosition')), labeled('X', col), labeled('Y', rowIndex), send))
  }
  return result
}

export function linkProblems(graph, index, t) {
  return graph.issues.filter(i => i.index === index || i.code === 'SELECTOR').map(i => advisory(t.issue(i)))
}

function edgePanel(graph, state, t, actions) {
  const edge = graph.edges[state.index], link = graph.scene.portals[edge.index]
  const parts = [row(tag(button(t('back'), 'map', () => actions.board(state.board), 'mk-subtle'), 'back'),
    spacer(), tag(mini(t('remove'), 'trash', actions.confirm, 'mk-danger'), 'remove'))]
  if (state.confirm) {
    parts.push(box('pg-delete', hint(t('confirm')), row(
      tag(button(t('sure'), 'trash', actions.remove, 'mk-danger'), 'delete'),
      tag(button(t('return'), '', actions.confirm), 'keep'))))
  }
  if (!record(link)) return parts
  const a = graph.boards.get(edge.from), b = graph.boards.get(edge.to)
  for (const side of ['from', 'to']) {
    const end = link[side]
    const board = graph.boards.get(end?.board), door = board?.doors.find(z => z.id === end?.zone)
    if (!door) continue
    if (door.hidden) parts.push(warning(board, door, t, actions))
    else if (side === 'from' ? edge.blockedFrom : edge.twoWay && edge.blockedTo)
      parts.push(advisory(t('closedDoor', board.label, door.label)))
  }
  parts.push(box('pg-faults', linkProblems(graph, edge.index, t)))
  const name = tag(input(link.label), 'link-name', value => actions.patch({ label: value }, true))
  name.maxLength = 120
  if (graph.issues.some(i => i.index === edge.index && i.path.endsWith('.id'))) {
    const id = tag(input(link.id), 'link-id', value => actions.patch({ id: value }, true))
    parts.push(labeled(t('linkId'), id))
  }
  const both = toggle(t('both'), link.twoWay)
  tag(both.control, 'two-way', () => actions.patch({ twoWay: both.value }))
  parts.push(labeled(t('label'), name), row(both.node, spacer(),
    tag(button(t('reverse'), 'redo', actions.reverse, 'mk-subtle'), 'reverse')))
  parts.push(endPanel(graph, state, 'from', t, actions), endPanel(graph, state, 'to', t, actions))
  const options = [['', t('always')]]
  let current = link.when === undefined ? '' : (link.when?.id + ' · ' + link.when?.field)
  graph.conditions.forEach(({ id, name, field, label }, i) => {
    options.push([String(i), name + ' · ' + label + (id === name && field === label ? '' : ' (' + id + ' · ' + field + ')')])
    if (link.when?.id === id && link.when?.field === field) current = String(i)
  })
  const when = tag(choice(t, options, current), 'when', value => actions.when(value === '' ? null : graph.conditions[Number(value)]))
  when.dataset.npHint = when.selectedOptions[0]?.textContent || t('trigger')
  const trigger = labeled(t('trigger'), when)
  if (link.when !== undefined) {
    const required = tag(select([['true', t('yes')], ['false', t('no')]],
      String(link.when?.equals ?? true), false), 'equals', value => actions.equals(value === 'true'))
    parts.push(box('pg-rule', trigger, labeled(t('value'), required)))
    required.setAttribute('aria-label', t('equals'))
  } else parts.push(trigger)
  if (!graph.conditions.length) parts.push(hint(t('noFlags')))
  const pieces = new Set(list(a?.map?.pieces))
  if (a && b && !list(b.map?.pieces).some(id => pieces.has(id))) parts.push(hint(t('common')))
  return parts
}

function addPanel(graph, state, t, actions) {
  const defaults = mapDefaults(graph, state.board), first = !graph.boards.size
  const from = graph.boards.get(state.board)
  const name = tag(input(t('boardName', defaults.number)), 'new-name')
  const key = tag(input(defaults.key), 'new-id')
  const width = tag(coordinate(defaults.width), 'new-width')
  const height = tag(coordinate(defaults.height), 'new-height')
  width.min = height.min = 1
  name.maxLength = 120
  key.maxLength = 256
  const link = toggle(t('connectTo', from?.label), state.armed)
  const party = toggle(t('shareParty'), true)
  tag(link.control, 'new-link')
  tag(party.control, 'new-party')
  link.control.disabled = graph.readOnly
  const save = tag(button(t('add'), 'plus', () => actions.create({
    key: key.value.trim(), label: name.value.trim(), width: Number(width.value), height: Number(height.value),
    party: party.value,
  }, !first && link.value), 'mk-primary'), 'create')
  return [line('map', first ? t('first') : t('next')), !first && labeled(t('name'), name),
    !first && labeled(t('mapId'), key), pair(labeled(t('width'), width), labeled(t('height'), height)),
    !first && list(from?.map?.pieces).length > 0 && party.node, !first && link.node,
    !first && !graph.scene.atlas && hint(t('newMapHint')),
    row(save, tag(button(t('cancel'), '', actions.back), 'back'))]
}

export function portalPanel(graph, state, t, actions) {
  if (state.tab === 'new') return addPanel(graph, state, t, actions)
  if (state.tab === 'issues') return issuesPanel(graph, t, actions)
  if (state.index != null && graph.edges[state.index]) return edgePanel(graph, state, t, actions)
  return cardPanel(graph, state, t, actions)
}
