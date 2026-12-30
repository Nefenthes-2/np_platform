import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compileProject,
  compileExpression,
  compilePredicate,
  compileEffects,
  compileLambda,
  describeLambda,
  parseLambda,
  formatLambda,
  limits,
} from '../src/index.js'

const project = JSON.parse(readFileSync(new URL('../examples/zones.json', import.meta.url), 'utf8'))
const gas = (properties) => ({ zone: 'газ', label: 'Шахта', properties })
const cell = { x: 2, y: 1 }
const map = {
  inZone: (id, x, y) => id === 'станция' ? x === undefined && y === undefined : id === 'пробы' && y === 1,
  terrainAt: (x, y) => x === undefined ? 's' : x === 2 && y === 1 ? 'g' : '',
}

test('Два слоя с общим обработчиком, запасные значения и явные 0, пустая строка и false', () => {
  const w = compileProject(project)
  const first = gas({ сила: 4, надпись: 'Сырость', нужнаМаска: true })
  const receipt = w.emit('ира', 'Газ', first)
  assert.deepEqual(receipt.log, ['газ Шахта Сырость'])
  assert.equal(w.get('ира', 'силы'), 16)
  assert.equal(w.get('ира', 'маска'), true)
  first.properties.сила = 100
  assert.equal(receipt.events[0].value.properties.сила, 4)

  const layer = { zone: 'низина', label: 'Низина' }
  assert.deepEqual(w.emit('ира', 'Газ', layer).log, ['низина Низина Газ'])
  assert.equal(w.get('ира', 'силы'), 15)
  assert.equal(w.get('ира', 'маска'), false)
  w.emit('ира', 'Газ', gas({ сила: 0, надпись: '' }))
  assert.equal(w.get('ира', 'силы'), 15)
  assert.equal(w.get('ира', 'предупреждение'), '')
  const state = w.save()
  const skipped = w.emit('ира', 'Газ', gas({ активен: false, сила: 9 }))
  assert.deepEqual(skipped.log, [])
  assert.deepEqual(w.save(), state)
})

test('Условие и цена используют одни запросы в прогнозе и при выполнении, карта передаётся каждый раз', () => {
  const w = compileProject(project)
  const initial = w.save()
  assert.equal(w.check('ира', 'Проба', cell).code, 'WHEN')
  assert.deepEqual(w.check('ира', 'Проба', cell, map), {
    ok: true, costs: [{ id: 'ира', field: 'силы', amount: 2 }],
  })
  assert.equal(w.check('ира', 'Проба', { x: 1, y: 1 }, map).costs[0].amount, 1)
  assert.throws(() => w.run('ира', 'Проба', { x: 1, y: 0 }, map), { code: 'WHEN' })
  assert.deepEqual(w.save(), initial)
  const receipt = w.run('ира', 'Проба', cell, map)
  assert.deepEqual(receipt.log, ['s g'])
  assert.equal(w.get('ира', 'силы'), 18)
  assert.equal(w.get('ира', 'покрытие'), 'g')
  const state = JSON.parse(JSON.stringify(w.save()))
  for (const copy of [w, w.fork(), compileProject(project, { state })]) {
    assert.equal(copy.check('ира', 'Проба', cell).code, 'WHEN')
    assert.deepEqual(copy.save(), state)
  }
  const trial = w.createTrial()
  trial((branch) => branch.run('ира', 'Проба', cell, map))
  trial((branch) => {
    assert.deepEqual(branch.save(), state)
    assert.equal(branch.check('ира', 'Проба', cell).code, 'WHEN')
  })
})

