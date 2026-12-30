import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { library } from '../../../desktop/catalog.js'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { blankTypeName } from '../blank-type.js'
import {
  blankProject, buildProject, readProject, writeProject, exportProject, importProject,
  encodeProject, decodeProject, encodeSave, decodeSave, upgradePacks,
} from '../index.js'
import { folder, sample } from './sample.js'

function emptyTable(build) {
  assert.deepEqual(build.script.entities, {})
  assert.deepEqual(build.scene.participants, [])
  assert.deepEqual(build.scene.hidden, [])
  assert.deepEqual(build.ui.entities, {})
  assert.equal(build.scene.mode, 'free')
  assert.equal(build.scene.turnStart, null)
  const table = createSession(build, { seed: 777 })
  const guest = table.view('guest')
  assert.deepEqual(guest.entities, {})
  assert.deepEqual(guest.turns.participants, [])
  assert.equal(guest.turns.current, null)
  assert.ok(!Object.hasOwn(guest, 'templates'))
  assert.deepEqual(table.save().world.entities, {})
  return table
}

test('С нуля без карты и без служебного персонажа. Пустая партия открывается из сохранения', () => {
  const doc = blankProject()
  assert.deepEqual(blankProject(), doc)
  assert.deepEqual(doc.rules.types, { NPBlank: { fields: {} } })
  assert.deepEqual(doc.campaign.entities, {})
  const build = buildProject(doc)
  assert.equal(build.scene.map, null)
  const initial = emptyTable(build).save()
  const loaded = buildProject(decodeProject(encodeProject(doc)))
  const state = decodeSave(encodeSave(build, initial), loaded)
  const restored = createSession(loaded, { state })
  assert.deepEqual(restored.save(), initial)
  assert.deepEqual(restored.view('gm').entities, {})
})

test('У автора уже есть свой NPBlank. Тип с поведением или полями остаётся нетронутым', () => {
  const rules = {
    types: { NPBlank: { fields: { цена: 12 } }, NPBlank_1: { extends: 'NPBlank' } },
    enums: { NPBlank_2: ['Начало', 'Конец'] },
  }
  assert.equal(blankTypeName(rules), 'NPBlank_3')
  assert.deepEqual(blankProject(rules).rules, rules)
  assert.equal(blankTypeName({ types: { NPBlank: { fields: {} } } }), 'NPBlank')
  const onlyEnum = blankProject({ types: {}, enums: { NPBlank: ['Лето', 'Зима'] } })
  assert.deepEqual(onlyEnum.rules.types, { NPBlank_1: { fields: {} } })
})

test('Квадраты и гексы без фигур. Новая строка карты не меняет соседнюю', async t => {
  const root = await folder(t)
  for (const grid of ['square', 'hex']) {
    const doc = blankProject(undefined, { grid, width: 128, height: 96, name: 'Побережье', id: 'shore' })
    assert.equal(doc.id, 'shore')
    assert.equal(doc.name, 'Побережье')
    const map = doc.campaign.scene.map
    assert.deepEqual(map.pieces, [])
    assert.equal(map.grid, grid)
    assert.equal(map.terrain.length, 96)
    assert.ok(map.terrain.every(row => row.length === 128 && row.every(cost => cost === 1)))
    map.terrain[5][7] = 0
    assert.equal(map.terrain[4][7], 1)
    const dir = join(root, grid), file = join(root, grid + '.npprj')
    await writeProject(dir, doc)
    await exportProject(file, await readProject(dir))
    const copy = await importProject(file)
    assert.deepEqual(copy, doc)
    const guest = emptyTable(buildProject(copy)).view('guest')
    assert.deepEqual(guest.map.tiles, map.terrain)
    assert.equal(guest.map.grid ?? 'square', grid)
  }
  const defaults = blankProject(undefined, { map: true }).campaign.scene.map
  assert.deepEqual([defaults.terrain[0].length, defaults.terrain.length], [24, 16])
  assert.equal(blankProject(undefined, { map: false, width: 8, height: 8 }).campaign.scene.map, null)
  for (const [options, path] of [
    [{ grid: 'both' }, 'options.grid'], [{ map: 'нет' }, 'options.map'], [{ width: 0 }, 'options.width'],
    [{ height: 2.5 }, 'options.height'], [{ width: 1000000, height: 1000000 }, 'options.map'],
  ]) assert.throws(() => blankProject(undefined, options), { path })
})

test('Правила и образы из трёх слоёв. Обложка, задания и назначения прежнего стола не переносятся', async t => {
  const source = sample()
  source.assets.cover = { ...source.assets.аватар, name: 'Обложка.gif' }
  source.cover = 'cover'
  source.description = 'Местоположение тайника'
  source.campaign.scene.practice = ['вика']
  source.campaign.ui.parameters = [{ id: 'вика', field: 'опыт' }]
  source.campaign.ui.entities['письмо.1'] = { label: 'Закрытое письмо', ownerField: 'owner' }
  source.campaign.entities.вика.fields = { заметка: 'Содержимое конверта' }
  const before = structuredClone(source)
  const draft = blankProject(source)
  assert.deepEqual(draft, blankProject(source))
  assert.equal(draft.description, undefined)
  assert.equal(draft.cover, undefined)
  assert.deepEqual(draft.packs, [])
  assert.deepEqual(Object.keys(draft.assets), ['аватар'])
  assert.deepEqual(draft.campaign.scene, {
    id: 'start', mode: 'free', participants: [], hidden: [], turnStart: null, map: null,
  })
  assert.equal(draft.campaign.ui.parameters, undefined)
  assert.deepEqual(draft.campaign.ui.actions.Идти, source.campaign.ui.actions.Идти)
  const dir = await folder(t)
  await writeProject(dir, draft)
  const archive = join(dir, 'Новый стол.npprj')
  await exportProject(archive, await readProject(dir))
  const copy = await importProject(archive)
  assert.deepEqual(copy, draft)
  const build = buildProject(copy)
  const guest = emptyTable(build).view('guest')
  assert.doesNotMatch(JSON.stringify(guest), /Закрытое письмо|Содержимое конверта|аватар|письмо\.1/)
  const templates = Object.fromEntries(build.templates.map(t => [t.id, t]))
  assert.deepEqual(templates.ник.entity, source.campaign.entities.ник)
  assert.deepEqual(templates.вика.entity, source.campaign.entities.вика)
  assert.deepEqual(templates['порт:почта'].entity, source.rules.entities['порт:почта'])
  assert.equal(templates.вика.ui.portrait, 'аватар')
  assert.equal(templates['письмо.1'].ui.ownerField, 'owner')
  assert.equal(templates['письмо.1'].entity.relations.owner, 'вика')
  draft.rules.types.Работник.fields.опыт = 50
  draft.campaign.templates[0].label = 'Другая подпись'
  draft.assets.аватар.name = 'Перенос.gif'
  assert.deepEqual(source, before)
})

