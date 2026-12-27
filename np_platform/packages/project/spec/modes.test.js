import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import {
  buildProject, fromScript, decodeProject, decodeSave, encodeProject, encodeSave, exportProject,
  importProject, readProject, writeProject,
} from '../index.js'
import { sample, folder } from './sample.js'

function patrol() {
  const source = sample()
  const courier = source.rules.types.Курьер
  courier.statuses.Допуск = {
    duration: 2,
    grants: { Отметиться: { do: ["log('Пост пройден')"] } },
  }
  courier.triggers = {
    Путь: { event: 'перед_шагом', do: ['self.силы = self.лимит'] },
  }
  const { scene } = source.campaign
  scene.mode = 'Travel'
  scene.modes = {
    Travel: {
      flow: 'free', label: 'Дорога', to: ['Дозор', 'Fight'], stepStart: 'перед_шагом',
      actions: ['Идти', 'Передать'], movement: ['Идти'],
    },
    Дозор: {
      flow: 'turns', participants: ['ник'], actions: ['Отметиться', 'Передать'],
      turnStart: null, movement: [], to: ['free'],
    },
    Fight: { flow: 'turns', actions: [], participants: [], to: ['Travel'] },
  }
  scene.zones = [{ mode: 'Дозор', cells: [{ x: 0, y: 1 }], participants: ['вика', 'ник'] }]
  return source
}

test('Событие после шага доступно только в свободном режиме и переносится независимо от начала шага', async t => {
  const dir = await folder(t)
  const file = join(dir, 'Патруль.npprj')
  const source = patrol()
  const { Курьер } = source.rules.types
  Курьер.fields = { готова: { type: 'Boolean', calc: 'self.силы == self.лимит' } }
  Курьер.actions.Идти.cost = { силы: 1 }
  Курьер.triggers.Отдых = { event: 'после_шага', do: ['self.силы = self.лимит'] }
  const { Travel, Дозор } = source.campaign.scene.modes
  Дозор.enterWhen = { id: 'вика', field: 'готова' }
  const old = buildProject(source)
  assert.ok(!Object.hasOwn(old.scene.modes.Travel, 'stepEnd'))
  Travel.stepEnd = 'после_шага'
  await writeProject(dir, source)
  await exportProject(file, await readProject(dir))
  const build = buildProject(await importProject(file))
  assert.notEqual(build.id, old.id)
  assert.deepEqual(build.scene.modes.Travel, Travel)
  assert.equal(build.scene.modes.Travel.stepStart, 'перед_шагом')
  // На пост можно заступить лишь с полным запасом сил. Шаг стоит одну единицу.
  function toPost(edition) {
    const game = createSession(edition)
    const { sessionId, revision } = game.view('gm')
    const result = game.dispatch('gm', {
      sessionId, revision, requestId: 1, kind: 'action', actor: 'вика', action: 'Идти', args: { кX: 0, кY: 1 },
    })
    assert.ok(result.ok, result.message)
    return [result.view.mode.id, result.view.entities.вика.fields.силы]
  }
  assert.deepEqual(toPost(build), ['Дозор', 4])
  Travel.stepEnd = null
  const noRest = buildProject(source)
  assert.equal(noRest.scene.modes.Travel.stepEnd, null)
  assert.deepEqual(toPost(noRest), ['Travel', 3])
  assert.equal(build.scene.modes.Travel.stepEnd, 'после_шага')
  for (const invalid of ['', false, 'self.силы', 'после шага', { event: 'после_шага' }]) {
    Travel.stepEnd = invalid
    assert.throws(() => buildProject(source), { path: 'campaign.scene.modes.Travel.stepEnd' })
  }
  await writeProject(dir, source)
  assert.deepEqual(await readProject(dir), source)
  await assert.rejects(exportProject(file, source), { path: 'campaign.scene.modes.Travel.stepEnd' })
  assert.deepEqual(buildProject(await importProject(file)), build)
  delete Travel.stepEnd
  for (const invalid of [null, 'после_шага']) {
    Дозор.stepEnd = invalid
    assert.throws(() => buildProject(source), { code: 'MODE', path: 'campaign.scene.modes.Дозор.stepEnd' })
  }
})

