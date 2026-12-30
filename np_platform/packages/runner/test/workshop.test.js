import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import en from '../locales/en.js'
import dictionary from '../locales/workshop.js'
import { readLanguage, setLanguage, t } from '../locale.js'
import { exchangeRequest } from '../src/exchange.js'
import {
  cellInside, checkedPayload, findRows, formulaEdit, groupLabels, mapEdit, nameEdit, objectEdit, parseField,
  workshopSeat, workshopVersion,
} from '../ui/workshop-model.js'

const map = { width: 7, height: 8, grid: 'hex', x: 'колонка', y: 'ряд' }
const target = { id: 'empty_0', label: 'Тайник', type: 'NPBlank', blank: true, capturable: true }
const options = [{ id: 'ira', label: 'Ира' }, { id: 'ira2', label: 'Ира' }]
const source = {
  id: 'catalog/pack@2026.#2', type: 'Страж', label: 'Ночной дозор', kind: 'pack', canPlace: true,
  fields: [
    { name: 'колонка', type: 'Number', required: true },
    { name: 'ряд', type: 'Number', required: true },
    { name: 'power', label: 'Сила', type: 'Number', required: true, value: 0 },
    { name: 'allied', type: 'Boolean', required: true, value: false },
    { name: 'owner', type: 'Человек?', relation: true, required: false, options },
    { name: 'other', type: 'String?', required: false, value: null },
    { name: 'data', type: 'Stats', value: { born: 2030 } },
  ],
}

test('Мастерская · локальный и удалённый ГМ получают разные места, роль игрока и выключенное расширение закрывают окно', () => {
  const gm = { connection: 'host', me: 'gm', gmId: 'gm', hostId: 'gm', connectionId: 'c1',
    view: { role: 'gm', sessionId: 's1', revision: 1 }, extras: { workshop: true } }
  const guest = { ...gm, connection: 'client', me: 'b', gmId: 'b' }
  assert.ok(workshopSeat(gm))
  assert.ok(workshopSeat(guest))
  assert.notEqual(workshopSeat(gm), workshopSeat(guest))
  assert.notEqual(workshopSeat(gm), workshopSeat({ ...gm, connectionId: 'c2' }))
  assert.equal(workshopSeat({ ...gm, view: { ...gm.view, role: 'player' } }), undefined)
  assert.equal(workshopSeat({ ...gm, extras: {} }), undefined)
  assert.equal(workshopSeat({ ...gm, view: null }), undefined)
  assert.equal(workshopSeat(null), undefined)
  assert.equal(workshopVersion(gm), workshopVersion({ ...gm, chat: ['1'] }))
  assert.notEqual(workshopVersion(gm), workshopVersion({ ...gm, view: { ...gm.view, revision: 2 } }))
  assert.notEqual(workshopVersion(gm), workshopVersion({ ...gm, extras: { workshop: { stamp: 'f' } } }))
})

test('Мастерская · пустой объект без типа и имени, собственные поля, одно преобразование с сохранением ID', () => {
  const blank = { label: ' ', custom: [] }
  assert.deepEqual(objectEdit({ map, source: null }, blank),
    { kind: 'create', source: null, hidden: false, participant: false })
  const custom = [
    { name: '  Порог ', type: 'Number', raw: '-1.25' }, { name: 'a', type: 'String', raw: ' 0 ' },
    { name: 'b', type: 'Boolean', raw: 'false' }, { name: 'c', type: 'String', raw: '' },
  ]
  const draft = { custom, label: '  Название ', hidden: true }
  assert.deepEqual(objectEdit({ source: null, target }, draft), {
    kind: 'convert', id: target.id, source: null, label: 'Название', hidden: true, participant: false,
    custom: [{ name: 'Порог', type: 'Number', value: -1.25 }, { name: 'a', type: 'String', value: ' 0 ' },
      { name: 'b', type: 'Boolean', value: false }, { name: 'c', type: 'String', value: '' }],
  })
  assert.throws(() => objectEdit({ target }, blank))
  assert.throws(() => objectEdit({ target: { ...target, blank: false } }, draft))
  assert.deepEqual(objectEdit({ map }, { ...draft, position: { x: 0, y: 1 } }).position, { x: 0, y: 1 })
  assert.throws(() => objectEdit({ map }, { ...draft, position: { x: -1, y: 1 } }))
  for (const extra of [{ ...custom[0], name: 'Порог' }, { name: 'x', type: 'Function' }, { ...custom[0], name: '' }])
    assert.throws(() => objectEdit({}, { ...draft, custom: [...custom, extra] }))
})

