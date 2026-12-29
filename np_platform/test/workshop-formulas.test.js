import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProject, limits, parseExpression, parseLambda } from '../script.js'
import { buildProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createSession, transferState } from '../packages/engine/index.js'
import { library } from '../desktop/catalog.js'
import { example } from '../desktop/examples.js'
import { examplePacks } from '../tools/pack-examples.js'
import { openRules } from '../desktop/open-rules.js'
import { formulaCatalog, applyFormula } from '../desktop/workshop-formulas.js'

function find(script, label) {
  const found = formulaCatalog(script).filter(row => label.test(row.label))
  assert.equal(found.length, 1, String(label))
  return found[0]
}

function edit(script, label, expression) {
  const { id } = find(script, label)
  return applyFormula(script, { id, expression })
}

function act(session, body, user = 'gm') {
  const { sessionId, revision } = session.view(user)
  const result = session.dispatch(user, { ...body, requestId: revision + 1, revision, sessionId })
  assert.equal(result.ok, true, result.message)
  return result.view
}

// These demos have no overlays. Keep the resolved entities in exactly one layer.
function revised(source, { entities, ...rules }) {
  assert.deepEqual(source.packs, [])
  return buildProject({ ...source, rules, campaign: { ...source.campaign, entities } })
}

test('Вся библиотека · только текст NP Script, точные ID и неизменный порядок при повторном чтении', async () => {
  for (const { key } of library) {
    const { script } = buildProject(await example(key))
    const original = JSON.stringify(script)
    const rows = formulaCatalog(script)
    assert.ok(rows.length, key)
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length, key)
    assert.deepEqual(rows, formulaCatalog(structuredClone(script)))
    for (const row of rows) {
      assert.deepEqual(Object.keys(row), ['id', 'group', 'label', 'expression'])
      assert.match(row.id, /^[a-f0-9]{64}$/)
      assert.match(row.group, /^(Поле|Действие|Функция|Условие|Триггер|Статус)$/)
      assert.ok(row.label.length > 0)
      parseExpression(row.expression)
    }
    const { id, expression } = rows.find(row => row.label.includes('шаг 1')) ?? rows[0]
    const copy = applyFormula(script, { id, expression })
    assert.notEqual(copy.types, script.types)
    assert.notEqual(copy.entities, script.entities)
    assert.equal(JSON.stringify(copy), original)
    const after = applyFormula(script, { id, expression: '(\n' + expression + '\n)' })
    compileProject(after)
    assert.deepEqual(formulaCatalog(after).map(row => row.id), rows.map(row => row.id))
    assert.equal(JSON.stringify(script), original)
  }
  assert.deepEqual(formulaCatalog({ types: {}, entities: {} }), [])
})

test('Мост · меняется только следующий бросок после переноса, запись хода и исходный снимок прежние', async () => {
  const source = await example('crossing')
  const before = buildProject(source)
  const { script } = before
  const live = createSession(before, { seed: 1 })
  const atBridge = act(live, { kind: 'route', actor: 'ira', action: 'Идти', args: { x: 4, y: 2 } })
  assert.equal(atBridge.mode.id, 'Fight')
  const saved = live.save(), bytes = encodeSave(before, saved)
  const rows = formulaCatalog(script)
  assert.ok(!JSON.stringify(rows).includes('Тайный брод'))
  const hit = find(script, /Путник\.Бросок.*цель\.щит -=/)
  assert.equal(hit.expression, 'self.урон')
  const expression = 'max(1,\n  self.урон + 1)'
  const next = applyFormula(script, { id: hit.id, expression })
  const expected = structuredClone(script)
  expected.types.Путник.actions.Бросок.do[0] = 'цель.щит -= ' + expression
  assert.equal(JSON.stringify(next), JSON.stringify(expected))
  assert.deepEqual(formulaCatalog(next), rows.map(row => row.id === hit.id ? { ...row, expression } : row))
  const after = revised(source, next)
  assert.notEqual(after.id, before.id)
  const { state } = transferState(before, after, saved)
  const branch = createSession(after, { state: decodeSave(encodeSave(after, state), after) })
  assert.throws(() => decodeSave(bytes, after), { code: 'BUILD_MISMATCH' })
  assert.deepEqual(branch.save().journal, saved.journal)
  assert.deepEqual(branch.save().world, saved.world)
  assert.deepEqual(branch.view('gm').turns, atBridge.turns)
  assert.deepEqual(encodeSave(before, live.save()), bytes)
  assert.deepEqual(encodeSave(before, saved), bytes)
  const hitOnce = session => act(session, { kind: 'action', actor: 'ira', action: 'Бросок', args: { цель: 'goblin' } })
  assert.equal(hitOnce(branch).entities.goblin.fields.щит, 3)
  assert.equal(hitOnce(live).entities.goblin.fields.щит, 4)
  assert.equal(branch.view('gm').entities.ira.fields.силы, 2)
  assert.equal(script.types.Путник.actions.Бросок.do[0], 'цель.щит -= self.урон')
})

