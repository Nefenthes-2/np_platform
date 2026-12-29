import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { gameController } from '../desktop/game.js'
import { createSession } from '../packages/engine/index.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import {
  buildProject, decodeProject, decodeSave, encodeLegacyProject, encodeProject, encodeSave, exportProject,
  importProject, readSave, writeSave,
} from '../packages/project/index.js'
import { folder } from '../packages/project/spec/sample.js'

function harbour() {
  const tiles = () => Array.from({ length: 5 }, () => Array(7).fill(1))
  const board = (grid, pieces, terrain) => ({
    x: 'x', y: 'y', grid, pieces, terrain,
    landscape: { rows: Array(5).fill('ddddddd'), legend: {
      d: { kind: 'floor', label: 'Настил' }, w: { kind: 'water', label: 'Лужа', badge: '≈' },
    } },
  })
  return {
    format: 1, id: 'переход', name: 'Порт под дождём', version: '1.0.0',
    rules: { name: 'Почта', grid: 'both', types: {
      Курьер: { fields: { x: 1, y: 1, силы: 3 } },
      Груз: { fields: { x: 3, y: 1, вес: 2 } },
      Письмо: { fields: { тема: 'Отгрузка' }, relations: { отправка: 'Груз?' } },
      Порт: { fields: { место: 'причал' } },
      Пол: { fields: { цены: { type: 'List<List<Number>>' } } },
    } },
    campaign: {
      entities: {
        ира: { type: 'Курьер' }, бочка: { type: 'Груз' }, ящик: { type: 'Груз' },
        тайник: { type: 'Груз', fields: { x: 5, y: 3 } }, письмо: { type: 'Письмо' },
        порт: { type: 'Порт' }, настил: { type: 'Пол', fields: { цены: tiles() } },
      },
      scene: {
        id: 'причал', mode: 'Travel', participants: ['ира'], hidden: ['тайник'],
        map: board('square', ['ира', 'бочка', 'тайник'], tiles()),
        atlas: { id: 'порт', field: 'место', home: 'причал', boards: {
          склад: { label: 'Склад', map: board('hex', ['ира', 'ящик'], { id: 'настил', field: 'цены' }) },
        } },
      },
      ui: { fields: { Пол: { цены: { visibility: 'gm' } } } },
    },
  }
}

let serial = 0
function command(session, body, who = 'gm') {
  const { sessionId, revision } = session.view(who)
  return { sessionId, revision, requestId: ++serial, ...body }
}

function play(session, body, who = 'gm') {
  const result = session.dispatch(who, command(session, body, who))
  assert.ok(result.ok, body.kind + ' · ' + result.message)
  return result.view
}

const go = value => ({ kind: 'set', actor: 'порт', field: 'место', value })

function stamp(session, source, options) {
  const view = play(session, { kind: 'stamp', source, ...options })
  const { created } = session.save().journal.at(-1)
  assert.equal(created.length, options.count ?? options.cells.length)
  for (const id of created) assert.ok(view.worldTools.created.includes(id))
  return created
}

function denied(session, body, who = 'gm') {
  const before = session.save()
  const result = session.dispatch(who, command(session, body, who))
  assert.equal(result.ok, false, body.kind)
  assert.deepEqual(session.save(), before)
  return result.code
}

function concealed(session, ...ids) {
  const view = session.view('гость')
  assert.equal(view.worldTools, undefined)
  for (const id of ids) {
    assert.equal(view.entities[id], undefined)
    assert.ok(!JSON.stringify(view).includes(JSON.stringify(id)), 'Гостю доступна ссылка на ' + id)
  }
}

function reopen(build, session) {
  const saved = session.save()
  const bytes = encodeSave(build, saved)
  const decoded = decodeSave(bytes, build)
  assert.deepEqual(decoded, saved)
  const restored = createSession(build, { state: decoded })
  assert.deepEqual(restored.save(), saved)
  assert.equal(restored.view('gm').worldTools.canUndo, false)
  return restored
}

