import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import { generateLocation, presetGenerator } from '../../engine/wilderness.js'
import {
  buildProject, decodePack, decodeProject, encodePack, encodeProject, exportPack, importPack,
} from '../index.js'
import { makePack, packSelection } from '../src/make-pack.js'
import { upgradePacks } from '../src/packs.js'
import { folder, sample } from './sample.js'

const make = (source, selection) => makePack(source, { id: 'почта', version: '1', selection })

function port() {
  const source = sample()
  const { scene, ui } = source.campaign
  scene.participants = ['вика']
  scene.map.pieces = ['вика']
  scene.map.background = 'план'
  scene.zones = [{ mode: 'Fight', cells: [{ x: 1, y: 0 }] }]
  scene.mode = 'Travel'
  scene.modes = { Travel: { flow: 'free', movement: ['Идти'] } }
  ui.parameters = [{ id: 'ник', field: 'опыт' }, { id: 'вика', field: 'опыт', label: 'Опыт курьера' }]
  ui.panels = { Работник: [{ id: 'окно', label: 'Дежурство', rows: [{ fields: ['силы'] }] }] }
  for (const id of ['план', 'значок', 'вечер', 'запас', 'лишнее']) {
    source.assets[id] = { ...source.assets.аватар, name: id + '.gif' }
  }
  source.campaign.generators = [{
    ...presetGenerator('blank'), id: 'ночь', name: 'Ночная почта',
    backgrounds: [{ asset: 'вечер', weight: 100 }], entityCount: 1,
    entities: [{ label: 'Курьер', weight: 100, min: 1, max: 1, interaction: 'talk',
      portrait: 'значок', source: 'вика' }],
  }]
  return source
}

function destination(pack) {
  return {
    format: 1, id: 'город', version: '2', name: 'Смена', rules: { types: {} },
    pack_format: 2, packs: [pack], campaign: { scene: {
      id: 'площадь', participants: ['вика'], mode: 'Travel',
      map: { x: 'x', y: 'y', terrain: [[1, 1]], pieces: ['вика'] },
    } },
  }
}

function act(game, body) {
  const { sessionId, revision } = game.view('gm')
  const result = game.dispatch('gm', { sessionId, revision, requestId: revision + 1, ...body })
  assert.ok(result.ok, result.message)
  return result.view
}

test('Перенос .nppack в другой проект · NPC, карта из каталога, ход в зоне и генератор с портретом', async t => {
  const source = port()
  source.campaign.entities.смотритель = { type: 'Курьер', fields: { x: 0, y: 1, опыт: 3 } }
  source.campaign.scene.map.pieces.push('смотритель')
  source.campaign.ui.entities.смотритель = { label: 'Смотритель', portrait: 'значок' }
  source.campaign.generators[0].entities[0].source = 'смотритель'
  const original = structuredClone(source)
  const game = createSession(buildProject(source))
  const live = act(game, { kind: 'set', actor: 'вика', field: 'опыт', value: 17 })
  assert.equal(live.entities.вика.fields.опыт, 17)
  const options = {
    id: 'пристань', name: 'Пристань', version: '3', priority: -7, conflict_policy: 'atomic',
    selection: {
      entities: ['вика', 'смотритель', 'порт:почта'], types: ['Район', 'Курьер', 'Работник'],
      maps: ['pier'], modes: ['Travel'], generators: ['ночь'], assets: ['запас'],
    },
  }
  const pack = makePack(source, options)
  assert.deepEqual(source, original)
  assert.equal(pack.format, 2)
  assert.equal(pack.priority, -7)
  assert.equal(pack.conflict_policy, 'atomic')
  assert.deepEqual(Object.keys(pack.rules.types), ['Работник', 'Курьер', 'Район'])
  assert.deepEqual(Object.keys(pack.entities), ['порт:почта', 'вика', 'смотритель'])
  assert.equal(pack.rules.entities, undefined)
  assert.deepEqual(pack.ui.parameters, [source.campaign.ui.parameters[1]])
  assert.deepEqual(pack.ui.panels, source.campaign.ui.panels)
  assert.equal(pack.ui.fields.Курьер.заметка.visibility, 'gm')
  assert.deepEqual(Object.keys(pack.ui.actions), ['Идти'])
  assert.deepEqual(Object.keys(pack.assets), ['аватар', 'план', 'значок', 'вечер', 'запас'])
  assert.ok(!JSON.stringify(pack).includes('Секрет'))

  const file = join(await folder(t), 'Пристань.nppack')
  await exportPack(file, pack)
  const received = await importPack(file)
  assert.deepEqual(received, pack)
  const other = destination(received)
  const waiting = buildProject(other)
  assert.deepEqual(waiting.scene.map, other.campaign.scene.map)
  assert.deepEqual(waiting.maps.pier.map, original.campaign.scene.map)
  other.campaign.map_bindings = { площадь: 'pier' }
  const built = buildProject(decodeProject(encodeProject(other)))
  assert.deepEqual(built.scene.zones, original.campaign.scene.zones)
  assert.equal(built.scene.map.background, 'план')
  assert.equal(built.ui.entities.вика.portrait, 'аватар')
  const fresh = createSession(built)
  assert.equal(fresh.view('gm').entities.вика.fields.опыт, 2)
  const npc = fresh.view('гость').entities.смотритель
  assert.deepEqual(npc.position, { x: 0, y: 1 })
  assert.equal(npc.portrait, 'значок')
  assert.equal(npc.controlled, false)
  assert.equal(npc.fields.заметка, undefined)
  assert.equal(npc.fields.силы, undefined)
  const step = act(fresh, { kind: 'action', actor: 'вика', action: 'Идти', args: { кX: 1, кY: 0 } })
  assert.equal(step.mode.id, 'Fight')
  const template = built.generators[0]
  const location = generateLocation({ seed: 'ночь', grid: 'square', count: 1, template })
  assert.equal(location.background, 'вечер')
  assert.equal(template.entities[location.spawns[0].index].portrait, 'значок')
  assert.deepEqual(built.assets, pack.assets)
  pack.entities.вика.type = 'Другой'
  pack.assets.план.name = 'новое.gif'
  pack.ui.panels.Работник[0].rows.length = 0
  assert.deepEqual(source, original)
})

