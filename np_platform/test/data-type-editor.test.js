import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../desktop/inspect.js'
import { compileProject, describeProject } from '../script.js'
import { buildProject, decodeProject, encodeProject, fromScript } from '../packages/project/index.js'
import { Draft, newProject } from '../packages/maker/model.js'
import { commitDataType, dataTypeRows } from '../packages/maker/data-type-model.js'
import { fieldChoices } from '../packages/maker/scope-fields.js'

function editor(source = newProject()) {
  const draft = new Draft(source)
  const ctx = {
    get source() { return draft.value },
    get inspection() { return inspect(draft.value) },
    api: { inspect }, edit: (label, run) => draft.edit(label, run),
  }
  return { draft, ctx, save: change => commitDataType(ctx, change) }
}

const options = (name, ...values) => ({ kind: 'enums', name, rows: values.map(name => ({ name })) })
const structure = (name, fields) => ({ kind: 'structs', name, rows: dataTypeRows('structs', fields) })

function post() {
  return fromScript({
    name: 'Сторожевой пост',
    enums: { Период: ['День', 'Ночь'] },
    structs: {
      Метка: { id: 'Number' },
      Пост: { имя: 'String', период: 'Период', метка: 'Метка?', архив: ' Map < String , List<Number> > ? ', сосед: 'Пост?' },
    },
    types: {
      Участник: {
        abstract: true,
        fields: {
          пост: { type: 'Пост', default: { имя: 'Восток', период: 'День' } },
          светло: { type: 'Boolean', calc: 'self.пост.период == Период.День' },
          номер: { calc: 'self.пост.метка == null ? 0 : self.пост.метка.id' },
        },
      },
      Сторож: {
        extends: 'Участник',
        actions: { Перейти: { params: { пост: 'Пост' }, do: ['self.пост = пост'] } },
      },
    },
    entities: { ира: { type: 'Сторож' } },
  })
}

test('Общие правила · создание, переименование на том же месте, удаление и отмена', async () => {
  const { draft, save } = editor()
  await save(options('Погода', 'Солнце', 'Туман'))
  await save(options('Край', 'Лес', 'Поле'))
  await save({ ...options('Видимость', 'Туман', 'Ясно'), before: 'Погода' })
  await save(structure('Сводка', { вид: 'Видимость', край: 'Край?', записки: 'List<String>' }))
  const source = draft.value
  assert.deepEqual(Object.keys(source.rules.enums), ['Видимость', 'Край'])
  assert.deepEqual(source.rules.enums.Видимость, ['Туман', 'Ясно'])
  assert.deepEqual(inspect(source).errors, [])
  await save({ kind: 'structs', before: 'Сводка', remove: true })
  assert.equal(draft.value.rules.structs.Сводка, undefined)
  draft.travel()
  assert.equal(draft.value, source)
  draft.travel(true)
  await save({ kind: 'enums', before: 'Край', remove: true })
  assert.deepEqual(Object.keys(draft.value.rules.enums), ['Видимость'])
})

test('Унаследованная структура · порядок, исходный тип, формулы и смена поста после экспорта', async () => {
  const { draft, save } = editor(post())
  const initial = draft.value
  const edit = { ...structure('Пост', initial.rules.structs.Пост), before: 'Пост' }
  await save(edit)
  assert.equal(draft.value, initial)
  assert.equal(draft.dirty, false)
  edit.rows.unshift(edit.rows.pop())
  await save(edit)
  assert.equal(draft.past.length, 1)
  const source = decodeProject(encodeProject(draft.value), 'пост.npprj')
  assert.deepEqual(Object.keys(source.rules.structs.Пост), ['сосед', 'имя', 'период', 'метка', 'архив'])
  assert.equal(source.rules.structs.Пост.архив, initial.rules.structs.Пост.архив)
  assert.deepEqual(source.rules.types, initial.rules.types)
  const world = compileProject(buildProject(source).script)
  assert.equal(world.get('ира', 'светло'), true)
  assert.equal(world.get('ира', 'номер'), 0)
  world.run('ира', 'Перейти', { пост: { имя: 'Запад', период: 'Ночь', метка: { id: 8 } } })
  assert.equal(world.get('ира', 'светло'), false)
  assert.equal(world.get('ира', 'номер'), 8)
})

test('Ошибка не меняет проект и историю, включая зависимости в формулах и начальных значениях', async () => {
  const { draft, save } = editor(post())
  const original = draft.value
  for (const change of [
    options('Пост', 'Занят'), options('Сторож', 'Ира'), options('Новый'), options('Сезон', 'Зима', 'Зима'),
    structure('Заявка', { ответственный: 'Сторож' }), structure('Ошибка', { пункты: 'Set<Пост>' }),
    { ...options('Период', 'Ночь'), before: 'Период' },
    { ...structure('Метка', { индекс: 'Number' }), before: 'Метка' },
    { kind: 'enums', before: 'Период', remove: true }, { kind: 'structs', before: 'Пост', remove: true },
  ]) {
    await assert.rejects(save(change), /уже|хотя бы|Изменение не сохранено/)
    assert.equal(draft.value, original)
  }
  assert.equal(draft.past.length, 0)
  assert.deepEqual(draft.value, post())
})

