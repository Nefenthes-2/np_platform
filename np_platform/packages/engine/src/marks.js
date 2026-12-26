import { counter, requireThat } from './protocol.js'

const limit = 256
const key = build => build.board?.id ?? build.scene.id

function current(build, state) {
  const id = key(build)
  return state.marks && Object.hasOwn(state.marks, id) ? state.marks[id] : []
}

function inside(index, { x, y }) {
  return index && counter(x) && counter(y) && x < index.width && y < index.tiles.length
}

// Для новой команды проверяем размеры действующей карты. В журнале
// динамический настил мог иметь другой размер, поэтому при восстановлении
// отдельно проверяем все оставшиеся на карте отметки.
export function markCell(build, state, cmd, index) {
  const { x, y, shared = false } = cmd
  requireThat(build.scene.map && counter(x) && counter(y) &&
    (!index || inside(index, cmd)) && (!build.board || (x < build.width && y < build.height)),
  'MARK', 'Укажите клетку в границах текущей карты')
  requireThat(typeof shared === 'boolean' && typeof cmd.text === 'string',
    'MARK', 'Укажите текст отметки и её видимость')
  const text = cmd.text.trim()
  requireThat([...text].length <= 120 && !text.includes('\0'), 'MARK', 'Для отметки допустимо до 120 символов')
  const list = current(build, state).slice()
  const at = list.findIndex(item => item.x === x && item.y === y)
  if (text) {
    requireThat(at !== -1 || list.length < limit, 'MARK', 'На этой карте уже есть 256 отметок')
    list[at === -1 ? list.length : at] = { x, y, text, shared }
  } else if (at !== -1) list.splice(at, 1)
  // Общие с предыдущей ревизией массивы других карт остаются неизменными.
  const id = key(build)
  const marks = { ...state.marks, [id]: list }
  if (!list.length) delete marks[id]
  if (Object.keys(marks).length) state.marks = marks
  else delete state.marks
  return { ...cmd, text, shared }
}

export function validateMarks(build, state, index) {
  if (state.marks) requireThat(current(build, state).every(mark => inside(index, mark)),
    'MARK', 'Перед уменьшением карты уберите отметки за её новыми границами')
}

export function mapMarks(build, state, gm) {
  const list = current(build, state)
  if (gm) return list
  return list.filter(({ x, y, shared }) => shared &&
    (!state.sight || state.sight.rows[y]?.[x] === '2'))
}