const paint = (x, y, cost) => ({ kind: 'paint', cells: [{ x, y }], cost, material: 'w' })
const batch = (actors, op, extra = {}) => ({ kind: 'batch', actors, op, ...extra })
const undo = { kind: 'undoBrush' }

// Эталон 0.7.0 с уже записанной правкой ведущего. Контрольные суммы
// зафиксированы до добавления кистей, пересчитывать их на лету нельзя.
const watch = {
  kind: 'np-project', format: 1,
  checksum: 'dace57d15b113c082b516e21cd06617132f80d827bfed57f217a325eb99b33db',
  value: {
    format: 1, id: 'watch', name: 'Часы дозора', version: '1.0.0',
    rules: { name: 'Дозор', types: { Страж: { fields: { силы: 3 } } } },
    campaign: { entities: { ник: { type: 'Страж' } },
      scene: { id: 'пост', mode: 'free', participants: ['ник'] } },
  },
}

const watchSave = {
  kind: 'np-save', format: 1,
  checksum: '96f43e56b4e36eb0edd0e49b197946a8430eba6ab5d358385b224ffd94195eab',
  value: {
    version: 1, buildId: 'd5c89aff54f53edbe264d0dcd9553b18c17ee72eef5180da2368028a70ecaf69',
    revision: 1, time: 0, scene: 'пост', mode: 'Travel', roster: ['ник'], paused: false, modeAccess: true,
    turns: { mode: 'free', participants: ['ник'], order: [], current: null, round: 0 },
    assignments: {}, pending: [], hidden: [],
    journal: [{
      revision: 1, kind: 'set', text: 'ник — изменено поле силы', user: 'gm',
      command: { sessionId: 'edf17176-ca30-4157-9139-215151029f39', revision: 0,
        requestId: 1, kind: 'set', actor: 'ник', field: 'силы', value: 2 },
      receipts: [{
        changes: [{ id: 'ник', field: 'силы', before: 3, after: 2 }], recomputed: ['ник.силы'],
        warnings: [], rolls: [], log: [],
        events: [{ id: 'ник', field: 'силы', before: 3, after: 2, value: null, name: 'change' }],
        suppressed: [],
      }],
      refs: ['ник'],
    }],
    world: { entities: { ник: { type: 'Страж', fields: { силы: 2 } } }, seed: 7 },
  },
}

test('Версия 0.7.0 · кампания без карты с сыгранным действием открывается без миграции', () => {
  const project = Buffer.from(JSON.stringify(watch) + '\n')
  const save = Buffer.from(JSON.stringify(watchSave) + '\n')
  const source = decodeProject(project, 'Дозор.npprj')
  const original = buildProject(source)
  assert.equal(original.id, watchSave.value.buildId)
  assert.deepEqual(encodeLegacyProject(source), project)
  const direct = createSession(original, { state: decodeSave(save, original) })
  assert.equal(direct.view('gm').entities.ник.fields.силы, 2)
  assert.deepEqual(encodeSave(original, direct.save()), save)

  const copy = decodeProject(encodeProject(source), 'Копия дозора.npprj')
  const build = buildProject(copy)
  assert.equal(build.id, original.id)
  const session = createSession(build, { state: decodeSave(save, build) })
  assert.deepEqual(session.save(), direct.save())
  assert.equal(play(session, { kind: 'set', actor: 'ник', field: 'силы', value: 1 }).revision, 2)
  const [guard] = stamp(session, 'ник', { count: 1 })
  const resumed = reopen(build, session).view('gm')
  assert.equal(resumed.entities[guard].fields.силы, 1)
  assert.equal(resumed.entities[guard].position, undefined)
  assert.deepEqual(encodeLegacyProject(copy), project)
})