function layers() {
  const { upgraded } = upgradePacks(port())
  const scene = upgraded.campaign.scene
  const alt = structuredClone(scene.map)
  alt.background = 'вечер'
  upgraded.packs.push({
    format: 2, id: 'смена', version: '3', priority: 8,
    entities: { ник: { fields: { опыт: 9 } }, новый: { type: 'Курьер' } },
    ui: { entities: { новый: { label: 'Новый курьер', portrait: 'значок' } } },
    maps: { ночь: { label: 'Вечерняя смена', map: alt } },
  }, {
    format: 2, id: 'отключён', version: '1', entities: { запасной: { type: 'Курьер' } },
  }, {
    format: 2, id: 'поздний', version: '1', conflict_policy: 'atomic',
    entities: { ник: { fields: { опыт: 3 } }, временный: { type: 'Курьер' } },
  })
  upgraded.pack_settings = { отключён: { enabled: false } }
  upgraded.campaign.map_bindings = { pier: 'ночь' }
  return upgraded
}

test('Выбор берёт итоговые значения, включая подмену доски, и исключает отключённое и пропущенное', () => {
  const previous = port()
  const old = make(previous, { entities: ['ник'] })
  assert.deepEqual(old.entities.ник, previous.campaign.entities.ник)
  assert.equal(old.entities.ник.fields.опыт, undefined)
  const source = layers()
  const build = buildProject(source)
  const available = packSelection(build)
  assert.deepEqual(available.entities, ['порт:почта', 'ник', 'новый', 'вика', 'письмо.1'])
  assert.deepEqual(available.maps, ['pier', 'ночь'])
  assert.deepEqual(available.generators, ['ночь'])
  const pack = make(source, { entities: ['ник', 'новый'], maps: ['pier'] })
  assert.deepEqual(pack.entities.ник.fields, { x: 1, y: 1, опыт: 9, заметка: 'Секрет' })
  assert.equal(pack.maps.pier.map.background, 'вечер')
  assert.deepEqual(pack.maps.pier.zones, source.campaign.scene.zones)
  assert.equal(pack.ui.entities.новый.label, 'Новый курьер')
  assert.deepEqual(Object.keys(pack.assets), ['аватар', 'значок', 'вечер'])
  assert.throws(() => make(source, { entities: ['временный'] }), { code: 'MISSING_REF', path: 'selection.entities[0]' })
})

test('По отдельности объект, карта и генератор могут требовать определений принимающего проекта', () => {
  const source = port()
  const hero = make(source, { entities: ['вика'] })
  assert.equal(hero.rules, undefined)
  assert.deepEqual(Object.keys(hero.assets), ['аватар'])
  assert.throws(() => buildProject(destination(hero)), { code: 'TYPE' })
  const board = make(source, { maps: ['pier'] })
  assert.equal(board.entities, undefined)
  assert.deepEqual(Object.keys(board.assets), ['аватар', 'план'])
  const other = destination(board)
  other.campaign.scene = { id: 'старт', mode: 'Travel', participants: [] }
  assert.throws(() => buildProject(other), { code: 'MISSING_REF' })
  // The receiving campaign has the external figures but no active map.
  other.rules = source.rules
  other.campaign.entities = { вика: { type: 'Курьер' } }
  const ready = buildProject(other)
  assert.equal(ready.scene.map, null)
  assert.equal(ready.maps.pier.map.background, 'план')
  assert.equal(ready.ui.entities.вика.portrait, 'аватар')
  const template = make(source, { generators: ['ночь'] })
  assert.equal(template.entities, undefined)
  assert.deepEqual(Object.keys(template.assets), ['аватар', 'значок', 'вечер'])
  other.packs = [template]
  assert.equal(buildProject(other).generators[0].id, 'ночь')
  const letter = make(source, { entities: ['письмо.1'] })
  assert.deepEqual(letter.entities['письмо.1'].relations, { owner: 'вика' })
  assert.deepEqual(Object.keys(letter.ui.actions), ['Передать'])
  assert.equal(letter.entities.вика, undefined)
})