test('Старое сохранение загружается на ходу Льва, гость ждёт подтверждения ведущего', async () => {
  // Файл создан до поддержки modes и zones. Повторный экспорт новым кодом
  // здесь скрыл бы несовместимость ранее записанных меток.
  const bytes = await readFile(new URL('./fixtures/guest-before-modes.json', import.meta.url))
  const source = fromScript({
    name: 'Дежурство', types: { Техник: { fields: { силы: 4 } } },
    entities: { ира: { type: 'Техник' }, лев: { type: 'Техник' } },
  })
  const free = buildProject(source)
  assert.equal(free.scene.mode, 'free')
  assert.ok(!Object.hasOwn(free.scene, 'modes') && !Object.hasOwn(free.scene, 'zones'))
  source.campaign.scene.mode = 'turns'
  const original = buildProject(source)
  assert.deepEqual(original.scene, source.campaign.scene)
  const state = decodeSave(bytes, original)
  const session = createSession(original, { state })
  const gm = session.view('gm')
  assert.equal(gm.turns.current, 'лев')
  assert.equal(gm.paused, false)
  assert.equal(gm.modeAccess, true)
  assert.deepEqual(gm.pending, ['лев'])
  assert.equal(session.view('anna').entities.лев.controlled, false)
  const result = session.dispatch('gm', {
    sessionId: gm.sessionId, revision: gm.revision, requestId: 3,
    kind: 'assign', actor: 'лев', player: 'anna',
  })
  assert.ok(result.ok, result.message)
  assert.equal(session.view('anna').entities.лев.controlled, true)
  source.campaign.scene.modes = { Fight: { flow: 'turns', actions: [] } }
  assert.throws(() => decodeSave(bytes, buildProject(source)), { code: 'BUILD_MISMATCH' })
})

test('Режимы и зоны переносятся вместе со слоями, действием предмета и временным допуском', async t => {
  const root = await folder(t)
  const author = join(root, 'автор')
  const archive = join(root, 'Дозор.npprj')
  const source = patrol()
  const original = structuredClone(source)
  const build = buildProject(source)
  assert.deepEqual(source, original)
  assert.deepEqual(build.scene.modes, source.campaign.scene.modes)
  assert.deepEqual(build.scene.zones, source.campaign.scene.zones)
  assert.equal(build.origins.ник, 'campaign')
  assert.deepEqual(build.overrides, [{ id: 'ник', from: 'packs[0]', to: 'campaign' }])
  await writeProject(author, source)
  await exportProject(archive, await readProject(author))
  const desktop = await importProject(archive)
  const web = decodeProject(await readFile(archive), 'Дозор.npprj')
  assert.deepEqual(desktop, original)
  assert.deepEqual(web, original)
  assert.deepEqual(buildProject(web), build)
  const modes = source.campaign.scene.modes
  modes.Travel.movement = []
  assert.notEqual(buildProject(source).id, build.id)
  assert.deepEqual(build.scene.modes.Travel.movement, ['Идти'])
  source.campaign.scene.mode = 'Дозор'
  assert.equal(buildProject(source).scene.mode, 'Дозор')
})

