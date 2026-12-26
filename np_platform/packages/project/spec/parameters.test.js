import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeProject, decodeSave, encodeProject, encodeSave, exportProject, importProject,
} from '../index.js'
import { folder, sample } from './sample.js'

function mail() {
  const source = sample()
  source.rules.types.Смотритель = {
    extends: 'Работник',
    fields: {
      открыт: false, премия: { type: 'Number?' }, смены: { type: 'List<String>' },
      ставка: { calc: 'self.опыт * 10', constant: true },
    },
  }
  source.packs[0].entities['пост.1'] = { type: 'Смотритель', fields: { опыт: 7 } }
  source.campaign.ui.parameters = [
    { id: 'пост.1', field: 'открыт', label: 'Приём посылок' },
    { id: 'вика', field: 'силы', hint: 'Остаток на эту смену' },
    { id: 'пост.1', field: 'заметка', label: 'Для ведущего' },
    { id: 'пост.1', field: 'силы' },
  ]
  return source
}

test('Ведущий открывает смену из пакета. Порядок полей сохраняется, числовой предел следует за опытом', async t => {
  const file = join(await folder(t), 'Смена.npprj')
  const source = mail()
  const original = structuredClone(source)
  await exportProject(file, source)
  const bytes = encodeProject(source)
  assert.deepEqual(await readFile(file), bytes)
  assert.deepEqual(decodeProject(bytes), original)
  const build = buildProject(await importProject(file))
  const parameters = original.campaign.ui.parameters
  assert.deepEqual(build.ui.parameters, parameters)
  assert.equal(build.origins['пост.1'], 'packs[0]')
  const reordered = structuredClone(source)
  reordered.campaign.ui.parameters.reverse()
  assert.notEqual(buildProject(reordered).id, build.id)
  const game = createSession(build)
  const gm = game.view('gm')
  assert.deepEqual(gm.parameters, [
    parameters[0], { ...parameters[1], min: 0, max: 4 }, parameters[2], { ...parameters[3], min: 0, max: 9 },
  ])
  function set(field, value) {
    const { sessionId, revision } = game.view('gm')
    const result = game.dispatch('gm', {
      sessionId, revision, requestId: revision + 1, kind: 'set', actor: 'пост.1', field, value,
    })
    assert.ok(result.ok, result.message)
  }
  set('открыт', true)
  set('заметка', 'Проверить пломбы')
  set('опыт', 1)
  const restored = createSession(build, { state: decodeSave(encodeSave(build, game.save()), build) })
  const view = restored.view('gm')
  assert.equal(view.parameters[3].max, 3)
  assert.equal(view.entities['пост.1'].fields.открыт, true)
  assert.equal(view.entities['пост.1'].fields.заметка, 'Проверить пломбы')
  const player = restored.view('anna')
  assert.ok(!Object.hasOwn(player, 'parameters'))
  assert.doesNotMatch(JSON.stringify(player), /Проверить пломбы|Остаток на эту смену/)
  assert.deepEqual(source, original)
  assert.deepEqual(build.ui.parameters, parameters)
})

test('Параметры учитывают замену типа в кампании и резервную фигуру только на второй карте', () => {
  const source = mail()
  const { scene, ui, entities } = source.campaign
  entities['пост.1'] = { type: 'Курьер' }
  assert.throws(() => buildProject(source), { code: 'MISSING_REF', path: 'campaign.ui.parameters[0].field' })
  delete entities['пост.1']
  ui.parameters = [{ id: 'пост.1', field: 'x' }]
  assert.doesNotThrow(() => buildProject(source))
  source.rules.types.Район.fields.зона = scene.id
  scene.atlas = {
    id: 'порт:почта', field: 'зона', home: scene.id,
    boards: { склад: { label: 'Склад', map: {
      x: 'x', y: 'y', terrain: [[1]], pieces: ['пост.1'], presence: { 'пост.1': 'открыт' },
    } } },
  }
  assert.throws(() => buildProject(source), { code: 'MAP', path: 'campaign.ui.parameters[0].field' })
})

test('Нельзя превратить параметр в формулу, связь, координату или повтор уже выбранного поля', () => {
  for (const [entry, key, code] of [
    [{ id: 'нет', field: 'опыт' }, 'id', 'MISSING_REF'],
    [{ id: 'письмо.1', field: 'owner' }, 'field', 'INPUT'],
    [{ id: 'ник', field: 'y' }, 'field', 'MAP'],
    [{ id: 'вика', field: 'силы', label: 'Та же шкала' }, 'field', 'DUPLICATE'],
    [{ id: 'пост.1', field: 'опыт', calc: 'self.x' }, 'calc', 'KEY'],
    [{ id: 'пост.1', field: 'опыт', label: ' ' }, 'label', 'TEXT'],
    [{ id: 'пост.1', field: 'опыт', label: 'я'.repeat(257) }, 'label', 'TEXT'],
    [{ id: 'пост.1', field: 'опыт', hint: 'я'.repeat(2049) }, 'hint', 'TEXT'],
    ...['лимит', 'ставка', 'премия', 'смены'].map(field => [{ id: 'пост.1', field }, 'field', 'INPUT']),
  ]) {
    const source = mail()
    source.campaign.ui.parameters.push(entry)
    assert.throws(() => encodeProject(source), { code, path: 'campaign.ui.parameters[4].' + key })
  }
})

test('Старая сборка не получает нового ключа, у ведущего до 64 параметров', () => {
  const source = sample()
  const original = buildProject(source)
  // Метка зафиксирована до поддержки parameters для проверки прежних .npsave.
  assert.equal(original.id, '787e75d67c4b6eeda4ec2c138c8a4bce8cfebd8b249a987f4e3bd510bd2313a0')
  assert.ok(!Object.hasOwn(original.ui, 'parameters'))
  source.campaign.ui.parameters = []
  assert.deepEqual(buildProject(source).ui.parameters, [])
  assert.ok(!Object.hasOwn(createSession(buildProject(source)).view('gm'), 'parameters'))
  source.campaign.ui.parameters = Array.from({ length: 64 }, (_, n) => {
    const id = 'курьер.' + n
    source.packs[0].entities[id] = { type: 'Курьер' }
    return { id, field: 'силы' }
  })
  assert.equal(buildProject(source).ui.parameters.length, 64)
  source.campaign.ui.parameters.push({ id: 'вика', field: 'силы' })
  assert.throws(() => buildProject(source), { code: 'LIMIT', path: 'campaign.ui.parameters' })
  source.campaign.ui.parameters = {}
  assert.throws(() => buildProject(source), { code: 'SHAPE', path: 'campaign.ui.parameters' })
})
