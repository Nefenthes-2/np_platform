import { counter, record, requireThat } from './protocol.js'

// В памяти нет ссылок на объекты мира. На ячейку храним когда её
// видели в последний раз и какой в тот момент была стоимость настила.
function empty(size) {
  return { when: new Float64Array(size), cost: new Float64Array(size) }
}

// Записи старой партии можно разделять, пока ни одна пробная ветвь
// их не меняет. Линия маршрута копирует память фигуры максимум один раз.
export function branchMemory(previous) {
  if (!previous) return null
  return { pieces: new Map(previous.pieces), changed: new Set() }
}

export function remember(memory, id, cells, tiles, revision) {
  if (!memory) return
  const width = tiles[0].length
  let piece = memory.pieces.get(id)
  if (!memory.changed.has(id)) {
    piece = piece ? { when: piece.when.slice(), cost: piece.cost.slice() } : empty(tiles.length * width)
    memory.pieces.set(id, piece)
    memory.changed.add(id)
  }
  for (const cell of cells) {
    piece.when[cell] = revision
    piece.cost[cell] = tiles[Math.floor(cell / width)][cell % width]
  }
}

// Конец отрезка не включён. null означает цену из этой же сохранённой
// карты. Так строка из разных типов настила обычно занимает одну запись.
export function saveMemory(memory, index) {
  if (!memory) return {}
  const { tiles, width } = index
  const entries = []
  for (const [id, { when, cost }] of memory.pieces) {
    const runs = []
    const stored = i => cost[i] === tiles[Math.floor(i / width)][i % width] ? null : cost[i]
    for (let i = 0; i < when.length;) {
      const start = i++
      if (!when[start]) continue
      const value = stored(start)
      while (i < when.length && when[i] === when[start] && stored(i) === value) i++
      runs.push([start, i, value, when[start]])
    }
    entries.push([id, runs])
  }
  return { explored: Object.fromEntries(entries) }
}

export function loadMemory(state, index, enabled, restored, board) {
  const saved = state.explored
  delete state.explored
  const validate = ok => requireThat(ok, 'STATE', 'Повреждена память разведки')
  if (!enabled) {
    validate(saved === undefined)
    return null
  }
  const memory = { pieces: new Map(), changed: new Set() }
  if (!restored) return memory
  validate(record(saved))
  const size = index.tiles.length * index.width
  const firstAssignment = new Map()
  for (const { revision, command: cmd } of state.journal) {
    if (cmd.kind === 'assign' && cmd.player && !firstAssignment.has(cmd.actor))
      firstAssignment.set(cmd.actor, revision)
  }
  for (const [id, runs] of Object.entries(saved)) {
    validate(index.positions.has(id) && firstAssignment.has(id) && Array.isArray(runs) &&
      runs.length > 0 && runs.length <= size)
    const piece = empty(size)
    let end = 0
    for (const run of runs) {
      validate(Array.isArray(run) && run.length === 4)
      const [from, to, cost, revision] = run
      validate(counter(from) && counter(to) && from >= end && from < to && to <= size &&
        (cost === null || (Number.isFinite(cost) && cost >= 0)) && counter(revision) &&
        revision >= firstAssignment.get(id) && revision <= state.revision)
      // Запись следующей команды содержит доску после текущей ревизии.
      if (board !== undefined) validate((state.journal[revision]?.board ?? state.board) === board)
      if (cost === null) {
        // Разворачиваем сейчас, чтобы дальнейшие изменения за пределами
        // обзора не заменяли запомненную стоимость актуальной.
        for (let i = from; i < to; i++) piece.cost[i] = index.tiles[Math.floor(i / index.width)][i % index.width]
      } else piece.cost.fill(cost, from, to)
      piece.when.fill(revision, from, to)
      end = to
    }
    memory.pieces.set(id, piece)
  }
  return memory
}
