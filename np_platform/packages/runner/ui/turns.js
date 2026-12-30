import { t } from '../locale.js'
import { box, button, icon, span } from './widgets.js'

const palette = [
  '#91e6cc', '#ffcc7c', '#9ecfff', '#f9a5a0', '#d2b6ff', '#cbe58c',
  '#f6acdf', '#8ddde8', '#f6b389', '#beccff', '#d9da94', '#c1e6d9',
]
const actorId = e => e.actor ?? e.command?.actor
const own = e => e?.assigned ?? e?.controlled
const known = e => !!e && !e.anonymous
const team = view => Object.values(view.entities).filter(own).map(e => e.id)
const pieces = v => Object.values(v.entities).filter(e => e.position || v.turns.participants.includes(e.id))
const displayValue = v => typeof v === 'boolean' ? v ? t('Да') : t('Нет') : String(v)

// Only compare consecutive projections delivered to the same seat. No
// guesses about intervening commands or hidden events, including AI rolls.
function sameViewer(before, view) {
  return !!before && !!view && view.sessionId === before.sessionId && view.role === before.role &&
    view.scene === before.scene && view.map?.board?.id === before.map?.board?.id &&
    JSON.stringify(team(view)) === JSON.stringify(team(before))
}

export function sameSeat(before, view) {
  return sameViewer(before, view) && view.revision === before.revision + 1
}

export function foreignEntry(view, entry) {
  const who = view.entities[actorId(entry)]
  return view.role === 'player' && known(who) && !own(who) &&
    ['action', 'route', 'endTurn', 'endTeam'].includes(entry.kind)
}

export function turnChanges(before, view, entry) {
  if (view.turns.mode !== 'turns' || before?.turns.mode !== 'turns' ||
      !entry || entry.revision !== view.revision || !sameSeat(before, view)) return
  const actor = actorId(entry)
  const ended = entry.kind === 'endTurn' || entry.kind === 'endTeam'
  const other = foreignEntry(view, entry)
  if ((!ended && !other) || !actor || !known(view.entities[actor]) || !known(before.entities[actor])) return
  const changes = []
  for (const entity of pieces(view)) {
    const { id, fields, fieldInfo } = entity
    const prev = before.entities[id]
    if (!known(entity) || !known(prev) || (!!entity.position !== !!prev.position)) continue
    const outside = id !== actor && !view.turns.participants.includes(id)
    const items = []
    function add(item, priority) { items.push({ ...item, priority }) }
    for (const [field, info] of Object.entries(fieldInfo)) {
      const first = prev.fields[field], last = fields[field]
      if (!prev.fieldInfo?.[field] || first === last || first == null || last == null ||
          info.type !== prev.fieldInfo[field].type) continue
      const item = { field, label: info.label ?? field, before: first, after: last }
      if (Number.isFinite(first) && Number.isFinite(last)) {
        if (info.compact === false) continue
        add(item, info.maxField ? (last < first ? 0 : 6) : outside ? 4 : 7)
      } else if (typeof last === 'boolean' && info.compact !== false) {
        add(item, 3)
      }
    }
    if (entity.statuses && prev.statuses) {
      for (const key of new Set([...Object.keys(entity.statuses), ...Object.keys(prev.statuses)])) {
        if (!!entity.statuses[key] !== !!prev.statuses[key])
          add({ status: key, label: key, after: entity.statuses[key] ? t('наложен') : t('снят') }, 2)
      }
    }
    // Free text on another sheet can be a private instruction to its owner.
    // Summarize mechanical changes only. A flag can mirror a status.
    const shown = new Set(items.flatMap(item => item.status ? [item.status] : []))
    const unique = items.filter(item => item.status || !shown.has(item.label))
    if (!unique.length) continue
    unique.sort((a, b) => a.priority - b.priority)
    changes.push({ id, outside, items: unique.slice(0, 8) })
  }
  changes.sort((a, b) => a.items[0].priority - b.items[0].priority || Number(b.outside) - Number(a.outside))
  const next = ended && known(view.entities[view.turns.current]) ? view.turns.current : null
  return { actor, ended, other, changes: changes.slice(0, 24), next, round: view.turns.round,
    again: !!next && next === actor, newRound: view.turns.round > before.turns.round }
}