test('Проход через фигуры в пути и на причале настраивается отдельно, старый проект сохраняет метку', () => {
  const source = patrol()
  const legacy = buildProject(source)
  // Метка «Дозора» из bc4c663. Автоматическая вставка false сломала бы его сохранения.
  assert.equal(legacy.id, 'c813f336d49665f6d4c06612c3a818904e22ab9084f37e1627400e3a15ba4f3e')
  assert.ok(!Object.hasOwn(legacy.scene.modes.Travel, 'blockPieces'))
  const saved = encodeSave(legacy, createSession(legacy).save())
  const unchanged = decodeProject(encodeProject(source), 'Дозор.npprj')
  assert.deepEqual(unchanged, source)
  assert.equal(decodeSave(saved, buildProject(unchanged)).buildId, legacy.id)

  const modes = source.campaign.scene.modes
  modes.Travel.blockPieces = false
  modes.Причал = { flow: 'free', movement: ['Идти'], blockPieces: true }
  source.campaign.scene.mode = 'Причал'
  const imported = decodeProject(encodeProject(source), 'Дозор.npprj')
  const build = buildProject(imported)
  assert.deepEqual(imported, source)
  assert.deepEqual(build.scene.modes, modes)
  assert.equal(build.scene.modes.Travel.blockPieces, false)
  const atPier = encodeSave(build, createSession(build).save())
  modes.Причал.blockPieces = false
  const openPier = buildProject(source)
  assert.notEqual(openPier.id, build.id)
  assert.throws(() => decodeSave(atPier, openPier), { code: 'BUILD_MISMATCH' })
  assert.equal(build.scene.modes.Причал.blockPieces, true)
})

test('Препятствия в свободном режиме задаются логическим значением, в пошаговом флаг запрещён', () => {
  const source = patrol()
  const modes = source.campaign.scene.modes
  for (const value of ['false', 0, 1, null]) {
    modes.Travel.blockPieces = value
    assert.throws(() => encodeProject(source), { code: 'INPUT', path: 'campaign.scene.modes.Travel.blockPieces' })
  }
  delete modes.Travel.blockPieces
  for (const [id, value] of [['Fight', false], ['Дозор', true]]) {
    modes[id].blockPieces = value
    assert.throws(() => buildProject(source), { code: 'MODE', path: 'campaign.scene.modes.' + id + '.blockPieces' })
    delete modes[id].blockPieces
  }
})

test('Кампания без карты поддерживает собственный режим и встроенные режимы без объявлений', () => {
  const source = fromScript({ types: { Мастер: { fields: { опыт: 0 } } }, entities: { ира: { type: 'Мастер' } } })
  const scene = source.campaign.scene
  scene.modes = { Совет: { flow: 'free', to: ['Travel', 'turns'], actions: [], stepStart: null } }
  for (const id of ['Совет', 'Fight', 'Travel', 'turns', 'free']) {
    scene.mode = id
    assert.deepEqual(buildProject(source).scene, scene)
  }
  scene.zones = [{ mode: 'Совет', cells: [{ x: 0, y: 0 }] }]
  assert.throws(() => buildProject(source), { code: 'MAP', path: 'campaign.scene.zones[0]' })
})

function inspection() {
  const source = patrol()
  source.rules.types.Пост = {
    fields: { отметки: 0, пройден: { type: 'Boolean', calc: 'self.отметки >= 2' } },
  }
  source.packs[0].entities['тайный:пост'] = { type: 'Пост' }
  source.campaign.scene.hidden.push('тайный:пост')
  const mode = source.campaign.scene.modes.Дозор
  mode.enterWhen = { id: 'тайный:пост', field: 'пройден', equals: false }
  mode.exitWhen = { id: 'тайный:пост', field: 'пройден' }
  return source
}