test('Активный статус видит свойства своего события, вложенное сообщение получает только карту', () => {
  const p = structuredClone(project)
  p.types.Разведчик.statuses = {
    Фильтр: {
      triggers: {
        помощь: {
          event: 'Газ',
          when: "inZone('станция') && zoneValue('фильтр', false)",
          do: ["self.силы += zoneValue('сила', 0)", "emit(self, 'Сигнал', 5)"],
        },
      },
      grants: { Опрос: { when: "terrainAt() == 's'", do: ["log(inZone('станция'))"] } },
    },
  }
  p.types.Разведчик.triggers.ответ = {
    event: 'Сигнал',
    do: ["log(event.value, zoneValue('сила', 0), terrainAt())"],
  }
  const w = compileProject(p)
  w.apply('ира', 'Фильтр')
  assert.equal(w.check('ира', 'Опрос').code, 'WHEN')
  assert.deepEqual(w.run('ира', 'Опрос', {}, map).log, ['true'])
  const receipt = w.emit('ира', 'Газ', gas({ сила: 3, фильтр: true }), map)
  assert.deepEqual(receipt.log, ['газ Шахта Газ', '5 0 s'])
  assert.equal(w.get('ира', 'силы'), 20)
  w.emit('ира', 'Газ', gas({ сила: 3, фильтр: true }))
  assert.equal(w.get('ира', 'силы'), 17)
})

test('Действия от предмета и наследника допускают запросы в блоках и вызов обычной функции', () => {
  const p = structuredClone(project)
  p.functions = { скидка: { params: { код: 'String' }, calc: "код == 's' ? 1 : 0" } }
  p.types.Стажёр = { extends: 'Разведчик' }
  p.entities.ира.type = 'Стажёр'
  p.types.Сканер = {
    fields: { зона: 'станция' },
    relations: { носит: 'Разведчик?' },
    grantTo: 'носит',
    grants: {
      Замер: {
        when: 'inZone(source.зона)',
        cost: { силы: '2 - скидка(terrainAt())' },
        do: [{ let: { код: 'terrainAt(2, 1)' }, do: ["emit(self, 'Замер', код)"] }],
      },
    },
  }
  p.types.Разведчик.triggers.замер = { event: 'Замер', do: ["log(event.value, terrainAt())"] }
  p.entities.прибор = { type: 'Сканер', relations: { носит: 'ира' } }
  const w = compileProject(p)
  assert.deepEqual(w.run('ира', 'Замер', {}, map).log, ['g s'])
  assert.equal(w.check('ира', 'Проба', cell, map).costs[0].amount, 2)
  assert.equal(w.get('ира', 'силы'), 19)
})

test('Ошибка после броска и списания откатывает состояние, при наличии свойства запасной бросок пропускается', () => {
  const p = structuredClone(project)
  p.types.Разведчик.triggers.газ.do = [
    "self.силы -= zoneValue('сила', roll('d6'))",
    "self.маска = zoneValue('нужнаМаска', false)",
  ]
  const w = compileProject(p, { seed: 777 })
  const initial = w.save()
  assert.throws(() => w.emit('ира', 'Газ', gas({ нужнаМаска: 'нет' })), {
    code: 'TYPE', path: /газ\.do.*zoneValue/,
  })
  assert.deepEqual(w.save(), initial)
  assert.deepEqual(w.emit('ира', 'Газ', gas({ сила: 0 })).rolls, [])
  assert.deepEqual(w.save(), initial)
  const expected = w.fork().emit('ира', 'Газ', gas({}))
  assert.equal(expected.rolls.length, 1)
  assert.deepEqual(w.emit('ира', 'Газ', gas({})), expected)
})

test('Переопределённые имена старых функций работают и после смены правил в обе стороны', () => {
  const p = {
    types: { T: {
      fields: { n: 0 },
      actions: { A: { when: "inZone('станция')", do: ["log(terrainAt())"] } },
      triggers: { B: { event: 'B', do: ["self.n = zoneValue('n', 3)"] } },
    } },
    entities: { a: { type: 'T' } },
  }
  const old = {
    ...p,
    functions: {
      inZone: { params: { area: 'String' }, when: "area != ''" },
      terrainAt: { returns: 'String', calc: "'old'" },
      zoneValue: { params: { key: 'String', normal: 'Number' }, calc: 'normal + 7' },
    },
  }
  const w = compileProject(p)
  assert.equal(w.check('a', 'A').code, 'WHEN')
  w.reload(old)
  assert.deepEqual(w.run('a', 'A').log, ['old'])
  w.emit('a', 'B', { properties: { n: 98 } })
  assert.equal(w.get('a', 'n'), 10)
  assert.deepEqual(compileProject(old).run('a', 'A', {}, map).log, ['old'])
  w.reload(p)
  assert.equal(w.check('a', 'A').code, 'WHEN')
  assert.deepEqual(w.run('a', 'A', {}, map).log, ['s'])
  w.emit('a', 'B')
  assert.equal(w.get('a', 'n'), 3)
})

