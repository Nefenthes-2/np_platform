import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compileProject } from '../../../script.js'
import {
  buildProject, fromScript, encodeEntity, decodeEntity, exportEntity, readEntity,
  importEntity, exportProject, importProject,
} from '../index.js'
import { envelope } from '../src/json.js'
import { folder, sample } from './sample.js'

function courier() {
  const source = sample()
  const { rules, campaign } = source
  rules.enums = { Звание: ['Стажёр', 'Мастер'] }
  rules.structs = { Запись: { место: 'String', вес: 'Number?' } }
  Object.assign(rules.types.Курьер, {
    fields: {
      звание: { type: 'Звание', default: 'Стажёр' }, заметки: { type: 'List<Запись>' },
      отделы: { type: 'Map<String,List<String>>' }, награда: { calc: 'self.опыт * 10', constant: true },
    },
    relations: { руководитель: 'Работник?', смена: 'List<Работник>', друзья: 'Set<Работник>', заместитель: 'Курьер?' },
  })
  rules.types.Курьер.actions.Отметка = { do: ['self.опыт += 3'] }
  // Это предыдущая версия из пакета. Вика заменена автором кампании.
  source.packs[0].entities.вика = { type: 'Курьер', fields: { опыт: 1, заметка: 'Архив' } }
  Object.assign(campaign.entities.вика, {
    fields: {
      опыт: 8, заметка: 'вика', звание: 'Мастер', заметки: [{ место: 'ник', вес: 2 }],
      отделы: { вика: ['ник', 'вика'] },
    },
    relations: {
      руководитель: 'ник', смена: ['вика', 'ник', 'ник'], друзья: ['ник'], заместитель: null,
    },
    statuses: { Усталость: { remaining: 1 } }, constants: { награда: 90 },
  })
  campaign.scene.practice = ['вика']
  campaign.ui.entities['письмо.1'] = { ownerField: 'owner' }
  source.assets.обложка = { ...source.assets.аватар, name: 'Порт.gif' }
  source.cover = 'обложка'
  return source
}

function destination() {
  const { types, enums, structs } = courier().rules
  types.Начальник = { extends: 'Работник' }
  types.Курьер.actions.Отметка.do = ['self.опыт += 1']
  const result = fromScript({
    name: 'Восточная почта', types, enums, structs,
    entities: { 'старший.2': { type: 'Начальник' }, пост: { type: 'Район' } },
  })
  result.campaign.scene.participants = ['старший.2']
  delete result.campaign.entities
  delete result.campaign.ui
  delete result.assets
  return result
}

test('В библиотеку попадают значения из верхнего слоя, подпись, внешние ссылки и один портрет', async t => {
  const dir = await folder(t)
  const file = join(dir, 'Вика.npent')
  const source = courier()
  const original = structuredClone(source)
  await exportEntity(file, source, 'вика')
  const bytes = await readFile(file)
  assert.deepEqual(bytes, encodeEntity(source, 'вика'))
  const template = decodeEntity(new Uint8Array(bytes))
  assert.deepEqual(await readEntity(file), template)
  assert.deepEqual(source, original)
  assert.deepEqual(template, {
    id: 'вика', type: 'Курьер', label: 'Вика', portrait: { id: 'аватар', ...source.assets.аватар },
    fields: source.campaign.entities.вика.fields,
    fieldTypes: { опыт: 'Number', заметка: 'String', звание: 'Звание', заметки: 'List<Запись>', отделы: 'Map<String,List<String>>' },
    relations: source.campaign.entities.вика.relations,
    relationTypes: { руководитель: 'Работник?', смена: 'List<Работник>', друзья: 'Set<Работник>', заместитель: 'Курьер?' },
    links: [{ id: 'ник', type: 'Курьер', fields: ['руководитель', 'смена', 'друзья'] }],
  })
  assert.doesNotMatch(bytes.toString(), /Отметка|Усталость|награда|Секрет|Порт.gif|practice|порт:почта/)
  const letter = decodeEntity(encodeEntity(source, 'письмо.1'))
  assert.ok(!Object.hasOwn(letter, 'ownerField'))
  assert.ok(!Object.hasOwn(letter, 'portrait'))
  assert.deepEqual(letter.relations, { owner: 'вика' })
  await assert.rejects(exportEntity(file, source, 'порт:почта'), { code: 'MAP' })
  assert.deepEqual(await readFile(file), bytes)
})

