import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeEntity, decodeProject, decodeSave, encodeEntity, exportProject, importEntity, importProject,
  readProject, readSave, writeProject, writeSave,
} from '../index.js'
import { folder, sample } from './sample.js'

function nightWatch() {
  const source = sample()
  const { rules, campaign, packs } = source
  rules.types.Страж = {
    extends: 'Работник',
    fields: {
      вызван: false, вышел: { type: 'Boolean', calc: 'self.вызван && self.опыт >= 2' },
      дежурит: { type: 'Boolean?' },
    },
  }
  rules.types.Курьер.relations = { часовой: 'Страж' }
  rules.types.Курьер.actions.Окликнуть = { cost: { силы: 1 }, do: ['self.часовой.вызван = true'] }
  for (const id of ['вика', 'ник']) campaign.entities[id].relations = { часовой: 'резерв.1' }
  packs[0].entities['резерв.1'] = { type: 'Страж', fields: { вызван: true } }
  campaign.entities['резерв.1'] = { type: 'Страж' }
  const { scene } = campaign
  scene.map.pieces.push('резерв.1')
  scene.map.presence = { 'резерв.1': 'вышел' }
  scene.mode = 'Travel'
  scene.modes = {
    Travel: {
      flow: 'free', actions: ['Идти', 'Передать', 'Окликнуть'], movement: ['Идти'],
      after: [
        { action: 'Окликнуть', to: 'Ожидание', when: { id: 'резерв.1', field: 'вышел', equals: false } },
        { action: 'Окликнуть', to: 'turns', when: { id: 'резерв.1', field: 'вышел' } },
        { action: 'Окликнуть', to: 'Ожидание' },
      ],
    },
    Ожидание: { flow: 'free' },
    Fight: { flow: 'turns', enterWhen: { id: 'резерв.1', field: 'вышел' } },
  }
  return source
}

function withWarehouse() {
  const source = nightWatch()
  const { scene } = source.campaign
  source.rules.types.Район.fields.место = scene.id
  scene.atlas = {
    id: 'порт:почта', field: 'место', home: scene.id,
    boards: {
      склад: {
        label: 'Склад', map: {
          x: 'x', y: 'y', terrain: [[1, 1], [1, 1]],
          pieces: ['резерв.1', 'вика'], presence: { 'резерв.1': 'вызван' },
        },
      },
    },
  }
  return source
}

test('Присутствие проверяется на каждой карте по итоговому слою и вычисленному значению', async t => {
  const source = withWarehouse()
  const original = structuredClone(source)
  const dir = await folder(t)
  const archive = join(dir, 'Ночная смена.npprj')
  const build = buildProject(source)
  assert.equal(build.origins['резерв.1'], 'campaign')
  assert.deepEqual(build.scene.map.presence, { 'резерв.1': 'вышел' })
  assert.deepEqual(build.scene.atlas.boards.склад.map.presence, { 'резерв.1': 'вызван' })
  assert.deepEqual(build.scene.modes.Travel.after, source.campaign.scene.modes.Travel.after)
  assert.deepEqual(source, original)
  await writeProject(dir, source)
  await exportProject(archive, await readProject(dir))
  assert.deepEqual(await importProject(archive), original)
  assert.deepEqual(buildProject(decodeProject(await readFile(archive), 'Ночь.npprj')), build)

  // У стража мало опыта. Он уже вызван на склад, но пока не выходит на пристань.
  source.campaign.entities['резерв.1'].fields = { вызван: true, опыт: 1 }
  const path = 'campaign.scene.atlas.boards.склад.map.pieces[1]'
  await writeProject(dir, source)
  await assert.rejects(exportProject(archive, await readProject(dir)), { code: 'MAP', path })
  assert.deepEqual(await importProject(archive), original)
  source.campaign.entities['резерв.1'].fields.y = 1
  assert.doesNotThrow(() => buildProject(source))
  delete source.campaign.entities['резерв.1']
  assert.throws(() => buildProject(source), { code: 'MAP', path: 'campaign.scene.map.pieces[2]' })
})

