// Этот модуль используется и на хосте, и при рисовании в браузере.
import { cellAt, hexHeight, isHex, rowStep } from '../../engine/grid.js'
const shapes = ['line', 'arrow', 'inward']
const ownLimit = 32, boardLimit = 128, requestLimit = 128
const viaCount = via => Array.isArray(via) && via.length >= 1 && via.length <= 126

// Coordinates in the ink protocol are measured in cell widths on both axes.
// Intersect the segment with the horizontal band of each candidate row.
// Only the spanned columns need inspecting, even for long diagonal strokes.
const epsilon = 1e-9
function knownHexStroke(tiles, a, b, map) {
  for (const p of [a, b]) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return false
    const { x, y } = cellAt(map, p)
    if (tiles[y]?.[x] == null) return false
  }
  if (b.y < a.y) [a, b] = [b, a]
  const dx = b.x - a.x, dy = b.y - a.y
  const first = Math.ceil((a.y - hexHeight - epsilon) / rowStep)
  const last = Math.floor((b.y + epsilon) / rowStep)
  for (let y = first; y <= last; y++) {
    const top = y * rowStep, offset = (y & 1) / 2
    const u = dy ? Math.min(1, Math.max(0, (top - a.y) / dy)) : 0
    const v = dy ? Math.max(0, Math.min(1, (top + hexHeight - a.y) / dy)) : 1
    const x0 = a.x + dx * u - offset, x1 = a.x + dx * v - offset
    const left = Math.ceil(Math.min(x0, x1) - 1 - epsilon)
    const right = Math.floor(Math.max(x0, x1) + epsilon)
    for (let x = left; x <= right; x++) {
      if (tiles[y]?.[x] != null) continue
      // Separating axes of the two sloping edges and the segment normal.
      // Horizontal overlap with this column was checked above. A single
      // touched hidden corner is enough to withhold the stroke.
      const rx = a.x - x - offset - .5, ry = a.y - top - hexHeight / 2
      const extent = Math.max(Math.abs(dx) * hexHeight / 2, dy / 2 + Math.abs(dx) * hexHeight / 4)
      if (Math.abs(dx * ry - dy * rx) > extent + epsilon) continue
      if (apart(rx + Math.sqrt(3) * ry, dx + Math.sqrt(3) * dy) ||
          apart(rx - Math.sqrt(3) * ry, dx - Math.sqrt(3) * dy)) continue
      return false
    }
  }
  return true
}

function apart(start, delta) {
  return Math.min(start, start + delta) > 1 + epsilon || Math.max(start, start + delta) < -1 - epsilon
}

function inside(tiles, point) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y) &&
    point.x >= 0 && point.x < tiles[0].length && point.y >= 0 && point.y < tiles.length
}

// Идём от границы до границы, без выборки с фиксированным шагом.
// В углу проверяем обе боковые клетки. На ребре нужны обе полосы.
// Ноль (стена) и запомненная цена известны, null и пропуск — нет.
export function knownStroke(tiles, from, to, map) {
  if (!Array.isArray(tiles) || !Array.isArray(tiles[0])) return false
  if (isHex(map)) return knownHexStroke(tiles, from, to, map)
  if (!inside(tiles, from) || !inside(tiles, to)) return false
  let x = Math.floor(from.x), y = Math.floor(from.y)
  const endX = Math.floor(to.x), endY = Math.floor(to.y)
  const dx = Math.abs(to.x - from.x), dy = Math.abs(to.y - from.y)
  const sx = Math.sign(to.x - from.x), sy = Math.sign(to.y - from.y)
  const vertical = !dx && from.x === x && x > 0
  const horizontal = !dy && from.y === y && y > 0
  const known = (a, b) => tiles[b]?.[a] != null
  while (true) {
    if (!known(x, y) || (vertical && !known(x - 1, y)) || (horizontal && !known(x, y - 1))) return false
    if (x === endX && y === endY) return true
    if (x === endX) { y += sy; continue }
    if (y === endY) { x += sx; continue }
    // Сравниваем времена пересечения, умноженные на dx * dy.
    const tx = Math.abs((sx > 0 ? x + 1 : x) - from.x) * dy
    const ty = Math.abs((sy > 0 ? y + 1 : y) - from.y) * dx
    if (Math.abs(tx - ty) <= Number.EPSILON * 4 * Math.max(tx, ty)) {
      if (!known(x + sx, y) || !known(x, y + sy)) return false
      x += sx
      y += sy
    } else if (tx < ty) x += sx
    else y += sy
  }
}

