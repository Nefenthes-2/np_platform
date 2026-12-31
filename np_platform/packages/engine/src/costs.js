import { fieldIndex } from './fields.js'
import { recipient } from './audience.js'

// world.check возвращает уже сложенные списания. Проверяем, какие слагаемые
// можно показать, по деревьям фактически выбранного действия. Между запросами
// кэшируем только код, никогда не аргументы, права или значения полей.
const trees = new WeakMap()
function expression(schema, world, path) {
  let cache = trees.get(schema)
  if (!cache) trees.set(schema, cache = new Map())
  if (!cache.has(path)) cache.set(path, world.lambda(path).tree)
  return cache.get(path)
}

function definition(build, { schema, offer: { name, via } }, actor) {
  const type = id => schema.types[build.script.entities[id].type]
  if (via?.source) return type(via.source).grants[name]
  const self = type(actor)
  return via?.status ? self.statuses[via.status].grants[name] : self.actions[name]
}

const blocked = Symbol(), unknown = Symbol()
const board = Symbol(), matrix = Symbol(), row = Symbol()
class Link {
  constructor(id) { this.id = id }
}

// Выражения не исполняем повторно. Нужны лишь ссылки, исходные аргументы
// и доступность чтения. Если адрес зависит от неизвестного результата,
// не публикуем числовую подсказку. Само действие решает только NP Script.
function inspector(build, state, prepared, actor, args) {
  const { world, schema, offer, index, audience } = prepared
  const { input, via } = offer
  const { types } = schema
  const terrain = input?.movement && build.scene.map.terrain
  let budget = 4096

  // Индекс в Set относится к уникальным значениям после декодирования NP Script.
  // Например, второй элемент [A, A, B] — это B. У него могут быть другие права.
  function typed(name, value) {
    if (value == null) return value
    const base = name.replace(/\?$/, '')
    if (Object.hasOwn(types, base)) return new Link(value)
    if (typeof value !== 'object') return value
    if (Array.isArray(value)) {
      if ((budget -= value.length) < 0) throw blocked
      const item = base.slice(base.indexOf('<') + 1, -1)
      const list = base.startsWith('Set<') ? [...new Set(value)] : value
      return list.map(child => typed(item, child))
    }
    const struct = schema.structs[base]
    const keys = Object.keys(struct ?? value)
    if ((budget -= keys.length) < 0) throw blocked
    const item = base.slice('Map<String,'.length, -1)
    return Object.fromEntries(keys.map(k => [k, typed(struct?.[k] ?? item, value[k] ?? null)]))
  }

  function readable(value) {
    if (value === board || value === matrix || value === row ||
        (value instanceof Link && audience.hidden.includes(value.id))) throw blocked
    return value
  }

  function field(owner, key) {
    if (owner === board && key === terrain.field) return matrix
    if (!(owner instanceof Link)) {
      // Структуры из доступного поля или параметра не содержат связей.
      if (owner && typeof owner === 'object' && Object.hasOwn(owner, key)) return owner[key]
      throw blocked
    }
    const { id } = readable(owner)
    const def = types[build.script.entities[id].type].fields[key]
    if (key === 'id' && !def) return id
    if (!def) throw blocked
    if (id === terrain?.id && key === terrain.field) return matrix
    const value = audience.read(id, key)
    if (value !== undefined && (!state.read || state.read(id, key) !== undefined)) return typed(def.type, value)
    // Служебная связь с картой не открывает саму связь, соседнюю
    // клетку или остальные поля владельца матрицы.
    if (terrain?.id && def.relation && world.get(id, key) === terrain.id) return board
    throw blocked
  }

  const vars = new Map([['self', new Link(actor)], ['stacks', unknown]])
  if (via?.source) vars.set('source', new Link(via.source))
  for (const [name, param] of Object.entries(offer.params)) {
    // Закрытый аргумент проверки не должен раскрыться как цена действия.
    if (prepared.point?.hidden && prepared.point.param === name) continue
    vars.set(name, typed(param, args[name]))
  }

  function path(name, scope) {
    const [root, ...keys] = name.split('.')
    if (Object.hasOwn(schema.enums, root)) return unknown
    if (!scope.has(root)) throw blocked
    return keys.reduce(field, scope.get(root))
  }

  function inspect(node, scope, depth = 0) {
    if (--budget < 0 || depth > 128) throw blocked
    if (node == null || typeof node !== 'object') return node
    const visit = part => inspect(part, scope, depth + 1)
    if (Array.isArray(node)) return node.map(part => readable(visit(part)))
    if (Object.hasOwn(node, 'var')) return path(node.var, scope)
    const [op] = Object.keys(node)
    const parts = node[op]
    // Как и в NP Script, одноимённая функция проекта старше операции карты.
    if (Object.hasOwn(schema.functions, op)) {
      const fn = schema.functions[op]
      const bound = new Map(Object.keys(fn.params).map((key, i) => [key, visit(parts[i])]))
      return inspect(expression(schema, world, fn.body), bound, depth + 1)
    }
    if (op === 'inZone' || op === 'terrainAt') {
      // Само правило выполняется на полной карте хоста. Сумма не должна
      // выдавать закрытый слой или новое покрытие клетки в памяти.
      const map = build.scene.map
      const offset = op === 'inZone' ? 1 : 0
      if (offset) {
        const layer = map?.layers?.zones.get(readable(visit(parts[0])))
        if (!layer || layer.hidden || state.mentions?.(layer.id) || state.mentions?.(layer.label) ||
            (state.sight && !layer.cells.some(p => state.sight.rows[p.y]?.[p.x] === '2'))) throw blocked
      }
      let x, y
      if (parts.length > offset) {
        x = readable(visit(parts[offset]))
        y = readable(visit(parts[offset + 1]))
      } else {
        const p = index?.positions.get(actor)
        if (!p || audience.read(actor, map.x) === undefined || audience.read(actor, map.y) === undefined) throw blocked
        x = p.x
        y = p.y
      }
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) ||
          (map?.terrain.id && state.hidden.includes(map.terrain.id)) ||
          (state.sight && state.sight.rows[y]?.[x] !== '2')) throw blocked
      return unknown
    }
    const first = visit(parts[0])
    if (op === 'count' && parts.length === 1 && first === matrix) return unknown
    if (op === 'get') {
      const key = readable(visit(parts[1]))
      if (parts.length > 2) readable(visit(parts[2]))
      // Только цена запрошенной клетки уже открыта игроку через карту.
      if (first === matrix && key === args[input.y]) return row
      if (first === row && key === args[input.x]) {
        const y = args[input.y]
        if (state.sight && state.sight.rows[y]?.[key] !== '2') throw blocked
        if (index.tiles[y]?.[key] !== prepared.initialTiles[y]?.[key] ||
            (index.underlay && index.underlay[y]?.[key] !== index.tiles[y]?.[key])) throw blocked
        return unknown
      }
      if (first instanceof Link) {
        if (typeof key !== 'string') throw blocked
        return field(first, key)
      }
      if (first === null || typeof readable(first) !== 'object') throw blocked
      if (key !== unknown && Object.hasOwn(first, key)) return first[key]
      return unknown
    }
    readable(first)
    if (op === 'if' && typeof first === 'boolean') return visit(parts[first ? 1 : 2])
    if (parts[1]?.lambda) {
      if (!Array.isArray(first)) throw blocked
      const [variable, body] = parts[1].lambda
      const nested = new Map(scope)
      for (const item of first)
        readable(inspect(body, nested.set(variable, item), depth + 1))
    } else {
      for (let i = 1; i < parts.length; i++) readable(visit(parts[i]))
    }
    return unknown
  }

  return {
    payer(key) {
      const holder = key ? path(key, vars) : vars.get('self')
      if (!(readable(holder) instanceof Link)) throw blocked
      return holder.id
    },
    amount(at) {
      readable(inspect(expression(schema, world, at), vars))
    },
  }
}

