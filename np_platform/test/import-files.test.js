import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  blankProject, buildForParty, buildProject, decodeProject, decodeSave,
  encodeEntity, encodePack, encodeProject, upgradePacks,
} from '../packages/project/index.js'
import { sample } from '../packages/project/spec/sample.js'
import { example } from '../desktop/examples.js'
import { examplePacks } from '../tools/pack-examples.js'
import { emptyLayer, workshopBuild } from '../desktop/workshop-layer.js'
import { partyBytes, prepareParty, proposedParty } from '../desktop/party-state.js'
import {
  importCatalog, prepareImport, projectImport, readImport, removeBackground,
} from '../desktop/import-files.js'

const json = value => Buffer.from(JSON.stringify(value))
const picture = file => readFile(new URL('../examples/art/' + file, import.meta.url))
const start = source => prepareParty({ source, basis: buildProject(source), seed: 357 }).home
const gm = home => ({ ...home, view: home.session.view('gm') })
const preview = (home, material, selection) => prepareImport(home.source, material, selection, gm(home))

// Exercise the real split between the author's source, session choices, the
// workshop layer, and the live world. Nothing here opens a server or a window.
function install(home, candidate, options) {
  const { source, build: stock, choices, workshop = home.workshop } = candidate
  const build = workshopBuild(stock, source, choices, workshop)
  const { session } = home.session.workshop(home.build, build, options)
  return proposedParty(home, { source, stock, build, workshop, basis: buildProject(source), choices, session })
}

function reopen(home) {
  const source = decodeProject(encodeProject(home.source))
  const basis = buildProject(source)
  return prepareParty({ source, basis, state: decodeSave(partyBytes(home), basis) }).home
}

function send(home, body) {
  const { sessionId, revision } = home.session.view('gm')
  const result = home.session.dispatch('gm', { ...body, revision, sessionId, requestId: revision + 1 })
  assert.equal(result.ok, true, result.message)
  return result.view
}

test('Ведущий отдаёт вторую трубу Льву, после открытия требуется подтверждение владельца', async () => {
  const source = await example('expedition')
  const home = start(source)
  const assign = { kind: 'assign', actor: 'lev', player: 'b' }
  send(home, { kind: 'assign', actor: 'ira', player: 'a' })
  send(home, assign)
  const material = readImport('труба.npent', encodeEntity(source, 'scope'))
  const [row] = importCatalog(source, material, gm(home)).items
  assert.equal(row.id, 'scope-2')
  assert.equal(row.ownerField, 'хозяин')
  assert.equal(row.owner, 'ira')
  assert.deepEqual(row.owners.map(o => o.id), ['ira', 'lev'])
  assert.throws(() => preview(home, material, { key: row.key, id: 'scope' }), { code: 'CONFLICT' })
  assert.throws(() => preview(home, material, { key: row.key, owner: 'world' }), { code: 'MISSING_REF' })
  assert.throws(() => preview(home, material, { key: row.key, owner: 'lev', participant: true }), { code: 'INPUT' })
  const next = install(home, preview(home, material, { key: row.key, owner: 'lev' }))
  assert.ok(home.session.view('a').entities.scope)
  assert.ok(!home.session.view('gm').entities[row.id])
  assert.ok(!next.session.view('a').entities[row.id])
  assert.equal(next.session.view('b').entities[row.id].label, row.label)
  const restored = reopen(next)
  assert.ok(!restored.session.view('b').entities[row.id])
  send(restored, assign)
  assert.ok(restored.session.view('b').entities[row.id])
  assert.equal(restored.session.view('gm').entities[row.id].fields.хозяин, 'lev')
})

