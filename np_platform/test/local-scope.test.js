import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inspect, parse } from '../desktop/inspect.js'
import { compileProject, describeProject, formatLambda } from '../script.js'
import { buildProject, decodeProject } from '../packages/project/index.js'
import { fieldChoices } from '../packages/maker/scope-fields.js'
import { localScope, valueType } from '../packages/maker/local-scope.js'

function example(name) {
  const file = new URL('../examples/' + name + '.json', import.meta.url)
  const source = decodeProject(readFileSync(file))
  const inspection = inspect(source)
  assert.deepEqual(inspection.errors, [])
  return { source, inspection }
}

const ctx = example('outpost')
const volley = ctx.source.rules.types.Стрелок.actions.Залп
const scope = Object.freeze({
  selfType: 'Стрелок', fields: ctx.inspection.schema.types.Стрелок.fields, grantedBy: null,
  category: 'effect', params: Object.freeze({ ...volley.params }),
})
const expr = text => parse('expression', text).tree
const find = (options, path) => fieldChoices(ctx, options).find(field => field.path === path)

test('Залп · цель появляется в all и for_each независимо, сила и урон видны только в своём блоке', () => {
  const original = structuredClone(volley)
  const when = parse('predicate', volley.when)
  const effect = parse('effect', volley.do)
  const [targets, { lambda: [name, predicate] }] = when.tree.and[1].all
  assert.equal(valueType(ctx, scope, when), 'Boolean')
  assert.equal(valueType(ctx, scope, targets), 'Set<Противник>')
  const testScope = localScope(ctx, scope, name, 'Противник')
  assert.equal(valueType(ctx, testScope, predicate), 'Boolean')
  assert.equal(valueType(ctx, testScope, predicate.вПрицеле[1]), 'Противник')
  assert.equal(find(scope, 'враг'), undefined)

  const outer = effect.tree[1]
  const loop = outer.do[0]
  const power = localScope(ctx, scope, 'сила', valueType(ctx, scope, outer.let.сила))
  assert.equal(power.params.сила, 'Number')
  assert.equal(valueType(ctx, power, loop.for_each), 'Set<Противник>')
  const inside = localScope(ctx, power, loop.as, 'Противник')
  const hit = localScope(ctx, inside, 'урон', valueType(ctx, inside, loop.do[0].let.урон))
  assert.equal(find(hit, 'враг').entityType, 'Противник')
  assert.equal(find(hit, 'враг.здоровье').writable, true)
  assert.equal(find(hit, 'враг.имя').type, 'String')
  assert.equal(find(hit, 'урон').type, 'Number')
  assert.equal(find(hit, 'урон').writable, false)
  assert.equal(find(inside, 'урон'), undefined)
  assert.equal(find(power, 'враг'), undefined)
  assert.equal(find(scope, 'сила'), undefined)
  assert.equal(valueType(ctx, scope, { var: 'враг.имя' }), 'Any')
  assert.deepEqual(volley, original)

  const project = structuredClone(ctx.source)
  Object.assign(project.rules.types.Стрелок.actions.Залп, { when, do: effect })
  assert.deepEqual(parse('effect', formatLambda(effect)), effect)
  const world = compileProject(buildProject(project).script)
  world.run('ira', 'Залп', { цели: ['scout', 'thrower'] })
  assert.deepEqual(['scout', 'thrower'].map(id => world.get(id, 'здоровье')), [5, 6])
  assert.equal(world.get('ira', 'силы'), 1)
})

test('Последовательный let · результат предыдущей строки доступен в коллекции и в следующей лямбде', () => {
  const block = {
    let: {
      видимые: 'filter(цели, цель => вПрицеле(self, цель))',
      порядок: 'sort_by(видимые, враг => враг.здоровье)',
      имена: 'map(порядок, враг => враг.имя)',
      первый: 'min_by(порядок, враг => враг.здоровье)',
      сумма: 'sum(порядок, враг => враг.здоровье)',
      сила: 'count(имена) > 1 ? 3 : 5',
    },
    do: [{ for_each: 'порядок', as: 'враг', do: ['враг.здоровье -= сила'] },
      'log(первый.имя, сумма, имена[1])'],
  }
  let options = scope
  const parsed = parse('effect', [block])
  for (const [name, tree] of Object.entries(parsed.tree[0].let)) {
    assert.equal(valueType(ctx, options, { var: name }), 'Any')
    options = localScope(ctx, options, name, valueType(ctx, options, tree))
  }
  assert.deepEqual(options.params, {
    цели: 'Set<Противник>', видимые: 'List<Противник>', порядок: 'List<Противник>',
    имена: 'List<String>', первый: 'Противник?', сумма: 'Number', сила: 'Number',
  })
  assert.deepEqual(find(options, 'первый.имя').guards, ['первый'])
  assert.equal(find(options, 'враг'), undefined)
  const matches = expr('map(порядок, x => map(имена, y => x.имя == y))')
  assert.equal(valueType(ctx, options, matches), 'List<List<Boolean>>')
  const project = structuredClone(ctx.source)
  project.rules.types.Стрелок.actions.Залп.do = [block]
  const world = compileProject(buildProject(project).script)
  const log = world.run('ira', 'Залп', { цели: ['thrower', 'scout'] }).log
  assert.deepEqual(log, ['Разведчик 17 Метатель'])
  assert.equal(world.get('scout', 'здоровье'), 5)
})