test('Условия входа и выхода ссылаются на итоговый объект и его логическое поле', async t => {
  const file = join(await folder(t), 'Пост.npprj')
  const original = inspection()
  await exportProject(file, original)
  const restored = await importProject(file)
  const build = buildProject(restored)
  assert.equal(build.origins['тайный:пост'], 'packs[0]')
  assert.deepEqual(build.scene.modes.Дозор, original.campaign.scene.modes.Дозор)
  assert.equal(build.scene.modes.Дозор.enterWhen.equals, false)
  assert.ok(!Object.hasOwn(build.scene.modes.Дозор.exitWhen, 'equals'))
  const mode = restored.campaign.scene.modes.Дозор
  mode.enterWhen.equals = true
  assert.notEqual(buildProject(restored).id, build.id)
  for (const [modify, path] of [
    [m => m.enterWhen.id = 'старый:пост', 'enterWhen.id'],
    [m => m.enterWhen.field = 'отметки', 'enterWhen.field'],
    [m => m.exitWhen.equals = 'false', 'exitWhen.equals'],
    [m => m.exitWhen.field = 'открыт', 'exitWhen.field'],
    [m => m.exitWhen = { id: 'тайный:пост', field: 'пройден', formula: 'true' }, 'exitWhen.formula'],
  ]) {
    const source = inspection()
    modify(source.campaign.scene.modes.Дозор)
    assert.throws(() => buildProject(source), { path: 'campaign.scene.modes.Дозор.' + path })
  }
  restored.campaign.entities['тайный:пост'] = { type: 'Курьер' }
  await assert.rejects(exportProject(file, restored), {
    code: 'MISSING_REF', path: 'campaign.scene.modes.Дозор.enterWhen.field',
  })
  assert.deepEqual(await importProject(file), original)
})

function patrolWithSignal() {
  const source = patrol()
  const { campaign } = source
  const courier = source.rules.types.Курьер
  courier.relations = { напарник: 'Курьер' }
  campaign.entities.вика.relations = { напарник: 'ник' }
  campaign.entities.ник.relations = { напарник: 'вика' }
  courier.actions.Сигнал = {
    params: { кX: 'Number', кY: 'Number' },
    when: 'self.напарник.x == кX && self.напарник.y == кY',
    do: ['self.напарник.опыт += 1'],
  }
  campaign.scene.hidden = []
  campaign.scene.modes.Travel.actions.push('Сигнал')
  campaign.ui.actions.Сигнал = { input: { kind: 'cell', x: 'кX', y: 'кY' } }
  return source
}

test('Область сигнала переносится в .npprj как подсказка без изменения правил и маршрутов', async t => {
  const source = patrolWithSignal()
  const original = buildProject(source)
  const { input } = source.campaign.ui.actions.Сигнал
  assert.ok(!Object.hasOwn(original.ui.actions.Сигнал.input, 'area'))
  for (const [shape, radius] of [['square', 1], ['diamond', 32], ['circle', 3]]) {
    input.area = { shape, radius }
    const build = buildProject(source)
    assert.deepEqual(build.ui.actions.Сигнал.input.area, { shape, radius })
    assert.deepEqual(build.script, original.script)
    assert.deepEqual(build.scene, original.scene)
    assert.notEqual(build.id, original.id)
  }
  const file = join(await folder(t), 'Дозор.npprj')
  await exportProject(file, source)
  input.area.radius = 0
  await assert.rejects(exportProject(file, source), { path: 'campaign.ui.actions.Сигнал.input.area.radius' })
  const loaded = await importProject(file)
  assert.deepEqual(loaded.campaign.ui.actions.Сигнал.input.area, { shape: 'circle', radius: 3 })
  delete input.area
  assert.equal(buildProject(source).id, original.id)
})

test('Автор получает путь к ошибке формы, радиуса или привязки области', () => {
  const source = patrolWithSignal()
  const { Сигнал, Передать } = source.campaign.ui.actions
  const path = 'campaign.ui.actions.Сигнал.input.area'
  for (const [area, member, code] of [
    [null, '', 'SHAPE'], [[], '', 'SHAPE'],
    [{ radius: 1 }, '.shape', 'INPUT'], [{ shape: 'cone', radius: 1 }, '.shape', 'INPUT'],
    [{ shape: 'square' }, '.radius', 'INPUT'], [{ shape: 'circle', radius: 33 }, '.radius', 'INPUT'],
    [{ shape: 'diamond', radius: 1.5 }, '.radius', 'INPUT'], [{ shape: 'circle', radius: '2' }, '.radius', 'INPUT'],
    [{ shape: 'square', radius: 1, targets: ['ник'] }, '.targets', 'KEY'],
  ]) {
    Сигнал.input.area = area
    assert.throws(() => buildProject(source), { code, path: path + member })
  }
  delete Сигнал.input.area
  Передать.input.area = { shape: 'square', radius: 1 }
  assert.throws(() => buildProject(source), { code: 'INPUT', path: 'campaign.ui.actions.Передать.input.area' })
})