test('Скрытая вещь из пакета сохраняет флаг у своей копии, даже если исходный ID уже занят образцом', async t => {
  const dir = await folder(t)
  for (const source of [sample(), upgradePacks(sample()).upgraded]) {
    const id = 'письмо.1'
    const { campaign } = source
    source.packs[0].entities[id] = campaign.entities[id]
    delete campaign.entities[id]
    campaign.scene.hidden.push(id)
    campaign.ui.entities[id] = { label: 'Закрытое письмо', ownerField: 'owner', visibility: 'public' }
    campaign.ui.entities.вика.visibility = 'gm'
    campaign.templates = [
      { id, label: 'Открытый образец', entity: { type: 'Письмо' }, hidden: false },
      { id: 'архив', label: 'Архив', entity: { type: 'Письмо' }, hidden: true },
    ]
    const input = decodeProject(encodeProject(source))
    const draft = blankProject(input)
    assert.deepEqual(input, source)
    const archive = join(dir, 'Письма-' + (source.pack_format ?? 1) + '.npprj')
    await exportProject(archive, draft)
    const reopened = await importProject(archive)
    assert.deepEqual(reopened, draft)
    const build = buildProject(reopened)
    const templates = new Map(build.templates.map(row => [row.id, row]))
    assert.deepEqual(build.templates.slice(0, 2), campaign.templates)
    const letter = templates.get(id + '_1')
    assert.equal(letter.hidden, true)
    assert.deepEqual(letter.ui, campaign.ui.entities[id])
    assert.equal(letter.entity.relations.owner, 'вика')
    assert.equal(templates.get('порт:почта').hidden, true)
    assert.equal(Object.hasOwn(templates.get('вика'), 'hidden'), false)
    assert.equal(templates.get('вика').ui.visibility, 'gm')
    assert.deepEqual(blankProject(reopened).campaign.templates, build.templates)
    assert.doesNotMatch(JSON.stringify(emptyTable(build).view('guest')), /Закрытое письмо|письмо\.1/)
  }
})

test('Новая кампания наследует изменения видимости и не теряет настройки действий после удаления последнего образца', () => {
  for (const original of [sample(), upgradePacks(sample()).upgraded]) {
    const doc = blankProject(original)
    const { ui } = doc.campaign
    assert.deepEqual(ui.fields.Курьер.заметка, { label: 'Подсказка ведущему' })
    assert.equal(buildProject(doc).ui.fields.Курьер.заметка.visibility, 'gm')
    ui.fields.Работник.заметка.visibility = 'owner'
    delete doc.campaign.templates
    const build = buildProject(decodeProject(encodeProject(doc)))
    assert.deepEqual(build.ui.fields.Курьер.заметка, { label: 'Подсказка ведущему', visibility: 'owner' })
    assert.deepEqual(build.ui.actions.Идти, original.campaign.ui.actions.Идти)
    ui.actions.Идти.input.y = 'нет'
    assert.throws(() => buildProject(doc), { path: 'campaign.ui.actions.Идти.input.y' })
    ui.actions.Идти.input.y = 'кY'
    doc.campaign.entities.гонец = { type: 'Курьер' }
    doc.campaign.scene.participants = ['гонец']
    assert.throws(() => buildProject(doc), { path: 'campaign.ui.actions.Идти.input' })
  }
})

test('Все демонстрационные правила открываются с чистой сценой, каждая фигура доступна только как образец', async t => {
  for (const { key } of library) {
    await t.test(key, async () => {
      const original = await example(key)
      const build = buildProject(original)
      const { entities, ...script } = build.script
      for (const map of [false, true]) {
        const blank = blankProject(original, { map })
        const loaded = buildProject(decodeProject(encodeProject(blank)))
        emptyTable(loaded)
        assert.deepEqual(loaded.script, { ...script, entities: {} })
        assert.deepEqual(loaded.templates.map(t => t.id), Object.keys(entities))
        for (const sample of loaded.templates) {
          assert.deepEqual(sample.entity, entities[sample.id])
          assert.deepEqual(sample.ui, build.ui.entities[sample.id])
          if (build.scene.hidden.includes(sample.id)) assert.equal(sample.hidden, true)
          else assert.equal(Object.hasOwn(sample, 'hidden'), false)
        }
        assert.equal(loaded.scene.map !== null, map)
        assert.equal(loaded.scene.modes, undefined)
        assert.equal(loaded.scene.atlas, undefined)
        assert.equal(loaded.scene.timers, undefined)
        assert.equal(loaded.generators, undefined)
      }
    })
  }
})
