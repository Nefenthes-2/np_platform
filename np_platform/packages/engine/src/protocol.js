export class Refusal extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

export function requireThat(condition, code = 'INVALID', message = 'Некорректный запрос') {
  if (!condition) throw new Refusal(code, message)
}

export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
export const token = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 256
export const counter = value => Number.isSafeInteger(value) && value >= 0
export const routeStepLimit = 128

// Номера запросов сравниваются в рамках участника. Порядок свойств JSON
// при повторной сериализации на другом устройстве может измениться.
export function canonical(value) {
  let remaining = 65536
  function encode(item, depth) {
    requireThat(depth <= 32 && --remaining >= 0)
    if (typeof item === 'string') remaining -= item.length
    if (Array.isArray(item)) {
      requireThat(item.length <= remaining && Object.keys(item).length === item.length)
      return '[' + item.map(child => encode(child, depth + 1)).join(',') + ']'
    }
    if (record(item)) {
      requireThat([null, Object.prototype].includes(Object.getPrototypeOf(item)))
      return '{' + Object.keys(item).sort().map(key => {
        // Команда целиком войдёт в .npsave. Не публикуем словарь,
        // который невозможно записать обычным кодеком NP Project.
        requireThat(key !== '__proto__' && key.length <= 1024, 'INVALID', 'Недопустимый ключ записи')
        remaining -= key.length
        return JSON.stringify(key) + ':' + encode(item[key], depth + 1)
      }).join(',') + '}'
    }
    requireThat(remaining >= 0 && (item === null || typeof item === 'string' ||
      typeof item === 'boolean' || Number.isFinite(item)))
    return JSON.stringify(item)
  }
  return encode(value, 0)
}

const commands = {
  action: ['actor', 'action', 'args'],
  route: ['actor', 'action', 'args'],
  cells: ['actor', 'action'],
  endTurn: ['actor'],
  endTeam: ['actor'],
  skip: [],
  mode: ['mode'],
  pause: ['paused'],
  modeAccess: ['allowed'],
  remove: ['actor'],
  assign: ['actor', 'player'],
  hide: ['actor', 'hidden'],
  set: ['actor', 'field'],
  place: ['actor', 'x', 'y'],
  paint: ['cells'],
  zoneVisibility: ['id', 'hidden'],
  zonePaint: ['id', 'cells', 'erase'],
  portal: ['id', 'accept'],
  stamp: ['source'],
  batch: ['actors', 'op'],
  undoBrush: [],
  mark: ['x', 'y', 'text'],
  ruling: ['actor', 'slot', 'card'],
  modifier: ['actor', 'action', 'by'],
  apply: ['actor', 'status'],
  clear: ['actor', 'status'],
  tick: ['actor'],
  time: ['amount'],
}

export function envelope(request) {
  requireThat(record(request))
  const fingerprint = canonical(request)
  const { sessionId, requestId, revision, kind } = request
  requireThat(token(sessionId) && (token(requestId) || counter(requestId)) && counter(revision))
  requireThat(token(kind) && Object.hasOwn(commands, kind))
  const keys = ['sessionId', 'requestId', 'revision', 'kind', ...commands[kind]]
  const optional = kind === 'mode' ? ['participants', 'actor']
    : kind === 'paint' ? ['cost', 'material', 'visibility']
    : kind === 'stamp' ? ['cells', 'count', 'hidden']
    : kind === 'batch' ? ['field', 'value', 'expression']
    : kind === 'set' ? ['value', 'expression']
    : kind === 'ruling' ? ['change']
    : kind === 'modifier' ? ['reason', 'visibility']
    : kind === 'cells' ? ['args', 'cells'] : kind === 'mark' ? ['shared'] : []
  requireThat(Object.keys(request).every(key => keys.includes(key) || optional.includes(key)) &&
    keys.every(key => Object.hasOwn(request, key) || (kind === 'action' && key === 'args')))
  if (kind === 'set' || (kind === 'batch' && request.op === 'set')) {
    requireThat(Object.hasOwn(request, 'value') !== Object.hasOwn(request, 'expression'))
    if (Object.hasOwn(request, 'expression'))
      requireThat(token(request.expression) && request.expression.length <= 128)
  } else requireThat(!Object.hasOwn(request, 'expression'))
  if (Object.hasOwn(request, 'actor')) requireThat(token(request.actor))
  if (['action', 'route', 'cells'].includes(kind))
    requireThat(token(request.action) && record(request.args ?? {}) && request.args !== null)
  if (kind === 'modifier') requireThat(token(request.action))
  if (kind === 'mode') requireThat(token(request.mode))
  if (kind === 'portal') requireThat(token(request.id) && typeof request.accept === 'boolean')
  if (kind === 'clear') requireThat(token(request.status))
  return fingerprint
}