test('Сигнал на занятой клетке не двигает героя, а вход в зону меняет режим и сохраняет состав', () => {
  const source = patrolWithSignal()
  const { Сигнал, Идти } = source.campaign.ui.actions
  Сигнал.input.area = { shape: 'square', radius: 1 }
  Идти.input.area = { shape: 'diamond', radius: 2 }
  const build = buildProject(source)
  const session = createSession(build, { seed: 230 })

  function send(user, data) {
    const { sessionId, revision } = session.view(user)
    const result = session.dispatch(user, { sessionId, revision, requestId: revision + 1, ...data })
    assert.ok(result.ok, result.message)
    return result.view
  }
  send('gm', { kind: 'assign', actor: 'вика', player: 'anna' })
  const guest = session.view('anna')
  const actions = guest.entities.вика.actions
  const step = actions.find(a => a.name === 'Идти').input
  const signal = actions.find(a => a.name === 'Сигнал').input
  assert.equal(step.movement, true)
  assert.ok(!Object.hasOwn(step, 'area'))
  assert.ok(!signal.movement)
  assert.deepEqual(signal.area, Сигнал.input.area)
  const signalled = send('anna', { kind: 'action', actor: 'вика', action: 'Сигнал', args: { кX: 1, кY: 0 } })
  assert.equal(signalled.entities.ник.fields.опыт, 3)
  assert.deepEqual(signalled.entities.вика.position, guest.entities.вика.position)

  const arrived = send('anna', { kind: 'route', actor: 'вика', action: 'Идти', args: { кX: 0, кY: 1 } })
  assert.equal(arrived.mode.id, 'Дозор')
  assert.deepEqual(arrived.turns.participants, ['вика', 'ник'])
  assert.deepEqual(arrived.entities.вика.actions.map(a => a.name), ['Передать'])
  send('gm', { kind: 'pause', paused: true })
  send('gm', { kind: 'modeAccess', allowed: false })
  const bytes = encodeSave(build, session.save())
  const resumed = createSession(build, { state: decodeSave(bytes, build) })
  const waiting = resumed.view('anna')
  assert.deepEqual(waiting.mode, arrived.mode)
  assert.deepEqual(waiting.turns, arrived.turns)
  assert.equal(waiting.paused, true)
  assert.equal(waiting.entities.вика.controlled, false)
  assert.doesNotMatch(JSON.stringify(waiting), /Секрет|zones|motion|modeAccess|pending|receipts|assignments/)
  const gm = resumed.view('gm')
  assert.equal(gm.modeAccess, false)
  assert.equal(gm.journal.find(entry => entry.kind === 'route').motion.zone, 0)
  assert.equal(gm.entities.ник.fields.заметка, 'Секрет')
})

test('После переименования режима можно сохранить черновик, рабочий экспорт остаётся доступен', async t => {
  const dir = await folder(t)
  const archive = join(dir, 'Дозор.npprj')
  const source = patrol()
  await writeProject(dir, source)
  await exportProject(archive, source)
  const modes = source.campaign.scene.modes
  modes.Вахта = modes.Дозор
  delete modes.Дозор
  await writeProject(dir, source)
  assert.deepEqual(await readProject(dir), source)
  await assert.rejects(exportProject(archive, source), { code: 'MODE', path: 'campaign.scene.modes.Travel.to[0]' })
  assert.deepEqual(await importProject(archive), patrol())
  modes.Travel.to[0] = 'Вахта'
  assert.throws(() => buildProject(source), { code: 'MODE', path: 'campaign.scene.zones[0].mode' })
  source.campaign.scene.zones[0].mode = 'Вахта'
  await exportProject(archive, source)
  assert.deepEqual(await importProject(archive), source)
  assert.deepEqual(await importProject(archive + '.bak'), patrol())
})