test('Атлас · статичная и связанная сетки, общая фигура и местные копии проходят через .npprj и .npsave', async t => {
  const dir = await folder(t)
  const project = join(dir, 'Порт.npprj')
  const save = join(dir, 'Дождь.npsave')
  const source = harbour()
  const build = buildProject(source)
  const original = structuredClone(build)
  const session = createSession(build, { seed: 8 })
  await exportProject(project, source)

  assert.equal(session.view('gm').worldTools.canPaintCost, true)
  assert.equal(session.view('gm').worldTools.materials.w.label, 'Лужа')
  const wet = play(session, paint(2, 2, 4))
  assert.equal(wet.map.tiles[2][2], 4)
  assert.equal(wet.map.landscape.rows[2][2], 'w')
  const [barrel] = stamp(session, 'бочка', { cells: [{ x: 4, y: 1 }] })
  const [secret] = stamp(session, 'тайник', { cells: [{ x: 4, y: 3 }] })
  assert.equal(session.view('gm').entities[secret].hidden, true)
  concealed(session, 'ящик', secret)
  const pier = session.save()
  await writeSave(save, build, pier)

  const inside = play(session, go('склад'))
  assert.equal(inside.map.grid, 'hex')
  assert.equal(inside.entities[barrel].position, undefined)
  assert.equal(inside.map.tiles[2][2], 1)
  assert.equal(inside.map.landscape.rows[2][2], 'd')
  play(session, paint(2, 2, 7))
  const [crate] = stamp(session, 'ящик', { cells: [{ x: 4, y: 1 }] })
  play(session, batch([crate, barrel], 'set', { field: 'вес', value: 9 }))
  const state = session.save()
  assert.equal(state.buildId, original.id)
  assert.equal(state.world.entities.настил.fields.цены[2][2], 7)
  assert.equal(state.world.entities[barrel].fields.вес, 9)
  assert.ok(state.world.entities[secret])
  await writeSave(save, build, state)
  assert.deepEqual(build, original)

  const archived = await importProject(project)
  assert.deepEqual(archived, source)
  const pristine = buildProject(archived)
  assert.deepEqual(pristine, original)
  assert.deepEqual(await readSave(save + '.bak', pristine), pier)
  const restored = createSession(pristine, { state: await readSave(save, pristine) })
  assert.deepEqual(restored.save(), state)
  const store = restored.view('gm')
  assert.equal(store.map.board.id, 'склад')
  assert.equal(store.map.tiles[2][2], 7)
  assert.equal(store.map.landscape.rows[2][2], 'w')
  assert.deepEqual(store.entities[crate].position, { x: 4, y: 1 })
  assert.equal(store.entities[crate].fields.вес, 9)
  assert.deepEqual(store.entities.ира.position, { x: 1, y: 1 })
  assert.equal(store.worldTools.canUndo, false)
  concealed(restored, barrel, secret)
  assert.ok(restored.view('гость').entities[crate])
  const returned = play(restored, go('причал'))
  assert.equal(returned.map.tiles[2][2], 4)
  assert.equal(returned.map.landscape.rows[2][2], 'w')
  assert.deepEqual(returned.entities[barrel].position, { x: 4, y: 1 })
  assert.deepEqual(returned.entities.ира.position, { x: 1, y: 1 })
  concealed(restored, crate, secret)
  assert.ok(restored.view('гость').entities[barrel])
  assert.deepEqual(pristine, original)
})

test('Копии вне карт · скрытие, показ и входящая связь переживают сохранение и не дают потерять груз', () => {
  const build = buildProject(harbour())
  const session = createSession(build, { seed: 11 })
  const [cargo] = stamp(session, 'бочка', { cells: [{ x: 2, y: 3 }] })
  const [first, second] = stamp(session, 'письмо', { count: 2, hidden: true })
  play(session, batch([first, second], 'set', { field: 'тема', value: 'Срочная партия' }))
  const link = value => ({ kind: 'set', actor: first, field: 'отправка', value })
  play(session, link(cargo))
  play(session, batch([cargo], 'hide'))
  concealed(session, first, second, cargo)
  const restored = reopen(build, session)
  const gm = restored.view('gm')
  assert.equal(gm.entities[first].position, undefined)
  assert.equal(gm.entities[second].fields.тема, 'Срочная партия')
  assert.equal(gm.entities.письмо.fields.тема, 'Отгрузка')
  assert.equal(gm.entities[first].fields.отправка, cargo)
  assert.deepEqual(gm.worldTools.created, [cargo, first, second])
  concealed(restored, first, second, cargo)

  const remove = batch([second, cargo], 'erase')
  denied(restored, remove)
  denied(restored, batch(['письмо'], 'erase'))
  play(restored, batch([first], 'show'))
  assert.ok(restored.view('гость').entities[first])
  concealed(restored, second, cargo)
  play(restored, link(null))
  play(restored, remove)
  const after = reopen(build, restored)
  assert.deepEqual(after.view('gm').worldTools.created, [first])
  assert.equal(after.view('gm').entities[cargo], undefined)
  assert.equal(after.view('gm').entities[second], undefined)
  assert.equal(after.view('гость').entities[first].fields.тема, 'Срочная партия')
  const [newCargo] = stamp(after, 'бочка', { cells: [{ x: 2, y: 3 }] })
  assert.notEqual(newCargo, cargo)
  assert.equal(after.view('gm').entities[first].fields.отправка, null)
})

