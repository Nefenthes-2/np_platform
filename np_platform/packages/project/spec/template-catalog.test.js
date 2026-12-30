import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { compileProject } from '../../../script.js'
import { createSession } from '../../engine/index.js'
import {
  blankProject, buildProject, encodeProject, decodeProject, exportProject, importProject,
  writeProject, readProject, encodeSave, decodeSave,
} from '../index.js'
import { encodeArchive } from '../src/archive.js'
import { folder, sample } from './sample.js'

function workshop() {
  return {
    name: 'Артель', version: '1',
    functions: { цена: { params: { количество: 'Number' }, calc: 'количество * 2' } },
    priorities: { быстро: -1 },
    enums: { Качество: ['Точное', 'Грубое'] },
    structs: { Запись: { число: 'Number', подпись: 'String?' } },
    types: {
      Сотрудник: { abstract: true, fields: { опыт: 2 } },
      Мастер: {
        extends: 'Сотрудник',
        fields: {
          имя: 'мастер', жетон: { calc: 'self.опыт + 3', constant: true },
          качество: { type: 'Качество', default: 'Точное' }, записи: { type: 'List<Запись>' },
        },
        relations: { учитель: 'Сотрудник?', друзья: 'Set<Сотрудник>', бригада: 'List<Мастер>' },
        statuses: { Встреча: { duration: 2, maxStacks: 2 } },
        actions: { Принять: { when: "self.id == 'мастер'", do: ['self.опыт += 1'] } },
      },
      Заказ: {
        fields: { порций: 3, сумма: { calc: 'цена(self.порций) + self.владелец.опыт' } },
        relations: { владелец: 'Сотрудник' },
      },
      Метка: { fields: {} },
    },
    entities: {
      заказ: { type: 'Заказ', relations: { владелец: 'мастер' } },
      мастер: {
        type: 'Мастер', fields: { имя: 'мастер', записи: [{ число: 3 }] },
        relations: { учитель: 'мастер', друзья: ['мастер'], бригада: ['мастер'] },
        statuses: { Встреча: { remaining: 1 } }, constants: { жетон: 8 },
      },
      отметка: { type: 'Метка' },
    },
  }
}

test('Образцы из NP Script сохраняют порядок, правила с точным ID, связи, константы и статусы', () => {
  const script = workshop()
  const original = structuredClone(script)
  const doc = blankProject(script)
  const build = buildProject(doc)
  const { entities, ...rules } = script
  assert.deepEqual(doc.rules, rules)
  assert.deepEqual(build.templates.map(row => row.id), Object.keys(entities))
  assert.deepEqual(build.script.entities, {})
  for (const { id, entity } of build.templates) doc.campaign.entities[id] = entity
  const world = compileProject(buildProject(doc).script)
  assert.equal(world.get('мастер', 'жетон'), 8)
  assert.equal(world.get('заказ', 'сумма'), 8)
  world.run('мастер', 'Принять', {})
  assert.equal(world.get('заказ', 'сумма'), 9)
  doc.campaign.entities.мастер.fields.имя = 'другой'
  assert.deepEqual(script, original)
  assert.equal(doc.campaign.templates[1].entity.fields.имя, 'мастер')
})

test('У образца обязательная связь ждёт выбора хозяина. У реального экземпляра она проверяется', () => {
  const rules = workshop()
  rules.entities = { заказ: { type: 'Заказ' } }
  const doc = blankProject(rules)
  const order = doc.campaign.templates[0]
  order.entity.relations = { владелец: 'прежний мастер' }
  const copy = decodeProject(encodeProject(doc))
  copy.campaign.entities.счёт = structuredClone(copy.campaign.templates[0].entity)
  assert.throws(() => buildProject(copy), { code: 'MISSING_REF', path: 'campaign.entities.счёт.relations.владелец' })
  copy.campaign.entities.лена = { type: 'Мастер', fields: { опыт: 5 } }
  copy.campaign.entities.счёт.relations.владелец = 'лена'
  const table = createSession(buildProject(copy), { seed: 1 })
  assert.equal(table.view('gm').entities.счёт.fields.сумма, 11)
  assert.equal(copy.campaign.templates[0].entity.relations.владелец, 'прежний мастер')
})