test('Режим проверяет имена действий и числовые параметры шага по объявлениям NP Script', () => {
  for (const [modify, path] of [
    [s => s.scene.modes.Travel.actions.push('Скрыться'), 'scene.modes.Travel.actions[2]'],
    [s => s.scene.modes.Дозор.actions.push('Передать'), 'scene.modes.Дозор.actions[2]'],
    [s => s.scene.modes.Travel.movement = ['Бежать'], 'scene.modes.Travel.movement[0]'],
    [s => s.scene.modes.Travel.movement = ['Передать'], 'scene.modes.Travel.movement[0]'],
    [s => s.scene.modes.Travel.actions = ['Передать'], 'scene.modes.Travel.movement[0]'],
    [s => delete s.ui.actions.Идти, 'scene.modes.Travel.movement[0]'],
    [s => s.ui.actions.Идти.input.y = 'высота', 'ui.actions.Идти.input.y'],
    [s => s.ui.actions.Идти.input.y = 'кX', 'ui.actions.Идти.input'],
    [s => s.ui.actions.Передать.input.param = 'цель', 'ui.actions.Передать.input.param'],
  ]) {
    const source = patrol()
    modify(source.campaign)
    assert.throws(() => buildProject(source), { path: 'campaign.' + path })
  }
  // Другое действие с тем же именем может быть выдано позже статусом.
  const source = patrol()
  source.rules.types.Курьер.statuses.Допуск.grants.Идти = {
    params: { кX: 'Number', кY: 'String' }, do: ["log('Переход')"],
  }
  assert.throws(() => buildProject(source), { code: 'INPUT', path: 'campaign.ui.actions.Идти.input.y' })
})

test('Автор получает путь к конфликту режимов, составов и клеток, в том числе через псевдонимы', () => {
  for (const [modify, path] of [
    [s => s.mode = 'Вахта', 'mode'],
    [s => s.modes.turns = { flow: 'turns' }, 'modes.turns'],
    [s => s.modes.Fight.flow = 'free', 'modes.Fight.flow'],
    [s => delete s.modes.Дозор.flow, 'modes.Дозор.flow'],
    [s => s.modes.Дозор.stepStart = 'моё событие', 'modes.Дозор.stepStart'],
    [s => s.modes.Дозор.turnStart = 'false', 'modes.Дозор.turnStart'],
    [s => s.modes.Travel.to.push('free'), 'modes.Travel.to[2]'],
    [s => s.modes.Travel.to.push('turns'), 'modes.Travel.to[2]'],
    [s => s.modes.Дозор.participants.push('письмо.1'), 'modes.Дозор.participants[1]'],
    [s => s.zones[0].participants.push('ник'), 'zones[0].participants[2]'],
    [s => s.zones[0].participants.push('порт:почта'), 'zones[0].participants[2]'],
    [s => s.zones[0].cells = [], 'zones[0].cells'],
    [s => s.zones[0].cells.push({ x: 2, y: 0 }), 'zones[0].cells[1]'],
    [s => s.zones[0].cells.push({ x: 0, y: 2 }), 'zones[0].cells[1]'],
    [s => s.zones[0].cells.push({ x: 1.5, y: 1 }), 'zones[0].cells[1]'],
    [s => s.zones.push({ mode: 'turns', cells: [{ x: 0, y: 1 }] }), 'zones[1].cells[0]'],
  ]) {
    const source = patrol()
    modify(source.campaign.scene)
    assert.throws(() => buildProject(source), { path: 'campaign.scene.' + path })
  }
})
