import { fail, object } from './errors.js'
import { limits } from './limits.js'
import { arity } from './operators.js'
import { expectType, literalType, measure } from './types.js'

// Хост передаёт только заранее известные операции чтения карты.
export function mapReaders(map) {
  if (map == null) return undefined
  object(map, 'map')
  if (![null, Object.prototype].includes(Object.getPrototypeOf(map)))
    fail('TYPE', 'map', 'ожидался объект с операциями карты')
  const readers = Object.create(null)
  for (const key of Reflect.ownKeys(map)) {
    if (key !== 'inZone' && key !== 'terrainAt') fail('KEY', 'map', 'допустимы только inZone и terrainAt')
    const fn = Object.getOwnPropertyDescriptor(map, key)?.value
    if (typeof fn !== 'function') fail('TYPE', 'map.' + key, 'нужна синхронная функция чтения')
    readers[key] = fn
  }
  return readers
}

function keyName(key, path) {
  if (typeof key !== 'string') fail('TYPE', path, 'имя должно быть строкой')
  if (key.length > limits.key) fail('LIMIT', path, 'слишком длинное имя')
  if (!key.trim()) fail('TYPE', path, 'ожидалось непустое имя')
  return key
}

function coordinate(n, path) {
  if (!Number.isSafeInteger(n)) fail('TYPE', path, 'координата клетки должна быть целым числом')
  return n
}

// В отдельной лямбде vars передаёт хост напрямую, без копирования события.
function ownValue(obj, key, path) {
  if (obj == null) return undefined
  const desc = Object.getOwnPropertyDescriptor(obj, key)
  if (desc && !Object.hasOwn(desc, 'value')) fail('TYPE', path, 'ожидалось свойство данных')
  return desc?.value
}

// Не делаем запасной бросок, когда свойство уже задано.
function property([key, fallback], path) {
  const { type } = fallback
  if (!['Number', 'String', 'Boolean'].includes(type))
    fail('TYPE', path + '[1]', 'запасное значение должно иметь тип Number, String или Boolean')
  return {
    type,
    run(ctx) {
      const name = keyName(key.run(ctx), path + '[0]')
      const event = ownValue(ctx.vars, 'event', path)
      const data = ownValue(event, 'value', path)
      const props = ownValue(data, 'properties', path)
      if (props !== undefined) object(props, path)
      const value = props && Object.hasOwn(props, name) ? ownValue(props, name, path) : fallback.run(ctx)
      const actual = literalType(value)
      if (actual !== type)
        fail('TYPE', path, 'ожидалось свойство зоны типа ' + type + ', получено ' + (actual ?? 'сложное значение'))
      if (type === 'Number' && !Number.isFinite(value)) fail('TYPE', path, 'нужно конечное число')
      measure(value, ctx.spend, path)
      return value
    },
  }
}

function query(ctx, op, args, path) {
  const read = ctx.map?.[op]
  const zone = op === 'inZone'
  if (!read) return zone ? false : ''
  let result
  try {
    result = read(...args)
  } catch {
    fail('MAP', path, 'не удалось прочитать карту')
  }
  // Асинхронный ответ недопустим. Поглощаем и возможное отклонение Promise.
  if (result instanceof Promise) result.catch(() => {})
  if (typeof result !== (zone ? 'boolean' : 'string'))
    fail('TYPE', path, zone ? 'inZone должен вернуть Boolean' : 'terrainAt должен вернуть String')
  if (!zone && result.length > limits.key) fail('LIMIT', path, 'слишком длинный код покрытия')
  measure(result, ctx.spend, path)
  return result
}

export function locationExpression(op, nodes, state, path) {
  const readsProperty = op === 'zoneValue'
  if (!state.open && !state.trigger && (readsProperty || !state.action))
    fail('SCOPE', path, readsProperty ? 'zoneValue доступен только в триггере' : op + ' доступен в действии или триггере')
  const named = op !== 'terrainAt'
  const offset = named ? 1 : 0
  if (readsProperty) arity(nodes, 2, 2, path)
  else if (nodes.length !== offset && nodes.length !== offset + 2)
    fail('ARITY', path, named ? 'укажите ID зоны и необязательную пару координат' : 'укажите обе координаты или ни одной')
  if (named) {
    expectType('String', nodes[0].type, state.model, path + '[0]')
    if (nodes[0].constant) keyName(nodes[0].value, path + '[0]')
  }
  if (readsProperty) return property(nodes, path)
  for (let i = offset; i < nodes.length; i++) {
    const at = path + '[' + i + ']'
    expectType('Number', nodes[i].type, state.model, at)
    if (nodes[i].constant) coordinate(nodes[i].value, at)
  }
  return {
    type: op === 'inZone' ? 'Boolean' : 'String',
    run(ctx) {
      const args = nodes.map((node, i) => {
        const at = path + '[' + i + ']'
        return (i < offset ? keyName : coordinate)(node.run(ctx), at)
      })
      return query(ctx, op, args, path)
    },
  }
}