test('Первый участник без карты, обязательная связь с ним, замена портрета и возврат подсказок', async () => {
  const origin = sample()
  const home = start(blankProject(origin))
  const hero = readImport('вика.npent', encodeEntity(origin, 'вика'))
  const parcel = readImport('письмо.npent', encodeEntity(origin, 'письмо.1'))
  const first = preview(home, hero, { key: 'entity:вика', participant: true })
  assert.equal(first.id, 'empty_0')
  const delivery = install(home, first)
  assert.equal(delivery.build.ui.actions.Идти.input, undefined)
  assert.equal(delivery.source.campaign.ui.actions.Идти.input.kind, 'cell')
  const [row] = importCatalog(delivery.source, parcel, gm(delivery)).items
  assert.equal(row.links[0].id, 'вика')
  assert.deepEqual(row.links[0].options, [{ id: first.id, label: 'Вика' }])
  const second = preview(delivery, parcel, { key: row.key, links: { вика: first.id } })
  const withMail = install(delivery, second)
  const png = readImport('новый.png', await picture('ira.png'))
  const portrait = preview(withMail, png, { key: 'image:новый', portrait: first.id })
  const loaded = reopen(install(withMail, portrait))
  assert.equal(loaded.workshop.objects[0].ui.portrait, 'новый')
  assert.deepEqual(loaded.source.campaign.entities, {})
  assert.equal(loaded.session.view('gm').entities[second.id].fields.owner, first.id)
  assert.equal(loaded.session.view('gm').map, null)
  const board = readImport('пол.json', json([[1, 0], [1, 2]]))
  const withBoard = reopen(install(loaded, preview(loaded, board, { key: 'map:map' })))
  assert.equal(withBoard.build.ui.actions.Идти.input.kind, 'cell')
  assert.deepEqual(withBoard.session.view('gm').map.tiles, [[1, 0], [1, 2]])
  assert.equal(delivery.workshop.objects.length, 1)
  assert.equal(home.source.assets.новый, undefined)
})

test('Образец из архива сохраняет скрытие и свою картинку при занятом имени ресурса', async () => {
  const donor = sample()
  donor.campaign.scene.hidden.push('вика')
  Object.assign(donor.campaign.ui.entities.вика, { team: 'Запад', inventoryVisibility: 'owner' })
  const archive = blankProject(donor)
  const file = readImport('почта.npprj', encodeProject(archive))
  const target = sample()
  target.assets.аватар = { name: 'новый.png', mime: 'image/png', data: (await picture('lev.png')).toString('base64') }
  const home = start(target)
  const before = structuredClone(target)
  const catalog = importCatalog(target, file, gm(home))
  assert.deepEqual(catalog.items, importCatalog(target, projectImport('project.json', archive), gm(home)).items)
  assert.ok(!JSON.stringify(catalog).includes(donor.assets.аватар.data))
  assert.ok(!JSON.stringify(catalog).includes('Секрет'))
  const row = catalog.items.find(e => e.key === 'template:вика')
  assert.equal(row.hidden, true)
  assert.equal(row.canPlace, true)
  assert.throws(() => preview(home, file, { key: row.key, position: { x: 1, y: 0 } }), { code: 'MAP' })
  const placed = preview(home, file, { key: row.key, position: { x: 1, y: 1 } })
  const actor = placed.build.ui.entities[placed.id]
  assert.deepEqual(actor, { ...donor.campaign.ui.entities.вика, portrait: 'аватар-2' })
  assert.deepEqual(placed.build.assets[actor.portrait], donor.assets.аватар)
  assert.deepEqual(placed.build.assets.аватар, before.assets.аватар)
  const loaded = reopen(install(home, placed))
  assert.deepEqual(loaded.session.view('gm').entities[placed.id].position, { x: 1, y: 1 })
  assert.equal(loaded.session.view('player').entities[placed.id], undefined)
  const saved = preview(home, file, { key: row.key, template: true })
  assert.equal(saved.build.templates.at(-1).hidden, true)
  assert.ok(!saved.build.script.entities[saved.id])
  assert.deepEqual(target, before)
})