test('У нового курьера меняются только ссылки. Заметки, ключи словаря и исходники остаются целы', async t => {
  const source = courier()
  const target = destination()
  const before = structuredClone(target)
  const template = decodeEntity(encodeEntity(source, 'вика'))
  const options = { id: 'ира.2', links: { ник: 'старший.2' }, fields: { опыт: 5, x: 7 } }
  const next = importEntity(target, template, options)
  assert.deepEqual(target, before)
  assert.deepEqual(next.campaign.entities['ира.2'], {
    type: 'Курьер',
    fields: { ...template.fields, опыт: 5, x: 7 },
    relations: {
      руководитель: 'старший.2', смена: ['ира.2', 'старший.2', 'старший.2'],
      друзья: ['старший.2'], заместитель: null,
    },
  })
  assert.deepEqual(next.campaign.ui.entities['ира.2'], { label: 'Вика', portrait: 'аватар' })
  assert.deepEqual(next.campaign.scene, target.campaign.scene)
  assert.deepEqual(next.rules, target.rules)
  assert.deepEqual(next.assets, { аватар: source.assets.аватар })
  const file = join(await folder(t), 'Маршрут.npprj')
  await exportProject(file, next)
  const world = compileProject(buildProject(await importProject(file)).script)
  assert.equal(world.get('ира.2', 'награда'), 50)
  world.run('ира.2', 'Отметка')
  assert.equal(world.get('ира.2', 'опыт'), 6)
  next.campaign.entities['ира.2'].fields.заметки[0].вес = 11
  assert.equal(template.fields.заметки[0].вес, 2)
  assert.equal(template.fields.заметка, 'вика')
  assert.deepEqual(template.fields.отделы, { вика: ['ник', 'вика'] })
})

test('Существующая совместимая цель остаётся по умолчанию. ID в правилах, пакете и кампании защищены', () => {
  const source = courier()
  const template = decodeEntity(encodeEntity(source, 'вика'))
  source.packs[0].entities.павел = { type: 'Курьер' }
  const next = importEntity(source, template, { id: '42' })
  assert.deepEqual(next.campaign.entities['42'].relations.смена, ['42', 'ник', 'ник'])
  assert.deepEqual(next.campaign.scene, source.campaign.scene)
  assert.deepEqual(next.assets, source.assets)
  for (const id of ['порт:почта', 'павел', 'вика']) {
    assert.throws(() => importEntity(source, template, { id }), { code: 'CONFLICT', path: 'options.id' })
  }
  // До записи JSON редактор мог сослаться на тот же словарь в двух слоях.
  const target = destination()
  target.campaign.entities = target.rules.entities
  const separate = importEntity(target, template, { id: 'помощник', links: { ник: 'старший.2' } })
  assert.ok(!Object.hasOwn(separate.rules.entities, 'помощник'))
  assert.ok(Object.hasOwn(separate.campaign.entities, 'помощник'))
})

test('Чужая картинка с таким же ключом сохраняется, один и тот же портрет подключается повторно', () => {
  const target = destination()
  const template = decodeEntity(encodeEntity(courier(), 'вика'))
  const other = structuredClone(sample().assets.аватар)
  const palette = Buffer.from(other.data, 'base64')
  palette[13] = 100
  other.data = palette.toString('base64')
  target.assets = { аватар: other }
  const options = { id: 'анна', links: { ник: 'старший.2' } }
  const first = importEntity(target, template, options)
  const portrait = first.campaign.ui.entities.анна.portrait
  assert.notEqual(portrait, 'аватар')
  assert.deepEqual(first.assets.аватар, other)
  assert.equal(first.assets[portrait].data, template.portrait.data)
  const second = importEntity(first, template, { ...options, id: 'юля' })
  assert.equal(second.campaign.ui.entities.юля.portrait, portrait)
  assert.deepEqual(second.assets, first.assets)
})

test('Ошибки при сопоставлении и замене полей не оставляют частично добавленного героя', () => {
  const template = decodeEntity(encodeEntity(courier(), 'вика'))
  const target = destination()
  const before = structuredClone(target)
  const links = { ник: 'старший.2' }
  for (const [options, code, path] of [
    [{}, 'MISSING_REF', 'options.links.ник'],
    [{ links: { ник: 'пост' } }, 'REF_TYPE', 'options.links.ник'],
    [{ links: { ...links, вика: 'пост' } }, 'MISSING_REF', 'options.links.вика'],
    [{ links, fields: { руководитель: 'пост' } }, 'TYPE', 'options.fields.руководитель'],
    [{ links, fields: { награда: 90 } }, 'TYPE', 'options.fields.награда'],
    [{ links, fields: { звание: 'Командир' } }, 'ENUM', 'campaign.entities.ира.fields.звание'],
    [{ links, fields: { опыт: '5' } }, 'TYPE', 'campaign.entities.ира.fields.опыт'],
    [{ links, practice: ['ира'] }, 'KEY', 'options.practice'],
  ]) {
    assert.throws(() => importEntity(target, template, { id: 'ира', ...options }), { code, path })
    assert.deepEqual(target, before)
  }
  assert.throws(() => importEntity(fromScript({ types: {} }), template, { id: 'ира' }),
    { code: 'MISSING_REF', path: 'template.type' })
  target.rules.types.Курьер.relations.смена = 'Set<Работник>'
  assert.throws(() => importEntity(target, template, { id: 'ира', links }),
    { code: 'TYPE', path: 'template.relations.смена' })
})

