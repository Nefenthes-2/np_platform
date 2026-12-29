import { createHash } from 'node:crypto'
import { ensure, ProjectError, record, version } from './checks.js'

const MiB = 1024 * 1024
export const limits = Object.freeze({
  fileBytes: 48 * MiB,
  assetBytes: 8 * MiB,
  allAssetsBytes: 24 * MiB,
  assetCount: 512,
  depth: 128,
  nodes: 500000,
  exploredRuns: 262144,
  keySize: 1024,
})

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function envelope(kind, value) {
  return { kind, format: 1, checksum: digest(value), value }
}

export function payload(data, kind, file) {
  record(data, file)
  ensure(data.kind === kind, 'FORMAT', file, 'нужен файл ' + kind)
  version(data.format, file + '.format')
  record(data, file, ['kind', 'format', 'checksum', 'value'])
  ensure(data.value !== undefined && data.checksum === digest(data.value),
    'DAMAGED', file, 'данные изменены или повреждены. Проверьте копию .bak')
  return data.value
}

// В одном сохранении первые 256 полных штрихов по 1024 точки можно
// учесть по одному узлу за клетку. Остальные координаты входят в общий
// бюджет. Основной журнал и журнал вылазки делят этот запас.
const brushCellAllowance = 256 * 1024

// В снимке один отрезок разведки занимает один узел и четыре числа
// (цена может быть null). Выделяем этот запас только на точном пути
// value → explored → ID фигуры → отрезок либо через boardExplored и ключ
// доски. Карты делят один общий лимит. В любом ID допустимы точки.
function childScope(scope, array, key) {
  if (!scope) return
  if (!array) {
    if (scope === 'save' && key === 'value') return 'snapshot'
    if (scope === 'snapshot' && key === 'excursion') return 'excursion'
    if (scope === 'excursion' && key === 'state') return 'side'
    if ((scope === 'snapshot' || scope === 'side') && key === 'journal') return 'journal'
    if (scope === 'entry' && key === 'command') return 'command'
    if (scope === 'command' && key === 'cells') return 'cells'
    if (scope === 'cell' && (key === 'x' || key === 'y')) return 'axis'
    if (scope === 'snapshot' && key === 'explored') return 'explored'
    if (scope === 'snapshot' && key === 'boardExplored') return 'boardExplored'
    if (scope === 'boardExplored') return 'explored'
    if (scope === 'explored') return 'runs'
  } else {
    if (scope === 'journal') return 'entry'
    if (scope === 'cells' && Number(key) < 1024) return 'cell'
    if (scope === 'runs') return 'run'
    if (scope === 'run' && Number(key) < 4) return 'number'
  }
}

function nodeBudget() {
  let nodes = 0, runs = 0, axes = 0
  return (scope, at, depth) => {
    if (scope === 'run') ensure(++runs <= limits.exploredRuns, 'LIMIT', at, 'слишком много отрезков разведки')
    const covered = scope === 'axis' && ++axes <= 2 * brushCellAllowance
    if (scope !== 'number' && !covered) nodes++
    ensure(nodes <= limits.nodes && depth <= limits.depth, 'LIMIT', at, 'слишком много данных или уровней')
  }
}

// До JSON.parse проверяем путь и общий предел. При обходе объекта
// уточняем вид команды и форму каждой точки, не вызывая геттеров.
// Другие команды и произвольные объекты расходуют обычный бюджет.
function brushScope(scope, value, keys) {
  const get = key => Object.getOwnPropertyDescriptor(value, key)?.value
  if (scope === 'entry') {
    const kind = get('kind'), command = get('command')
    if ((kind !== 'paint' && kind !== 'stamp') || get('user') !== 'gm' ||
        !command || Object.getOwnPropertyDescriptor(command, 'kind')?.value !== kind) return
  }
  if (scope === 'command') {
    const kind = get('kind'), cells = get('cells')
    const limit = kind === 'paint' ? 1024 : kind === 'stamp' ? 64 : 0
    if (!Array.isArray(cells) || !cells.length || cells.length > limit) return
  }
  if (scope === 'cell') {
    const x = get('x'), y = get('y')
    if (keys.length !== 2 || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0) return
  }
  return scope
}

