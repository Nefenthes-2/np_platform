import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeProject, decodeSave, encodeSave, exportProject, importProject,
  readProject, readSave, writeProject, writeSave,
} from '../index.js'
import { folder, sample } from './sample.js'

function shifts() {
  const source = sample()
  const { types } = source.rules
  types.Работник.triggers = {
    Перерыв: { event: 'передышка', do: ['self.опыт += 1'] },
  }
  types.Район.fields.звонки = 0
  types.Район.triggers = {
    Полдень: { event: 'колокол', do: ['self.звонки += 1'] },
  }
  const { scene, entities } = source.campaign
  entities.ник.fields.опыт = 6
  scene.mode = 'Travel'
  scene.modes = {
    Fight: { flow: 'turns', initiative: { field: 'лимит' } },
    Дежурство: { flow: 'turns', participants: ['ник', 'вика'], initiative: { field: 'опыт', descending: false } },
  }
  scene.timers = [
    { id: 'порт:почта', event: 'колокол', every: 5 },
    { id: 'вика', event: 'передышка', every: 2, modes: ['free', 'Дежурство'] },
  ]
  return source
}

function send(game, command) {
  const { sessionId, revision } = game.view('gm')
  const result = game.dispatch('gm', { sessionId, revision, requestId: revision + 1, ...command })
  assert.ok(result.ok, result.message)
  return result.view
}

test('Смена режима и загрузка партии сохраняют очередь и момент следующего звонка', async t => {
  const root = await folder(t)
  const file = join(root, 'Дежурство.npprj')
  const save = join(root, 'До смены.npsave')
  const source = shifts()
  const original = buildProject(source)
  await writeProject(root, source)
  await exportProject(file, await readProject(root))
  const build = buildProject(decodeProject(await readFile(file), 'Дежурство.npprj'))
  assert.deepEqual(build, original)
  assert.deepEqual(build.scene.timers, source.campaign.scene.timers)
  assert.deepEqual(build.scene.modes.Fight.initiative, { field: 'лимит' })
  assert.ok(!Object.hasOwn(build.scene.modes, 'Travel'))

  const game = createSession(build, { seed: 78 })
  const before = send(game, { kind: 'time', amount: 5 })
  assert.equal(before.entities.вика.fields.опыт, 4)
  assert.equal(before.entities['порт:почта'].fields.звонки, 1)
  assert.deepEqual(send(game, { kind: 'mode', mode: 'turns' }).turns.order, ['ник', 'вика'])
  const fight = send(game, { kind: 'time', amount: 6 })
  assert.equal(fight.time, 11)
  assert.equal(fight.entities.вика.fields.опыт, 4)
  assert.equal(fight.entities['порт:почта'].fields.звонки, 2)
  send(game, { kind: 'set', actor: 'вика', field: 'опыт', value: 10 })
  const state = game.save()
  assert.deepEqual(state.journal[0].receipts.map(receipt => receipt.at), [2, 4, 5])
  assert.deepEqual(state.journal[1].initiative, [6, 8])
  await writeSave(save, build, state)
  const desktop = buildProject(await importProject(file))
  const restored = await readSave(save, desktop)
  assert.deepEqual(restored, state)
  const resumed = createSession(desktop, { state: restored })
  assert.deepEqual(resumed.view('gm').turns.order, ['ник', 'вика'])
  send(resumed, { kind: 'mode', mode: 'free' })
  const travel = send(resumed, { kind: 'time', amount: 1 })
  assert.equal(travel.entities.вика.fields.опыт, 11)
  assert.deepEqual(send(resumed, { kind: 'mode', mode: 'Fight' }).turns.order, ['вика', 'ник'])
  send(resumed, { kind: 'set', actor: 'ник', field: 'опыт', value: 11 })
  assert.deepEqual(send(resumed, { kind: 'mode', mode: 'Дежурство' }).turns.order, ['ник', 'вика'])
  assert.equal(send(resumed, { kind: 'time', amount: 3 }).entities['порт:почта'].fields.звонки, 3)

  source.campaign.scene.timers[0].every = 7
  await assert.rejects(readSave(save, buildProject(source)), { code: 'BUILD_MISMATCH' })
})

test('У стартового режима порядок по возрастанию переживает последующее изменение опыта', () => {
  const source = shifts()
  source.campaign.scene.mode = 'Дежурство'
  const build = buildProject(source)
  const game = createSession(build)
  assert.deepEqual(game.view('gm').turns.order, ['вика', 'ник'])
  send(game, { kind: 'time', amount: 12 })
  const loaded = decodeSave(encodeSave(build, game.save()), build)
  assert.deepEqual(loaded.opening, [6, 2])
  const restored = createSession(build, { state: loaded })
  const gm = restored.view('gm')
  assert.equal(gm.entities.вика.fields.опыт, 8)
  assert.deepEqual(gm.turns.order, ['вика', 'ник'])
  send(restored, { kind: 'mode', mode: 'Travel' })
  assert.deepEqual(send(restored, { kind: 'mode', mode: 'Дежурство' }).turns.order, ['ник', 'вика'])
})

