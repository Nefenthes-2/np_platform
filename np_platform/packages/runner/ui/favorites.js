// Favorite names are preferences, never commands. Only current public offers
// supply the text, source, arguments, price and target when a player uses one.
export function favoriteKey({ profile, role, project }, actor) {
  if (!project || !profile || !role || !actor?.id || !actor.type) return null
  return 'np.runner.favorites.v1.' + JSON.stringify([
    profile.normalize('NFC').trim().toLowerCase(), role, project, actor.type, actor.id,
  ])
}

function names(value) {
  return Array.isArray(value) ? [...new Set(value.filter(name => typeof name === 'string' && name))] : []
}

export function orderFavorites(actions, favorites) {
  if (!favorites.length || !actions.length) return actions
  const offered = new Map(actions.map(action => [action.name, action]))
  const first = []
  for (const name of favorites) {
    if (!offered.has(name)) continue
    first.push(offered.get(name))
    offered.delete(name)
  }
  return first.length ? first.concat([...offered.values()]) : actions
}

// A temporarily unavailable grant can be pinned but should not affect the
// number of rows or the enabled arrows. Swap adjacent *visible* favorites.
export function changeFavorites(current, offered, name, direction = 0) {
  const available = new Set(offered.map(action => action.name))
  if (!available.has(name)) return current
  const index = current.indexOf(name)
  if (direction === 0) return index === -1 ? [...current, name] : current.filter(value => value !== name)
  if (index < 0 || ![1, -1].includes(direction)) return current
  for (let i = index + direction; i >= 0 && i < current.length; i += direction) {
    if (!available.has(current[i])) continue
    const next = current.slice()
    next[index] = current[i]
    next[i] = name
    return next
  }
  return current
}

export function favoriteStore(storage) {
  const memory = new Map()
  function read(key) {
    if (!key) return []
    if (!memory.has(key)) {
      let value
      try { value = JSON.parse((storage ?? globalThis.localStorage).getItem(key)) }
      catch { /* Missing, damaged or disabled browser storage. */ }
      memory.set(key, names(value))
    }
    return memory.get(key)
  }
  function change(key, offered, name, direction) {
    const current = read(key)
    const next = changeFavorites(current, offered, name, direction)
    if (!key || current === next) return
    memory.set(key, next)
    try {
      const target = storage ?? globalThis.localStorage
      if (next.length) target.setItem(key, JSON.stringify(next))
      else target.removeItem(key)
      return true
    } catch { return false }
  }
  return { read, change }
}
