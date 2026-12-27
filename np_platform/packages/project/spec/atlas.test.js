import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeEntity, decodeProject, encodeEntity, exportProject, importProject,
  decodeSave, encodeSave, readProject, readSave, writeProject, writeSave,
} from '../index.js'
import { folder, sample } from './sample.js'

function harbour() {
  const source = sample()
  const { rules, campaign } = source
  const { scene, ui, entities } = campaign
  const { Работник, Курьер } = rules.types
  const grid = (w, h) => Array.from({ length: h }, () => Array(w).fill(1))
  rules.types.Переход = {
    fields: { место: 'pier', звонки: 0 },
    triggers: { Часы: { event: 'колокол', do: ['self.звонки += 1'] } },
  }
  rules.types.Служащий = { fields: { x: 2, y: 0, должность: '' } }
  rules.entities['порт:почта'].fields.пол = grid(10, 4)
  entities.узел = { type: 'Переход' }
  entities.сторож = { type: 'Служащий', fields: { должность: 'Сторож пристани' } }
  entities.кладовщик = { type: 'Служащий', fields: { должность: 'Хранитель ключей' } }
  entities['пол.склада'] = { type: 'Район', fields: { пол: grid(6, 5) } }
  Работник.relations = { путь: 'Переход', спутник: 'Курьер' }
  entities.вика.fields = { x: 1, y: 1 }
  entities.ник.fields = { x: 1, y: 2, опыт: 6 }
  entities.вика.relations = { путь: 'узел', спутник: 'ник' }
  entities.ник.relations = { путь: 'узел', спутник: 'вика' }
  Курьер.actions.Идти.when = 'max(abs(self.x - кX), abs(self.y - кY)) == 1'
  Курьер.actions.Войти = {
    when: "self.путь.место == 'pier' && self.x == 6",
    do: ["self.путь.место = 'зал.2'", 'self.x = 1', 'self.спутник.x = 1'],
  }
  Курьер.actions.Выйти = {
    when: "self.путь.место == 'зал.2'",
    do: ["self.путь.место = 'pier'", 'self.x = 6', 'self.спутник.x = 6'],
  }
  scene.mode = 'Travel'
  scene.modes = { Fight: { flow: 'turns', initiative: { field: 'лимит' } } }
  scene.timers = [{ id: 'узел', every: 5, event: 'колокол' }]
  scene.practice = ['вика']
  scene.hidden = []
  scene.map.pieces.push('сторож')
  scene.map.fog = { radius: 2 }
  scene.map.landscape = {
    legend: { g: { kind: 'grass', label: 'Луг' } },
    rows: Array(4).fill('g'.repeat(10)),
  }
  scene.zones = [{ mode: 'Fight', cells: [{ x: 3, y: 3 }] }]
  scene.atlas = {
    id: 'узел', field: 'место', home: 'pier',
    boards: {
      'зал.2': {
        label: 'Таможенный склад',
        map: {
          x: 'x', y: 'y', terrain: { id: 'пол.склада', field: 'пол' }, fog: { radius: 1 },
          pieces: ['вика', 'ник', 'кладовщик'],
          landscape: {
            legend: { f: { kind: 'floor', label: 'Паркет' } },
            rows: Array(5).fill('ffffff'),
          },
        },
        zones: [{ mode: 'turns', cells: [{ x: 3, y: 3 }, { x: 3, y: 1 }] }],
      },
    },
  }
  ui.fields.Район = { пол: { visibility: 'gm' } }
  ui.entities['письмо.1'] = { ownerField: 'owner' }
  return source
}