test('Мастерская · повторная правка отправляет весь новый набор, включая снятие последнего поля', () => {
  const custom = [{ name: 'Порог', type: 'Number', value: 0 }, { name: 'Видно', type: 'Boolean', value: false }]
  const blank = { ...target, custom: structuredClone(custom) }
  const convert = rows => objectEdit({ target: blank }, { label: blank.label, custom: rows })
  const rows = custom.map(({ name, type, value }) => ({ name, type, raw: String(value) }))
  const extra = { name: 'Запись', type: 'String', raw: '' }
  assert.deepEqual(convert([...rows, extra]).custom, [...custom, { name: 'Запись', type: 'String', value: '' }])
  assert.deepEqual(convert([{ ...rows[0], raw: '2' }]).custom, [{ ...custom[0], value: 2 }])
  assert.deepEqual(convert([]).custom, [])
  assert.deepEqual(blank.custom, custom)
  assert.throws(() => convert([rows[1], rows[1]]))
  assert.throws(() => objectEdit({ target: { ...target, custom: [] } }, { label: '', custom: [] }))
  const typed = objectEdit({ target: blank, source: { id: 'typed', fields: [] } },
    { label: blank.label, fields: new Map(), custom: rows })
  assert.equal(typed.id, blank.id)
  assert.ok(!Object.hasOwn(typed, 'custom'))
})

test('Мастерская · позиция вместо двух полей карты, нули, ложь, связи, структуры и посторонние поля', () => {
  const fields = new Map([['колонка', '6'], ['ряд', '0'], ['power', '0'], ['allied', 'false'],
    ['owner', 'ira2'], ['other', null], ['data', '{"born":2030}'], ['private', 'secret']])
  const position = { x: 0, y: 7 }
  const draft = { fields, position, label: '', participant: true, custom: [{ name: 'b' }] }
  const prepared = objectEdit({ target, source, map }, draft)
  assert.deepEqual(prepared, { kind: 'convert', id: 'empty_0', source: source.id, hidden: false, participant: true,
    fields: { power: 0, allied: false, owner: 'ira2', other: null, data: { born: 2030 } }, position })
  const outside = objectEdit({ source, map }, { ...draft, position: null })
  assert.equal(outside.kind, 'create')
  assert.deepEqual(outside.fields, { ...prepared.fields, колонка: 6, ряд: 0 })
  assert.ok(!('position' in outside))
  assert.throws(() => objectEdit({ source: { ...source, canPlace: false }, map }, draft))
  assert.throws(() => objectEdit({ source, map }, { ...draft, position: { x: 7, y: 0 } }))
  for (const kind of ['type', 'rules', 'campaign', 'pack', 'template', 'personal']) {
    const item = { ...source, kind, id: 'opaque.' + kind }
    assert.equal(objectEdit({ source: item, map }, draft).source, item.id)
  }
  assert.equal(fields.get('колонка'), '6')
  assert.equal(fields.get('private'), 'secret')
})

test('Мастерская · обязательная, пустая, повторная и множественная связь', () => {
  const ref = { ...source.fields[4], label: 'Владелец' }
  assert.equal(parseField(ref, ''), null)
  assert.equal(parseField(ref, 'ira2'), 'ira2')
  assert.throws(() => parseField({ ...ref, required: true }, ''))
  assert.throws(() => parseField(ref, 'gm'))
  assert.throws(() => parseField({ ...ref, options: [] }, 'ira'))
  assert.throws(() => parseField(ref, ['ira']))
  const team = { ...ref, type: 'Set<Человек>?' }
  assert.deepEqual(parseField(team, []), [])
  assert.equal(parseField(team, null), null)
  assert.deepEqual(parseField(team, ['ira2', 'ira']), ['ira2', 'ira'])
  assert.throws(() => parseField(team, ['ira', 'ira']))
  assert.throws(() => parseField(team, ['ira', 'unknown']))
  assert.deepEqual(parseField({ ...team, type: 'List<Человек>' }, ['ira', 'ira']), ['ira', 'ira'])
})

test('Мастерская · пустые строки, необязательные числа и ошибки JSON остаются различимы', () => {
  const field = { name: 'a', type: 'String?' }
  assert.equal(parseField(field, ''), '')
  assert.equal(parseField(field, null), null)
  assert.equal(parseField({ ...field, type: 'Number?' }, ''), null)
  assert.equal(parseField({ ...field, type: 'Number' }, ''), undefined)
  assert.equal(parseField({ ...field, type: 'Boolean?' }, ''), null)
  for (const bad of ['', ' ', 'Infinity', '1e500', 'NaN']) assert.throws(() => parseField(source.fields[2], bad))
  for (const bad of ['{', '{"a":1e9999}', '{"__proto__":{}}']) assert.throws(() => parseField(source.fields[6], bad))
  assert.deepEqual(parseField({ ...field, type: 'List<Number>' }, '[1,2]'), [1, 2])
  assert.deepEqual(parseField({ name: 'armor', type: 'Armor', required: true }, '{"level":2}'), { level: 2 })
  assert.equal(parseField({ name: 'armor', type: 'Armor?', value: null }, ''), null)
  assert.equal(parseField({ name: 'side', type: 'Team', options: [{ id: 'red' }] }, 'red'), 'red')
})