test('Живой штрих и импорт с одним кодом описывают разные покрытия даже в восстановленной партии', () => {
  const home = start(blankProject(undefined, { width: 3, height: 2 }))
  const before = send(home, { kind: 'paint', cells: [{ x: 1, y: 1 }], material: 'g' })
  const terrain = [[2, 1, 1], [1, 1, 1]]
  const file = readImport('пещера.json', json({
    terrain, landscape: { legend: { g: { label: 'Пещера', kind: 'rock' } }, rows: ['ggg', 'ggg'] },
  }))
  const { key } = importCatalog(home.source, file, gm(home)).items[0]
  assert.throws(() => preview(home, file, { key }), { code: 'CONFLICT', path: 'selection.replace' })
  const patch = preview(home, file, { key, replace: true })
  const placed = install(home, patch, { replaceMap: true })
  const loaded = reopen(placed)
  const { map, revision } = loaded.session.view('gm')
  assert.equal(revision, before.revision)
  assert.deepEqual(map.tiles, terrain)
  assert.deepEqual(map, placed.session.view('gm').map)
  assert.equal(map.landscape.rows[1][1], 'g')
  assert.deepEqual(map.landscape.legend.g, before.map.landscape.legend.g)
  const newCode = map.landscape.rows[0][0]
  assert.equal(map.landscape.legend[newCode].kind, 'rock')
  assert.equal(patch.build.scene.map.landscape.rows[1][1], newCode)
  assert.deepEqual(home.session.view('gm').map, before.map)
})

test('Обе карты «Ворот прилива» с фонами доступны по отдельности. Фон меняется только на активной', async () => {
  const donor = await example('tidegate')
  const archive = readImport('ворота.npprj', encodeProject(donor))
  const blank = blankProject()
  const catalog = importCatalog(blank, archive)
  const boards = catalog.items.filter(e => e.kind === 'map')
  assert.deepEqual(boards.map(b => [b.id, b.grid, b.width, b.height]), [
    ['river', 'square', 32, 18], ['court', 'hex', 15, 10],
  ])
  assert.match(boards[1].error, /сетку/)
  const first = prepareImport(blank, archive, { key: boards[0].key })
  assert.deepEqual(first.build.scene.map.pieces, [])
  assert.equal(first.build.scene.atlas, undefined)
  assert.deepEqual(first.build.assets.riverArt, donor.assets.riverArt)
  assert.deepEqual(Object.keys(first.build.assets), ['riverArt'])

  const room = blankProject(undefined, { width: 2, height: 3 })
  room.rules.grid = 'both'
  const home = start(room)
  const hex = preview(home, archive, { key: boards[1].key, replace: true })
  const moved = reopen(install(home, hex, { replaceMap: true }))
  assert.equal(moved.session.view('gm').map.grid, 'hex')
  assert.equal(moved.session.view('gm').map.tiles.length, 10)
  assert.deepEqual(moved.build.assets.courtArt, donor.assets.courtArt)

  const atlas = start(donor)
  const { id, field } = donor.campaign.scene.atlas
  send(atlas, { kind: 'set', actor: id, field, value: 'court' })
  const file = readImport('двор.png', await picture('barfight.png'))
  const change = preview(atlas, file, { key: 'image:двор', background: true })
  const edited = install(atlas, change)
  assert.equal(edited.session.view('gm').map.background, change.id)
  assert.equal(edited.build.scene.map.background, 'riverArt')
  const cleared = reopen(install(edited, removeBackground(edited.source, gm(edited))))
  assert.equal(cleared.session.view('gm').map.board.id, 'court')
  assert.equal(cleared.session.view('gm').map.background, undefined)
  assert.deepEqual(cleared.build.scene.map, atlas.build.scene.map)
  assert.ok(cleared.build.assets[change.id])
  assert.equal(donor.campaign.scene.atlas.boards.court.map.background, 'courtArt')
})

test('При добавлении JPEG на первую карту Мастерской живые фигуры остаются в своём слое', async () => {
  const donor = sample()
  const source = blankProject(donor)
  const initial = start(source)
  const workshop = { ...emptyLayer(), map: { grid: 'square', width: 4, height: 3 } }
  const created = install(initial, { source, build: initial.build, workshop })
  const hero = readImport('курьер.npent', encodeEntity(donor, 'вика'))
  const position = { x: 1, y: 2 }
  const placed = preview(created, hero, { key: 'entity:вика', participant: true, position })
  const home = install(created, placed)
  const jpeg = readImport('план.JPEG', await picture('tidegate-court.jpg'))
  const plan = preview(home, jpeg, { key: 'image:план', background: true })
  assert.equal(plan.workshop.map, undefined)
  assert.deepEqual(plan.workshop.objects, home.workshop.objects)
  assert.deepEqual(plan.build.scene.map.pieces, [])
  assert.equal(home.workshop.map.width, 4)
  assert.equal(source.campaign.scene.map, null)
  const restored = reopen(install(home, plan))
  assert.deepEqual(restored.build.scene.map.pieces, [placed.id])
  assert.equal(restored.session.view('gm').map.background, 'план')
  assert.deepEqual(restored.session.view('gm').entities[placed.id].position, position)
})

