import { counter, requireThat, token } from './protocol.js'
import { editNumbers } from './number-edits.js'
import { freeCell } from './map.js'
import { changePieces, checkCells } from './brush-maps.js'

function writable(def) {
  return def?.writable && !def.computed && !def.constant
}

export function stampable(build, schema, id) {
  const { map } = build.scene
  if (!map || build.owners.has(id)) return false
  const fields = schema.types[build.script.entities[id].type].fields
  const sight = map.fog?.field && fields[map.fog.field]
  const number = def => ['Number', 'Number?'].includes(def?.type)
  return (!sight || number(sight)) && [map.x, map.y].every(key => writable(fields[key]) && number(fields[key]))
}

function catalog(build) {
  return {
    ...build,
    script: { ...build.script, entities: { ...build.script.entities } },
    ui: { ...build.ui, entities: { ...build.ui?.entities } },
    owners: new Map(build.owners),
    created: new Map(build.created),
  }
}

export function copyMeta(build, source) {
  const meta = build.ui?.entities?.[source]
  return { ...meta, label: meta?.label ?? build.script.entities[source].type }
}

// Копируем снимок, а не значения после модификаторов статуса. Ссылка
// на самого себя замыкается на новую копию, внешние связи остаются.
function copyOf(row, source, id, map, cell) {
  const copy = { ...row }
  const link = value => value === source ? id : value
  if (row.relations) copy.relations = Object.fromEntries(Object.entries(row.relations)
    .map(([key, value]) => [key, Array.isArray(value) ? value.map(link) : link(value)]))
  if (cell) copy.fields = { ...row.fields, [map.x]: cell.x, [map.y]: cell.y }
  return copy
}

export function stamp(build, state, schema, cmd, live, receipts, created) {
  const { source, cells, count, hidden } = cmd
  const { map } = build.scene
  requireThat(token(source) && Object.hasOwn(build.script.entities, source),
    'SOURCE', 'Выберите существующий объект для копирования')
  requireThat((cells === undefined) !== (count === undefined) &&
    (hidden === undefined || typeof hidden === 'boolean'), 'STAMP', 'Укажите клетки или количество копий вне карты')
  if (cells !== undefined) {
    checkCells(build, cells, 64, live?.index)
    requireThat(stampable(build, schema, source), 'STAMP', 'Для карты нужны доступные для записи числовые координаты')
    if (live) requireThat(cells.every(({ x, y }) => freeCell(live.index, x, y)),
      'CELL', 'Для копий нужны свободные проходимые клетки')
  } else requireThat(counter(count) && count >= 1 && count <= 64, 'STAMP', 'Выберите от 1 до 64 копий')
  const next = catalog(build)
  const { type } = build.script.entities[source]
  // Вне карты фильтр обзора уже не закроет поля x и y. Сохраняем
  // защиту и через промежуточный образец в запасе, даже если его самого
  // ведущий специально открыл. Решение не зависит от вошедших игроков.
  const parent = build.created?.get(source)
  const protectedSpare = !cells && !!(parent?.protectedSpare || build.excluded?.has(source) ||
    (map?.pieces.includes(source) && (map.fog || map.visibility?.hidden ||
      (map.presence && Object.hasOwn(map.presence, source)))))
  const closed = hidden ?? (protectedSpare || state.hidden.includes(source))
  // Запас не занимает клетку, но при постановке его копии снова
  // действует условие появления исходного образца на этой доске.
  const origin = parent?.origin ?? source
  const gate = cells && map.presence && Object.hasOwn(map.presence, origin) && map.presence[origin]
  const template = live?.world.save().entities[source]
  const rows = {}
  for (let i = 0; i < (count ?? cells.length); i++) {
    // Ревизии монотонны даже после отмены. Прежние ссылки не могут
    // начать указывать на другую фигуру при удалении и повторном штампе.
    let id = 'copy_' + (cmd.revision + 1) + '_' + (i + 1)
    while (Object.hasOwn(next.script.entities, id)) id += '_'
    requireThat(token(id), 'STAMP', 'Не удалось подобрать свободный ID')
    created.push(id)
    next.created.set(id, { origin, protectedSpare })
    next.script.entities[id] = { type }
    next.ui.entities[id] = copyMeta(build, source)
    if (build.owners.has(source)) next.owners.set(id, build.owners.get(source))
    if (closed) state.hidden.push(id)
    if (live) rows[id] = copyOf(template, source, id, map, cells?.[i])
  }
  if (live) {
    receipts.push(live.world.insert(rows))
    if (cells) for (const [i, id] of created.entries()) {
      requireThat(live.world.get(id, map.x) === cells[i].x && live.world.get(id, map.y) === cells[i].y,
        'CELL', 'Правила изменили позицию копии')
      requireThat(!gate || live.world.get(id, gate) === true, 'STAMP', 'Условие появления копии не выполнено')
    }
  }
  return cells ? changePieces(next, created, new Set(), gate) : next
}