test('Мастерская · первая карта по правилам проекта и нулевые координаты', () => {
  assert.ok(cellInside(map, { x: 0, y: 0 }))
  assert.ok(cellInside(map, { x: 6, y: 7 }))
  for (const invalid of [{ x: 7, y: 2 }, { x: 1, y: 8 }, { x: 1.1, y: 4 }, { x: -1, y: 0 }, null])
    assert.equal(cellInside(map, invalid), false)
  for (const grid of ['square', 'hex']) for (const [width, height] of [[2, 2], [24, 16], [128, 96]])
    assert.deepEqual(mapEdit([grid], width, height, grid), { kind: 'map', width, height, grid })
  for (const [w, h] of [[1, 5], [2, 97], [129, 2], [3, 0], [4, 3.1], [NaN, 3]])
    assert.throws(() => mapEdit(['hex'], w, h, 'hex'))
  assert.throws(() => mapEdit(['hex'], 3, 3, 'square'))
})

test('Мастерская · группу предлагает только хост, одинаковые подписи образцов сохраняют порядок', () => {
  const labels = ['Факел', 'Мост', 'Факел', 'Применить <br>']
  const sources = labels.map(label => ({ label, kind: 'template' }))
  assert.equal(groupLabels({ sources, entities: [] }), undefined)
  for (const templateGroup of [null, false, {}, { labels: [] }, { labels: [1] }])
    assert.equal(groupLabels({ sources, templateGroup }), undefined)
  assert.deepEqual(groupLabels({ sources, templateGroup: { labels } }), labels)
  const answer = { group: { labels: ['Ира', 'Счёт боя', 'Лев'] } }
  assert.deepEqual(groupLabels({ sources }, answer), answer.group.labels)
  assert.deepEqual(groupLabels({ templateGroup: { labels } }, answer), answer.group.labels)
  assert.deepEqual(groupLabels({ templateGroup: { labels } }, { lines: [] }), labels)
})

test('Мастерская · имя, новый шаблон и поиск по нескольким словам без подмены подписей', () => {
  assert.deepEqual(nameEdit(target, 'capture', ' Дверь '), { kind: 'capture', id: target.id, label: 'Дверь' })
  assert.deepEqual(nameEdit(target, 'rename', 'Закрыть'), { kind: 'rename', id: target.id, label: 'Закрыть' })
  assert.throws(() => nameEdit(target, 'rename', target.label))
  assert.throws(() => nameEdit(target, 'capture', '  '))
  assert.throws(() => nameEdit({ ...target, capturable: false }, 'capture', 'Копия'))
  assert.throws(() => nameEdit(target, 'other', 'Копия'))
  assert.throws(() => nameEdit({ ...target, authored: false }, 'rename', 'Копия'))
  assert.equal(nameEdit({ ...target, authored: false }, 'capture', 'Копия').label, 'Копия')
  const rows = [{ search: 'клинок урон' }, { search: 'клинок дальность' }]
  assert.deepEqual(findRows(rows, ' УРОН  КлиНОК '), [rows[0]])
  assert.deepEqual(findRows(rows, '   '), rows)
})

test('Мастерская · формула передаётся по ID без исполнения, откат к исходной строке', () => {
  const formula = { id: 'token-1', expression: '2 + 3', original: '4' }
  assert.deepEqual(formulaEdit(formula, formula.original), { kind: 'formula', id: 'token-1', expression: '4' })
  assert.throws(() => formulaEdit(formula, '2 + 3'))
  assert.throws(() => formulaEdit(formula, '\n'))
  const raw = 'self.damage + \n    10'
  assert.equal(formulaEdit(formula, raw).expression, raw)
  assert.equal(formula.expression, '2 + 3')
})

test('Мастерская · полная команда на пределе транспорта в UTF-8 с кириллицей и экранированием', () => {
  const payload = { stamp: '🎲', edit: { kind: 'formula', id: 'f', expression: 'мир\n"\\' } }
  payload.edit.expression += 'x'.repeat(112 * 1024 - Buffer.byteLength(JSON.stringify(payload)))
  const send = () => exchangeRequest('workshop.preview', payload, 'same', 'same')
  assert.deepEqual(checkedPayload(payload), send().payload)
  payload.edit.expression += 'я'
  assert.throws(() => checkedPayload(payload))
  assert.throws(send)
})

test('Мастерская · все подписи есть в словаре, подстановка не меняет названия автора', async context => {
  const before = readLanguage()
  context.after(() => setLanguage(before))
  const slots = text => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [source, text] of Object.entries(dictionary)) {
    assert.equal(en[source], text, source)
    assert.deepEqual(slots(text), slots(source), source)
  }
  for (const file of ['workshop', 'workshop-model', 'workshop-catalog', 'workshop-forms']) {
    const code = await readFile(new URL('../ui/' + file + '.js', import.meta.url), 'utf8')
    for (const [, phrase] of code.matchAll(/'([^'\n]*[А-яЁё][^'\n]*)'/g))
      assert.ok(Object.hasOwn(en, phrase), file + ': ' + phrase)
  }
  const text = 'Закрыть $& {name}'
  for (const language of ['ru', 'en']) {
    setLanguage(language)
    assert.equal(nameEdit(target, 'capture', text).label, text)
    assert.ok(t('Поле «{name}» уже добавлено.', { name: text }).includes(text))
  }
})