test('Операции карты и свойства слоя проходят через текст, дерево и отдельные лямбды', () => {
  const vars = { event: { value: gas({ сила: 2 }) } }
  const sources = [
    ["terrainAt()", 's'],
    ["terrainAt(-1, 0)", ''],
    ["inZone('станция')", true],
    ["inZone('пробы', 2, 1)", true],
    ["zoneValue('сила', 1)", 2],
    ["zoneValue('toString', 'нет')", 'нет'],
    ["zoneValue('метка', false)", false],
  ]
  for (const [source, expected] of sources) {
    const tree = parseLambda('expression', source)
    assert.deepEqual(parseLambda('expression', formatLambda(tree)), tree)
    const fn = compileExpression(source)
    assert.deepEqual(describeLambda(fn), tree)
    assert.equal(compileLambda(tree)(vars, { map }), expected)
    assert.equal(fn(vars, { map }), expected)
  }
  assert.equal(compileExpression('terrainAt()')(), '')
  assert.equal(compilePredicate("inZone('станция')")(), false)
  const effect = compileEffects(["log(zoneValue('сила', 0), terrainAt())"])
  assert.deepEqual([...effect(vars, { map })][0].parts, [2, 's'])
})

test('Правило из формы сохраняет порядок команд, цену, отчёты и состояние как в тексте', () => {
  const p = structuredClone(project)
  const { газ } = p.types.Разведчик.triggers
  const { Проба } = p.types.Разведчик.actions
  for (const rule of [газ, Проба]) {
    rule.when = parseLambda('predicate', rule.when)
    rule.do = parseLambda('effect', rule.do)
    assert.deepEqual(parseLambda('effect', formatLambda(rule.do)), rule.do)
  }
  Проба.cost.силы = parseLambda('expression', Проба.cost.силы)
  const text = compileProject(project)
  const form = compileProject(JSON.parse(JSON.stringify(p)))
  const data = gas({ сила: 2, надпись: 'Смена', нужнаМаска: true })
  assert.deepEqual(form.emit('ира', 'Газ', data), text.emit('ира', 'Газ', data))
  assert.deepEqual(form.check('ира', 'Проба', cell, map), text.check('ира', 'Проба', cell, map))
  assert.deepEqual(form.run('ира', 'Проба', cell, map), text.run('ира', 'Проба', cell, map))
  assert.deepEqual(form.save(), text.save())
})

test('У нового оператора нет доступа к карте из длительных расчётов или к событию вне триггера', () => {
  for (const patch of [
    { fields: { n: { calc: "inZone('x') ? 1 : 0" } } },
    { fields: { n: { default: 1, min: "terrainAt() == 'g' ? 1 : 0" } } },
    { fields: { n: 0 }, statuses: { S: { modifiers: [{ field: 'n', add: "inZone('x') ? 1 : 0" }] } } },
    { statuses: { S: { on_tick: ['log(terrainAt())'] } } },
    { actions: { A: { do: ["log(zoneValue('сила', 0))"] } } },
  ]) {
    assert.throws(() => compileProject({ types: { T: patch } }), { code: 'SCOPE', path: /^types\.T\./ })
  }
  assert.throws(() => compileProject({
    functions: { hidden: { when: "inZone('газ')" } }, types: {},
  }), { code: 'SCOPE', path: 'functions.hidden.when.inZone' })
})

test('Ошибки арности, координат и запасного значения указывают на оператор или его аргумент', () => {
  for (const source of ["zoneValue('сила')", "inZone()", "inZone('x', 1)", 'terrainAt(3)', 'terrainAt(1,2,3)']) {
    assert.throws(() => compileExpression(source), { code: 'ARITY' })
  }
  for (const source of ["inZone(1)", "inZone(' ')", 'terrainAt(1.5, 0)', "terrainAt(0, 'y')",
    "zoneValue(1, 0)", "zoneValue('n', null)", "zoneValue('n', [1])"]) {
    assert.throws(() => compileExpression(source), { code: 'TYPE' })
  }
  const w = compileProject(project)
  let calls = 0
  const result = w.check('ира', 'Проба', { x: 2.5, y: 1 }, { inZone: () => { calls++; return true } })
  assert.equal(result.code, 'TYPE')
  assert.match(result.path, /Проба\.when.*inZone\[1\]/)
  assert.equal(calls, 1)
  assert.throws(() => compileExpression('inZone(name)')({ name: 'x'.repeat(limits.key + 1) }), { code: 'LIMIT' })
})