test('Непроверенные команды, права, битые связи и подмену портрета нельзя внести через предпросмотр', () => {
  const source = courier()
  const file = encodeEntity(source, 'вика')
  const original = JSON.parse(file)
  const target = destination()
  for (const [change, path] of [
    [v => v.actions = { Уйти: {} }, 'actions'],
    [v => v.statuses = {}, 'statuses'],
    [v => v.ownerField = 'руководитель', 'ownerField'],
    [v => v.fields.опыт = 'roll(1)', 'fields.опыт'],
    [v => v.fieldTypes.ничего = 'Number', 'fieldTypes.ничего'],
    [v => v.relations.заместитель = {}, 'relations.заместитель'],
    [v => v.links = [], 'links'],
    [v => v.links[0].fields.pop(), 'links[0].fields'],
    [v => v.portrait.data = 'AAAA', 'portrait.data'],
    [v => v.portrait.name = '../чужая.png', 'portrait.name'],
  ]) {
    const value = structuredClone(original.value)
    change(value.template)
    const bytes = Buffer.from(JSON.stringify(envelope('np-entity', value)))
    assert.throws(() => decodeEntity(bytes), { path: 'template.' + path })
    assert.throws(() => importEntity(target, value.template, { id: 'ира' }), { path: 'template.' + path })
  }
  original.value.template.label = 'Изменено'
  assert.throws(() => decodeEntity(Buffer.from(JSON.stringify(original))), { code: 'DAMAGED' })
})

test('Библиотека сохраняет последнюю версию в .bak и защищает одноимённые документы другого проекта', async t => {
  const source = courier()
  const dir = await folder(t)
  const file = join(dir, 'Вика.npent')
  await exportEntity(file, source, 'вика')
  source.campaign.entities.вика.fields.опыт = 10
  await exportEntity(file, source, 'вика')
  assert.equal((await readEntity(file)).fields.опыт, 10)
  assert.equal((await readEntity(file + '.bak')).fields.опыт, 8)
  await assert.rejects(exportEntity(file, { ...source, id: 'другая-почта' }, 'вика'), { code: 'CONFLICT' })
  await assert.rejects(exportEntity(file, source, 'ник'), { code: 'CONFLICT' })
  const other = join(dir, 'чужой.npent')
  await writeFile(other, 'Список посылок')
  await assert.rejects(exportEntity(other, source, 'вика'), { code: 'JSON' })
  assert.equal(await readFile(other, 'utf8'), 'Список посылок')
  await writeFile(file + '.bak', 'Заметки мастера')
  source.campaign.entities.вика.fields.опыт = 11
  await assert.rejects(exportEntity(file, source, 'вика'), { code: 'JSON' })
  assert.equal((await readEntity(file)).fields.опыт, 10)
  assert.equal(await readFile(file + '.bak', 'utf8'), 'Заметки мастера')
  assert.deepEqual((await readdir(dir)).sort(), ['Вика.npent', 'Вика.npent.bak', 'чужой.npent'].sort())
})

test('Встроенные знаки действий и сущностей проверяются по списку и переносятся вместе с портретом', () => {
  const source = sample()
  const original = buildProject(source)
  assert.ok(!Object.hasOwn(original.ui.entities.вика, 'icon'))
  assert.ok(!Object.hasOwn(original.ui.actions.Идти, 'icon'))
  const { entities, actions } = source.campaign.ui
  for (const icon of [
    'route', 'aim', 'chest', 'star', 'compass', 'crown', 'book', 'chat', 'group', 'link',
    'eye', 'map', 'time', 'dice', 'plus', 'waves', 'sword', 'shield', 'bow', 'flask',
    'fire', 'flag', 'coin', 'bag', 'hammer', 'leaf', 'stairs',
  ]) {
    entities.вика.icon = icon
    actions.Идти.icon = icon
    const { ui } = buildProject(source)
    assert.equal(ui.entities.вика.icon, icon)
    assert.equal(ui.actions.Идти.icon, icon)
  }
  entities.вика.icon = 'compass'
  actions.Идти.icon = 'route'
  const template = decodeEntity(encodeEntity(source, 'вика'))
  assert.equal(template.icon, 'compass')
  const target = importEntity(sample(), template, { id: 'помощник' })
  assert.deepEqual(target.campaign.ui.entities.помощник, { label: 'Вика', icon: 'compass', portrait: 'аватар' })
  assert.ok(!Object.hasOwn(target.campaign.ui.actions.Идти, 'icon'))
  template.icon = 'icon.svg'
  assert.throws(() => importEntity(sample(), template, { id: 'помощник' }), { path: 'template.icon' })
  actions.Идти.icon = 'Route'
  assert.throws(() => buildProject(source), { path: 'campaign.ui.actions.Идти.icon' })
  delete actions.Идти.icon
  entities.вика.icon = null
  assert.throws(() => buildProject(source), { path: 'campaign.ui.entities.вика.icon' })
})
