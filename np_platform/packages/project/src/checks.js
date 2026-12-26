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

export function reference(table, id, path) {
  key(id, path)
  ensure(Object.hasOwn(table, id), 'MISSING_REF', path, 'не найдено «' + id + '»')
  return table[id]
}

export function version(number, path) {
  ensure(number === 1, 'VERSION', path, 'нужна версия формата 1')
}