test('Заготовка стража переносит его исходные поля, а назначение на карту и переходы остаются у кампании', () => {
  const source = withWarehouse()
  source.campaign.entities['резерв.1'].fields = { опыт: 3, вызван: false }
  const template = decodeEntity(encodeEntity(source, 'резерв.1'))
  assert.deepEqual(template.fields, { опыт: 3, вызван: false })
  const next = importEntity(source, template, { id: 'сменщик' })
  assert.deepEqual(next.campaign.entities.сменщик, source.campaign.entities['резерв.1'])
  assert.deepEqual(next.campaign.scene, source.campaign.scene)
})

test('У резерва сохраняются координаты в пределах карты, закрытая клетка проверяется при появлении', () => {
  const source = nightWatch()
  const guard = source.campaign.entities['резерв.1']
  guard.fields = { x: 2, y: 0 }
  assert.doesNotThrow(() => buildProject(source))
  guard.fields.вызван = true
  const error = { code: 'MAP', path: 'campaign.scene.map.pieces[2]' }
  assert.throws(() => buildProject(source), error)
  for (const [x, y] of [[-1, 0], [3, 0], [0, 2], [0.5, 1]]) {
    guard.fields = { x, y }
    assert.throws(() => buildProject(source), error)
  }
})

test('Присутствие требует фигуру этой карты вне общего состава и обязательное поле Boolean', () => {
  for (const [presence, name, code] of [
    [[], '', 'SHAPE'], [null, '', 'SHAPE'],
    [{ ник: 'вышел' }, '.ник', 'MISSING_REF'],
    [{ вика: 'вышел' }, '.вика', 'MAP'],
    [{ 'резерв.1': 'нетПоля' }, '.резерв.1', 'MISSING_REF'],
    [{ 'резерв.1': 'опыт' }, '.резерв.1', 'INPUT'],
    [{ 'резерв.1': 'дежурит' }, '.резерв.1', 'INPUT'],
    [{ 'резерв.1': true }, '.резерв.1', 'TEXT'],
  ]) {
    const source = withWarehouse()
    const { scene } = source.campaign
    scene.modes.Travel.participants = ['ник']
    scene.atlas.boards.склад.map.presence = presence
    assert.throws(() => buildProject(source), { code, path: 'campaign.scene.atlas.boards.склад.map.presence' + name })
  }
})

test('Порядок переходов, выдаваемые действия и псевдонимы сохраняются без ручного списка to', () => {
  const source = nightWatch()
  const { Travel } = source.campaign.scene.modes
  const first = buildProject(source)
  assert.ok(!Object.hasOwn(first.scene.modes.Travel, 'to'))
  assert.equal(first.scene.modes.Travel.after[1].to, 'turns')
  Travel.after.reverse()
  assert.notEqual(buildProject(source).id, first.id)
  Travel.after = [{ action: 'Передать', to: 'Ожидание' }]
  assert.doesNotThrow(() => buildProject(source))
  delete Travel.actions
  delete Travel.movement
  source.rules.types.Курьер.statuses.Усталость.grants = { Отдых: { do: ['self.силы = self.лимит'] } }
  Travel.after = [{ action: 'Отдых', to: 'Ожидание' }]
  assert.doesNotThrow(() => buildProject(source))
})

test('Переходы указывают точный путь к движению, запрету действия, режиму или условию', () => {
  for (const [change, member, code] of [
    [r => r.action = 'Неизвестно', '.action', 'MISSING_REF'],
    [r => r.action = 'Идти', '.action', 'MODE'],
    [(r, m) => {
      r.action = 'Передать'
      m.actions = ['Идти', 'Окликнуть']
    }, '.action', 'MODE'],
    [r => r.to = 'free', '.to', 'MODE'],
    [r => r.to = 'Бой', '.to', 'MODE'],
    [r => delete r.to, '.to', 'TEXT'],
    [r => r.when = null, '.when', 'SHAPE'],
    [r => r.when.id = 'резерв.2', '.when.id', 'MISSING_REF'],
    [r => r.when.field = 'опыт', '.when.field', 'INPUT'],
    [r => r.when.equals = 'false', '.when.equals', 'INPUT'],
    [r => r.when.action = 'Идти', '.when.action', 'KEY'],
    [r => r.command = 'Идти', '.command', 'KEY'],
  ]) {
    const source = nightWatch()
    const mode = source.campaign.scene.modes.Travel
    change(mode.after[1], mode)
    assert.throws(() => buildProject(source), { code, path: 'campaign.scene.modes.Travel.after[1]' + member })
  }
  const source = nightWatch()
  const { Travel } = source.campaign.scene.modes
  const path = 'campaign.scene.modes.Travel.after'
  Travel.after = {}
  assert.throws(() => buildProject(source), { code: 'SHAPE', path })
  Travel.after = Array.from({ length: 64 }, (_, n) => {
    const id = 'пост.' + n
    source.campaign.entities[id] = { type: 'Страж' }
    return { action: 'Окликнуть', to: 'Fight', when: { id, field: 'вышел' } }
  })
  assert.equal(buildProject(source).scene.modes.Travel.after.length, 64)
  Travel.after.push({ action: 'Окликнуть', to: 'Ожидание' })
  assert.throws(() => buildProject(source), { code: 'LIMIT', path })
})