test('Свои образцы и экземпляры с одинаковыми ID остаются раздельными. Меняются только связи новых копий', () => {
  const source = blankProject(workshop())
  source.campaign.templates = [{ id: 'мастер', label: 'Лекало', entity: { type: 'Метка' } }]
  source.campaign.entities = workshop().entities
  source.campaign.entities.мастер_1 = { type: 'Метка' }
  const doc = blankProject(source)
  const entries = new Map(doc.campaign.templates.map(row => [row.id, row]))
  assert.equal(entries.get('мастер').label, 'Лекало')
  assert.equal(entries.get('мастер_1').entity.type, 'Метка')
  assert.equal(entries.get('заказ').entity.relations.владелец, 'мастер_2')
  const master = entries.get('мастер_2').entity
  assert.deepEqual(master.relations, { учитель: 'мастер_2', друзья: ['мастер_2'], бригада: ['мастер_2'] })
  assert.equal(master.fields.имя, 'мастер')
  assert.equal(doc.rules.types.Мастер.actions.Принять.when, "self.id == 'мастер'")
  assert.deepEqual(blankProject(doc).campaign.templates, doc.campaign.templates)
})

test('Пакеты 2 · берём итог правил и ресурсов. Выключенный и пропущенный пакеты остаются в старом проекте', async t => {
  const doc = blankProject(workshop())
  doc.pack_format = 2
  doc.rules.entities = workshop().entities
  doc.campaign.templates = [{
    id: 'курьер', label: 'Курьер на замену', entity: { type: 'Курьер', fields: { опыт: 5 } },
    ui: { icon: 'bag', portrait: 'аватар', greeting: { field: 'имя' } },
  }]
  doc.packs = [
    { format: 2, id: 'почта', version: '1',
      rules: { types: { Курьер: { extends: 'Мастер' } } },
      entities: { гонец: { type: 'Курьер' } }, assets: sample().assets,
      ui: { entities: { гонец: { label: 'Первый гонец', portrait: 'аватар' } } } },
    { format: 2, id: 'старые', version: '1', conflict_policy: 'atomic',
      entities: { гонец: { fields: { опыт: 1 } }, архив: { type: 'Метка' } } },
    { format: 2, id: 'смена', version: '1', priority: 2,
      entities: { гонец: { fields: { опыт: 7 } } } },
    { format: 2, id: 'резерв', version: '1', entities: { запас: { type: 'Метка' } } },
  ]
  doc.pack_settings = { резерв: { enabled: false } }
  doc.campaign.entities.гонец = { fields: { имя: 'Павел' } }
  const root = await folder(t)
  const file = join(root, 'Артель.npprj')
  await writeProject(root, doc)
  await exportProject(file, await readProject(root))
  const reopened = await importProject(file)
  assert.deepEqual(reopened, doc)
  const blank = blankProject(reopened)
  assert.equal(blank.pack_format, 2)
  assert.equal(blank.pack_settings, undefined)
  assert.deepEqual(blank.packs, [])
  const build = buildProject(decodeProject(encodeProject(blank)))
  const all = new Map(build.templates.map(row => [row.id, row]))
  assert.deepEqual(all.get('курьер'), doc.campaign.templates[0])
  assert.deepEqual(all.get('гонец').entity, { type: 'Курьер', fields: { опыт: 7, имя: 'Павел' } })
  assert.equal(all.get('гонец').ui.portrait, 'аватар')
  assert.equal(all.has('запас') || all.has('архив'), false)
  assert.deepEqual(build.assets, sample().assets)
  assert.deepEqual(build.script.entities, {})
  assert.deepEqual(build.packManifest, [])
})