test('Склад и пристань переносятся со своими зонами, общими героями и разными настилами', async t => {
  const root = await folder(t)
  const file = join(root, 'Порт.npprj')
  const source = harbour()
  const original = buildProject(source)
  await writeProject(root, source)
  await exportProject(file, await readProject(root))
  const web = buildProject(decodeProject(await readFile(file), 'Порт.npprj'))
  const desktop = buildProject(await importProject(file))
  assert.deepEqual(web, original)
  assert.deepEqual(desktop, original)
  assert.deepEqual(web.scene.atlas, source.campaign.scene.atlas)
  assert.deepEqual(web.scene.zones[0].cells[0], web.scene.atlas.boards['зал.2'].zones[0].cells[0])
  assert.ok(!Object.hasOwn(buildProject(sample()).scene, 'atlas'))
  assert.throws(() => encodeEntity(source, 'пол.склада'), { code: 'MAP', path: 'id' })
  source.campaign.ui.entities.кладовщик = { ownerField: 'владелец' }
  source.rules.types.Служащий.relations = { владелец: 'Курьер?' }
  assert.throws(() => buildProject(source), { path: 'campaign.ui.entities.кладовщик.ownerField' })
})

test('У досок могут быть встроенные матрицы. Разрешено до 32 дополнительных карт', () => {
  const source = harbour()
  const { atlas } = source.campaign.scene
  atlas.boards = {}
  for (let i = 0; i < 32; i++) {
    atlas.boards['комната-' + i] = {
      label: 'Комната ' + (i + 1),
      map: { x: 'x', y: 'y', terrain: [[1, 1], [1, 1], [1, 1]], pieces: ['вика', 'ник'] },
    }
  }
  const full = buildProject(source)
  assert.equal(Object.keys(full.scene.atlas.boards).length, 32)
  assert.ok(!Object.hasOwn(full.scene.atlas.boards['комната-0'], 'zones'))
  atlas.boards.лишняя = atlas.boards['комната-0']
  assert.throws(() => buildProject(source), { path: 'campaign.scene.atlas.boards' })
})

test('Сборка указывает конкретную доску, клетку, ссылку или несовместимое поле выбора', () => {
  const board = 'atlas.boards.зал.2'
  for (const [change, path] of [
    [(s, a, b, scene) => scene.map = null, 'map'],
    [(s, a) => a.id = 'бывший-узел', 'atlas.id'],
    [(s, a) => a.field = 'звонки', 'atlas.field'],
    [s => s.rules.types.Переход.fields.место = { type: 'String?', default: 'pier' }, 'atlas.field'],
    [s => s.campaign.entities.узел.fields = { место: 'зал.2' }, 'atlas.field'],
    [(s, a) => a.home = 'зал.2', 'atlas.home'],
    [(s, a) => a.boards = {}, 'atlas.boards'],
    [(s, a, b) => a.boards.pier = b, 'atlas.boards.pier'],
    [(s, a, b) => b.label = '', board + '.label'],
    [(s, a, b) => b.actions = {}, board + '.actions'],
    [(s, a, b) => b.map.x = 'колонка', board + '.map.x'],
    [(s, a, b) => b.map.y = 'строка', board + '.map.y'],
    [(s, a, b) => b.map.grid = 'hex', board + '.map.grid'],
    [(s, a, b) => { s.rules.grid = 'hex'; b.map.grid = 'square' }, board + '.map.grid'],
    [(s, a, b) => b.map.background = 'нет-плана', board + '.map.background'],
    [(s, a, b) => b.map.pieces.push('кладовщик'), board + '.map.pieces[3]'],
    [(s, a, b) => b.map.terrain.id = 'нет склада', board + '.map.terrain.id'],
    [(s, a, b) => b.map.landscape.rows[2] = 'ffffXf', board + '.map.landscape.rows[2][4]'],
    [(s, a, b) => b.map.landscape.legend.f.badge = 'На склад', board + '.map.landscape.legend.f.badge'],
    [(s, a, b) => b.map.fog.radius = 0, board + '.map.fog.radius'],
    [s => s.campaign.entities['пол.склада'].fields.пол[1][1] = 0, board + '.map.pieces[0]'],
    [s => s.campaign.entities.кладовщик.fields = { x: 1, y: 1 }, board + '.map.pieces[2]'],
    [(s, a, b) => b.zones[0].mode = 'Погоня', board + '.zones[0].mode'],
    [(s, a, b) => b.zones[0].cells[0].x = 7, board + '.zones[0].cells[0]'],
    [(s, a, b) => b.zones[0].cells.push({ x: 3, y: 1 }), board + '.zones[0].cells[2]'],
    [(s, a, b, scene) => {
      scene.participants.push('кладовщик')
      scene.modes.Fight.participants = ['вика', 'ник']
      b.zones[0].participants = ['вика', 'кладовщик']
    }, board + '.zones[0].participants[1]'],
  ]) {
    const source = harbour()
    const { scene } = source.campaign
    change(source, scene.atlas, scene.atlas.boards['зал.2'], scene)
    assert.throws(() => buildProject(source), { path: 'campaign.scene.' + path })
  }
})