function checkRun([from, to, cost, revision], path) {
  ensure(Number.isSafeInteger(from) && from >= 0, 'FORMAT', path + '[0]', 'нужен начальный индекс клетки')
  ensure(Number.isSafeInteger(to) && to > from, 'FORMAT', path + '[1]', 'нужен индекс после последней клетки')
  ensure(cost === null || (Number.isFinite(cost) && cost >= 0), 'FORMAT', path + '[2]', 'нужна стоимость или null')
  ensure(Number.isSafeInteger(revision) && revision > 0, 'FORMAT', path + '[3]', 'нужна ревизия наблюдения')
}

// Maker и Engine передают объекты напрямую. JSON.stringify сам бы превратил
// NaN в null, выбросил undefined и вызвал бы произвольные геттеры.
export function checkJson(root, path, rootScope) {
  const count = nodeBudget()
  let bytes = 0
  function visit(value, at, depth, scope) {
    count(scope, at, depth)
    if (scope === 'explored' || scope === 'boardExplored') {
      ensure(value && typeof value === 'object' && !Array.isArray(value),
        'FORMAT', at, 'нужен словарь разведанной территории')
    }
    if (scope === 'runs') ensure(Array.isArray(value) && value.length, 'FORMAT', at, 'нужен список отрезков')
    if (scope === 'run') ensure(Array.isArray(value) && value.length === 4,
      'FORMAT', at, 'ожидается отрезок [начало, конец, стоимость, ревизия]')
    if (scope === 'number') ensure(value === null || Number.isFinite(value), 'FORMAT', at, 'нужно число или null')
    if (typeof value === 'string') bytes += Buffer.byteLength(value)
    ensure(bytes <= limits.fileBytes, 'LIMIT', at, 'слишком большой документ')
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return
    ensure(typeof value === 'object', 'JSON', at, 'ожидалось значение JSON')
    const array = Array.isArray(value)
    const proto = Object.getPrototypeOf(value)
    ensure(array ? proto === Array.prototype : proto === Object.prototype || proto === null,
      'JSON', at, 'ожидался обычный объект JSON')
    const keys = Reflect.ownKeys(value)
    if (scope === 'entry' || scope === 'command' || scope === 'cell') scope = brushScope(scope, value, keys)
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
      visit(desc.value, array ? at + '[' + k + ']' : at + '.' + k, depth + 1, childScope(scope, array, k))
    }
    // Проверяем числа после проверки дескрипторов массива, не вызывая геттеры.
    if (scope === 'run') checkRun(value, at)
  }
  visit(root, path, 0, rootScope)
  return root
}

// Проходим только границы значений и ключи. JSON.parse проверит сам синтаксис,
// но уже после разбора одинаковые ключи одного объекта различить невозможно.
function checkMembers(input, file, rootScope) {
  const count = nodeBudget()
  let i = 0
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
  function value(path, depth, scope) {
    count(scope, path, depth)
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
        value(at, depth + 1, childScope(scope, false, k))
      } else {
        value(path + '[' + index + ']', depth + 1, childScope(scope, true, index))
      }
      space()
    }
    i++
  }
  value(file, 0, rootScope)
}

export function parseJson(data, file, scope) {
  ensure(data.length <= limits.fileBytes, 'LIMIT', file, 'превышен размер файла')
  let input
  try {
    input = new TextDecoder('utf-8', { fatal: true }).decode(data)
    checkMembers(input, file, scope)
    return checkJson(JSON.parse(input), file, scope)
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

export function asBytes(data, path, { pretty = false, scope } = {}) {
  // В лимит входит оболочка. Она не должна вытолкнуть допустимый снимок за
  // пределы глубины или числа элементов, с которыми справится чтение.
  checkJson(data, path, scope)
  const content = JSON.stringify(data, null, pretty ? 2 : 0) + '\n'
  ensure(Buffer.byteLength(content) <= limits.fileBytes, 'LIMIT', path, 'превышен размер файла')
  return Buffer.from(content)
}