export function shownCosts(build, state, user, prepared, actor, args, payments) {
  if (!payments.length || (!state.read && !state.hidden.length && !build.scene.map?.layers)) return payments
  if (!prepared.audience) {
    // stepStart или предыдущий шаг может передать личную вещь. Пересчитываем
    // доступ на ветви, сохраняя запреты и границы обзора до начала пробы.
    const fields = prepared.fields ?? fieldIndex(build, prepared.schema)
    prepared.audience = recipient(build, { ...prepared, fields, state }, user, { sight: state.sight }).state
  }
  const action = definition(build, prepared, actor)
  let inspect
  const hidden = new Set()
  for (const [key, at] of Object.entries(action.cost)) {
    const pos = key.lastIndexOf('.')
    const name = key.slice(pos + 1)
    let id
    try {
      inspect ??= inspector(build, state, prepared, actor, args)
      id = inspect.payer(pos < 0 ? '' : key.slice(0, pos))
      inspect.amount(at)
    } catch (error) {
      if (error !== blocked) throw error
      // Нельзя выдать часть суммы или подсказать плательщика за закрытой связью.
      hidden.add(id === undefined ? name : id + '.' + name)
    }
  }
  return payments.filter(({ id, field }) => !hidden.has(field) && !hidden.has(id + '.' + field) &&
    prepared.audience.read(id, field) !== undefined)
}