test('Исправление стартовых клеток на второй карте можно отложить без потери рабочего экспорта', async t => {
  const source = harbour()
  const dir = await folder(t)
  const file = join(dir, 'Переход.npprj')
  await exportProject(file, source)
  // Координаты подходят пристани, но у склада ширина шесть клеток.
  source.campaign.entities.вика.fields.x = 6
  await writeProject(dir, source)
  const draft = await readProject(dir)
  assert.equal(draft.campaign.entities.вика.fields.x, 6)
  await assert.rejects(exportProject(file, draft), { path: 'campaign.scene.atlas.boards.зал.2.map.pieces[0]' })
  assert.deepEqual(await importProject(file), harbour())
})

test('Приветствие и знак числового бонуса остаются в оформлении проекта', async t => {
  const source = harbour()
  const { ui } = source.campaign
  source.rules.types.Служащий.fields.реплика = { type: 'String?' }
  source.rules.types.Работник.fields.премия = { type: 'Number?' }
  ui.entities.кладовщик = { icon: 'chat', greeting: { field: 'реплика', range: 64 } }
  ui.entities.сторож = { greeting: { field: 'должность' } }
  ui.fields.Работник.опыт = { signed: true }
  ui.fields.Работник.премия = { signed: true }
  ui.fields.Работник.заметка.signed = false
  const file = join(await folder(t), 'Склад.npprj')
  await exportProject(file, source)
  const build = buildProject(await importProject(file))
  assert.deepEqual(build.ui.entities.сторож.greeting, { field: 'должность' })
  assert.deepEqual(build.ui.entities.кладовщик.greeting, { field: 'реплика', range: 64 })
  assert.equal(build.ui.fields.Курьер.премия.signed, true)
  assert.equal(build.ui.fields.Курьер.опыт.signed, true)
  assert.equal(build.ui.fields.Курьер.заметка.signed, false)
  const npc = decodeEntity(encodeEntity(source, 'кладовщик'))
  assert.equal(npc.icon, 'chat')
  assert.ok(!Object.hasOwn(npc, 'greeting'))
  assert.ok(!Object.hasOwn(decodeEntity(encodeEntity(source, 'вика')), 'signed'))
  for (const [invalid, at] of [
    [{ field: 'должность', range: 0 }, 'range'], [{ field: 'должность', range: 65 }, 'range'],
    [{ field: 'должность', range: 1.5 }, 'range'], [{ field: 'неизвестно' }, 'field'], [{ field: 'x' }, 'field'],
    [{ field: 'реплика', audio: 'голос.ogg' }, 'audio'],
  ]) {
    ui.entities.кладовщик.greeting = invalid
    assert.throws(() => buildProject(source), { path: 'campaign.ui.entities.кладовщик.greeting.' + at })
  }
  ui.entities.кладовщик.greeting = { field: 'реплика', range: 1 }
  for (const invalid of [true, 'false']) {
    ui.fields.Работник.заметка.signed = invalid
    assert.throws(() => buildProject(source), { path: 'campaign.ui.fields.Работник.заметка.signed' })
  }
})

function move(game, user, command) {
  const { sessionId, revision } = game.view(user)
  const result = game.dispatch(user, { sessionId, revision, requestId: revision + 1, ...command })
  assert.ok(result.ok, result.message || JSON.stringify(result.error))
  return result.view
}

function play(game, user, action) {
  return move(game, user, { kind: 'action', actor: 'вика', action, args: {} })
}