test('Предпросмотр фона учитывает ручное закрытие клетки и отмену на пустом столе', async () => {
  const home = start(blankProject(undefined, { width: 5, height: 4 }))
  const file = readImport('план.png', await picture('lighthouse.png'))
  const selection = { key: 'image:план', background: true }
  const plan = () => preview(home, file, selection)
  const shared = 'Новый фон виден всем за столом.'
  assert.ok(plan().lines.includes(shared))
  send(home, { kind: 'paint', cells: [{ x: 1, y: 1 }], visibility: 'hide' })
  assert.equal(gm(home).view.worldTools.backgroundRestricted, true)
  const closed = plan()
  assert.ok(closed.lines.includes('Новый фон виден только ведущему.'))
  assert.ok(!closed.lines.includes(shared))
  assert.equal(install(home, closed).session.view('guest').map.background, undefined)
  send(home, { kind: 'undoBrush' })
  assert.ok(plan().lines.includes(shared))
  assert.equal(install(home, plan()).session.view('guest').map.background, 'план')
})

test('Связанный настил доступен как отдельная матрица. На исходной карте с туманом можно менять только фон', async () => {
  const source = sample()
  source.campaign.scene.hidden = [] // Let the player see the grid itself.
  source.campaign.scene.map.fog = { radius: 2, memory: true }
  const home = start(source)
  const file = projectImport('project.json', source)
  const cards = importCatalog(source, file, gm(home)).items
  assert.ok(!cards.some(row => row.key === 'entity:порт:почта'))
  const board = cards.find(row => row.kind === 'map')
  assert.match(board.error, /связан/)
  assert.throws(() => preview(home, file, { key: board.key, replace: true }), { code: 'MAP' })
  const copied = prepareImport(blankProject(), file, { key: board.key })
  assert.deepEqual(copied.build.scene.map.terrain, source.rules.entities['порт:почта'].fields.пол)
  assert.deepEqual(copied.build.scene.map.fog, source.campaign.scene.map.fog)
  assert.deepEqual(copied.build.script.entities, {})
  const png = readImport('пристань.png', await picture('lighthouse.png'))
  const change = preview(home, png, { key: 'image:пристань', background: true })
  assert.equal(gm(home).view.worldTools.backgroundRestricted, true)
  assert.ok(change.lines.includes('Новый фон виден только ведущему.'))
  const installed = install(home, change)
  send(installed, { kind: 'assign', actor: 'вика', player: 'a' })
  assert.equal(installed.session.view('gm').map.background, 'пристань')
  const visible = installed.session.view('a').map
  assert.ok(visible.fog.rows.length)
  assert.equal(visible.background, undefined)
  assert.deepEqual(installed.build.scene.map.terrain, home.build.scene.map.terrain)
})

test('Перенос связей сохраняет текст, заменяет ссылки на себя и учитывает наследование', () => {
  const donor = sample()
  donor.rules.types.Курьер.relations = { смена: 'Курьер?', связные: 'List<Работник>' }
  donor.campaign.entities.вика.relations = { смена: 'вика', связные: ['ник', 'вика'] }
  donor.campaign.entities.вика.fields = { заметка: 'вика' }
  const file = readImport('курьер.npent', encodeEntity(donor, 'вика'))
  const row = importCatalog(donor, file).items[0]
  assert.deepEqual(row.links.map(link => link.id), ['ник'])
  assert.deepEqual(row.links[0].options.map(o => o.id), ['ник', 'вика'])
  assert.throws(() => prepareImport(donor, file, { key: row.key, links: { ник: 'письмо.1' } }),
    { code: 'MISSING_REF', path: 'selection.links.ник' })
  const inserted = prepareImport(donor, file, { key: row.key, id: 'сменщик', links: { ник: 'вика' } })
  const copy = inserted.build.script.entities.сменщик
  assert.deepEqual(copy.relations, { смена: 'сменщик', связные: ['вика', 'сменщик'] })
  assert.equal(copy.fields.заметка, 'вика')
  assert.deepEqual(donor.campaign.entities.вика.relations.связные, ['ник', 'вика'])
  const empty = blankProject()
  assert.ok(importCatalog(empty, file).items[0].error)
  assert.throws(() => prepareImport(empty, file, { key: row.key }), { code: 'MISSING_REF' })
})