test('Ошибки образца указывают на точный путь. Повреждённый черновик доступен для исправления', async t => {
  const cases = [
    [rows => rows.push(rows[1]), '[3].id'],
    [rows => rows[0].label = ' ', '[0].label'],
    [rows => rows[0].entity.type = 'Сотрудник', '[0].entity.type'],
    [rows => rows[0].entity.type = 'Лишний', '[0].entity.type'],
    [rows => rows[0].entity.controlled_by = 'игрок', '[0].entity.controlled_by'],
    [rows => rows[0].entity.relations.владелец = 'отметка', '[0].entity.relations.владелец'],
    [rows => rows[1].entity.relations.друзья = ['отметка'], '[1].entity.relations.друзья[0]'],
    [rows => rows[1].entity.fields.записи[0].число = 'один', '[1].entity.fields.записи[0].число'],
    [rows => rows[1].entity.fields.качество = 'Нечёткое', '[1].entity.fields.качество'],
    [rows => rows[1].entity.fields.жетон = 1, '[1].entity.fields.жетон'],
    [rows => rows[1].entity.constants.опыт = 5, '[1].entity.constants.опыт'],
    [rows => rows[1].entity.statuses.Встреча.stacks = 3, '[1].entity.statuses.Встреча.stacks'],
    [rows => rows[1].ui = { ownerField: 'друзья' }, '[1].ui.ownerField'],
    [rows => rows[1].ui = { greeting: { field: 'опыт' } }, '[1].ui.greeting.field'],
    [rows => rows[1].ui = { portrait: 'неизвестный' }, '[1].ui.portrait'],
  ]
  const source = blankProject(workshop())
  for (const [change, path] of cases) {
    const doc = structuredClone(source)
    change(doc.campaign.templates)
    assert.throws(() => buildProject(doc), { path: 'campaign.templates' + path })
  }
  const root = await folder(t)
  source.campaign.templates[1].ui = { portrait: 'позже' }
  await writeProject(root, source)
  const copy = await readProject(root)
  assert.deepEqual(copy, source)
  assert.throws(() => encodeProject(copy), { code: 'MISSING_REF', path: 'campaign.templates[1].ui.portrait' })
})

test('Флаг скрытия образца проверяется и при импорте архива с корректными контрольными суммами', () => {
  for (const hidden of ['false', 'true', 0, 1, null]) {
    const doc = blankProject(workshop())
    doc.campaign.templates[1].hidden = hidden
    const expected = { code: 'INPUT', path: 'campaign.templates[1].hidden' }
    assert.throws(() => buildProject(doc), expected)
    assert.throws(() => encodeProject(doc), expected)
    const archive = encodeArchive(doc, 'np-project')
    assert.throws(() => decodeProject(archive, 'Мастерская.npprj'), expected)
  }
})

test('До появления каталога старые метки сохраняются. Редакция образца входит в новую сборку', () => {
  const doc = {
    format: 1, id: 'empty', name: 'Пустая', version: '1', rules: { types: { NPBlank: { fields: {} } } },
    packs: [], campaign: { scene: { id: 'start', mode: 'free', participants: [], hidden: [], turnStart: null, map: null },
      entities: {}, ui: {} }, assets: {},
  }
  const legacy = buildProject(doc)
  assert.equal(legacy.id, '3a8ebcb0754a6638cf1ce35dc798f3e70c4942193073f7ee149c482be29f7e90')
  assert.equal(buildProject({ ...doc, pack_format: 2 }).id,
    'bcfb34af1714faa14f32a45080b96758f930640db1d28021c11eae13937d6007')
  assert.equal(Object.hasOwn(legacy, 'templates'), false)
  doc.campaign.templates = [{ id: 'знак', label: 'Знак', entity: { type: 'NPBlank' } }]
  const edition = buildProject(doc)
  assert.equal(edition.id, '8d3b6d285f0fa183f44d0d324a40c184fd96d4bd4d767141e2fd8957625225e6')
  const restored = decodeProject(encodeProject({ ...doc, pack_format: 2 }))
  assert.equal(buildProject(restored).id, 'ac92bd3f8f9d9b1de8ef8852d0e5e4dd1a75f95d5d3a2982ed61d378905d1551')
  assert.equal(Object.hasOwn(restored.campaign.templates[0], 'hidden'), false)
  const save = encodeSave(edition, createSession(edition, { seed: 1 }).save())
  doc.campaign.templates[0].hidden = true
  assert.throws(() => decodeSave(save, buildProject(doc)), { code: 'BUILD_MISMATCH' })
  delete doc.campaign.templates[0].hidden
  doc.campaign.templates[0].label = 'Другой знак'
  assert.throws(() => decodeSave(save, buildProject(doc)), { code: 'BUILD_MISMATCH' })
})