function assign(game) {
  move(game, 'gm', { kind: 'assign', actor: 'вика', player: 'anna' })
  return game.view('anna')
}

test('Гексы пристани и квадраты склада сохраняют свои фоны при переходе и загрузке партии', async t => {
  const root = await folder(t)
  const file = join(root, 'Два плана.npprj')
  const source = harbour()
  const { map, atlas } = source.campaign.scene
  const hall = atlas.boards['зал.2'].map
  source.rules.grid = 'both'
  source.assets.причал = { ...source.assets.аватар, name: 'Фоны/Пристань.gif' }
  source.assets.склад = { ...source.assets.аватар, name: 'Фоны/Склад.gif' }
  Object.assign(map, { grid: 'hex', background: 'причал' })
  Object.assign(hall, { grid: 'square', background: 'склад' })
  delete hall.fog
  source.campaign.entities.вика.fields.x = 5
  const original = structuredClone(source)
  await writeProject(root, source)
  await exportProject(file, await readProject(root))
  const web = decodeProject(await readFile(file), 'Два плана.npprj')
  const desktop = await importProject(file)
  assert.deepEqual(web, original)
  assert.deepEqual(desktop, original)
  const build = buildProject(desktop)
  const game = createSession(build)
  const outside = assign(game)
  assert.equal(outside.map.grid, 'hex')
  assert.ok(!Object.hasOwn(outside.map, 'background'))
  assert.equal(game.view('gm').map.background, 'причал')
  move(game, 'anna', { kind: 'action', actor: 'вика', action: 'Идти', args: { кX: 6, кY: 1 } })
  const inside = play(game, 'anna', 'Войти')
  assert.equal(inside.map.background, 'склад')
  assert.ok(!Object.hasOwn(inside.map, 'grid'))

  const copy = buildProject(web)
  const state = decodeSave(encodeSave(build, game.save()), copy)
  const restored = createSession(copy, { state })
  assert.deepEqual(assign(restored).map, inside.map)
  assert.equal(play(restored, 'anna', 'Выйти').map.grid, 'hex')
  assert.equal(restored.view('gm').map.background, 'причал')
  assert.deepEqual(source, original)
  assert.deepEqual(build, copy)
})

