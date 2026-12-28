export class ProjectError extends Error {
  constructor(code, path, detail, cause) {
    super(path + ': ' + detail, cause ? { cause } : undefined)
    this.name = 'ProjectError'
    this.code = code
    this.path = path
    this.detail = detail
    if (cause?.trace?.length) this.trace = [...cause.trace]
    if (cause?.position !== undefined) this.position = cause.position
  }

  toJSON() {
    const { code, path, detail: message, trace, position } = this
    return { code, path, message, ...(trace && { trace }), ...(position !== undefined && { position }) }
  }
}

export function ensure(ok, code, path, message) {
  if (!ok) throw new ProjectError(code, path, message)
}

export function record(value, path, allowed) {
  ensure(value !== null && typeof value === 'object' && !Array.isArray(value),
    'SHAPE', path, 'ожидался объект')
  if (allowed) {
    for (const key of Object.keys(value)) {
      ensure(allowed.includes(key), 'KEY', path + '.' + key, 'неизвестное поле')
    }
  }
  return value
}

export function text(value, path, limit = 256) {
  ensure(typeof value === 'string' && value.trim() && value.length <= limit && !value.includes('\0'),
    'TEXT', path, 'нужна непустая строка длиной до ' + limit)
}

export function key(value, path) {
  text(value, path)
  ensure(value !== '__proto__' && !/[\u0000-\u001f]/u.test(value), 'ID', path, 'недопустимый ID')
}

export function scriptName(value, path, code, message) {
  text(value, path)
  ensure(/^[\p{L}_][\p{L}\p{N}_]*$/u.test(value) &&
    !['true', 'false', 'null', 'constructor', 'prototype', '__proto__'].includes(value), code, path, message)
}

const icons = new Set([
  'route', 'aim', 'chest', 'star', 'compass', 'crown', 'book', 'chat', 'group', 'link',
  'eye', 'map', 'time', 'dice', 'plus', 'waves', 'sword', 'shield', 'bow', 'flask',
  'fire', 'flag', 'coin', 'bag', 'hammer', 'leaf', 'stairs',
])

export function checkIcon(value, path) {
  if (value !== undefined) ensure(icons.has(value), 'INPUT', path, 'выберите встроенный знак из списка ' + [...icons].join(', '))
}

const kinds = new Set([
  'grass', 'forest', 'rock', 'water', 'road', 'sand', 'marsh', 'snow', 'floor', 'wall', 'bridge', 'ruins',
])

// Флаг u считает кодовые точки, поэтому один знак вне BMP занимает одно место.
const badgePattern = /^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]{1,6}$/u

// Одинаковые подписи, цвета и виды клеток для легенды карты и палитры шаблона.
export function checkTileStyle(tile, path, { requireColor = false } = {}) {
  if (tile.badge !== undefined) {
    const { badge } = tile
    ensure(typeof badge === 'string' && badgePattern.test(badge) && badge.trim() === badge,
      'MAP', path + '.badge', 'нужна подпись от 1 до 6 символов без пробелов по краям, переносов строк и управляющих символов')
  }
  ensure(kinds.has(tile.kind), 'MAP', path + '.kind', 'выберите вид клетки из списка ' + [...kinds].join(', '))
  if (requireColor || tile.color !== undefined) {
    ensure(typeof tile.color === 'string' && /^#[A-Fa-f0-9]{6}$/.test(tile.color),
      'MAP', path + '.color', 'нужен цвет в формате #RRGGBB, например #528740')
  }
  if (tile.opaque !== undefined) {
    ensure(typeof tile.opaque === 'boolean', 'MAP', path + '.opaque', 'ожидается true или false')
  }
}

export function reference(table, id, path) {
  key(id, path)
  ensure(Object.hasOwn(table, id), 'MISSING_REF', path, 'не найдено «' + id + '»')
  return table[id]
}

export function references(ids, entities, path) {
  ensure(Array.isArray(ids), 'SHAPE', path, 'нужен список ID')
  const seen = new Set()
  ids.forEach((id, i) => {
    const at = path + '[' + i + ']'
    reference(entities, id, at)
    ensure(!seen.has(id), 'DUPLICATE', at, 'повтор ID «' + id + '»')
    seen.add(id)
  })
}

export function version(number, path) {
  ensure(number === 1, 'VERSION', path, 'нужна версия формата 1')
}