test('Таймер проверяет имя события у назначенного объекта, период и режимы с учётом псевдонимов', () => {
  const source = shifts()
  const { scene } = source.campaign
  scene.timers = Array.from({ length: 64 }, (_, i) => ({ id: 'вика', event: 'передышка', every: i + 1 }))
  scene.timers[63].every = Number.MAX_SAFE_INTEGER
  assert.deepEqual(buildProject(source).scene.timers, scene.timers)
  scene.timers.push(scene.timers[0])
  assert.throws(() => buildProject(source), { code: 'LIMIT', path: 'campaign.scene.timers' })
  for (const [change, path] of [
    [s => s.timers = {}, 'timers'],
    [(s, timer) => timer.id = 'прежний порт', 'timers[0].id'],
    [(s, timer) => timer.event = 'Полдень', 'timers[0].event'],
    [(s, timer) => timer.event = 'передышка', 'timers[0].event'],
    [(s, timer) => timer.event = null, 'timers[0].event'],
    [(s, timer) => timer.every = 0, 'timers[0].every'],
    [(s, timer) => timer.every = 1.1, 'timers[0].every'],
    [(s, timer) => timer.every = Number.MAX_SAFE_INTEGER + 1, 'timers[0].every'],
    [(s, timer) => timer.modes = [], 'timers[0].modes'],
    [(s, timer) => timer.modes = ['free', 'Travel'], 'timers[0].modes[1]'],
    [(s, timer) => timer.modes = ['Fight', 'turns'], 'timers[0].modes[1]'],
    [(s, timer) => timer.modes = ['Привал'], 'timers[0].modes[0]'],
    [(s, timer) => timer.do = ['self.звонки += 1'], 'timers[0].do'],
  ]) {
    const bad = shifts()
    change(bad.campaign.scene, bad.campaign.scene.timers[0])
    assert.throws(() => buildProject(bad), { path: 'campaign.scene.' + path })
  }
})

test('Числовая инициатива проверяется для состава сцены, режима и замены состава через зону', () => {
  const source = shifts()
  const { scene } = source.campaign
  const path = 'campaign.scene.modes.Fight.initiative'
  scene.participants.push('письмо.1')
  assert.throws(() => buildProject(source), { path: path + '.field', message: /письмо\.1/ })
  scene.modes.Fight.participants = ['ник', 'вика']
  assert.deepEqual(buildProject(source).scene.modes.Fight.participants, ['ник', 'вика'])
  scene.zones = [{ mode: 'turns', participants: ['вика', 'письмо.1'], cells: [{ x: 0, y: 1 }] }]
  assert.throws(() => buildProject(source), { path: 'campaign.scene.zones[0].participants[1]' })
  scene.zones[0].participants.pop()
  source.rules.types.Работник.fields.позднее = { type: 'Number?' }
  for (const [value, at] of [
    [{ field: 'заметка' }, '.field'], [{ field: 'позднее' }, '.field'], [{ field: 'self.опыт' }, '.field'],
    [{ field: 'опыт', descending: 'false' }, '.descending'], [{ field: 'опыт', sort: 'asc' }, '.sort'],
  ]) {
    scene.modes.Fight.initiative = value
    assert.throws(() => buildProject(source), { path: path + at })
  }
  delete scene.modes.Fight.initiative
  scene.modes.Travel = { flow: 'free', initiative: { field: 'опыт' } }
  assert.throws(() => buildProject(source), { code: 'MODE', path: 'campaign.scene.modes.Travel.initiative' })
})

test('После переименования события можно поправить сохранённый черновик, не теряя прежней игры', async t => {
  const root = await folder(t)
  const file = join(root, 'Часы.npprj')
  const source = shifts()
  await exportProject(file, source)
  source.rules.types.Работник.triggers.Перерыв.event = 'привал'
  await writeProject(root, source)
  const draft = await readProject(root)
  await assert.rejects(exportProject(file, draft), { code: 'EVENT', path: 'campaign.scene.timers[1].event' })
  assert.deepEqual(await importProject(file), shifts())
  draft.campaign.scene.timers[1].event = 'привал'
  await exportProject(file, draft)
  assert.deepEqual(await importProject(file), draft)
  assert.deepEqual(await importProject(file + '.bak'), shifts())
})
