import { createHmac, randomBytes } from 'node:crypto'

// Имена и ID объектов могут совпадать. Адрес цели нельзя вычислить
// по открытому sessionId и словарю имён или перенести на другое место.
const secret = randomBytes(32)

export function address(build, sessionId, user, id) {
  let salt = 0, key
  do {
    key = 'anon_' + createHmac('sha256', secret)
      .update(JSON.stringify([sessionId, user, id, salt++])).digest('base64url')
  } while (Object.hasOwn(build.script.entities, key))
  return key
}

export function level(value = 'public') {
  return value === 'gm' ? 'private' : value
}

export function permits(access, owner, ally) {
  return access === undefined || access === 'public' ||
    (access === 'owner' && owner) || (access === 'protected' && (owner || ally))
}

// Сравниваем явно заданные строки только со строками. Команда очереди
// представлена объектом режима, даже если у неё ровно такая же подпись.
function party(build, state, user, hidden) {
  const teams = build.modes.get(state.mode).teams
  const group = id => build.ui?.entities?.[id]?.team ?? teams?.get(id)
  const own = new Set(), groups = new Set()
  for (const id of state.turns.participants) {
    if (state.assignments[id] !== user || state.pending.includes(id) || hidden.has(id) ||
        level(build.ui?.entities?.[id]?.visibility) === 'private') continue
    own.add(id)
    const team = group(id)
    if (team !== undefined) groups.add(team)
  }
  const ally = id => own.has(id) || groups.has(group(id))
  return { own, ally }
}

// Сначала отсекаем невидимое физически. После этого запрет на лист
// оставляет возможность видеть занятую клетку, но не содержимое листа.
export function cards(build, live, user, hidden) {
  const { world, state } = live
  const { own, ally } = party(build, state, user, hidden)
  const owned = new Set(), allies = new Set(), closed = new Set()
  const meta = build.ui?.entities
  for (const id of world.ids) {
    if (hidden.has(id) || build.owners.has(id)) continue
    if (ally(id)) allies.add(id)
    if (!permits(meta?.[id]?.visibility, own.has(id), allies.has(id))) {
      hidden.add(id)
      closed.add(id)
    }
  }
  for (const [id, field] of build.owners) {
    if (hidden.has(id)) continue
    const owner = world.get(id, field)
    // Вещь сама по себе не может выдавать доступ к чужим вещам.
    if (typeof owner !== 'string' || build.owners.has(owner) || hidden.has(owner) ||
        !permits(meta?.[owner]?.inventoryVisibility ?? 'owner', own.has(owner), allies.has(owner)) ||
        !permits(meta?.[id]?.visibility, own.has(owner), allies.has(owner))) {
      hidden.add(id)
      continue
    }
    if (own.has(owner)) owned.add(id)
    if (allies.has(owner)) allies.add(id)
  }
  return { owned, allies, closed }
}

// Строка «Цель — Ира» и подпись шага могут упоминать закрытую фигуру
// без связи NP Script. Сравниваем имена как отдельные слова, не заменяя
// фрагменты других имён, чисел, команд или формул.
export function privateNames(build, hidden) {
  const words = new Set(), phrases = new Set()
  function add(text) {
    if (!text) return
    const key = text.toLowerCase()
    if (/^[\p{L}\p{N}_]+$/u.test(key)) words.add(key)
    else phrases.add(key)
  }
  for (const id of hidden) {
    const meta = build.ui?.entities?.[id]
    if (level(meta?.visibility) === 'public' && !build.owners.has(id)) continue
    add(id)
    add(meta?.label)
  }
  if (!words.size && !phrases.size) return
  return value => {
    if (typeof value !== 'string') return false
    const text = value.toLowerCase()
    if (words.has(text) || phrases.has(text)) return true
    if (words.size && text.match(/[\p{L}\p{N}_]+/gu)?.some(word => words.has(word))) return true
    for (const phrase of phrases) if (text.includes(phrase)) return true
    return false
  }
}

// Только типизированное значение параметра, не строка, имя команды,
// ключ словаря или ID исполнителя. Сырые закрытые ID проверены до замены.
export function resolveTargets(state, schema, offer, args) {
  if (!state.targets?.size) return args
  function resolve(type, value) {
    if (typeof type !== 'string' || value == null) return value
    if (type.endsWith('?')) type = type.slice(0, -1)
    if (typeof value === 'string' && Object.hasOwn(schema.types, type))
      return state.targets.get(value) ?? value
    const item = Array.isArray(value) && /^(?:Set|List)<(.+)>$/u.exec(type)
    return item ? value.map(child => resolve(item[1], child)) : value
  }
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, resolve(offer.params[key], value)]))
}
