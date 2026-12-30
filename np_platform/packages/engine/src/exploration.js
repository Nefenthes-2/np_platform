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
    piece = piece ? { when: piece.when.slice(), cost: piece.cost.slice(),
      ...(piece.material && { material: piece.material.slice() }) } : empty(tiles.length * width)
    memory.pieces.set(id, piece)
    memory.changed.add(id)
  }
  for (const cell of cells) {
    if (piece.material) piece.material[cell] = 0
    piece.when[cell] = revision
    piece.cost[cell] = tiles[Math.floor(cell / width)][cell % width]
  }
}

// Если карту заменили, прежнее покрытие клетки могло отсутствовать
// в журнале новой доски. Нулевой байт означает обычный расчёт по журналу,
// пробел — клетку, на которой оформления не было.
export function observedMaterial(map, width, i, when, material) {
  if (material?.[i]) return String.fromCharCode(material[i])
  const changes = map.materialHistory?.get(i)
  const next = changes?.find(change => change.revision > when)
  return next?.before ?? map.landscape?.rows[Math.floor(i / width)][i % width] ?? ' '
}

function memories(live) {
  if (live.memories) return live.memories
  return new Map(live.fog?.memory ? [[live.build.scene.id, live.fog.memory]] : [])
}

// Строка хранит ровно один символ на клетку и только для затронутых
// фигур. Обычная разведка и четыре значения каждого отрезка не меняются.
export function saveMaterials(live) {
  const boards = []
  for (const [board, memory] of memories(live)) {
    const pieces = []
    for (const [id, piece] of memory.pieces) {
      if (!piece.material?.some(Boolean)) continue
      let codes = ''
      for (const value of piece.material) codes += value ? String.fromCharCode(value) : '.'
      pieces.push([id, codes])
    }
    if (pieces.length) boards.push([board, Object.fromEntries(pieces)])
  }
  return boards.length ? { rememberedMaterials: Object.fromEntries(boards) } : {}
}

export function loadMaterials(live) {
  const saved = live.state.rememberedMaterials
  if (saved === undefined) return
  delete live.state.rememberedMaterials
  const boards = memories(live)
  const valid = ok => requireThat(ok, 'STATE', 'Повреждена память покрытий карты')
  valid(record(saved) && Object.keys(saved).length)
  for (const [board, pieces] of Object.entries(saved)) {
    const memory = boards.get(board)
    valid(memory && record(pieces) && Object.keys(pieces).length)
    const area = live.build.atlas?.areas.get(board) ?? live.build
    const legend = area.scene.map.landscape?.legend ?? {}
    for (const [id, codes] of Object.entries(pieces)) {
      const piece = memory.pieces.get(id)
      valid(piece && typeof codes === 'string' && codes.length === piece.when.length)
      const material = new Uint8Array(codes.length)
      for (let i = 0; i < codes.length; i++) {
        const code = codes[i]
        if (code === '.') continue
        valid(piece.when[i] && (code === ' ' || Object.hasOwn(legend, code)))
        material[i] = code.charCodeAt(0)
      }
      valid(material.some(Boolean))
      piece.material = material
    }
  }
}

// Конец отрезка не включён. null означает цену из этой же сохранённой
// карты. Так строка из разных типов настила обычно занимает одну запись.
function segments({ when, cost }, index, limit = Infinity) {
  const { tiles, width } = index
  const runs = []
  const stored = i => cost[i] === tiles[Math.floor(i / width)][i % width] ? null : cost[i]
  for (let i = 0; i < when.length;) {
    const start = i++
    if (!when[start]) continue
    if (runs.length >= limit) return
    const value = stored(start)
    while (i < when.length && when[i] === when[start] && stored(i) === value) i++
    runs.push([start, i, value, when[start]])
  }
  return runs
}

function expand(piece, index, [from, to, cost, revision]) {
  // Разворачиваем по настилу этой же ревизии. Более поздние изменения
  // за пределами обзора не заменяют запомненную стоимость актуальной.
  if (cost === null) {
    for (let i = from; i < to; i++) piece.cost[i] = index.tiles[Math.floor(i / index.width)][i % index.width]
  } else piece.cost.fill(cost, from, to)
  piece.when.fill(revision, from, to)
}

export function saveMemory(memory, index) {
  if (!memory) return {}
  const entries = []
  for (const [id, piece] of memory.pieces) entries.push([id, segments(piece, index)])
  return { explored: Object.fromEntries(entries) }
}

// В окне движений не удерживаем две полные матрицы на каждую фигуру
// и ревизию. При мелких или сильно раздробленных данных дешевле оставить
// ссылку на неизменяемые массивы. Это внутренние записи, не входной JSON.
export function packMemory(memory, index) {
  if (!memory) return null
  const packed = new Map()
  for (const [id, piece] of memory.pieces) {
    const size = piece.when.length
    packed.set(id, size < 1024 || piece.material ? piece : segments(piece, index, size / 16) ?? piece)
  }
  return packed
}

export function unpackMemory(packed, index) {
  if (!packed) return null
  const pieces = new Map()
  for (const [id, item] of packed) {
    if (!Array.isArray(item)) pieces.set(id, item)
    else {
      const piece = empty(index.tiles.length * index.width)
      for (const run of item) expand(piece, index, run)
      pieces.set(id, piece)
    }
  }
  return { pieces, changed: new Set() }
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
      expand(piece, index, run)
      end = to
    }
    memory.pieces.set(id, piece)
  }
  return memory
}