test('Один пакет можно подключить к копии старой кампании и к партии с собственным порядком', async () => {
  const { source, packs: [lens, meter, gauge] } = await examplePacks()
  const file = readImport('линза.nppack', encodePack(lens))
  const key = 'pack:' + lens.id
  const legacy = { ...source, packs: [] }
  delete legacy.pack_format
  const home = start(legacy)
  const item = importCatalog(legacy, file, gm(home)).items[0]
  assert.match(item.warning, /копия/)
  assert.match(item.warning, /общие правила/)
  const candidate = preview(home, file, { key })
  assert.equal(candidate.source.pack_format, 2)
  assert.deepEqual(candidate.source.packs, [lens])
  assert.equal(reopen(install(home, candidate)).build.id, candidate.build.id)
  assert.equal(legacy.pack_format, undefined)
  assert.deepEqual(legacy.packs, [])
  assert.throws(() => prepareImport(candidate.source, file, { key }), { code: 'DUPLICATE' })

  const current = { ...source, packs: [meter, gauge] }
  const choices = { order: [gauge.id, meter.id], settings: { [meter.id]: { priority: -3 } } }
  const stock = buildForParty(current, choices)
  const added = prepareImport(current, file, { key }, { stock, choices })
  assert.deepEqual(added.choices.order, [...choices.order, lens.id])
  assert.deepEqual(added.choices.settings, choices.settings)
  assert.deepEqual(choices.order, [gauge.id, meter.id])
  assert.equal(added.build.id, buildForParty(added.source, added.choices).id)
  assert.ok(added.lines.some(line => line.includes('Пересечений пакетов')))
  assert.deepEqual(current.packs, [meter, gauge])
  const restored = reopen(install(start(current), added))
  assert.deepEqual(restored.choices, added.choices)
  assert.equal(restored.build.id, added.build.id)
  const wrong = await example('lighthouse')
  const before = structuredClone(wrong)
  assert.throws(() => prepareImport(wrong, file, { key }), { code: 'TYPE' })
  assert.deepEqual(wrong, before)
})

test('Из .nppack можно взять только готовую карточку, настил или картинку без переноса правил', () => {
  const doc = sample()
  const pack = {
    format: 2, id: 'почта', version: '1.0.0', assets: doc.assets,
    entities: { стажёр: { type: 'Курьер' }, ник: { fields: { опыт: 9 } } },
    ui: { entities: { стажёр: { portrait: 'аватар', visibility: 'owner' } } },
    maps: { двор: { label: 'Двор', map: { x: 'x', y: 'y', terrain: [[1, 0], [1, 2]], pieces: [], background: 'аватар' } } },
  }
  const addon = readImport('почта.nppack', encodePack(pack))
  const items = importCatalog(doc, addon).items
  assert.deepEqual(items.map(row => row.key), ['pack:почта', 'entity:стажёр', 'catalog:двор', 'image:аватар'])
  const selected = prepareImport(doc, addon, { key: 'entity:стажёр' })
  assert.equal(selected.build.ui.entities[selected.id].visibility, 'owner')
  assert.equal(selected.build.ui.entities[selected.id].portrait, 'аватар')
  assert.deepEqual(selected.source.packs, doc.packs)
  const board = prepareImport(blankProject(), addon, { key: 'catalog:двор' })
  assert.deepEqual(board.build.scene.map.terrain, pack.maps.двор.map.terrain)
  assert.equal(board.build.scene.map.background, 'аватар')
  assert.deepEqual(board.source.packs, [])
  const portrait = prepareImport(doc, addon, { key: 'image:аватар', portrait: 'ник' })
  assert.equal(portrait.build.ui.entities.ник.portrait, 'аватар')
})