function erase(build, state, actors, live, receipts) {
  const erased = new Set(actors)
  requireThat(actors.every(id => build.created?.has(id)), 'ERASE', 'Можно удалить только созданные в партии копии')
  requireThat(!state.modifiers?.some(row => erased.has(row.actor)), 'ERASE', 'Сначала снимите поправки с листа копии')
  requireThat(!state.rulings?.some(row => erased.has(row.actor)), 'ERASE', 'Сначала удалите записи ведущего с листа копии')
  if (live) {
    // remove может обнулить необязательную ссылку или сократить коллекцию.
    // Явно запрещаем даже такие неявные правки других объектов.
    for (const [id, row] of Object.entries(live.world.save().entities)) {
      for (const value of Object.values(row.relations ?? {})) {
        const targets = Array.isArray(value) ? value : [value]
        requireThat(!targets.some(target => target !== id && erased.has(target)),
          'LINKED', 'На копию ссылается объект «' + id + '». Сначала уберите связь.')
      }
    }
    for (const id of actors) receipts.push(live.world.remove(id))
  }
  const next = catalog(build)
  for (const id of actors) {
    next.created.delete(id)
    next.owners.delete(id)
    delete next.ui.entities[id]
    delete next.script.entities[id]
  }
  state.hidden = state.hidden.filter(id => !erased.has(id))
  return changePieces(next, [], erased)
}

export function batch(build, state, schema, cmd, live, receipts) {
  const { actors, op, field, value } = cmd
  requireThat(Array.isArray(actors) && actors.length && actors.length <= 256 && new Set(actors).size === actors.length &&
    actors.every(id => token(id) && Object.hasOwn(build.script.entities, id)), 'BATCH', 'Выберите от 1 до 256 разных объектов')
  requireThat(['hide', 'show', 'set', 'erase'].includes(op) && (op === 'set'
    ? token(field) && (Object.hasOwn(cmd, 'value') || Object.hasOwn(cmd, 'expression')) : field === undefined && value === undefined),
  'BATCH', 'Укажите операцию. Поле и значение нужны только для изменения поля.')
  if (op === 'erase') return erase(build, state, actors, live, receipts)
  if (op === 'set') {
    const { map } = build.scene
    const common = schema.types[build.script.entities[actors[0]].type].fields[field]
    for (const id of actors) {
      const type = build.script.entities[id].type
      const def = schema.types[type].fields[field]
      const piece = build.atlas?.pieces.has(id) ?? map?.pieces.includes(id)
      requireThat(writable(def) && def.type === common?.type && !(piece && (field === map.x || field === map.y)),
        'FIELD', 'Выберите общее изменяемое поле. Для координат используйте расстановку.')
    }
    if (live) receipts.push(cmd.expression !== undefined
      ? editNumbers(live.world, actors, field, cmd.expression, common.type)
      : live.world.update(actors.map(id => ({ id, field, value }))))
  } else {
    const hidden = new Set(state.hidden)
    for (const id of actors) {
      if (op === 'hide') hidden.add(id)
      else hidden.delete(id)
    }
    state.hidden = [...hidden]
  }
  return build
}
