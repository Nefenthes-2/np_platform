import { createHash } from 'node:crypto'
import { ensure, ProjectError } from './checks.js'

const MiB = 1024 * 1024
export const limits = Object.freeze({
  fileBytes: 48 * MiB,
  assetBytes: 8 * MiB,
  allAssetsBytes: 24 * MiB,
  assetCount: 512,
  depth: 128,
  nodes: 500000,
  keySize: 1024,
})

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// Maker и Engine передают объекты напрямую. JSON.stringify сам бы превратил
// NaN в null, выбросил undefined и вызвал бы произвольные геттеры.
export function checkJson(root, path) {
  let nodes = 0, bytes = 0
  function visit(value, at, depth) {
    ensure(++nodes <= limits.nodes && depth <= limits.depth, 'LIMIT', at, 'слишком много данных или уровней')
    if (typeof value === 'string') bytes += Buffer.byteLength(value)
    ensure(bytes <= limits.fileBytes, 'LIMIT', at, 'слишком большой документ')
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return
    ensure(typeof value === 'object', 'JSON', at, 'ожидалось значение JSON')
    const array = Array.isArray(value)
    const proto = Object.getPrototypeOf(value)
    ensure(array ? proto === Array.prototype : proto === Object.prototype || proto === null,
      'JSON', at, 'ожидался обычный объект JSON')
    const keys = Reflect.ownKeys(value)
    if (array) {
      ensure(value.length <= limits.nodes && keys.length === value.length + 1,
        'JSON', at, 'нужен плотный массив JSON')
    }
    for (const k of keys) {
      if (array && k === 'length') continue
      ensure(typeof k === 'string' && k.length <= limits.keySize, 'LIMIT', at, 'недопустимый ключ JSON')
      ensure(k !== '__proto__', 'KEY', at, 'недопустимое имя свойства __proto__')
      if (array) ensure(/^(0|[1-9]\d*)$/.test(k) && Number(k) < value.length, 'JSON', at, 'лишнее поле массива')
      const desc = Object.getOwnPropertyDescriptor(value, k)
      ensure(desc.enumerable && Object.hasOwn(desc, 'value'), 'JSON', at, 'нужно обычное значение свойства')
      bytes += Buffer.byteLength(k)
      visit(desc.value, array ? at + '[' + k + ']' : at + '.' + k, depth + 1)
    }
  }
  visit(root, path, 0)
  return root
}

// Проходим только границы значений и ключи. JSON.parse проверит сам синтаксис,
// но уже после разбора одинаковые ключи одного объекта различить невозможно.
function checkMembers(input, file) {
  let i = 0, count = 0
  function space() {
    while (i < input.length && /\s/.test(input[i])) i++
  }
  function skipString() {
    i++
    while (i < input.length) {
      const c = input[i++]
      if (c === '"') return
      if (c === '\\') i++
    }
    throw new SyntaxError()
  }
  function value(path, depth) {
    ensure(++count <= limits.nodes && depth <= limits.depth, 'LIMIT', path, 'слишком много данных или уровней')
    space()
    const c = input[i]
    if (c === '"') return skipString()
    if (c !== '{' && c !== '[') {
      const start = i
      while (i < input.length && !/[\s,\]}]/.test(input[i])) i++
      if (start === i) throw new SyntaxError()
      return
    }
    const object = c === '{'
    const end = object ? '}' : ']'
    const members = object && new Set()
    i++
    space()
    for (let index = 0; input[i] !== end; index++) {
      if (index && input[i++] !== ',') throw new SyntaxError()
      space()
      if (object) {
        if (input[i] !== '"') throw new SyntaxError()
        const start = i
        skipString()
        ensure(i - start <= limits.keySize * 6 + 2, 'LIMIT', path, 'слишком длинный ключ JSON')
        const k = JSON.parse(input.slice(start, i))
        ensure(k.length <= limits.keySize, 'LIMIT', path, 'слишком длинный ключ JSON')
        const at = path + '.' + k
        ensure(!members.has(k), 'DUPLICATE', at, 'ключ задан дважды в одном объекте')
        members.add(k)
        space()
        if (input[i++] !== ':') throw new SyntaxError()
        value(at, depth + 1)
      } else {
        value(path + '[' + index + ']', depth + 1)
      }
      space()
    }
    i++
  }
  value(file, 0)
}

export function parseJson(data, file) {
  ensure(data.length <= limits.fileBytes, 'LIMIT', file, 'превышен размер файла')
  let input
  try {
    input = new TextDecoder('utf-8', { fatal: true }).decode(data)
    checkMembers(input, file)
    return checkJson(JSON.parse(input), file)
  } catch (error) {
    if (error instanceof ProjectError) throw error
    if (input === undefined) throw new ProjectError('JSON', file, 'требуется UTF-8', error)
    // Получаем диагностику штатного парсера даже при ранней синтаксической ошибке.
    try { JSON.parse(input) } catch (syntax) { error = syntax }
    const offset = /position (\d+)/.exec(error.message)
    const where = offset ? ' около символа ' + (+offset[1] + 1) : ''
    throw new ProjectError('JSON', file, 'ошибка JSON' + where, error)
  }
}

export function asBytes(data, path, pretty = false) {
  // В лимит входит оболочка. Она не должна вытолкнуть допустимый снимок за
  // пределы глубины или числа элементов, с которыми справится чтение.
  checkJson(data, path)
  const content = JSON.stringify(data, null, pretty ? 2 : 0) + '\n'
  ensure(Buffer.byteLength(content) <= limits.fileBytes, 'LIMIT', path, 'превышен размер файла')
  return Buffer.from(content)
}