test('Выданные действия · ссылки self и source, проверки на null и унаследованные поля', () => {
  const guard = example('guard')
  const { Герой, Знак } = guard.inspection.schema.types
  const options = { selfType: 'Герой', sourceType: 'Знак', fields: Герой.fields, grantedBy: Знак.fields }
  const next = localScope(guard, options, 'кто', valueType(guard, options, expr('source.владелец')))
  assert.equal(next.params.кто, 'Герой?')
  assert.equal(next.grantedBy, options.grantedBy)
  assert.equal(next.fields, options.fields)
  assert.equal(next.selfType, options.selfType)
  assert.equal(options.params, undefined)
  for (const [text, expected] of [
    ['кто == null ? self : кто', 'Герой'], ['кто != null ? кто : self', 'Герой'],
    ['self.страж ? self : null', 'Герой?'], ['кто.знак.заряды', 'Number'],
    ['source', 'Знак'], ['get(source, "заряды")', 'Number'], ['self.id', 'String'],
  ]) assert.equal(valueType(guard, next, expr(text)), expected, text)
  const deep = 'self.знак.владелец.знак.заряды'
  assert.ok(!fieldChoices(guard, next).some(field => field.path === deep))
  assert.equal(valueType(guard, next, expr(deep)), 'Number')
  const action = guard.source.rules.types.Знак.grants['Страж.Стойка']
  action.do = [{ let: { кто: 'source.владелец', герой: 'кто == null ? self : кто' },
    do: ['log(герой.id, ' + deep + ')'] }]
  guard.source.campaign.entities.badge.relations.владелец = 'ira'
  const world = compileProject(buildProject(guard.source).script)
  assert.deepEqual(world.run('ira', 'Страж.Стойка').log, ['ira 1'])
  assert.equal(valueType(ctx, scope, expr('self.шум')), 'Number')
  const other = localScope(ctx, scope, 'союзник', 'Боец')
  assert.equal(valueType(ctx, other, expr('self.живойХод ? self : союзник')), 'Боец')
})

test('Типы правил · словарь, вложенные записи, перечисление, проектная функция и литералы дерева', () => {
  const source = structuredClone(ctx.source)
  source.rules.enums = { Зона: ['Лес', 'Поле'] }
  source.rules.structs = { Отметка: { id: 'Number', зона: 'Зона' } }
  source.rules.functions.выбрать = { params: { список: 'List<Отметка>' },
    returns: 'Отметка?', calc: 'max_by(список, x => x.id)' }
  const params = {
    точки: 'List<Отметка>', архив: 'Map<String,List<Отметка>>', ряд: 'List<List<Number>>', кто: 'Боец?',
  }
  const cases = [
    ['выбрать(точки)', 'Отметка?'], ['get(выбрать(точки), "id")', 'Number'],
    ['архив["север"]', 'List<Отметка>'], ['map(архив["север"], x => x.зона)', 'List<Зона>'],
    ['ряд[0][0]', 'Number'], ['Зона.Лес', 'Зона'], ['has(архив, "север")', 'Boolean'],
    ['дальность(self, 2, 1)', 'Number'], ['путь(self, 2, 1)', 'Boolean'],
    ['кто != null && кто.жив ? кто : self', 'Боец'], ['кто == null || !кто.жив ? self : кто', 'Боец'],
    ['!(кто == null) ? кто : self', 'Боец'], ['self.живойХод ? кто : self', 'Боец?'],
    ['self.живойХод ? ряд : []', 'List<List<Number>>'], ['map([], x => x)', 'List<Any>'],
    ['1 > 0 ? self : null', 'Стрелок'], ['1 < 0 ? self : null', 'Null'],
    ['roll("d6")', 'Number'], ['"self.шум"', 'String'], ['null', 'Null'],
  ]
  source.rules.types.Стрелок.actions.Сверка = { params, do: cases.map(([text]) => 'log(' + text + ')') }
  const schema = describeProject(source.rules)
  for (const inspection of [{ schema }, null]) {
    const draft = { source, inspection }
    for (const [text, expected] of cases)
      assert.equal(valueType(draft, { ...scope, params }, expr(text)), expected, text)
  }
  assert.equal(valueType(ctx, scope, { var: 'self.неизвестно' }), 'Any')
  assert.equal(valueType(ctx, scope, { неизвестная: [0] }), 'Any')
  assert.equal(valueType(ctx, scope, { if: [expr('self.живойХод'), 'строка', 1] }), 'Any')
  assert.equal(valueType(ctx, scope, { map: [expr('цели'), { lambda: ['цели', 1] }] }), 'Any')
})

