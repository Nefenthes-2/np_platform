import { isDeepStrictEqual as same } from 'node:util'
import { GM, fieldIndex } from './fields.js'
import { requireThat } from './protocol.js'
import { configureMovement } from './movement.js'
import { canPaintCost, changeLayer, paint, palette } from './brush-maps.js'
import { manualMask, visibilityRows } from './visibility.js'
import { batch, stamp, stampable } from './brush-objects.js'

export const isStroke = kind => kind === 'paint' || kind === 'stamp' || kind === 'batch' ||
  kind === 'zoneVisibility' || kind === 'zonePaint'
export const isBrush = kind => isStroke(kind) || kind === 'undoBrush'

export function worldTools(build, live) {
  const { schema } = live
  const { map } = build.scene
  return {
    created: [...(build.created?.keys() ?? [])],
    stampable: live.world.ids.filter(id => stampable(build, schema, id)),
    // В обычном листе можно настроить стартовую позицию резерва.
    // Пакетное изменение поля исключает координаты на всех досках.
    ...(map && { coordinates: { x: map.x, y: map.y, pieces: [...(build.atlas?.pieces ?? map.pieces)] } }),
    ...palette(map),
    ...(live.fog && { backgroundRestricted: true }),
    ...(map && manualMask(map) && { visibility: visibilityRows(map, live.index) }),
    canPaintCost: canPaintCost(build, schema),
    canUndo: !!live.undo,
  }
}

export function brushText(cmd) {
  if (cmd.kind === 'zoneVisibility') return (cmd.hidden ? 'Ведущий скрыл зону «' : 'Ведущий открыл зону «') + cmd.id + '»'
  if (cmd.kind === 'zonePaint') return 'Зона «' + cmd.id + (cmd.erase ? '» · стёрто клеток ' : '» · добавлено клеток ') + cmd.cells.length
  if (cmd.kind === 'paint') {
    const cost = cmd.cost === undefined ? '' : ' · цена ' + cmd.cost
    const material = cmd.material === undefined ? '' : ' · материал ' + cmd.material
    const modes = { hide: 'скрыть', show: 'раскрыть', auto: 'авто' }
    const visibility = cmd.visibility === undefined ? '' : ' · видимость ' + modes[cmd.visibility]
    return 'Ведущий изменил клетки · ' + cmd.cells.length + cost + material + visibility
  }
  if (cmd.kind === 'stamp') return 'Ведущий создал копии «' + cmd.source + '» · ' + (cmd.count ?? cmd.cells.length)
  if (cmd.kind === 'undoBrush') return 'Ведущий отменил последний штрих'
  const what = { hide: 'скрыл объекты', show: 'открыл объекты', erase: 'удалил копии', set: 'изменил поле «' + cmd.field + '»' }
  return 'Ведущий ' + what[cmd.op] + ' · ' + cmd.actors.length
}

// Снимок уже содержит итоговые значения мира. Матрицы в changes и
// событиях change могут занимать больше всего остального журнала.
// Для проверки очереди, флагов и досок нужны только скалярные записи.
function compact(receipt) {
  const changes = receipt.changes.map(({ id, field, before, after }) => {
    const row = { id, field }
    if (['boolean', 'number', 'string'].includes(typeof before)) row.before = before
    if (['boolean', 'number', 'string'].includes(typeof after)) row.after = after
    return row
  })
  const result = { changes }
  for (const key of ['rolls', 'log', 'warnings']) {
    if (receipt[key]?.length) result[key] = receipt[key]
  }
  return result
}

function refs(cmd) {
  if (cmd.kind === 'stamp') return [cmd.source]
  if (cmd.kind === 'batch') return cmd.actors
  return []
}

function record(build, cmd, receipts = [], created = []) {
  const command = structuredClone(cmd)
  const entry = { revision: cmd.revision + 1, kind: cmd.kind, text: brushText(cmd), user: GM,
    command, refs: refs(command), receipts }
  if (build.board) entry.board = build.board.id
  if (created.length) entry.created = created
  return entry
}

// Сеанс и проверка журнала применяют одни и те же правки метаданных.
// Только живая ветвь получает доступ к NP Script для изменения мира.
function stroke(build, state, schema, cmd, live, restoredWorld) {
  const receipts = [], created = []
  let next
  if (cmd.kind === 'paint') next = paint(build, schema, cmd, live, receipts, restoredWorld)
  if (cmd.kind === 'zoneVisibility' || cmd.kind === 'zonePaint') next = changeLayer(build, cmd, live)
  if (cmd.kind === 'stamp') next = stamp(build, state, schema, cmd, live, receipts, created)
  if (cmd.kind === 'batch') next = batch(build, state, schema, cmd, live, receipts)
  // На открытой карте раньше могло не быть журнала видимости полей.
  // Для предшествующих записей сохраняем исходный доступ. Дальше
  // следим и за формулами, которые зависят от скрытой копии.
  if (!build.filterBrush && !build.atlas && !build.scene.map?.fog && !build.owners.size && !build.conditionalPieces &&
      (cmd.kind === 'stamp' || (cmd.kind === 'zonePaint' && next.scene.map.visibility?.hidden) ||
        cmd.op === 'hide' || cmd.op === 'show' || cmd.visibility === 'hide'))
    next = { ...next, filterBrush: cmd.revision + 1 }
  return { next, receipts: receipts.map(compact), created }
}

export function applyStroke(live, cmd) {
  const { build, state, schema } = live
  const { next, receipts, created } = stroke(build, state, schema, cmd, live)
  if (next.script !== build.script || (next.filterBrush && !live.fields)) {
    live.fields = fieldIndex(next, schema)
    if (cmd.kind === 'stamp' && cmd.cells) configureMovement(next, live.world, schema)
  }
  live.build = next
  state.journal.push(record(build, cmd, receipts, created))
  state.revision++
}

// Держим одну изолированную предыдущую ветвь без цепочки отложенных
// отмен. Журнал продолжает расти и номера принятых команд не повторяются.
export function undoBrush(live, cmd) {
  requireThat(live.undo, 'UNDO', 'Можно отменить только последний штрих в текущей сессии')
  const state = { ...live.undo.state, revision: cmd.revision + 1,
    journal: [...live.state.journal, record(live.build, cmd)] }
  return { ...live.undo, state }
}

export function replayStroke(build, state, schema, entry, cancelled, flags, world) {
  const { command, receipts } = entry
  const shadow = cancelled ? { ...state, hidden: state.hidden.slice() } : state
  const { next, created } = stroke(build, shadow, schema, command, undefined, cancelled ? undefined : world)
  const count = command.kind === 'paint' ? Number(command.cost !== undefined && !Array.isArray(build.scene.map.terrain))
    : command.op === 'erase' ? command.actors.length : Number(command.kind === 'stamp' || command.op === 'set')
  requireThat(receipts.length === count && receipts.every(r => Array.isArray(r?.changes)) &&
    same(record(build, command, receipts.map(compact), created), entry), 'STATE', 'Штрих расходится с журналом')
  if (!cancelled) for (const id of created) {
    const gate = next.scene.map?.presence?.[id]
    if (gate) flags.addPiece(id, gate)
  }
  return next
}

export function verifyUndo(entry, build) {
  requireThat(build && same(record(build, entry.command), entry), 'STATE', 'Неверная запись об отмене штриха')
}