const crosses = (a, b, c) => Number.isInteger(b) && ((a < b && b < c) || (a > b && b > c))

// Проверяем именно траекторию. Между концами кривой может быть туман,
// даже если все отрезки в обход него полностью разведаны, и наоборот.
export function knownLine(tiles, line, map) {
  if (!line) return false
  if (!Object.hasOwn(line, 'via')) return knownStroke(tiles, line.from, line.to, map)
  const { via } = line
  if (!viaCount(via)) return false
  let prev, from = line.from
  for (let i = 0; i <= via.length; i++) {
    const to = i < via.length ? via[i] : line.to
    if (!knownStroke(tiles, from, to, map)) return false
    // В узле сетки оба отрезка включают правую нижнюю клетку. При
    // пересечении обеих границ нужны все четыре, как у прямой без via.
    const { x, y } = from
    if (!isHex(map) && prev && crosses(prev.x, x, to.x) && crosses(prev.y, y, to.y) &&
        (tiles[y - 1]?.[x - 1] == null || tiles[y - 1]?.[x] == null || tiles[y]?.[x - 1] == null)) return false
    if (x !== to.x || y !== to.y) prev = from
    from = to
  }
  return true
}

export const sketchBoard = view => view.map?.board?.id ?? view.scene

function exact(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

const counter = value => Number.isSafeInteger(value) && value >= 0
const token = value => typeof value === 'string' && value.length <= 256 && !!value.trim()
const point = p => exact(p, ['x', 'y']) && Number.isFinite(p.x) && Number.isFinite(p.y)
const copyPoint = ({ x, y }) => ({ x, y })
// В UI точки заданы с точностью до тысячной клетки. Считаем в этих
// единицах, иначе 0.56 → 0.62 → 0.56 даёт чуть меньше 0.12. Более
// точные координаты клиента не округляем и не меняем в самом штрихе.
const minLength = 120
function thousandths(value) {
  const scaled = value * 1000
  const integer = Math.round(scaled)
  return integer / 1000 === value ? integer : scaled
}
const distance = (a, b) => Math.hypot(thousandths(b.x) - thousandths(a.x), thousandths(b.y) - thousandths(a.y))
const lineKeys = ['shape', 'color', 'from', 'to']
const strokeKeys = ['id', 'owner', ...lineKeys]

function validLine(line, keys = lineKeys) {
  const curved = line != null && Object.hasOwn(line, 'via')
  if (!exact(line, curved ? [...keys, 'via'] : keys) || !shapes.includes(line.shape) ||
      typeof line.color !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(line.color) ||
      !point(line.from) || !point(line.to)) return false
  let from = line.from, length = 0
  if (curved) {
    if (!viaCount(line.via) || Reflect.ownKeys(line.via).length !== line.via.length + 1) return false
    for (const to of line.via) {
      if (!point(to)) return false
      if (length < minLength) length += distance(from, to)
      from = to
    }
  }
  return length >= minLength || length + distance(from, line.to) >= minLength
}

// Ограничиваем и входящий список до его передачи в status. У хоста
// предыдущей версии поле может отсутствовать.
export function receivedSketches(view, sketches) {
  if (!view.map || !Array.isArray(sketches) || sketches.length > boardLimit) return []
  return sketches.filter(s => validLine(s, strokeKeys) && token(s.id) && token(s.owner) &&
    knownLine(view.map.tiles, s, view.map))
}

function validCommand(cmd) {
  const keys = ['sessionId', 'revision', 'requestId', 'kind', 'board', 'op']
  if (cmd.op === 'add') keys.push('line')
  if (cmd.op === 'remove') keys.push('id')
  if (!exact(cmd, keys) || cmd.kind !== 'sketch' || !token(cmd.board) ||
      !token(cmd.sessionId) || !counter(cmd.revision) || !(token(cmd.requestId) || counter(cmd.requestId))) return false
  if (cmd.op === 'add') return validLine(cmd.line)
  if (cmd.op === 'remove') return token(cmd.id)
  return cmd.op === 'clear' || cmd.op === 'clearAll'
}

const fail = (code, message) => ({ ok: false, code, message })

// Состояние принадлежит партии Runner. Никаких ссылок на мир, снимки
// или представления игроков. Идентификаторы выдаёт только хост.
export function createSketches(newId) {
  const boards = new Map(), recent = new Map()
  let session

  function reset(id) {
    session = id
    boards.clear()
    recent.clear()
  }

  // Engine checks the compatibility of all boards in a workshop transfer.
  // Keep the vectors in that table, but never accept a request from its old
  // session. The visibility of every line is checked again for each seat.
  function continueWorkshop(before, next) {
    if (session !== before.sessionId || !before.map || !next.map ||
        before.scene !== next.scene || sketchBoard(before) !== sketchBoard(next) ||
        isHex(before.map) !== isHex(next.map) || before.map.background !== next.map.background ||
        before.map.tiles.length !== next.map.tiles.length ||
        before.map.tiles[0]?.length !== next.map.tiles[0]?.length)
      return reset(next.sessionId)
    session = next.sessionId
    recent.clear()
  }

  function lines(view) {
    if (session !== view.sessionId) reset(view.sessionId)
    return view.map ? boards.get(sketchBoard(view)) ?? [] : []
  }

  function visible(view) {
    return lines(view).filter(line => knownLine(view.map.tiles, line, view.map))
  }

  function dispatch(owner, view, cmd) {
    if (!validCommand(cmd)) return fail('INVALID', 'Проверьте параметры рисунка.')
    if (cmd.sessionId !== view.sessionId) return fail('SESSION', 'Сессия сменилась.')
    if (!view.map || cmd.board !== sketchBoard(view)) return fail('BOARD', 'Выберите текущую карту.')
    const list = lines(view)
    const { board, op, line, id, revision, requestId } = cmd
    // Фиксированный порядок полей независимо от порядка ключей полученного JSON.
    const fingerprint = JSON.stringify([board, revision, op, id, line?.shape, line?.color,
      line?.from.x, line?.from.y, line?.to.x, line?.to.y, line?.via?.map(p => [p.x, p.y])])
    const history = recent.get(owner) ?? new Map()
    const previous = history.get(requestId)
    if (previous) return previous === fingerprint ? { ok: true, duplicate: true }
      : fail('CONFLICT', 'Номер запроса уже использован для другого рисунка.')
    // Пока тянут линию, другие игроки могут двигаться. Для нового штриха
    // достаточно актуальной разведки автора на той же доске той же сессии.
    if (revision > view.revision || (op !== 'add' && revision !== view.revision))
      return fail('STALE', 'Карта обновилась. Проверьте рисунок.')

    let next
    if (op === 'add') {
      const { shape, color, from, to, via } = line
      if (!knownLine(view.map.tiles, line, view.map)) return fail('INVALID', 'Весь штрих должен быть на разведанной карте.')
      if (list.filter(s => s.owner === owner).length >= ownLimit)
        return fail('LIMIT', 'На карте уже 32 ваших штриха. Удалите лишние.')
      if (list.length >= boardLimit) return fail('LIMIT', 'На карте уже 128 штрихов. Удалите лишние.')
      const stroke = { id: newId(), owner, shape, color, from: copyPoint(from), to: copyPoint(to) }
      if (via) stroke.via = via.map(copyPoint)
      next = [...list, stroke]
    } else if (op === 'remove') {
      const target = list.find(s => s.id === id)
      if (!target || (target.owner !== owner && view.role !== 'gm')) return fail('FORBIDDEN', 'Штрих недоступен.')
      next = list.filter(s => s !== target)
    } else if (op === 'clear') next = list.filter(s => s.owner !== owner)
    else {
      if (view.role !== 'gm') return fail('FORBIDDEN', 'Общую доску может очистить только ведущий.')
      next = []
    }

    if (next.length) boards.set(board, next)
    else boards.delete(board)
    if (history.size >= requestLimit) history.delete(history.keys().next().value)
    history.set(requestId, fingerprint)
    recent.set(owner, history)
    return { ok: true }
  }

  return { visible, dispatch, reset, continueWorkshop, forget: owner => recent.delete(owner) }
}
