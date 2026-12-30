import { isDeepStrictEqual as same } from 'node:util'
import { counter, record, requireThat, token } from './protocol.js'
import { membersOf } from './modes.js'
import { absent, terrainIndex } from './map.js'
import { planBoard } from './board-edits.js'

function compatible(ok, why) {
  requireThat(ok, 'INCOMPATIBLE', why)
}

// replace — явное согласие заменить весь лист, включая пользовательские
// параметры заготовки. Одного сходства имени с заготовкой недостаточно.
function blanks(from, to, previous, options) {
  const valid = record(options) && [null, Object.prototype].includes(Object.getPrototypeOf(options)) &&
    Object.keys(options).every(key => key === 'replace' || key === 'replaceMap')
  compatible(valid && (options.replaceMap === undefined || typeof options.replaceMap === 'boolean'),
    'Для замены статической карты укажите replaceMap как логическое значение.')
  const ids = valid && Object.hasOwn(options, 'replace') && options.replace !== undefined ? options.replace : []
  compatible(valid && Array.isArray(ids) && ids.every(token) && new Set(ids).size === ids.length,
    'Для замены укажите список разных ID заготовок в replace.')
  const replaced = new Set(ids)
  for (const id of replaced) {
    compatible(Object.hasOwn(from.script.entities, id) && Object.hasOwn(to.script.entities, id),
      'Заготовка «' + id + '» нужна в обеих сборках с тем же ID.')
    const { type } = from.script.entities[id]
    const def = previous.schema.types[type]
    compatible(/^NPBlank(?:_[\p{L}\p{N}_]+)?$/u.test(type) && !def.extends && !def.grantTo &&
      [def.actions, def.statuses, def.triggers, def.grants].every(group => !Object.keys(group).length) &&
      Object.values(def.fields).every(f => ['Number', 'Boolean', 'String'].includes(f.type) &&
        f.writable && !f.computed && !f.constant && !f.relation),
    '«' + id + '» не является заготовкой NPBlank с простыми полями.')
  }
  if (!replaced.size) return replaced
  for (const entry of previous.state.journal) {
    if (entry.kind === 'stamp') compatible(!replaced.has(entry.command.source),
      'Заготовка «' + entry.command.source + '» уже служила образцом для копий.')
  }
  return replaced
}

function additions(before, after, fresh, label) {
  const known = new Set(before)
  const extra = after.filter(id => !known.has(id))
  compatible(new Set(after).size === after.length && extra.every(id => fresh.has(id)) &&
    same(before, after.filter(id => known.has(id))),
  'В ' + label + ' можно только добавлять новые объекты и заменённые заготовки, сохраняя прежний порядок.')
  return extra
}

function mapChanges(before, after, fresh) {
  if (!before || !after) return
  const extra = additions(before.pieces, after.pieces, fresh, 'список фигур')
  after.pieces = before.pieces
  if (after.presence) {
    for (const id of extra) delete after.presence[id]
    if (!before.presence && !Object.keys(after.presence).length) delete after.presence
  }
}

// Из сравнения сцен исключаются только проверенные добавления и
// разрешённые явно изменения активной карты. Правила переходов прежние.
export function workshopPlan(from, to, previous, options) {
  const replaced = blanks(from, to, previous, options)
  const fresh = new Set(replaced)
  for (const id of Object.keys(to.script.entities)) if (!Object.hasOwn(from.script.entities, id)) fresh.add(id)
  const before = from.scene
  const scene = structuredClone(to.scene)
  const joined = additions(before.participants, scene.participants, fresh, 'состав')
  const hidden = additions(before.hidden, scene.hidden, fresh, 'список скрытых объектов')
  scene.participants = before.participants
  scene.hidden = before.hidden
  const newcomers = new Set(joined)
  for (const [id, mode] of Object.entries(scene.modes ?? {})) {
    const old = before.modes?.[id]
    if (old?.participants && mode.participants) {
      additions(old.participants, mode.participants, newcomers, 'состав режима')
      mode.participants = old.participants
    }
    for (const [i, team] of (mode.teams ?? []).entries()) {
      const prior = old?.teams?.[i]
      if (!prior) continue
      additions(prior.members, team.members, newcomers, 'команду')
      team.members = prior.members
    }
  }
  const replaceMap = planBoard(from, to, scene, previous, options.replaceMap)
  const firstMap = !before.map && !!scene.map
  if (firstMap) {
    // Существующие герои не получают позицию задним числом.
    // Явный импорт не запускает смену режима или первый ход заново.
    compatible(previous.state.turns.mode === 'free' || options.replaceMap === true,
      'Первую карту можно добавить в свободном режиме или явно импортировать во время боя.')
    compatible(!scene.atlas && Array.isArray(scene.map.terrain),
      'Для первой карты нужен статический настил без атласа.')
    additions([], scene.map.pieces, fresh, 'список фигур первой карты')
    scene.map = before.map
  } else mapChanges(before.map, scene.map, fresh)
  for (const [key, board] of Object.entries(scene.atlas?.boards ?? {}))
    mapChanges(before.atlas?.boards[key]?.map, board.map, fresh)
  return { scene, fresh, joined, hidden, replaced, firstMap, replaceMap }
}

