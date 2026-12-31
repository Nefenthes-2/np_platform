import { isDeepStrictEqual as same } from 'node:util'
import { gridKind } from '../grid.js'
import { requireThat } from './protocol.js'
import { palette } from './brush-maps.js'
import { observedMaterial } from './exploration.js'
import { validateZones } from './map.js'

function compatible(ok, why) {
  requireThat(ok, 'INCOMPATIBLE', why)
}

function activeMap(scene, board) {
  return !board || board === scene.id ? scene.map : scene.atlas?.boards[board]?.map
}

function restoreKey(before, after, key) {
  if (Object.hasOwn(before, key)) after[key] = before[key]
  else delete after[key]
}

// Менять геометрию можно лишь на пустом поле. Даже у снятой отметки
// или отменённого штриха есть координаты в проверяемой истории.
function emptyBoard({ build, state, fog }, after) {
  const { map, zones } = build.scene
  if (build.atlas || state.turns.mode !== 'free' || map.pieces.length || after.pieces.length ||
      zones?.length || state.marks || state.stacks || fog?.memory?.pieces.size) return false
  return !state.journal.some(({ kind, command, motion }) => motion || kind === 'paint' || kind === 'mark' ||
    kind === 'place' || (kind === 'stamp' && command.cells) ||
    (kind === 'action' && build.ui?.actions?.[command.action]?.input?.kind === 'cell'))
}

function sameMaterial(before, after, code) {
  if (code === ' ') return
  const old = before?.[code]
  const next = after?.[code]
  compatible(old && same(old, next),
    'Сохраните в легенде материал «' + code + '» без изменений. Он нужен прежним штрихам или разведке.')
}

// Работаем с копией сцены для строгого сравнения. Авторские условия,
// оси, состав, сетка занятой карты и соседние доски остаются под защитой.
// Эта ветвь не применяется при обычной смене редакции transferState.
export function planBoard(from, to, scene, previous, replaceMap) {
  const { board, journal } = previous.state
  const before = activeMap(from.scene, board)
  const after = activeMap(scene, board)
  if (replaceMap) compatible(after, 'Для импорта нужна карта текущей доски.')
  if (!before || !after) return false
  restoreKey(before, after, 'background')
  restoreKey(before, after, 'backgroundFit')
  if (!replaceMap) return false
  compatible(Array.isArray(before.terrain) && Array.isArray(after.terrain),
    'Заменять можно только статическую карту на статическую. Настил этой карты задают правила.')
  const resized = before.terrain.length !== after.terrain.length ||
    before.terrain[0].length !== after.terrain[0].length
  const switched = gridKind(from.grid, before) !== gridKind(to.grid, after)
  if (resized || switched) {
    compatible(emptyBoard(previous, after),
      'Размер и сетку можно менять только у пустой свободной карты без фигур, зон, отметок и штрихов.')
    compatible(!switched || (from.grid === 'both' && to.grid === 'both'),
      'Для смены сетки нужны правила, поддерживающие оба вида клеток.')
  }
  const touched = new Set()
  for (const entry of journal) {
    if (entry.board !== board || entry.kind !== 'paint' || entry.command.material === undefined) continue
    touched.add(entry.command.material)
  }
  for (const code of touched) sameMaterial(palette(before).materials, palette(after).materials, code)
  for (const key of ['terrain', 'landscape', 'grid']) restoreKey(before, after, key)
  return true
}

// При замене настила меняется значение сокращённой цены null в файле.
// Берём развёрнутую память со старой карты. Для материала сохраняем
// только расхождения с тем, что воспроизвёл прежний журнал на новом поле.
export function preserveBoard(previous, live) {
  validateZones(live.build.scene, live.index)
  const memory = previous.fog?.memory
  if (!memory?.pieces.size) return
  const before = previous.build.scene.map
  const after = live.build.scene.map
  const checked = new Set()
  const { width } = live.index
  for (const [id, piece] of memory.pieces) {
    const next = live.fog.memory.pieces.get(id)
    next.cost.set(piece.cost)
    delete next.material
    for (let i = 0; i < piece.when.length; i++) {
      const when = piece.when[i]
      if (!when) continue
      const code = observedMaterial(before, width, i, when, piece.material)
      if (!checked.has(code)) {
        // Невыбранное покрытие существует в палитре ГМа даже без
        // легенды на поле. Для памяти нужна сама легенда после штрихов.
        sameMaterial(before.landscape?.legend, after.landscape?.legend, code)
        checked.add(code)
      }
      if (code === observedMaterial(after, width, i, when)) continue
      next.material ??= new Uint8Array(piece.when.length)
      next.material[i] = code.charCodeAt(0)
    }
  }
}
