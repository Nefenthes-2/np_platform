// An editor operation is a decimal literal or one arithmetic operation.
// Never treat the input as JavaScript or as a rules expression.
const decimal = /^([=+*/-]?)\s*([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?)$/

const messages = {
  NUMBER_FORMAT: ['Введите число, +5, -7, *2 или /3. Для отрицательного значения введите =-7.',
    'Enter a number, +5, -7, *2 or /3. To set a negative value, enter =-7.'],
  NUMBER_BASE: ['Нет исходного числа. Задайте значение напрямую.', 'No starting number. Set a value directly.'],
  NUMBER_ZERO: ['Делить на ноль нельзя.', 'Cannot divide by zero.'],
  NUMBER_FINITE: ['Результат выходит за диапазон чисел.', 'The result is outside the numeric range.'],
  NUMBER_INTEGER: ['Нужно целое число.', 'Enter a whole number.'],
  NUMBER_MIN: ['Минимум', 'Minimum'],
  NUMBER_MAX: ['Максимум', 'Maximum'],
}

export const numberEditEnglish = Object.fromEntries(Object.values(messages))

export function numberError(error, t = text => text) {
  const pair = messages[error.code]
  if (!pair) return error.message
  const text = t === 'en' ? pair[1] : t(pair[0])
  return error.limit == null ? text : text + ' ' + error.limit
}

function fail(code, limit) {
  const error = Object.assign(new Error(), { code, limit })
  error.message = numberError(error)
  throw error
}

// An existing negative value must survive a round trip through the text box.
export function numberText(value) {
  if (value == null) return ''
  return value < 0 ? '=' + value : String(value)
}

export function numberEdit(raw, before, { min, max, integer } = {}) {
  let value = raw
  if (typeof raw !== 'number') {
    const match = typeof raw === 'string' && raw.length <= 128 && decimal.exec(raw.trim().replace('−', '-'))
    if (!match) fail('NUMBER_FORMAT')
    const [, op, literal] = match
    if ((op === '+' || op === '-') && /^[+-]/.test(literal)) fail('NUMBER_FORMAT')
    value = Number(literal.replace(',', '.'))
    if (!Number.isFinite(value)) fail('NUMBER_FINITE')
    if (op && op !== '=') {
      if (!Number.isFinite(before)) fail('NUMBER_BASE')
      if (op === '/' && value === 0) fail('NUMBER_ZERO')
      if (op === '+') value = before + value
      if (op === '-') value = before - value
      if (op === '*') value = before * value
      if (op === '/') value = before / value
    }
  }
  if (!Number.isFinite(value)) fail('NUMBER_FINITE')
  if (integer && !Number.isSafeInteger(value)) fail('NUMBER_INTEGER')
  if (Number.isFinite(min) && value < min) fail('NUMBER_MIN', min)
  if (Number.isFinite(max) && value > max) fail('NUMBER_MAX', max)
  return value === 0 ? 0 : value
}