test('Выбранная доска атласа переносится по своему ID с фоном и зонами, без домашней карты', () => {
  const source = port()
  source.name = 'Я'.repeat(119) + '🧭 Продолжение'
  source.rules.types.Курьер.fields = { место: 'pier' }
  const hall = {
    label: 'Зал', map: { x: 'x', y: 'y', terrain: [[1, 1]], pieces: ['вика'], background: 'вечер' },
    zones: [{ mode: 'Fight', cells: [{ x: 1, y: 0 }] }],
  }
  source.campaign.scene.atlas = { id: 'вика', field: 'место', home: 'pier', boards: { 'зал.2': hall } }
  assert.deepEqual(packSelection(buildProject(source)).maps, ['pier', 'зал.2'])
  const pack = make(source, { maps: ['зал.2'] })
  assert.deepEqual(pack.maps, { 'зал.2': hall })
  assert.deepEqual(Object.keys(pack.assets), ['аватар', 'вечер'])
  assert.equal(make(source, { maps: ['pier'] }).maps.pier.label, 'Я'.repeat(119))
})

test('Выбор типа сохраняет унаследованную вкладку, действие статуса и явный пустой список вкладок', () => {
  const source = port()
  source.rules.types.Курьер.statuses.Усталость.grants = { Привал: { do: ['self.опыт += 1'] } }
  source.campaign.ui.actions.Привал = { label: 'Передышка' }
  const pack = make(source, { types: ['Курьер'] })
  assert.deepEqual(Object.keys(pack.rules.types), ['Курьер'])
  assert.deepEqual(pack.ui.panels, source.campaign.ui.panels)
  assert.equal(pack.ui.actions.Привал.label, 'Передышка')
  assert.equal(pack.ui.entities, undefined)
  source.campaign.ui.panels.Курьер = []
  assert.deepEqual(make(source, { types: ['Курьер'] }).ui.panels, { Курьер: [] })
})

test('Старое имя генератора не становится ID при экспорте. После конвертации переименование безопасно', () => {
  const source = port()
  delete source.campaign.generators[0].id
  assert.deepEqual(packSelection(buildProject(source)).generators, [])
  assert.throws(() => make(source, { generators: ['Ночная почта'] }), /стабильный ID/)
  assert.ok(make(source, { assets: ['значок'] }).assets.значок)
  const { upgraded, suggestedIds } = upgradePacks(source)
  const id = suggestedIds[0].id
  upgraded.campaign.generators[0].name = 'Другой причал'
  assert.deepEqual(packSelection(buildProject(upgraded)).generators, [id])
  const pack = make(upgraded, { generators: [id] })
  assert.equal(pack.generators[0].name, 'Другой причал')
  assert.deepEqual(decodePack(encodePack(pack)), pack)
  assert.equal(source.campaign.generators[0].id, undefined)
  delete upgraded.campaign.generators[0].id
  assert.throws(() => make(upgraded, { generators: [id] }), /стабильный ID/)
})

test('Ошибки выбора и заголовка возвращают точный адрес и оставляют исходный проект целым', () => {
  const source = port()
  const original = structuredClone(source)
  for (const [invalid, code, path] of [
    [{}, 'INPUT', 'selection'],
    [{ maps: 'pier' }, 'SHAPE', 'selection.maps'],
    [{ assets: ['план', 'план'] }, 'DUPLICATE', 'selection.assets[1]'],
    [{ entities: ['toString'] }, 'MISSING_REF', 'selection.entities[0]'],
    [{ types: ['Курьер', 'Дорожник'] }, 'MISSING_REF', 'selection.types[1]'],
    [{ roles: ['участник'] }, 'KEY', 'selection.roles'],
  ]) assert.throws(() => make(source, invalid), { code, path })
  const opts = { id: 'ошибка', version: '1', selection: { assets: ['план'] } }
  assert.throws(() => makePack(source, { ...opts, conflictPolicy: 'fluid' }), { code: 'KEY' })
  assert.throws(() => makePack(source, { ...opts, conflict_policy: 'both' }), { code: 'POLICY' })
  assert.throws(() => makePack(source, { ...opts, priority: 2 ** 31 }), { code: 'PRIORITY' })
  assert.deepEqual(source, original)
})