test('Отмена · результат попадает в журнал, окно отмены не переходит в новую сессию', () => {
  const build = buildProject(harbour())
  const session = createSession(build, { seed: 40 })
  const before = session.save()
  const cells = [{ x: 2, y: 2 }, { x: 3, y: 2 }]
  const stroke = { kind: 'paint', cells, cost: 0, material: 'w' }
  const stamped = { kind: 'stamp', source: 'бочка', cells }
  const guest = 'гость'
  for (const body of [stroke, stamped, batch(['ира'], 'hide'), undo]) denied(session, body, guest)
  assert.equal(play(session, stroke).worldTools.canUndo, true)
  const painted = reopen(build, session)
  denied(painted, undo)
  assert.equal(painted.view('gm').map.tiles[2][2], 0)
  const clean = play(session, undo)
  assert.equal(clean.revision, 2)
  assert.equal(clean.worldTools.canUndo, false)
  assert.equal(clean.map.tiles[2][2], 1)
  assert.equal(clean.map.landscape.rows[2][2], 'd')
  assert.deepEqual(session.save().world, before.world)
  denied(session, undo)
  play(session, stamped)
  const copies = session.save().journal.at(-1).created
  play(session, batch(copies, 'erase'))
  assert.deepEqual(play(session, undo).worldTools.created, copies)
  const again = reopen(build, session)
  assert.deepEqual(again.view('gm').worldTools.created, copies)
  assert.deepEqual(again.view('gm').entities[copies[1]].position, cells[1])
  assert.equal(again.view('gm').map.tiles[2][2], 1)
  denied(again, undo)
  play(again, batch(copies, 'hide'))
  play(again, go('склад'))
  denied(again, undo)
  play(again, go('причал'))
  concealed(again, ...copies)
})

function detour() {
  const template = {
    ...presetGenerator('blank'), size: 'small', grid: 'hex', fog: true,
    entityCount: 1, entities: [{
      label: 'Фонарь', interaction: 'toggle', weight: 1, min: 1, max: 1,
      heat: Array(25).fill(100),
    }],
  }
  return { kind: 'excursion', options: { grid: 'hex', seed: 'Дождь', actors: ['ира'], template } }
}

function send(game, body) {
  const { sessionId, revision } = game.table.status().view
  const result = game.table.dispatch({ sessionId, revision, requestId: String(++serial), ...body })
  assert.ok(result.ok, body.kind + ' · ' + result.message)
  return result.view
}