test('Ошибка в названии кампании не прячет поломку ранее рабочих правил', async () => {
  const source = post()
  source.name = ''
  const { ctx, draft, save } = editor(source)
  assert.equal(ctx.inspection.errors[0].path, 'name')
  assert.ok(ctx.inspection.schema)
  const original = ctx.source
  await assert.rejects(save({ kind: 'enums', before: 'Период', remove: true }), /Период/)
  assert.equal(ctx.source, original)
  assert.equal(draft.past.length, 0)
  await save(options('Погода', 'Солнце', 'Туман'))
  assert.ok(ctx.inspection.schema)
  assert.deepEqual(ctx.source.rules.enums.Погода, ['Солнце', 'Туман'])
})

test('Пока первая ошибка мешает проверить зависимости, можно пополнять список без потери вариантов', async () => {
  const source = post()
  source.rules.structs = { Другая: { код: 'Код' }, ...source.rules.structs }
  const { ctx, draft, save } = editor(source)
  assert.equal(ctx.inspection.schema, null)
  assert.match(ctx.inspection.errors[0].message, /Код/)
  const original = ctx.source
  await assert.rejects(save({ kind: 'enums', before: 'Период', remove: true }), /Код/)
  await assert.rejects(save({ ...options('Период', 'Ночь'), before: 'Период' }), /Код/)
  await assert.rejects(save({ ...structure('Метка', { номер: 'Number' }), before: 'Метка' }), /Код/)
  assert.equal(draft.past.length, 0)
  assert.equal(ctx.source, original)
  await save({ ...options('Период', 'Ночь', 'День', 'Сумерки'), before: 'Период' })
  await save({ ...structure('Метка', { id: 'Number', цвет: 'String?' }), before: 'Метка' })
  await save(options('Код', 'Готово'))
  assert.deepEqual(ctx.inspection.errors, [])
  assert.deepEqual(ctx.source.rules.enums.Период, ['Ночь', 'День', 'Сумерки'])
})

test('Незавершённый проект можно исправить по одному определению', async () => {
  const source = post()
  delete source.rules.enums.Период
  delete source.rules.structs.Метка
  const { ctx, save } = editor(source)
  assert.ok(ctx.inspection.errors.length)
  await save(options('Период', 'День', 'Ночь'))
  assert.match(ctx.inspection.errors[0].message, /Метка/)
  await save(structure('Метка', { id: 'Number' }))
  assert.deepEqual(ctx.inspection.errors, [])
  assert.deepEqual(ctx.source, post())

  const fresh = post()
  fresh.rules.structs = { Осмотр: { балл: 'Баллы' }, Выезд: { смена: 'Когда' }, ...fresh.rules.structs }
  const broken = editor(fresh)
  assert.match(broken.ctx.inspection.errors[0].message, /Баллы/)
  await broken.save({ ...structure('Осмотр', { балл: 'Number' }), before: 'Осмотр' })
  assert.match(broken.ctx.inspection.errors[0].message, /Когда/)
  await broken.save({ ...structure('Выезд', { смена: 'Период' }), before: 'Выезд' })
  assert.deepEqual(broken.ctx.inspection.errors, [])
})

test('Закрытие окна и смена проекта во время проверки отбрасывают устаревшую правку', async () => {
  const { ctx, draft, save } = editor()
  let open = true
  const pending = commitDataType(ctx, options('Смена', 'Первая'), () => open)
  open = false
  assert.equal(await pending, false)
  assert.equal(draft.dirty, false)
  const second = save(options('Смена', 'Вторая'))
  draft.edit('Изменено название', source => { source.name = 'Другой пост' })
  await assert.rejects(second, /изменился/)
  assert.equal(ctx.source.rules.enums, undefined)
  assert.equal(ctx.source.name, 'Другой пост')
})

test('Пути структур доступны для чтения, у функции нет неявного исполнителя', () => {
  const source = post()
  const ctx = { source, state: { type: 'Сторож' }, inspection: inspect(source) }
  const fields = fieldChoices(ctx, { selfType: 'Сторож', params: { пост: 'Пост' } })
  const at = Object.fromEntries(fields.map(row => [row.path, row]))
  assert.ok(at['self.пост'].writable)
  assert.equal(at['self.пост.метка.id'].writable, false)
  assert.equal(at['self.пост.метка.id'].type, 'Number')
  assert.deepEqual(at['self.пост.метка.id'].guards, ['self.пост.метка'])
  assert.equal(at['пост.период'].type, 'Период')
  assert.ok(fields.length < 60)
  const scope = { selfType: '', fields: undefined, params: { место: 'Пост' } }
  const rows = fieldChoices(ctx, scope)
  assert.ok(rows.every(row => row.path === 'место' || row.path.startsWith('место.')))
  assert.ok(rows.some(row => row.path === 'место.метка.id'))
  const explicit = fieldChoices(ctx, { ...scope, params: { self: 'Number' } })
  assert.deepEqual(explicit.map(row => row.path), ['self'])
  const action = source.rules.types.Сторож.actions.Перейти
  action.do = fields.map(({ path }) => 'log(' + path + ')')
  describeProject(source.rules)
  action.do = ['self.пост.метка.id = 1']
  assert.throws(() => describeProject(source.rules), { code: 'ASSIGN' })
})