test('Чтение свойств из JSON и подключение карты не вызывают посторонние функции или геттеры', () => {
  const w = compileProject(project)
  const initial = w.save()
  let calls = 0
  const data = { get сила() { calls++; return 3 } }
  const readers = { get terrainAt() { calls++; return map.terrainAt } }
  assert.throws(() => w.emit('ира', 'Газ', gas(data)), { code: 'TYPE' })
  assert.throws(() => compileExpression("zoneValue('сила', 0)")({ event: { value: gas(data) } }), { code: 'TYPE' })
  assert.equal(w.check('ира', 'Проба', cell, readers).code, 'TYPE')
  assert.equal(w.check('ира', 'Проба', cell, { ...map, скрипт: () => calls++ }).code, 'KEY')
  assert.equal(w.check('ира', 'Проба', cell, { inZone: 'true' }).code, 'TYPE')
  assert.throws(() => w.emit('ира', 'Газ', gas({ сила: 'четыре' })), {
    code: 'TYPE', detail: 'ожидалось свойство зоны типа Number, получено String',
  })
  for (const value of [null, [], {}, Infinity, () => calls++]) {
    assert.throws(() => w.emit('ира', 'Газ', gas({ сила: value })), { code: 'TYPE' })
  }
  assert.throws(() => w.emit('ира', 'Газ', gas([])), { code: 'SHAPE' })
  assert.equal(calls, 0)
  assert.deepEqual(w.save(), initial)
})

test('Запросы к карте синхронны, ограничены бюджетом и не выдают ошибку хоста', () => {
  const w = compileProject(project)
  const before = w.save()
  for (const [reader, code] of [
    [{ inZone: () => 1 }, 'TYPE'],
    [{ ...map, terrainAt: () => null }, 'TYPE'],
    [{ ...map, terrainAt: () => 'g'.repeat(limits.key + 1) }, 'LIMIT'],
    [{ inZone: async () => { throw new Error('закрыто') } }, 'TYPE'],
    [{ inZone: () => { throw new Error('закрыто') } }, 'MAP'],
  ]) {
    const result = w.check('ира', 'Проба', cell, reader)
    assert.equal(result.code, code)
    assert.doesNotMatch(JSON.stringify(result), /закрыто/)
    assert.throws(() => w.run('ира', 'Проба', cell, reader), { code })
  }
  assert.deepEqual(w.save(), before)
  const fn = compileExpression("count(xs, x => inZone('пробы', x, 1))")
  const xs = Array.from({ length: 60 }, (_, i) => i)
  assert.throws(() => fn({ xs }, { map, maxEvaluations: 50 }), { code: 'LIMIT' })
  assert.equal(fn({ xs }, { map }), 60)
})

test('Проверка и тело действия разрешают чтение мира из запроса карты, вложенная запись отклоняется', () => {
  const w = compileProject(project)
  const before = w.save()
  for (const write of [() => w.set('ира', 'силы', 0), () => w.reload(project)]) {
    const invalid = { ...map, inZone: () => { write(); return true } }
    assert.equal(w.check('ира', 'Проба', cell, invalid).code, 'MAP')
    assert.throws(() => w.run('ира', 'Проба', cell, invalid), { code: 'MAP' })
    assert.deepEqual(w.save(), before)
  }
  const during = {
    ...map,
    terrainAt(x, y) {
      if (w.get('ира', 'силы') < 20) w.set('ира', 'силы', 0)
      return map.terrainAt(x, y)
    },
  }
  assert.equal(w.check('ира', 'Проба', cell, during).ok, true)
  assert.throws(() => w.run('ира', 'Проба', cell, during), { code: 'MAP', path: /Проба\.do/ })
  assert.deepEqual(w.save(), before)
  w.run('ира', 'Проба', cell, map)
  assert.equal(w.get('ира', 'силы'), 18)
})