test('Вылазка · в одном .npsave остаются обе партии и при возвращении правки не смешиваются', async t => {
  const dir = await folder(t)
  const file = join(dir, 'Фонарь.npsave')
  const source = harbour()
  const build = buildProject(source)
  const home = gameController()
  const next = gameController()
  t.after(() => { home.close(); next.close() })
  home.play(source, { seed: 33 })
  send(home, paint(2, 2, 4))
  send(home, { kind: 'stamp', source: 'тайник', count: 1 })
  const before = home.download()
  const base = decodeSave(before, build)
  const [chest] = base.journal.at(-1).created

  const trip = send(home, detour())
  const [lamp] = home.table.status().excursion.spawns
  assert.ok(trip.worldTools.stampable.includes(lamp.id))
  assert.equal(trip.map.grid, 'hex')
  const cells = []
  for (const [y, row] of trip.map.tiles.entries()) for (const [x, cost] of row.entries()) {
    if (cost > 0 && !Object.values(trip.entities).some(e => e.position?.x === x && e.position.y === y))
      cells.push({ x, y })
  }
  const [tile, target] = cells
  send(home, { kind: 'paint', cost: 8, cells: [tile] })
  const copy = send(home, { kind: 'stamp', source: lamp.id, cells: [target], hidden: true })
  const [extra] = copy.worldTools.created
  send(home, batch([extra], 'set', { field: 'включено', value: true }))
  await home.save(file)
  assert.deepEqual(home.project(), source)
  const state = await readSave(file, build)
  const { excursion, ...main } = state
  assert.deepEqual(main, base)
  assert.notEqual(excursion.state.buildId, build.id)
  assert.ok(excursion.state.hidden.includes(extra))
  assert.equal(excursion.state.world.entities[extra].fields.включено, true)
  assert.equal(excursion.state.world.entities[lamp.id].fields.включено, false)
  const restored = next.recover(decodeProject(encodeProject(source)), encodeSave(build, state)).view
  assert.equal(restored.map.tiles[tile.y][tile.x], 8)
  assert.deepEqual(restored.entities[extra].position, target)
  assert.equal(restored.entities[extra].hidden, true)
  assert.equal(restored.entities[extra].fields.включено, true)
  assert.equal(restored.worldTools.canUndo, false)
  send(next, batch([extra], 'show'))
  const back = send(next, { kind: 'returnTrip' })
  assert.equal(back.map.board.id, 'причал')
  assert.equal(back.map.tiles[2][2], 4)
  assert.deepEqual(back.worldTools.created, [chest])
  assert.equal(back.entities[chest].hidden, true)
  assert.deepEqual(next.download(), before)
})

test('Сбой восстановления · другая сборка, повреждение файла и расхождение журнала не заменяют текущий стол', t => {
  const game = gameController()
  t.after(() => game.close())
  const source = harbour()
  const build = buildProject(source)
  game.play(source, { seed: 82 })
  send(game, { kind: 'stamp', source: 'бочка', cells: [{ x: 4, y: 1 }] })
  const bytes = game.download()
  const saved = decodeSave(bytes, build)
  const [id] = saved.journal[0].created
  const other = harbour()
  other.rules.types.Груз.fields.вес = 5
  assert.throws(() => game.recover(other, bytes), { code: 'BUILD_MISMATCH' })

  const damaged = JSON.parse(bytes.toString('utf8'))
  damaged.value.world.entities[id].fields.вес = 5
  assert.throws(() => game.restore(Buffer.from(JSON.stringify(damaged))), { code: 'DAMAGED' })

  // Целостность файла не заменяет проверку партии самим Engine.
  saved.journal[0].created = ['утраченная-копия']
  assert.throws(() => game.restore(encodeSave(build, saved)), { code: 'STATE' })
  assert.deepEqual(game.download(), bytes)
  assert.equal(send(game, batch([id], 'hide')).entities[id].hidden, true)
})