test('Арена · через session.workshop правка послеБрони меняет попадание игрока при тех же d100 и d6', async () => {
  const source = await example('arena')
  const before = buildProject(source)
  const live = createSession(before, { seed: 1 })
  act(live, { kind: 'assign', player: 'guest', actor: 'ira' })
  const snapshot = live.save()
  const changed = edit(before.script, /^послеБрони\(/, 'min(остаток, мощность)')
  const after = revised(source, changed)
  const { session } = live.workshop(before, after)
  assert.deepEqual(live.save(), snapshot)
  assert.deepEqual(session.view('gm').pending, [])
  assert.deepEqual(session.save().journal, snapshot.journal)
  assert.notEqual(session.view('guest').sessionId, live.view('guest').sessionId)
  const shot = game => act(game, { kind: 'action', actor: 'ira', action: 'Выстрел', args: { цель: 'lev' } }, 'guest')
  const left = shot(live), right = shot(session)
  const dice = game => game.view('gm').journal.at(-1).receipts.flatMap(receipt => receipt.rolls)
  assert.deepEqual(dice(live).map(r => [r.sides, r.total]), [[100, 53], [6, 6]])
  assert.deepEqual(dice(session), dice(live))
  assert.equal(left.entities.lev.fields.здоровье, 77)
  assert.equal(right.entities.lev.fields.здоровье, 71)
  assert.equal(right.entities.ira.fields.силы, left.entities.ira.fields.силы)
  assert.equal(right.entities.ira.fields.стрелы, left.entities.ira.fields.стрелы)
  const restored = createSession(after, { state: decodeSave(encodeSave(after, session.save()), after) })
  assert.deepEqual(restored.view('gm').pending, ['ira'])
  assert.equal(restored.view('gm').entities.lev.fields.здоровье, 71)
})

test('Barfight · правка локального damage сохраняет обе кости, crit, очередь и цель укуса', async () => {
  const source = await example('barfight')
  const before = buildProject(source)
  const live = createSession(before, { seed: 175 })
  for (const y of [2, 3])
    act(live, { kind: 'action', actor: 'human', action: 'Move.Walk', args: { x: 2, y } })
  act(live, { kind: 'endTurn', actor: 'human' })
  const damage = find(before.script, /Goblin\.Attack\.Bite.*let damage/)
  assert.equal(damage.expression, "roll('1d6') + self.ATK")
  const updated = applyFormula(before.script, { id: damage.id, expression: damage.expression + ' + 3' })
  const after = revised(source, updated)
  const { state } = transferState(before, after, live.save())
  const branch = createSession(after, { state })
  assert.deepEqual(branch.view('gm').turns, live.view('gm').turns)
  const bite = game => act(game, { kind: 'action', actor: 'goblin', action: 'Attack.Bite', args: { target: 'human' } })
  const left = bite(live), right = bite(branch)
  const rolls = view => view.journal.at(-1).receipts[0].rolls
  assert.equal(rolls(left).length, 2)
  assert.deepEqual(rolls(left), rolls(right))
  assert.equal(left.entities.human.fields.HP, 12)
  assert.equal(right.entities.human.fields.HP, 9)
  assert.equal(find(updated, /Attack\.Bite.*target.HP -=/).expression, 'crit ? damage * 2 : damage')
  assert.equal(find(updated, /Attack\.Punch.*target.HP -=/).expression, "trunc((roll('1d6') + self.ATK) * self.ALC)")
})

test('Открытые правила · на двух сетках и без карты работают повторные правки урона и брони', () => {
  for (const options of [{ grid: 'square' }, { grid: 'hex' }, { map: false }]) {
    const { script } = buildProject(openRules(options))
    const position = options.map === false ? {} : { x: 1, y: 0 }
    script.entities = { actor: { type: 'Character' }, foe: { type: 'Target', fields: { ...position, armor: 1 } } }
    const strike = value => {
      const w = compileProject(value)
      w.run('actor', 'attack', { target: 'foe' })
      return w.get('foe', 'hp')
    }
    const calc = find(script, /Character\.damage/)
    const hit = find(script, /Character\.attack.*target\.hp/)
    assert.equal(strike(script), 7)
    const one = applyFormula(script, { id: calc.id, expression: 'self.power * 2' })
    assert.equal(strike(one), 5)
    const two = applyFormula(one, { id: calc.id, expression: 'self.power * 3' })
    assert.equal(strike(two), 3)
    const three = applyFormula(two, { id: hit.id, expression: 'self.damage - 2 * target.armor' })
    assert.equal(strike(three), 4)
    assert.equal(strike(one), 5)
    assert.deepEqual(formulaCatalog(three).map(x => x.id), formulaCatalog(script).map(x => x.id))
  }
})

test('Маяк · при обоих приоритетах редактируется итоговое значение, зависимые поля пакетов остаются доступны', async () => {
  const { source } = await examplePacks()
  const original = JSON.stringify(source)
  let slot
  for (const [priority, price] of [[10, 2], [20, 1]]) {
    const { script } = buildProject({ ...source, pack_settings: { 'light-lens': { priority } } })
    const row = find(script, /Техник\.ценаНастройки/)
    slot ??= row.id
    assert.equal(row.id, slot)
    assert.equal(row.expression, String(price))
    const expression = 'self.подготовка\n  + 1'
    const changed = applyFormula(script, { id: row.id, expression })
    assert.equal(find(changed, /Техник\.ценаНастройки/).expression, expression)
    assert.equal(compileProject(script).get('ira', 'настроек'), 4 / price)
    const world = compileProject(changed)
    assert.equal(world.get('ira', 'ценаНастройки'), 3)
    assert.equal(world.get('ira', 'настроек'), 1)
    assert.equal(world.get('panel', 'процент'), 0)
  }
  assert.equal(JSON.stringify(source), original)
})

test('Снижение максимума законно для схемы, но не должно подменить уже заряженную пращу при переносе', async () => {
  const source = await example('crossing')
  const before = buildProject(source), live = createSession(before, { seed: 1 })
  act(live, { kind: 'set', actor: 'ira', field: 'урон', value: 4 })
  const saved = live.save(), bytes = encodeSave(before, saved)
  const changed = edit(before.script, /Путник\.урон.*максимум/, '3')
  const after = revised(source, changed)
  assert.throws(() => transferState(before, after, saved), { code: 'INCOMPATIBLE' })
  assert.deepEqual(encodeSave(before, live.save()), bytes)
  assert.deepEqual(encodeSave(before, saved), bytes)
  assert.equal(before.script.types.Путник.fields.урон.max, 4)
})

test('Разные адреса с одинаковой записью через точку и общие объекты остаются независимыми', () => {
  const shared = { default: 5, max: '10' }
  const action = { cost: { заряд: 2 }, do: ['self.счёт += 1'] }
  const script = {
    types: { Мастер: {
      fields: { заряд: shared, счёт: shared }, relations: { cost: 'Мастер' },
      actions: { Удар: { cost: { 'self.cost.заряд': 1 }, do: [] }, 'Удар.cost.self': action, Второй: action },
    } },
    entities: { мастер: { type: 'Мастер', relations: { cost: 'мастер' } } },
  }
  const a = find(script, /Удар .*цена self\.cost\.заряд/)
  const b = find(script, /Удар\.cost\.self.*цена заряд/)
  assert.notEqual(a.id, b.id)
  let result = applyFormula(script, { id: a.id, expression: '3' })
  result = applyFormula(result, { id: b.id, expression: '4' })
  result = edit(result, /Мастер\.заряд.*максимум/, '15')
  const engine = compileProject(result)
  const price = action => engine.check('мастер', action).costs[0].amount
  assert.deepEqual([price('Удар'), price('Удар.cost.self'), price('Второй')], [3, 4, 2])
  assert.equal(engine.describe('мастер', 'заряд').max, 15)
  assert.equal(engine.describe('мастер', 'счёт').max, 10)
  assert.equal(shared.max, '10')
  result.entities.мастер.type = 'Другое'
  assert.equal(script.entities.мастер.type, 'Мастер')
})

function encounter() {
  return {
    functions: {
      удар: { params: { бросок: 'Number', сила: 'Number' }, calc: 'бросок + сила' },
      готов: { params: { кто: 'Боец' }, when: 'кто.жизнь > 0' },
    },
    types: {
      Боец: {
        fields: { жизнь: { default: 20, min: 0, max: 30 }, сила: 2, запас: 4, счёт: 0, запись: '' },
        relations: { враги: 'Set<Боец>' },
        actions: {
          Залп: {
            when: 'готов(self)', cost: { запас: 1 },
            do: [{ for_each: 'self.враги', as: 'цель', do: [
              { let: { куб: "roll('d1')", урон: 'удар(куб, self.сила)' }, do: [
                { if: 'готов(цель)', then: ['цель.жизнь -= урон'], else: ['self.счёт += 1'] },
              ] },
            ] }],
          },
        },
        triggers: { Ответ: { event: 'сигнал', when: 'event.value > 0', do: ['self.счёт += event.value'] } },
        statuses: {
          Щит: {
            maxStacks: 3, duration: 2, modifiers: [{ field: 'сила', add: 'stacks' }],
            on_apply: ['self.счёт += 1'], on_tick: ['self.счёт += 2'], on_expire: ['self.счёт += 3'],
            grants: { Блок: { when: 'stacks > 0', cost: { запас: 1 }, do: ['self.счёт += stacks'] } },
            triggers: { Приказ: { event: 'строй', when: 'stacks > 0', do: ['self.счёт += stacks'] } },
          },
        },
      },
      Медаль: {
        fields: { бонус: 3 }, relations: { хозяин: 'Боец' }, grantTo: 'хозяин',
        grants: { Заряд: { when: 'self.запас > 0', cost: { запас: 1 }, do: ['self.счёт += source.бонус'] } },
      },
      Мирный: { extends: 'Боец', actions: { Залп: null }, statuses: { Щит: null }, triggers: { Ответ: null } },
    },
    entities: {
      я: { type: 'Боец', relations: { враги: ['враг'] } }, враг: { type: 'Боец' },
      орден: { type: 'Медаль', relations: { хозяин: 'я' } },
    },
  }
}

test('Вложенные for_each, let, if · локальные имена и функция с результатом броска доступны в своей области', () => {
  const script = encounter()
  const rows = formulaCatalog(script)
  assert.ok(!rows.some(row => row.label.includes('Мирный')))
  assert.equal(rows.filter(row => row.label.includes('Боец.Залп')).length, 8)
  const before = compileProject(script)
  before.run('я', 'Залп')
  assert.equal(before.get('враг', 'жизнь'), 17)
  let changed = edit(script, /^удар\(/, 'сила * 2 + бросок')
  changed = edit(changed, /^готов\(/, 'кто.жизнь >= 1')
  changed = edit(changed, /для каждого цель/, 'filter(self.враги, ф => ф != self)')
  changed = edit(changed, /let куб/, "roll('2d1')")
  changed = edit(changed, /let урон/, 'удар(куб, self.сила) + 1')
  changed = edit(changed, /Залп.*если/, 'готов(цель) && урон > 0')
  changed = edit(changed, /Залп.*тогда/, 'урон + 1')
  changed = edit(changed, /Залп.*иначе/, 'куб + 4')
  changed = edit(changed, /Залп.*цена/, 'min(2, self.запас)')
  changed = edit(changed, /Залп.*условие/, 'готов(self) && self.запас > 0')
  const after = compileProject(changed)
  assert.deepEqual(after.run('я', 'Залп').rolls[0].dice, [1, 1])
  assert.equal(after.get('враг', 'жизнь'), 12)
  assert.equal(after.get('я', 'запас'), 2)
  after.set('враг', 'жизнь', 0)
  after.run('я', 'Залп')
  assert.equal(after.get('я', 'счёт'), 6)
  assert.deepEqual(formulaCatalog(changed).map(x => x.id), rows.map(x => x.id))
})

test('Обычные и выданные действия, обработчики статуса, модификаторы и события проверяются вместе', () => {
  let s = encounter()
  for (const [label, expr] of [
    [/Медаль\.Заряд.*self\.счёт/, 'source.бонус + 1'],
    [/Ответ.*условие/, 'event.value > 1'],
    [/Ответ.*self\.счёт/, 'event.value * 2'],
    [/Щит.*прибавка/, '2 * stacks'],
    [/Щит.*наложении/, '4'], [/Щит.*тике/, '5'], [/Щит.*снятии/, '6'],
    [/Щит.*Блок.*условие/, 'stacks > 1'], [/Щит.*Блок.*цена/, '2'],
    [/Щит.*Блок.*self\.счёт/, 'stacks * 3'],
    [/Щит.*Приказ.*условие/, 'event.value == stacks'], [/Щит.*Приказ.*self\.счёт/, 'stacks + 8'],
  ]) s = edit(s, label, expr)
  const w = compileProject(s)
  w.run('я', 'Заряд')
  w.emit('я', 'сигнал', 1)
  assert.equal(w.get('я', 'счёт'), 4)
  w.emit('я', 'сигнал', 2)
  w.apply('я', 'Щит', 2)
  assert.equal(w.get('я', 'сила'), 6)
  w.run('я', 'Блок')
  w.emit('я', 'строй', 2)
  assert.equal(w.get('я', 'запас'), 1)
  assert.equal(w.get('я', 'счёт'), 28)
  w.tick('я')
  w.clear('я', 'Щит')
  assert.equal(w.get('я', 'счёт'), 39)
  assert.equal(w.get('я', 'сила'), 2)
})

test('Строковые команды · неизменны цель, операция, соседние аргументы, отступы и кавычки', () => {
  const script = encounter()
  const lines = [
    '  (self.сила)  *= \n   2 + 1   ',
    'add( self.запас, max(2, 3) )',
    "self.apply('Щит',  1 )",
    "emit(self, 'сигнал', max(1, count([1, 2])))",
    " log('x\\'y, )=',  max( 1, 2 ), \"[,]\", self.сила) ",
    'take(self.враги, цель)', 'give(self.враги, цель)', "remove(self, 'Щит')",
    'self.запись = "x=y"',
  ]
  script.types.Боец.actions.Проба = { params: { цель: 'Боец' }, do: lines }
  script.types.Мирный.actions.Проба = null
  const slots = formulaCatalog(script).filter(row => row.label.startsWith('Боец.Проба'))
  assert.deepEqual(slots.map(row => row.expression), [
    '2 + 1', 'max(2, 3)', '1', 'max(1, count([1, 2]))', "'x\\'y, )='", 'max( 1, 2 )',
    '"[,]"', 'self.сила', 'цель', 'цель', '"x=y"',
  ])
  let next = script
  for (const [index, expression] of [
    [0, '3 +\n  1'], [1, '4'], [2, '2'], [3, '3'], [5, "count(['a,b', 'c'])"], [10, "'текст = a, b'"],
  ]) next = applyFormula(next, { id: slots[index].id, expression })
  const expected = [
    '  (self.сила)  *= \n   3 +\n  1   ',
    'add( self.запас, 4 )',
    "self.apply('Щит',  2 )", "emit(self, 'сигнал', 3)",
    " log('x\\'y, )=',  count(['a,b', 'c']), \"[,]\", self.сила) ",
    ...lines.slice(5, 8), "self.запись = 'текст = a, b'",
  ]
  assert.deepEqual(next.types.Боец.actions.Проба.do, expected)
  next = applyFormula(next, { id: slots[0].id, expression: '\n  3 +\n  1 \n' })
  assert.deepEqual(next.types.Боец.actions.Проба.do, expected)
  assert.deepEqual(formulaCatalog(next).map(x => x.id), formulaCatalog(script).map(x => x.id))
  const w = compileProject(next)
  w.run('я', 'Проба', { цель: 'враг' })
  assert.equal(w.get('я', 'сила'), 8)
  assert.equal(w.get('я', 'запись'), 'текст = a, b')
})

test('Деревья NP Script · обёртки, литералы и порядок сохраняются, непредставимый узел остаётся в исходнике', () => {
  const script = encounter()
  const t = script.types.Боец
  // Внутри необёрнутого let ключ category может быть именем функции.
  script.functions.category = { params: { x: 'Number' }, calc: 'x * 2' }
  t.actions.Номер = { do: [{ let: { номер: { category: [3] } }, do: ['self.счёт = номер'] }] }
  t.fields.расчёт = { calc: { '+': [{ var: 'self.сила' }, 1] } }
  t.fields.сумма = { calc: { '+': [1, 2, 3] } }
  t.fields.метка = { type: 'String', calc: { category: 'expression', tree: 'не код' } }
  t.actions.Проба = {
    when: parseLambda('predicate', 'self.жизнь > 0'),
    do: parseLambda('effect', [
      { let: { строчка: "'self.сила'" }, do: [
        { if: 'self.сила > 0', then: ['self.запись = строчка'], else: ["self.запись = 'нет'"] },
      ] },
    ]),
  }
  t.actions.Снять = { do: [{ sub: [{ var: 'self.жизнь' }, 1] }] }
  compileProject(script)
  const rows = formulaCatalog(script)
  assert.ok(!rows.some(row => row.label.includes('сумма')))
  assert.equal(find(script, /let строчка/).expression, "'self.сила'")
  assert.equal(find(script, /метка/).expression, "'не код'")
  let next = edit(script, /метка/, "'новое'")
  next = edit(next, /Номер.*let номер/, 'category(4)')
  next = edit(next, /Боец\.расчёт/, 'self.сила * 3')
  next = edit(next, /Проба.*условие/, 'self.жизнь > 2')
  next = edit(next, /Проба.*если/, 'self.сила > 3')
  next = edit(next, /Проба.*иначе/, "'self.счёт'")
  next = edit(next, /Проба.*let строчка/, "'не имя'")
  next = edit(next, /Снять/, 'max(1, self.сила)')
  const spec = next.types.Боец
  assert.deepEqual(spec.fields.расчёт.calc, { '*': [{ var: 'self.сила' }, 3] })
  assert.deepEqual(spec.fields.сумма, t.fields.сумма)
  assert.deepEqual(spec.fields.метка.calc, { category: 'expression', tree: 'новое' })
  assert.deepEqual(spec.actions.Проба.when, parseLambda('predicate', 'self.жизнь > 2'))
  assert.deepEqual(spec.actions.Проба.do, parseLambda('effect', [
    { let: { строчка: "'не имя'" }, do: [
      { if: 'self.сила > 3', then: ['self.запись = строчка'], else: ["self.запись = 'self.счёт'"] },
    ] },
  ]))
  assert.deepEqual(spec.actions.Снять.do[0].sub, [{ var: 'self.жизнь' }, { max: [1, { var: 'self.сила' }] }])
  assert.deepEqual(formulaCatalog(next).map(x => x.id), rows.map(x => x.id))
  const world = compileProject(next)
  world.run('я', 'Номер')
  assert.equal(world.get('я', 'счёт'), 8)
  world.run('я', 'Проба')
  world.run('я', 'Снять')
  assert.equal(world.get('я', 'запись'), 'self.счёт')
  assert.equal(world.get('я', 'жизнь'), 18)
})

test('Каталог не разрешает править ID, исходник, имена команд, свойства прототипа или произвольные пути', () => {
  const script = encounter(), original = JSON.stringify(script)
  const { id } = find(script, /Залп.*тогда/)
  const valid = { id, expression: '5' }
  for (const bad of [
    '', '0'.repeat(64), '__proto__', 'prototype', 'constructor', 'toString', 'constructor.prototype',
    '../entities', 'types.Боец.actions.Залп.do[0].as', ['types', 'Боец'], { id }, null, 0,
  ]) assert.throws(() => applyFormula(script, { ...valid, id: bad }), { code: 'PATH' })
  for (const bad of [
    null, [], {}, Object.create(valid), { ...valid, path: ['functions'] },
    { ...valid, scope: {} }, { ...valid, source: script }, { ...valid, ['__proto__']: { вред: 1 } },
    { id, expression: { var: 'self.сила' } }, { id, expression: ['self.жизнь = 0'] },
    { id, expression: 5 }, { id, expression: false }, { id, expression: null },
  ]) assert.throws(() => applyFormula(script, bad))
  let read = false
  assert.throws(() => applyFormula(script, {
    id, get expression() { read = true; return '1' },
  }), { code: 'JSON' })
  assert.throws(() => formulaCatalog({
    get types() { read = true; return {} },
  }), { code: 'JSON' })
  assert.equal(read, false)
  assert.equal(Object.hasOwn(Object.prototype, 'вред'), false)
  const changed = structuredClone(script)
  changed.types.Боец.actions.Залп.do[0].do[0].do[0].then[0] = 'self.жизнь -= урон'
  assert.throws(() => applyFormula(changed, valid), { code: 'PATH' })
  delete changed.types.Боец.actions.Залп
  assert.throws(() => applyFormula(changed, valid), { code: 'PATH' })
  assert.equal(JSON.stringify(script), original)
})

test('Ввод разбирается как одно выражение · подмена команды, вставка кода, JSON, пустая строка и лимиты', async () => {
  const { script } = buildProject(await example('crossing'))
  const original = JSON.stringify(script)
  const { id } = find(script, /Бросок.*цель\.щит -=/)
  for (const expression of [
    '', ' \n\t', 'self.урон +\n', 'цель.щит -= 1', '1\nself.силы = 0', '1; self.силы = 0',
    '0), emit(self, "бонус", 10)', '{"var":"self.урон"}', '() => 5', 'self.урон /* два */',
  ]) {
    assert.throws(() => applyFormula(script, { id, expression }),
      error => error.code === 'SYNTAX' && error.path === 'expression' && Number.isInteger(error.position))
  }
  for (const [expression, code] of [
    ['0'.repeat(limits.formula + 1), 'LIMIT'], ['('.repeat(limits.depth + 1) + '1', 'LIMIT'],
    ['set(self.урон, 4)', 'OPERATOR'], ["log('вставка')", 'OPERATOR'],
    ['globalThis.process.exit(0)', 'NAME'], ['self.constructor', 'NAME'],
    ['self.__proto__', 'NAME'], ['self.prototype', 'NAME'], ["roll('1d0')", 'DICE'],
    ['self.неизвестно', 'FIELD'], ['false', 'TYPE'], ['цель', 'TYPE'], ['пропал', 'NAME'],
  ]) assert.throws(() => applyFormula(script, { id, expression }), { code })
  assert.equal(JSON.stringify(script), original)
})

test('Компилятор проверяет внешние и локальные имена, типы, циклы, чистоту, кубики и доступность event', () => {
  const script = encounter()
  const snapshot = structuredClone(script)
  for (const [label, expr, code] of [
    [/^удар\(/, 'удар(бросок, сила)', 'CYCLE'],
    [/^удар\(/, "roll('d6')", 'RANDOM'],
    [/^готов\(/, 'кто.жизнь', 'TYPE'],
    [/Залп.*условие/, 'event.value > 0', 'NAME'],
    [/Залп.*цена/, "roll('d6')", 'RANDOM'],
    [/Залп.*если/, "roll('d6') > 2", 'RANDOM'],
    [/Залп.*тогда/, 'source.бонус', 'NAME'],
    [/Залп.*let куб/, 'урон + 1', 'NAME'],
    [/Залп.*let урон/, "'один'", 'TYPE'],
    [/для каждого цель/, 'self.сила', 'TYPE'],
    [/Ответ.*условие/, 'event.тайна', 'FIELD'],
    [/Боец\.жизнь.*минимум/, 'self.жизнь', 'CYCLE'],
    [/Боец\.жизнь.*максимум/, "'много'", 'TYPE'],
    [/Щит.*прибавка/, 'self.сила', 'CYCLE'],
    [/Щит.*тике/, 'event.value', 'NAME'],
  ]) assert.throws(() => edit(script, label, expr), { code }, label + ' ' + expr)
  assert.deepEqual(script, snapshot)
})