test('Редактирование активной карты из каталога сохраняет исходный пакет и чужие связи', () => {
  const { upgraded } = upgradePacks(blankProject())
  const map = { x: 'x', y: 'y', pieces: [], terrain: [[1, 1], [1, 1]] }
  upgraded.packs = [{ format: 2, id: 'местность', version: '1.0.0', maps: { порт: { label: 'Порт', map } } }]
  upgraded.campaign.map_bindings = { start: 'порт' }
  const home = start(upgraded)
  const file = readImport('пирс.json', json({ map: { terrain: [[1, 1], [1, 2]] }, id: 'пирс', label: 'Пирс' }))
  const change = preview(home, file, { key: 'map:пирс', replace: true })
  assert.deepEqual(change.source.campaign.map_bindings, {})
  assert.deepEqual(change.source.packs, upgraded.packs)
  assert.deepEqual(upgraded.campaign.map_bindings, { start: 'порт' })
  const next = reopen(install(home, change, { replaceMap: true }))
  assert.equal(next.session.view('gm').map.tiles[1][1], 2)
  assert.equal(next.build.maps.порт.map.terrain[1][1], 1)
})

test('Повреждённые файлы, устаревшие ключи и попытка гостя не меняют стол', async () => {
  const source = blankProject(undefined, { width: 3, height: 2 })
  const home = start(source)
  const before = structuredClone(source)
  const png = await picture('ira.png')
  assert.throws(() => readImport('../ира.png', png), { code: 'PATH' })
  assert.throws(() => readImport('ира.jpg', png), { code: 'ASSET_DATA' })
  assert.throws(() => readImport('ира.png', png.subarray(0, 100)), { code: 'ASSET_DATA' })
  assert.throws(() => readImport('текст.svg', png), { code: 'FORMAT' })
  assert.throws(() => readImport('план.json', json([[1], [1, 2]])), { code: 'MAP' })
  assert.throws(() => readImport('план.json', json({ terrain: { id: 'парк', field: 'пол' } })), { code: 'MAP' })
  assert.throws(() => readImport('план.json', json({ terrain: [[1]], background: 'нет' })), { code: 'MISSING_REF' })
  assert.throws(() => readImport('проект.npprj', encodeProject(source).subarray(0, 50)))
  const image = readImport('знак.webp', Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'))
  const selection = { key: 'image:знак', background: true }
  assert.throws(() => prepareImport(source, structuredClone(image), selection), { code: 'MISSING_REF' })
  assert.throws(() => preview(home, image, { key: 'image:фото' }), { code: 'MISSING_REF' })
  assert.throws(() => preview(home, image, { ...selection, portrait: 'герой' }), { code: 'INPUT' })
  const guest = { view: home.session.view('a') }
  assert.throws(() => importCatalog(source, image, guest), { code: 'FORBIDDEN' })
  assert.throws(() => prepareImport(source, image, selection, guest), { code: 'FORBIDDEN' })
  assert.throws(() => removeBackground(source, guest), { code: 'FORBIDDEN' })
  const selected = preview(home, image, selection)
  assert.equal(selected.source.assets.знак.mime, 'image/webp')
  assert.throws(() => prepareImport(selected.source, image, selection), { code: 'NO_CHANGE' })
  assert.deepEqual(source, before)
})

test('Явный импорт первой карты в бою оставляет текущий ход и прежних героев вне доски', () => {
  const source = sample()
  delete source.campaign.scene.map
  delete source.campaign.ui.actions.Идти.input
  const home = start(source)
  send(home, { kind: 'endTurn', actor: 'вика' })
  const before = gm(home).view
  assert.equal(before.turns.current, 'ник')
  const map = readImport('план.json', json([[1, 0], [1, 2]]))
  const row = importCatalog(source, map, gm(home)).items[0]
  assert.equal(row.error, undefined)
  const patch = preview(home, map, { key: row.key })
  const next = reopen(install(home, patch, { replaceMap: true }))
  const after = gm(next).view
  assert.deepEqual(after.turns, before.turns)
  assert.equal(after.revision, before.revision)
  assert.equal(after.entities.ник.position, undefined)
  assert.deepEqual(after.map.tiles, [[1, 0], [1, 2]])
})

test('После импорта и восстановления игрок помнит прежнюю дорогу до повторной разведки', () => {
  const source = sample()
  source.campaign.scene.mode = 'free'
  source.campaign.scene.map = {
    x: 'x', y: 'y', pieces: ['вика'], terrain: [[1, 2, 1, 1, 1]], fog: { radius: 1, memory: true },
    landscape: { legend: { r: { kind: 'road', label: 'Дорога' } }, rows: ['rrrrr'] },
  }
  const home = start(source)
  const assign = { kind: 'assign', actor: 'вика', player: 'a' }
  send(home, assign)
  send(home, { kind: 'place', actor: 'вика', x: 4, y: 0 })
  const file = readImport('пляж.json', json({
    terrain: [[5, 5, 5, 5, 5]], landscape: { legend: { r: { kind: 'sand', label: 'Песок' } }, rows: ['rrrrr'] },
  }))
  const patch = preview(home, file, { key: 'map:map', replace: true })
  const active = install(home, patch, { replaceMap: true })
  const playerMap = active.session.view('a').map
  assert.deepEqual(playerMap.tiles, [[1, 2, null, 5, 5]])
  assert.equal(playerMap.landscape.rows[0][0], 'r')
  assert.equal(playerMap.landscape.legend.r.kind, 'road')
  const loaded = reopen(active)
  send(loaded, assign)
  assert.deepEqual(loaded.session.view('a').map, playerMap)
  send(loaded, { kind: 'place', actor: 'вика', x: 0, y: 0 })
  const { tiles, landscape } = loaded.session.view('a').map
  assert.deepEqual(tiles, [[5, 5, null, 5, 5]])
  assert.equal(landscape.legend[landscape.rows[0][0]].kind, 'sand')
})

test('Библиотечная вещь может ожидать владельца. Поле владельца нельзя подменить при размещении', () => {
  const donor = sample()
  donor.campaign.templates = [{
    id: 'личное', label: 'Заказное письмо', entity: { type: 'Письмо' }, ui: { ownerField: 'owner' },
  }]
  const source = sample()
  const file = projectImport('project.json', donor)
  const row = importCatalog(source, file).items.find(entry => entry.key === 'template:личное')
  assert.deepEqual(row.links[0].fields, ['owner'])
  assert.deepEqual(row.owners.map(o => o.id), ['ник', 'вика'])
  assert.throws(() => prepareImport(source, file, { key: row.key }), { code: 'MISSING_REF' })
  assert.throws(() => prepareImport(source, file, { key: row.key, ownerField: 'получатель', owner: 'вика' }),
    { code: 'INPUT', path: 'selection.ownerField' })
  const template = prepareImport(source, file, { key: row.key, template: true })
  assert.equal(template.build.templates[0].ui.ownerField, 'owner')
  assert.ok(!template.build.script.entities[template.id])
  const placed = prepareImport(source, file, { key: row.key, owner: 'вика' })
  assert.equal(placed.build.script.entities[placed.id].relations.owner, 'вика')
  assert.equal(placed.build.ui.entities[placed.id].ownerField, 'owner')
})

test('Одна неполная карта пакета не мешает взять другую и не передаёт ошибочную разметку', () => {
  const source = blankProject()
  const file = readImport('карты.nppack', encodePack({
    format: 2, id: 'локации', version: '1.0.0',
    maps: {
      двор: { map: { terrain: [[1]], landscape: { legend: { g: { kind: 'grass', label: 'Трава' } } } } },
      сад: { map: { terrain: [[1, 2]] } },
    },
  }))
  const [pack, partial, valid] = importCatalog(source, file).items
  assert.equal(pack.kind, 'pack')
  assert.match(partial.error, /landscape.rows/)
  assert.throws(() => prepareImport(source, file, { key: partial.key }), { code: 'MAP' })
  assert.equal(valid.error, undefined)
  assert.deepEqual(prepareImport(source, file, { key: valid.key }).build.scene.map.terrain, [[1, 2]])
})