test('Туман · прежний материал и цена остаются в памяти после повторного назначения игрока', () => {
  const source = harbour()
  source.campaign.scene.map.fog = { radius: 1, memory: true }
  const build = buildProject(source)
  const session = createSession(build, { seed: 1 })
  const assign = { kind: 'assign', actor: 'ира', player: 'гость' }
  const move = y => ({ kind: 'place', actor: 'ира', x: 1, y })
  play(session, assign)
  assert.equal(session.view('гость').map.fog.rows[1][2], '2')
  play(session, move(4))
  play(session, paint(2, 1, 6))
  const [barrel] = stamp(session, 'бочка', { cells: [{ x: 2, y: 1 }] })
  const remembered = table => {
    const { map } = table.view('гость')
    assert.equal(map.fog.rows[1][2], '1')
    assert.equal(map.tiles[1][2], 1)
    assert.equal(map.landscape.rows[1][2], 'd')
    assert.equal(map.landscape.legend.w, undefined)
    concealed(table, barrel)
  }
  remembered(session)
  play(session, go('склад'))
  const state = decodeSave(encodeSave(build, session.save()), build)
  const restored = createSession(build, { state })
  play(restored, go('причал'))
  const closed = restored.view('гость')
  assert.equal(closed.map.fog.rows[1][2], '0')
  assert.equal(closed.map.tiles[1][2], null)
  concealed(restored, barrel)
  play(restored, assign)
  remembered(restored)
  play(restored, move(1))
  const open = restored.view('гость')
  assert.equal(open.map.fog.rows[1][2], '2')
  assert.equal(open.map.tiles[1][2], 6)
  assert.equal(open.map.landscape.rows[1][2], 'w')
  assert.deepEqual(open.entities[barrel].position, { x: 2, y: 1 })
})

test('Реакция правил · отмена вернула генератор бросков, загрузка не вызвала событие повторно', () => {
  const source = harbour()
  const cargo = source.rules.types.Груз
  Object.assign(cargo.fields, { пломба: 0, учёт: 0 })
  cargo.triggers = { Учёт: { event: 'change', field: 'вес',
    do: ['self.учёт += 1', "self.пломба = roll('1d100')"] } }
  const build = buildProject(source)
  const session = createSession(build, { seed: 7 })
  const [copy] = stamp(session, 'бочка', { cells: [{ x: 2, y: 2 }] })
  const weigh = value => batch([copy], 'set', { field: 'вес', value })
  const before = session.save().world
  const weighed = play(session, weigh(6))
  assert.equal(weighed.entities[copy].fields.учёт, 1)
  assert.ok(weighed.entities[copy].fields.пломба > 0)

  const restored = reopen(build, session)
  play(session, undo)
  assert.deepEqual(session.save().world, before)
  play(session, weigh(6))
  assert.deepEqual(session.save().world, restored.save().world)
  play(session, weigh(8))
  const next = play(restored, weigh(8))
  assert.equal(next.entities[copy].fields.учёт, 2)
  assert.deepEqual(session.save().world, restored.save().world)
})

test('Большая карта · 128×96 клеток и 256 созданных фигур открываются и удаляются без остатка', () => {
  const source = harbour()
  const { map } = source.campaign.scene
  map.terrain = Array.from({ length: 96 }, () => Array(128).fill(1))
  map.landscape.rows = Array(96).fill('d'.repeat(128))
  const build = buildProject(source)
  const session = createSession(build, { seed: 105 })
  // Двенадцать полос подтопления по восемь рядов. В каждой ровно 1024 клетки.
  for (let n = 0; n < 12; n++) {
    const cells = Array.from({ length: 1024 }, (_, i) => ({ x: i % 128, y: n * 8 + Math.floor(i / 128) }))
    play(session, { kind: 'paint', cells, cost: 2 + n / 2, material: 'w' })
  }
  const cargo = []
  for (let n = 0; n < 4; n++) {
    const cells = Array.from({ length: 64 }, (_, x) => ({ x, y: 20 + n }))
    cargo.push(...stamp(session, 'бочка', { cells, hidden: true }))
  }
  play(session, batch(cargo, 'set', { field: 'вес', value: 33 }))
  play(session, batch(cargo, 'show'))
  const restored = reopen(build, session)
  assert.equal(restored.view('gm').worldTools.created.length, 256)
  assert.equal(restored.view('гость').entities[cargo.at(-1)].fields.вес, 33)
  assert.equal(restored.view('gm').map.tiles[95][127], 7.5)
  play(restored, batch(cargo, 'erase'))
  const cleared = reopen(build, restored)
  assert.deepEqual(cleared.view('gm').worldTools.created, [])
  assert.deepEqual(Object.keys(cleared.save().world.entities), Object.keys(build.script.entities))
})