test('Занятые имена и неверные идентификаторы отклоняются без изменения родительской формы', () => {
  const draft = { source: { rules: { enums: { Погода: ['Ясно'] } } } }
  const local = localScope(draft, scope, 'цель', ' EntityRef<Противник> ? ')
  assert.equal(local.params.цель, 'Противник?')
  for (const name of ['цель', 'цели', 'self', 'Погода'])
    assert.throws(() => localScope(draft, local, name, 'Number'), /занято/)
  for (const name of ['', ' ', 'два слова', 'враг.имя', '0цель', 'null', 'true', 'constructor', '__proto__'])
    assert.throws(() => localScope(draft, local, name, 'Number'), /имя|Имя/)
  assert.deepEqual(scope.params, volley.params)
  assert.equal(localScope(ctx, scope, 'цель', 'Number').params.цель, 'Number')
  const broken = structuredClone(ctx.source.rules)
  broken.types.Стрелок.actions.Залп.do = [{ let: { цели: 5 }, do: [] }]
  assert.throws(() => describeProject(broken), { code: 'NAME' })
})

test('Служебные имена заняты только в своих блоках, event и его копия доступны только для чтения', () => {
  const script = { types: { Герой: {
    fields: { силы: 4 },
    actions: { Имена: { do: [
      { let: { source: 3, event: 'source + 1', stacks: 'event + 1' }, do: ['log(source, event, stacks)'] },
    ] } },
    triggers: { Запись: { event: 'change', field: 'силы', do: [
      { let: { было: 'event' }, do: ['log(было.name, event.field, было.before, event.after, event.value)'] },
    ] } },
  } }, entities: { ира: { type: 'Герой' } } }
  const world = compileProject(script)
  const editor = { source: { rules: script }, inspection: { schema: world.schema() } }
  const action = { selfType: 'Герой' }
  const trigger = { ...action, trigger: true }
  assert.ok(!fieldChoices(editor, action).some(row => row.path === 'event'))
  let options = action
  for (const [name, value] of Object.entries(script.types.Герой.actions.Имена.do[0].let))
    options = localScope(editor, options, name, valueType(editor, options, parse('expression', value).tree))
  assert.deepEqual(options.params, { source: 'Number', event: 'Number', stacks: 'Number' })
  assert.equal(fieldChoices(editor, options).find(row => row.path === 'source').type, 'Number')
  assert.deepEqual(world.run('ира', 'Имена').log, ['3 4 5'])

  const eventType = valueType(editor, trigger, expr('event'))
  assert.equal(eventType, '$event')
  const alias = localScope(editor, trigger, 'было', eventType)
  const paths = fieldChoices(editor, alias)
  for (const prefix of ['event', 'было']) {
    for (const key of ['name', 'field', 'before', 'after', 'value']) {
      const path = prefix + '.' + key
      const type = ['name', 'field'].includes(key) ? 'String' : 'Any'
      const row = paths.find(item => item.path === path)
      assert.equal(row.type, type)
      assert.equal(row.writable, false)
      assert.equal(row.relation, false)
      assert.equal(valueType(editor, alias, expr(path)), type)
    }
  }
  assert.deepEqual(world.set('ира', 'силы', 3).log, ['change силы 4 3 null'])
  assert.throws(() => localScope(editor, trigger, 'event', 'Number'), /занято/)
  const status = { ...action, params: { stacks: 'Number' } }
  assert.throws(() => localScope(editor, status, 'stacks', 'Number'), /занято/)
  assert.throws(() => localScope(editor, { ...action, grantedBy: {} }, 'source', 'Number'), /занято/)
  const fn = { selfType: '', fields: undefined, params: { числа: 'List<Number>' } }
  const predicate = 'all(числа, self => self > 0)'
  script.functions = { Положительные: { params: fn.params, when: predicate } }
  describeProject(script)
  assert.equal(valueType(editor, localScope(editor, fn, 'self', 'Number'), expr('self')), 'Number')
  script.types.Герой.triggers.Запись.do = [{ let: { event: 3 }, do: [] }]
  assert.throws(() => describeProject(script), { code: 'NAME' })
})
