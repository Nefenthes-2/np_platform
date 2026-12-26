import { check, copy, entries, get, group, identifier, names, own, record, set } from './model.js'

export const kindOf = fn => own(fn, 'when') ? 'when' : 'calc'
export const categoryOf = kind => kind === 'when' ? 'predicate' : 'expression'
export const defaultResult = kind => kind === 'when' ? 'Boolean' : 'Number'

// Parameters in NP Script are positional. Never alphabetize this dictionary
// or use the normalized compiler schema as the source for an edited function.
export function parametersOf(source, rows) {
  const params = {}
  for (const [index, [raw, type]] of rows.entries()) {
    const key = raw.trim()
    check(key, 'Укажите имя параметра № ' + (index + 1) + '.')
    identifier(key)
    check(!['self', 'source', 'event', 'stacks'].includes(key) && !own(source.rules.enums, key),
      'Имя «' + key + '» уже занято в NP Script. Выберите другое имя параметра.')
    check(!own(params, key), 'Повтор параметра «' + key + '».')
    check(typeof type === 'string' && type.trim(), 'Укажите тип параметра «' + key + '».')
    set(params, key, type)
  }
  return params
}

export function functionBody(value, from, to) {
  if (from !== to && record(value) && value.category === categoryOf(from) && own(value, 'tree'))
    return { ...value, category: categoryOf(to) }
  return value
}

export function writeFunction(source, before, { name, kind, params, result, body }) {
  const key = identifier(name.trim())
  const previous = before === undefined ? undefined : get(source.rules.functions, before)
  check(before ? before === key && record(previous) : !own(source.rules.functions, key),
    before ? 'Откройте функцию заново.' : 'Функция «' + key + '» уже существует.')
  check(kind === 'calc' || kind === 'when', 'Выберите вычисление или условие.')
  check(body !== undefined && (typeof body !== 'string' || body.trim()), 'Заполните выражение функции.')
  check(typeof result === 'string' && result.trim(), 'Выберите тип результата.')
  check(kind !== 'when' || result === 'Boolean', 'Условие должно возвращать Boolean.')
  const from = kindOf(previous)
  const next = Object.fromEntries(entries(previous).map(([k, v]) => [k === from ? kind : k, copy(v)]))
  if (names(params).length || own(previous, 'params')) next.params = copy(params)
  // Keep implicit defaults implicit. An explicit return type, even Number
  // or Boolean, belongs to the source if the author provided it before.
  const declared = previous?.returns ?? defaultResult(from)
  const unchanged = from === kind && (declared === result ||
    kind === 'when' && typeof declared === 'string' && declared.replace(/\s/g, '') === 'Boolean')
  if (!unchanged && (own(previous, 'returns') || result !== defaultResult(kind))) next.returns = result
  next[kind] = copy(body)
  set(group(source.rules, 'functions'), key, next)
}

export function removeFunction(source, name) {
  const functions = source.rules.functions
  check(record(functions) && own(functions, name), 'Такой функции уже нет в правилах.')
  delete functions[name]
  if (!names(functions).length) delete source.rules.functions
}
