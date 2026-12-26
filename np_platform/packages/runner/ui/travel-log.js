// Use only the projection supplied by the host. A gap in public revisions
// is not evidence that somebody walked, or that a hidden actor exists.
const plural = new Intl.PluralRules('ru')

function routine(entry) {
  if (!entry.travel && !entry.motion?.free) return false
  if (entry.kind !== 'action' && entry.kind !== 'route') return false
  if (entry.motion?.zone || entry.changes?.some(c => c.id !== entry.actor)) return false
  return !entry.receipts?.some(r => r.rolls?.length || r.log?.length || r.warnings?.length)
}

// Mixed simultaneous walks share one row. A non-move is always a hard break.
// Retain references to source rows so the full journal can unfold exact receipts.
export function travelLog(entries) {
  const result = []
  let first = -1
  function flush(end) {
    if (first < 0) return
    if (end === first + 1) result.push(entries[first])
    else result.push({ kind: 'travelGroup', revision: entries[end - 1].revision, entries: entries.slice(first, end) })
    first = -1
  }
  for (let i = 0; i < entries.length; i++) {
    if (routine(entries[i])) {
      if (first < 0) first = i
    } else {
      flush(i)
      result.push(entries[i])
    }
  }
  flush(entries.length)
  return result
}

export function travelTitle(group, view) {
  const people = new Map()
  for (const e of group.entries) {
    const id = e.actor ?? e.command?.actor
    people.set(id, view.entities[id]?.label ?? e.text)
  }
  const names = [...people.values()].slice(0, 5)
  if (people.size > names.length) names.push('ещё ' + (people.size - names.length))
  const n = group.entries.length
  const word = plural.select(n)
  const label = word === 'one' ? 'команда' : word === 'few' ? 'команды' : 'команд'
  return 'Путь · ' + names.join(', ') + ' · ' + n + ' ' + label
}