test('Группа переходит в склад и обратно, восстанавливая собственную разведку каждой карты', async t => {
  const root = await folder(t)
  const file = join(root, 'Два берега.npprj')
  const save = join(root, 'На складе.npsave')
  const source = harbour()
  source.campaign.scene.map.landscape.legend.g.badge = 'Пирс'
  source.campaign.scene.atlas.boards['зал.2'].map.landscape.legend.f.badge = 'Скл №2'
  await exportProject(file, source)
  const desktop = buildProject(await importProject(file))
  const web = buildProject(decodeProject(await readFile(file), 'Два берега.npprj'))
  const game = createSession(desktop, { seed: 39 })
  const start = assign(game)
  assert.deepEqual(start.map.board, { id: 'pier', label: source.name })
  assert.equal(start.map.landscape.legend.g.badge, 'Пирс')
  assert.doesNotMatch(JSON.stringify(start), /зал\.2|Таможенный склад|кладовщик|Хранитель ключей|Скл №2/)
  assert.equal(game.view('gm').entities.кладовщик.position, undefined)
  assert.equal(start.entities['письмо.1'].fields.owner, 'вика')
  move(game, 'gm', { kind: 'route', actor: 'вика', action: 'Идти', args: { кX: 6, кY: 1 } })

  // У склада нет колонки 6. Сохранение на пристани всё равно допустимо.
  const atDoor = game.save()
  const check = createSession(web, { state: decodeSave(encodeSave(desktop, atDoor), web) })
  assert.equal(check.view('gm').entities.вика.position.x, 6)
  const { sessionId, revision } = game.view('gm')
  const rejected = game.dispatch('gm', {
    sessionId, revision, requestId: 'переход-без-шага', kind: 'set', actor: 'узел', field: 'место', value: 'зал.2',
  })
  assert.equal(rejected.ok, false)
  assert.deepEqual(game.save(), atDoor)

  // Действие правил меняет координаты обоих героев вместе с ключом доски.
  const inside = play(game, 'anna', 'Войти')
  assert.deepEqual(inside.map.board, { id: 'зал.2', label: 'Таможенный склад' })
  assert.equal(inside.map.tiles[0].length, 6)
  assert.equal(inside.map.landscape.rows[1][1], 'f')
  assert.equal(inside.map.landscape.legend.f.badge, 'Скл №2')
  assert.deepEqual(inside.entities.ник.position, { x: 1, y: 2 })
  assert.ok(!Object.hasOwn(inside.entities, 'сторож'))
  assert.ok(!Object.hasOwn(inside.entities, 'порт:почта'))
  assert.equal(inside.entities['письмо.1'].fields.owner, 'вика')
  move(game, 'gm', { kind: 'time', amount: 5 })
  const changed = structuredClone(source.rules.entities['порт:почта'].fields.пол)
  changed[1][1] = 7
  move(game, 'gm', { kind: 'set', actor: 'порт:почта', field: 'пол', value: changed })
  const state = game.save()
  assert.equal(state.board, 'зал.2')
  assert.ok(!Object.hasOwn(state, 'explored'))
  assert.ok(state.boardExplored.pier.вика.length)
  assert.ok(state.boardExplored['зал.2'].вика.length)
  await writeSave(save, desktop, state)
  const snapshot = decodeSave(await readFile(save), web)
  assert.deepEqual(snapshot, state)
  const restored = createSession(web, { state: snapshot })
  const pending = restored.view('anna')
  assert.ok(pending.map.fog.rows.every(row => /^0+$/.test(row)))
  assert.ok(!Object.hasOwn(pending.entities, 'письмо.1'))
  const awake = assign(restored)
  assert.deepEqual(awake.map, inside.map)
  assert.equal(awake.entities.узел.fields.звонки, 1)
  const outside = play(restored, 'anna', 'Выйти')
  assert.equal(outside.map.board.id, 'pier')
  assert.equal(outside.map.landscape.legend.g.badge, 'Пирс')
  assert.equal(outside.map.fog.rows[1][1], '1')
  assert.equal(outside.map.tiles[1][1], 1)
  assert.equal(restored.view('gm').map.tiles[1][1], 7)

  play(restored, 'anna', 'Войти')
  const fight = move(restored, 'gm', { kind: 'route', actor: 'вика', action: 'Идти', args: { кX: 3, кY: 1 } })
  assert.equal(fight.mode.id, 'Fight')
  assert.deepEqual(fight.turns.order, ['ник', 'вика'])
  await writeSave(save, web, restored.save())
  const final = createSession(desktop, { state: await readSave(save, desktop) })
  assert.deepEqual(final.view('gm').turns, fight.turns)
  assert.deepEqual(assign(final).map, restored.view('anna').map)
  assert.deepEqual(await readSave(save + '.bak', web), state)
  source.campaign.scene.atlas.boards['зал.2'].map.fog.radius = 3
  await assert.rejects(readSave(save, buildProject(source)), { code: 'BUILD_MISMATCH' })
})

test('У доски без памяти нет записей разведки, а ошибка отрезка указывает карту и фигуру', () => {
  const source = harbour()
  source.campaign.scene.atlas.boards['зал.2'].map.fog.memory = false
  const build = buildProject(source)
  const game = createSession(build)
  assign(game)
  move(game, 'gm', { kind: 'set', actor: 'узел', field: 'место', value: 'зал.2' })
  const state = game.save()
  assert.deepEqual(Object.keys(state.boardExplored), ['pier'])
  const restored = createSession(build, { state: decodeSave(encodeSave(build, state), build) })
  assert.equal(assign(restored).map.board.id, 'зал.2')
  state.boardExplored.pier.вика[0][2] = 'песок'
  assert.throws(() => encodeSave(build, state), { code: 'FORMAT', path: 'state.boardExplored.pier.вика[0][2]' })
})