test('Появление и бой проходят одной командой, снимок сохраняет выбранную строку и цену действия', async t => {
  const dir = await folder(t)
  const project = join(dir, 'Ночь.npprj')
  const save = join(dir, 'Ворота.npsave')
  const source = withWarehouse()
  source.campaign.scene.hidden = []
  source.campaign.scene.map.fog = { radius: 2 }
  await exportProject(project, source)
  const desktop = buildProject(await importProject(project))
  const web = buildProject(decodeProject(await readFile(project), 'Ночь.npprj'))
  let game = createSession(desktop, { seed: 39 })
  let serial = 0
  function command(user, data) {
    const { sessionId, revision } = game.view(user)
    return { sessionId, revision, requestId: ++serial, ...data }
  }
  function send(user, data) {
    const result = game.dispatch(user, command(user, data))
    assert.ok(result.ok, result.message)
    return result.view
  }
  const assign = { kind: 'assign', actor: 'вика', player: 'anna' }
  const call = { kind: 'action', actor: 'вика', action: 'Окликнуть', args: {} }
  send('gm', assign)
  const initial = game.save()
  await writeSave(save, desktop, initial)
  game = createSession(web, { state: decodeSave(await readFile(save), web) })
  send('gm', assign)
  assert.equal(game.view('gm').entities['резерв.1'].position, undefined)
  assert.doesNotMatch(JSON.stringify(game.view('anna')), /резерв\.1/)
  const before = game.save()
  const blocked = game.check('anna', command('anna', call))
  assert.equal(blocked.ok, false)
  assert.doesNotMatch(JSON.stringify(blocked), /резерв\.1/)
  assert.deepEqual(game.save(), before)
  assert.equal(game.dispatch('anna', command('anna', call)).ok, false)
  assert.deepEqual(game.save(), before)
  const step = send('anna', { kind: 'action', actor: 'вика', action: 'Идти', args: { кX: 0, кY: 1 } })
  assert.equal(step.mode.id, 'Travel')
  const clear = game.save()
  const preview = game.check('anna', command('anna', call))
  assert.equal(preview.ok, true)
  assert.deepEqual(preview.costs, [{ id: 'вика', field: 'силы', amount: 1 }])
  assert.deepEqual(game.save(), clear)
  const entered = send('anna', call)
  assert.equal(entered.revision, step.revision + 1)
  assert.equal(entered.mode.id, 'Fight')
  assert.doesNotMatch(JSON.stringify(entered), /"after":/)
  assert.deepEqual(entered.entities['резерв.1'].position, { x: 0, y: 0 })
  assert.equal(entered.entities.вика.fields.часовой, 'резерв.1')
  assert.equal(entered.entities.вика.fields.силы, step.entities.вика.fields.силы - 1)
  const after = game.save()
  assert.equal(after.journal.at(-1).after, 1)
  assert.equal(after.journal.at(-1).kind, 'action')
  await writeSave(save, web, after)
  assert.deepEqual(await readSave(save + '.bak', desktop), initial)
  const restored = await readSave(save, desktop)
  assert.deepEqual(restored, after)
  const reordered = structuredClone(source)
  reordered.campaign.scene.modes.Travel.after.reverse()
  await assert.rejects(readSave(save, buildProject(reordered)), { code: 'BUILD_MISMATCH' })
  game = createSession(desktop, { state: restored })
  send('gm', assign)
  const view = game.view('anna')
  assert.deepEqual(view.mode, entered.mode)
  assert.deepEqual(view.turns, entered.turns)
  assert.deepEqual(view.entities['резерв.1'].position, entered.entities['резерв.1'].position)
  assert.deepEqual(view.entities.вика.fields, entered.entities.вика.fields)
})