// Диагностика относится только к повторной сверке уже проверенной истории
// по новому листу. Для повреждённого исходного снимка остаётся ошибка загрузки.
export function workshopConflict(error, plan) {
  if (plan?.replaced.size) {
    if (error.code === 'FIELD') return 'Проверьте поле прежней пакетной правки заготовки. ' + error.message
    if (error.code === 'INVALID' && plan.hidden.some(id => plan.replaced.has(id)))
      return 'Видимость заготовки уже менялась в партии. Оставьте прежний список скрытых объектов.'
    if (error.code === 'STATE' || error.code === 'TURN')
      return error.message + '. Проверьте порядок ходов и действия в истории заготовки.'
  }
  return error.message
}

// Сохраняем авторский порядок roster за вычетом уже выбывших. Вход
// в пошаговый режим заморозил очередь, раунд и инициативу. Никаких
// внеочередных turnStart. Ручную выборку для свободного режима не расширяем.
export function admit(build, state, joined) {
  if (!joined?.length) return
  const mode = build.modes.get(state.mode)
  const all = mode.flow === 'free' && same(state.turns.participants, membersOf(state, mode))
  const present = new Set([...state.roster, ...joined])
  state.roster = build.scene.participants.filter(id => present.has(id))
  if (all) state.turns.participants = membersOf(state, mode)
}

// revision обозначает границу ПОСЛЕ сохранённых команд. Без неё загрузка
// задним числом включила бы новичка во все прежние очереди и броски инициативы.
export function admissions(build, state) {
  const { rosterJoins } = state
  if (rosterJoins === undefined) return
  const valid = ok => requireThat(ok, 'STATE', 'Неверная история добавления участников')
  valid(record(rosterJoins) && Object.keys(rosterJoins).length > 0)
  const at = new Map(), roster = new Set(build.scene.participants)
  for (const [id, revision] of Object.entries(rosterJoins)) {
    valid(roster.delete(id) && counter(revision) && revision <= state.revision)
    if (!at.has(revision)) at.set(revision, [])
    at.get(revision).push(id)
  }
  return { initial: [...roster], at }
}

// Первоначально скрытые ID предшествуют тем, что скрыли за столом.
// После открытия и повторного скрытия порядок уже задаёт журнал.
function extendHidden(from, to, state, added) {
  const initial = new Set(from.scene.hidden)
  for (const [i, { command }] of state.journal.entries()) {
    if (command.kind === 'hide' && !command.hidden) initial.delete(command.actor)
    if (command.kind === 'batch' && command.op === 'show' && state.journal[i + 1]?.kind !== 'undoBrush')
      for (const id of command.actors) initial.delete(id)
  }
  for (const id of added) initial.add(id)
  state.hidden = [...to.scene.hidden.filter(id => initial.has(id)), ...state.hidden.filter(id => !initial.has(id))]
}

export function workshopState(from, to, build, state, plan) {
  const { joined, hidden, firstMap } = plan
  if (joined.length) {
    if (state.revision || state.turns.mode === 'turns') state.rosterJoins = {
      ...state.rosterJoins, ...Object.fromEntries(joined.map(id => [id, state.revision])),
    }
    admit(build, state, joined)
  }
  if (hidden.length) extendHidden(from, to, state, hidden)
  if (firstMap && to.scene.map.fog && to.scene.map.fog.memory !== false) state.explored = {}
}

// На неактивной доске старые общие герои могут временно стоять за её
// границами. Проверяем новые позиции по живому настилу и занятым клеткам,
// не считая изменением старое положение ранее существовавших фигур.
export function checkPlacements(live, fresh) {
  const { build, world } = live
  if (!build.atlas || !fresh.size) return
  for (const [key, { scene: { map } }] of build.atlas.areas) {
    if (key === build.board.id || !map.pieces.some(id => fresh.has(id))) continue
    const { tiles, width } = terrainIndex(world, map)
    const occupied = new Map()
    for (const id of map.pieces) {
      const x = world.get(id, map.x), y = world.get(id, map.y)
      const valid = counter(x) && counter(y) && x < width && y < tiles.length
      const missing = absent(map, world, id)
      if (fresh.has(id)) compatible(valid && (missing || tiles[y][x] > 0),
        'Недопустимая позиция «' + id + '» на карте «' + key + '».')
      if (!valid || missing) continue
      const cell = y * width + x
      const other = occupied.get(cell)
      compatible(!other || (!fresh.has(id) && !fresh.has(other)),
        'Клетка на карте «' + key + '» уже занята. Проверьте «' + id + '» и «' + other + '».')
      occupied.set(cell, id)
    }
  }
}