// Reapply visibility to the small UI-only history when the game changes.
// Hiding a figure, a field or a reaction removes its old detail as well.
function stillVisible(view, item) {
  if (item.events?.some(e => !visibleReport(view, e))) return false
  if (!known(view.entities[item.actor]) || (item.next && !known(view.entities[item.next]))) return false
  return item.changes.every(({ id, items }) => {
    const entity = view.entities[id]
    if (!known(entity) || (!entity.position && !view.turns.participants.includes(id))) return false
    return items.every(step => step.field ? !!entity.fieldInfo[step.field] : !!entity.statuses)
  })
}

function visibleReport(view, event) {
  return [event.id, event.target].every(id => known(view.entities[id]) && view.entities[id].position)
}

// A seat sees only its own stream. Keep colours across rerenders, but do
// not keep a roster or history in localStorage or between tables.
export function turnDisplay(center, openJournal) {
  const cue = box('rn-turn-cue')
  cue.hidden = true
  const body = box('rn-turn-copy')
  body.setAttribute('role', 'status')
  body.setAttribute('aria-atomic', 'true')
  const more = button(t('Журнал'), 'book', () => {
    const revision = latest
    dismiss()
    openJournal()
    reveal?.(revision)
  }, 'rn-flat', t('Открыть запись хода в журнале'))
  const close = button('', 'close', () => dismiss(), 'rn-flat', t('Закрыть итог хода'))
  const tools = box('rn-cue-actions', more, close)
  cue.append(body, tools)
  center.append(cue)
  const colors = new Map(), history = new Map()
  let timer, until, active, words, latest, reveal
  // The result must remain available while a keyboard user reviews its buttons.
  tools.addEventListener('focusin', () => clearTimeout(timer))
  tools.addEventListener('focusout', event => {
    if (!cue.hidden && !tools.hidden && !tools.contains(event.relatedTarget))
      timer = setTimeout(() => dismiss(), 3600)
  })
  function tint(id) {
    if (!colors.has(id)) colors.set(id, palette[colors.size % palette.length])
    return colors.get(id)
  }
  function name(view, id, fallback) {
    const entity = view.entities[id]
    if (!known(entity)) return fallback ?? ''
    const label = span('rn-entity-name', entity.label)
    label.style.setProperty('--name-color', tint(id))
    label.dataset.nameId = id
    return label
  }
  // Structured IDs have priority over labels. For free-form GM messages
  // only mark whole, unambiguous, already visible names. Never parse HTML.
  function phrase(view, text, actor) {
    const label = known(view.entities[actor]) && view.entities[actor].label
    if (label && (text === label || text.startsWith(label + ' ')))
      return span('', name(view, actor), text.slice(label.length))
    if (!words || !text || text.length > 2000) return span('', text)
    const result = span('')
    for (const token of text.split(/([\p{L}\p{M}\p{N}_-]+)/u)) {
      const id = words.get(token)
      result.append(id ? name(view, id) : token)
    }
    return result
  }
  function eventRow(view, { id, target, effect }) {
    return box('rn-turn-event', name(view, id), ' → ', name(view, target), ' · ', effect)
  }
  function line(view, id, items) {
    const row = box('rn-turn-line', name(view, id))
    for (const change of items) {
      const { before, after, label } = change
      if (change.status) {
        row.append(' · ', t('{state} эффект «{label}»', { state: after, label }))
        continue
      }
      const value = span(typeof after === 'number' && after < before ? 'rn-loss' : '', displayValue(after))
      row.append(' · ', label, ' ', before == null ? '' : displayValue(before) + ' → ', value)
    }
    return row
  }
  function highlight(row, entry, view, full) {
    const summary = history.get(entry.revision)
    const actor = actorId(entry)
    const other = summary?.other ?? foreignEntry(view, entry)
    row.dataset.revision = entry.revision
    if (actor && known(view.entities[actor])) row.style.setProperty('--actor-color', tint(actor))
    if (other) row.classList.add('rn-foreign')
    if (summary && latest === entry.revision) {
      row.classList.add('rn-turn-highlight')
      row.setAttribute('aria-current', 'true')
      row.tabIndex = -1
    }
    const tag = summary?.outcome ? t('Итог тренировки') : summary?.events?.length ? t('Ответ противника')
      : summary?.again ? t('Ход вернулся') : summary?.other ? t('Чужой ход') : summary?.ended ? t('Ход передан') : ''
    if (tag) row.querySelector('.rn-log-title')?.append(span('rn-turn-tag', tag))
    if (!summary?.ended && !summary?.outcome) return
    const { events, changes, next, outcome } = summary
    const details = box('rn-turn-details')
    if (events?.length) {
      row.classList.add('rn-answered')
      for (const e of events) details.append(eventRow(view, e))
    }
    // Don't duplicate the numerical changes already printed by the host.
    const extra = changes.flatMap(({ id, items }) => {
      if (events?.some(e => e.id === id)) return []
      const visible = items.filter(item => item.priority < 7 &&
        !entry.changes?.some(c => c.id === id && c.field === item.field))
      return visible.length ? [line(view, id, visible.slice(0, full ? 4 : 2))] : []
    })
    for (const item of extra.slice(0, full ? 12 : 2)) details.append(item)
    if (outcome) details.append(box('rn-turn-outcome', icon('flag', 16), outcome))
    else if (next && known(view.entities[next])) {
      const text = summary.again ? t('Ход вернулся') : t('Ход переходит')
      const round = summary.newRound ? ' · ' + t('Раунд {round}', { round: summary.round }) : ''
      details.append(box('rn-turn-next', icon('next', 14), text + ' · ', name(view, next), round))
    }
    if (details.children.length) row.append(details)
  }
  function dismiss(force = false) {
    if (!force && until) return
    clearTimeout(timer)
    until = null
    cue.hidden = true
    body.replaceChildren()
  }
  function reset() {
    dismiss(true)
    colors.clear()
    history.clear()
    words = active = latest = null
  }
  function showWait(view, pending) {
    if (until === pending.until && !pending.failed) return
    dismiss(true)
    const count = span('rn-wait-count')
    count.setAttribute('aria-hidden', 'true')
    const line = box('rn-cue-heading', icon('time', 20), t('Автоматический ход') + ' · ', name(view, pending.actor), count)
    body.append(line, box('rn-wait-message', pending.failed ? t('Не удалось завершить ход. Перезапустите тренировку.') :
      t('Результат появится в журнале')))
    tools.hidden = true
    cue.dataset.phase = 'waiting'
    cue.hidden = false
    if (pending.failed) return
    until = pending.until
    const progress = box('rn-wait-progress')
    progress.setAttribute('aria-hidden', 'true')
    body.append(progress)
    const duration = Math.max(1, until - Date.now())
    const tick = () => {
      const remaining = Math.max(0, until - Date.now())
      const text = remaining ? t('{seconds} с', { seconds: Math.ceil(remaining / 1000) }) : t('Ожидаем ответ')
      if (count.textContent !== text) count.textContent = text
      progress.style.setProperty('--remaining', Math.min(1, remaining / duration))
      if (remaining) timer = setTimeout(tick, Math.min(remaining, 200))
    }
    tick()
  }
  function announce(view, summary, entry) {
    const { actor, ended, next, events, changes, outcome } = summary
    const mine = view.entities[next]?.controlled && view.role === 'player'
    const heading = mine ? (summary.again ? t('Снова ваш ход') : t('Ваш ход'))
      : summary.again ? t('Снова ходит') : t('Ходит')
    const title = outcome ? box('rn-cue-heading', icon('flag', 20), t('Тренировка завершена')) : ended && next
      ? box('rn-cue-heading', icon(mine ? 'flag' : 'time', 20),
        heading + ' · ', name(view, next), span('rn-round', t('Раунд {round}', { round: view.turns.round })))
      : box('rn-cue-heading', icon('time', 18), phrase(view, entry.text, actor))
    const list = box('rn-cue-lines')
    if (outcome) list.append(box('rn-turn-outcome', outcome))
    if (events?.length) for (const event of events.slice(0, 3)) list.append(eventRow(view, event))
    const others = changes.filter(group => !events?.some(e => e.id === group.id))
    for (const { id, items } of others.slice(0, events?.length ? 2 : 4)) {
      const best = items.filter(f => f.priority <= (events?.length ? 3 : 6))
      if (best.length) list.append(line(view, id, best.slice(0, 2)))
    }
    // Games with plain counters need a result even without health or a maximum.
    if (!events?.length && !list.children.length && others.length) {
      const first = others[0]
      list.append(line(view, first.id, first.items.slice(0, 2)))
    }
    if (ended && !list.children.length) {
      if (summary.again) list.append(t('Очередь снова у этого персонажа'))
      else if (next) list.append(box('rn-turn-event', name(view, actor), ' → ', name(view, next)))
      else list.append(t('Ждём окончания хода'))
    }
    body.replaceChildren(title, list)
    tools.hidden = false
    cue.dataset.phase = outcome ? 'finished' : mine ? 'mine' : 'other'
    cue.hidden = false
    timer = setTimeout(() => dismiss(), outcome || list.children.length > 1 ? 8200 : 3600)
  }
  function update(before, status) {
    const { view, practiceTurn, practiceReports, practiceResult } = status
    if (!view) return reset()
    if (active !== view.sessionId) reset()
    active = view.sessionId
    words = new Map()
    for (const id of view.roster ?? []) if (known(view.entities[id])) tint(id)
    for (const { id, label, anonymous } of Object.values(view.entities)) {
      if (anonymous) continue
      tint(id)
      words.set(label, words.has(label) ? null : id)
    }
    const current = view.turns.current
    const waiting = !view.paused && !practiceResult && practiceTurn && current === practiceTurn.actor && known(view.entities[current])
    if (sameViewer(before, view) && view.revision === before.revision && !view.paused) {
      if (waiting) showWait(view, practiceTurn)
      else if (until) dismiss(true)
      return
    }
    dismiss(true)
    if (!sameSeat(before, view)) history.clear()
    else for (const [rev, item] of history) if (!stillVisible(view, item)) history.delete(rev)
    if (!history.has(latest)) latest = null
    const last = view.journal.at(-1)
    let summary = turnChanges(before, view, last)
    for (const report of practiceReports ?? []) {
      if (history.has(report.revision) || !known(view.entities[report.actor])) continue
      const entry = view.journal.find(e => e.revision === report.revision)
      if (entry?.kind !== 'endTurn' || actorId(entry) !== report.actor) continue
      const events = report.events.filter(e => visibleReport(view, e))
      if (!events.length) continue
      if (summary && report.revision === last.revision && report.actor === summary.actor) summary.events = events
      else history.set(report.revision, { ended: true, actor: report.actor, other: true, events, changes: [] })
    }
    if (practiceResult && last?.revision === practiceResult.revision && last.revision === view.revision) {
      summary ??= history.get(last.revision) ?? { actor: actorId(last), other: foreignEntry(view, last), changes: [] }
      summary.outcome = practiceResult.text
    }
    if (summary) {
      latest = last.revision
      history.set(latest, summary)
      if (history.size > 200) history.delete(history.keys().next().value)
    }
    if (waiting) showWait(view, practiceTurn)
    else if (summary && !view.paused && (!practiceResult || summary.outcome)) announce(view, summary, last)
    return !!(summary && (summary.other || summary.ended || summary.outcome))
  }
  return { update, dismiss, reset, phrase, name, highlight, onReview(fn) { reveal = fn } }
}
